"""Idempotency keys: a command sent twice is carried out once, and the second answer is the first.

Payment collected, a refund and a bulk stock count all move money or stock, and the vendor-admin
service retries on a timeout, so each must be safe to receive twice (docs/05-api-design.md 8.2).
"""

import json
import logging
import uuid
from datetime import timedelta
from typing import Any

import pytest
from django.test import Client
from django.utils import timezone

from config.celery import app
from shazlo.api.internal import idempotency
from shazlo.api.models import IdempotencyKey
from shazlo.api.tasks import IDEMPOTENCY_KEY_LIFETIME, purge_old_idempotency_keys
from shazlo.api.tests.internal_support import ADMIN, ADMIN_ID, VENDOR_USER, as_vendor, command
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Inventory, Order, OutboxEvent, Refund
from shazlo.orders.payments import payment_collect
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import delivered_order, make_serviceable, shop

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]

RESEND = "/internal/v1/resend"


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def collected() -> Order:
    order, _ = delivered_order()
    return payment_collect(order.pk, order.total_paise, "UPI-1")


def refund_url(order: Order) -> str:
    return f"/internal/v1/orders/{order.pk}/refund"


def ask_refund(
    client: Client,
    order: Order,
    amount: int = 1000,
    *,
    key: str | None = "k-1",
    actor: str = ADMIN,
    url: str | None = None,
) -> Any:
    return command(
        client,
        "POST",
        url or refund_url(order),
        {"amount_paise": amount, "reason": "damaged"},
        actor=actor,
        key=key,
    )


def code_of(response: Any) -> str:
    return str(response.json()["extra"]["code"])


# --- the key is required where repeating would hurt -------------------------------------------


def _needs_a_key() -> dict[str, Any]:
    return {
        "payment-collected": lambda c, o: command(
            c,
            "POST",
            f"/internal/v1/orders/{o.pk}/payment-collected",
            {"amount_paise": o.total_paise},
            actor=ADMIN,
        ),
        "refund": lambda c, o: command(
            c, "POST", refund_url(o), {"amount_paise": 100, "reason": "x"}, actor=ADMIN
        ),
        "bulk stock": lambda c, o: command(
            c,
            "POST",
            "/internal/v1/inventory/bulk",
            as_vendor(
                o.vendor_id,
                rows=[{"variant_id": str(uuid.uuid4()), "on_hand": 1, "expected_version": 0}],
            ),
            actor=VENDOR_USER,
        ),
        "resend": lambda c, o: command(
            c, "POST", RESEND, {"kind": "order", "ids": [str(o.pk)]}, actor=ADMIN
        ),
    }


@pytest.mark.parametrize("send", _needs_a_key().values(), ids=_needs_a_key().keys())
def test_a_command_that_must_not_repeat_is_refused_without_a_key(client: Client, send: Any) -> None:
    order = collected()
    response = send(client, order)
    assert response.status_code == 422
    assert code_of(response) == "validation_error"
    assert "Idempotency-Key" in response.json()["extra"]["fields"]
    assert not Refund.objects.exists() and not IdempotencyKey.objects.exists()


def test_a_blank_or_over_long_key_is_refused(client: Client) -> None:
    order = collected()
    for key in ("   ", "k" * 101):
        response = ask_refund(client, order, key=key)
        assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert not Refund.objects.exists()


# --- sending it again -------------------------------------------------------------------------


def test_the_same_key_and_request_is_carried_out_once_and_answered_alike(client: Client) -> None:
    order = collected()
    first = ask_refund(client, order, 1000)
    again = ask_refund(client, order, 1000)
    assert first.status_code == again.status_code == 202
    assert again.json() == first.json()
    assert Refund.objects.count() == 1
    assert OutboxEvent.objects.filter(aggregate_id=order.pk, type="payment.refunded").count() == 1


def test_the_answer_is_kept_with_its_status(client: Client) -> None:
    order = collected()
    first = ask_refund(client, order)
    stored = IdempotencyKey.objects.get()
    assert (stored.status_code, stored.response) == (202, first.json())
    assert stored.scope == f"internal_v1:refund:{order.pk}"


def test_the_same_key_with_a_different_request_is_a_conflict_and_does_nothing(
    client: Client,
) -> None:
    order = collected()
    ask_refund(client, order, 1000)
    clash = ask_refund(client, order, 2000)
    assert (clash.status_code, code_of(clash)) == (409, "idempotency_conflict")
    assert [r.amount_paise for r in Refund.objects.all()] == [1000]


def test_a_refused_command_leaves_no_trace_so_a_retry_can_succeed(client: Client) -> None:
    """The collection is refused while the order is only shipped. Nothing of that attempt is kept,
    so once the order is delivered the very same request, with the very same key, works."""
    order, _ = delivered_order()
    Order.objects.filter(pk=order.pk).update(status="shipped", delivered_at=None)
    url = f"/internal/v1/orders/{order.pk}/payment-collected"
    body = {"amount_paise": order.total_paise}

    refused = command(client, "POST", url, body, actor=ADMIN, key="same")
    assert (refused.status_code, code_of(refused)) == (409, "not_delivered")
    assert not IdempotencyKey.objects.exists()

    Order.objects.filter(pk=order.pk).update(status="delivered", delivered_at=timezone.now())
    retry = command(client, "POST", url, body, actor=ADMIN, key="same")
    assert retry.status_code == 200, retry.content
    assert retry.json()["payment_status"] == "paid"


SPELLINGS = {
    "upper case": str.upper,
    "no hyphens": lambda text: text.replace("-", ""),
    "braces": lambda text: "{" + text + "}",
    "urn": lambda text: "urn:uuid:" + text,
}


@pytest.mark.parametrize("spell", SPELLINGS.values(), ids=SPELLINGS.keys())
def test_the_same_order_spelled_differently_shares_one_key(client: Client, spell: Any) -> None:
    """The scope is the order, not the text of the path: a retry that writes the id another way
    must find the first answer, not refund a second time."""
    order = collected()
    first = ask_refund(client, order, 1000, key="same-key")
    spelled = f"/internal/v1/orders/{spell(str(order.pk))}/refund"
    second = ask_refund(client, order, 1000, key="same-key", url=spelled)
    assert first.status_code == second.status_code == 202, second.content
    assert second.json() == first.json()
    assert Refund.objects.filter(order=order).count() == 1
    assert IdempotencyKey.objects.count() == 1


def test_a_key_is_bound_to_the_actor_that_used_it(client: Client) -> None:
    """Another admin sending the very same key and body is not handed the first admin's answer,
    and nothing is done for them: the key is taken."""
    order = collected()
    other_admin = f"admin_user:{uuid.uuid4()}"
    first = ask_refund(client, order, 1000, key="shared")
    second = ask_refund(client, order, 1000, key="shared", actor=other_admin)
    assert first.status_code == 202
    assert (second.status_code, code_of(second)) == (409, "idempotency_conflict")
    assert first.json()["refund_id"] not in second.content.decode()
    assert Refund.objects.filter(order=order).count() == 1


def test_the_same_command_written_another_way_is_the_same_request(client: Client) -> None:
    """The fingerprint is of what the body means, not of its bytes: another key order or other
    spaces are a retry, not a conflict."""
    order = collected()
    url = refund_url(order)
    one = b'{"amount_paise": 1000, "reason": "damaged"}'
    two = b'{"reason":"damaged","amount_paise":1000}'
    sent = [
        command(client, "POST", url, json.loads(body), actor=ADMIN, key="k-ser")
        for body in (one, two)
    ]
    assert [r.status_code for r in sent] == [202, 202]
    assert sent[1].json() == sent[0].json()
    assert Refund.objects.filter(order=order).count() == 1


def test_a_body_that_is_not_json_still_has_a_fingerprint_of_its_own() -> None:
    """Ninja refuses such a body before the command runs, so this does not happen in service, but
    the fingerprint must not blow up if it ever does."""
    actor = uuid.uuid4()
    garbage = idempotency.fingerprint(b"this is not json", actor)
    assert garbage == idempotency.fingerprint(b"this is not json", actor)
    assert garbage != idempotency.fingerprint(b"this is not json!", actor)
    assert garbage != idempotency.fingerprint(b'"this is not json"', actor)
    assert idempotency.fingerprint(b"\xff\xfe", actor)  # not even text


def test_the_fingerprint_depends_on_the_actor_and_on_what_the_body_means() -> None:
    actor, other = uuid.uuid4(), uuid.uuid4()
    body = b'{"a": 1, "b": [1, 2]}'
    same = idempotency.fingerprint(b'{"b":[1,2],"a":1}', actor)
    assert idempotency.fingerprint(body, actor) == same
    assert idempotency.fingerprint(body, other) != same
    assert idempotency.fingerprint(b'{"a":1,"b":[2,1]}', actor) != same


@pytest.mark.parametrize("spelling", ["not-a-uuid", "", "1234"])
def test_an_id_in_the_path_that_cannot_be_read_as_a_uuid_is_refused(spelling: str) -> None:
    with pytest.raises(ApplicationError) as refused:
        idempotency.target_of({"order_id": spelling})
    assert refused.value.extra["code"] == "validation_error"


def test_every_scope_fits_the_column_and_names_the_route_and_the_order(client: Client) -> None:
    order = collected()
    ask_refund(client, order)
    product, variant_id = shop(stock=10)
    version = Inventory.objects.get(pk=variant_id).version
    bulk = as_vendor(
        product.vendor_id,  # type: ignore[arg-type]
        rows=[{"variant_id": str(variant_id), "on_hand": 4, "expected_version": version}],
    )
    command(client, "POST", "/internal/v1/inventory/bulk", bulk, actor=VENDOR_USER, key="b-1")
    scopes = set(IdempotencyKey.objects.values_list("scope", flat=True))
    assert scopes == {f"internal_v1:refund:{order.pk}", "internal_v1:set_stock_bulk"}
    limit = IdempotencyKey._meta.get_field("scope").max_length
    assert limit is not None and all(len(scope) <= limit for scope in scopes)


# --- resend: it changes versions and writes events, so it is a command like the others ---------


def resend(
    client: Client, order: Order, *, actor: str | None = ADMIN, key: str | None = "r-1"
) -> Any:
    return command(
        client, "POST", RESEND, {"kind": "order", "ids": [str(order.pk)]}, actor=actor, key=key
    )


def version_of(order: Order) -> int:
    return Order.objects.get(pk=order.pk).version


def test_resend_needs_an_actor(client: Client) -> None:
    order = collected()
    before = version_of(order)
    response = resend(client, order, actor=None)
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert "X-Actor" in response.json()["extra"]["fields"]
    assert version_of(order) == before


def test_resend_accepts_an_admin(client: Client) -> None:
    response = resend(client, collected(), actor=ADMIN)
    assert (response.status_code, response.json()) == (202, {"queued": 1})


def test_a_vendor_user_cannot_resend(client: Client) -> None:
    """A resend raises any order's version and writes a full snapshot of it, whoever owns the
    order (a vendor user sends no vendor_id here, so nothing could limit it). It is for the
    nightly reconciliation, which acts as an admin (a service account's id)."""
    order = collected()
    before = version_of(order)
    rows = OutboxEvent.objects.filter(aggregate_id=order.pk)
    rows_before = rows.count()
    response = resend(client, order, actor=VENDOR_USER)
    assert (response.status_code, code_of(response)) == (403, "forbidden")
    assert version_of(order) == before
    assert rows.count() == rows_before
    assert not IdempotencyKey.objects.filter(scope__contains="resend").exists()  # nothing kept


def test_a_repeated_resend_bumps_the_version_and_writes_events_once(client: Client) -> None:
    order = collected()
    before = version_of(order)
    rows = OutboxEvent.objects.filter(aggregate_id=order.pk, type="order.placed")
    rows_before = rows.count()

    first, again = resend(client, order), resend(client, order)
    assert first.status_code == again.status_code == 202
    assert again.json() == first.json() == {"queued": 1}
    assert version_of(order) == before + 1
    assert rows.count() == rows_before + 1


def test_a_resend_with_another_list_under_the_same_key_is_a_conflict(client: Client) -> None:
    first, second = collected(), collected()
    resend(client, first, key="r-2")
    clash = resend(client, second, key="r-2")
    assert (clash.status_code, code_of(clash)) == (409, "idempotency_conflict")
    assert version_of(second) == second.version


def test_a_resend_is_logged_with_who_asked(
    client: Client, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO)
    resend(client, collected(), actor=ADMIN)
    assert f"internal command resend on 1 orders by admin {ADMIN_ID}" in caplog.text


def test_a_command_still_gives_the_same_answer_when_the_key_is_used_again(client: Client) -> None:
    """The stored answer keeps its status: a resend is 202 the first time and every time."""
    order = collected()
    resend(client, order, key="r-3")
    stored = IdempotencyKey.objects.get(key="r-3")
    assert (stored.status_code, stored.response) == (202, {"queued": 1})
    assert stored.scope == "internal_v1:resend"


def test_a_key_belongs_to_one_route(client: Client) -> None:
    first, second = collected(), collected()
    assert ask_refund(client, first, key="shared").status_code == 202
    assert ask_refund(client, second, key="shared").status_code == 202
    assert Refund.objects.count() == 2


def test_a_repeated_bulk_count_is_applied_once(client: Client) -> None:
    product, variant_id = shop(stock=10)
    version = Inventory.objects.get(pk=variant_id).version
    body = as_vendor(
        product.vendor_id,  # type: ignore[arg-type]
        rows=[{"variant_id": str(variant_id), "on_hand": 4, "expected_version": version}],
    )
    for _ in range(3):
        response = command(
            client, "POST", "/internal/v1/inventory/bulk", body, actor=VENDOR_USER, key="b-1"
        )
        assert response.status_code == 200
    assert Inventory.objects.get(pk=variant_id).version == version + 1


# --- at the same moment -----------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_copies_of_a_refund_arriving_together_refund_once() -> None:
    order = collected()

    def deliver() -> Any:
        return ask_refund(Client(), order, 1000, key="race-1")

    first, second = in_parallel([deliver, deliver])
    assert (first.status_code, second.status_code) == (202, 202), (first.content, second.content)
    assert first.json() == second.json()
    assert Refund.objects.count() == 1
    assert IdempotencyKey.objects.count() == 1


@pytest.mark.django_db(transaction=True)
def test_two_different_requests_with_one_key_arriving_together_do_only_one_thing() -> None:
    order = collected()
    first, second = in_parallel(
        [
            lambda: ask_refund(Client(), order, 1000, key="race-2"),
            lambda: ask_refund(Client(), order, 2000, key="race-2"),
        ]
    )
    statuses = sorted([first.status_code, second.status_code])
    assert statuses == [202, 409], (first.content, second.content)
    assert Refund.objects.count() == 1


# --- housekeeping -----------------------------------------------------------------------------


def test_keys_older_than_a_week_are_forgotten_and_newer_ones_kept() -> None:
    old = IdempotencyKey.objects.create(
        scope="/a", key="old", request_hash="h", status_code=200, response={}
    )
    recent = IdempotencyKey.objects.create(
        scope="/a", key="recent", request_hash="h", status_code=200, response={}
    )
    IdempotencyKey.objects.filter(pk=old.pk).update(
        created_at=timezone.now() - IDEMPOTENCY_KEY_LIFETIME - timedelta(minutes=1)
    )
    IdempotencyKey.objects.filter(pk=recent.pk).update(
        created_at=timezone.now() - IDEMPOTENCY_KEY_LIFETIME + timedelta(minutes=1)
    )
    assert purge_old_idempotency_keys() == 1
    assert list(IdempotencyKey.objects.values_list("key", flat=True)) == ["recent"]
    assert purge_old_idempotency_keys() == 0  # safe to run again


def test_the_purge_is_on_the_daily_schedule() -> None:
    entries = [
        entry
        for entry in app.conf["CELERY_BEAT_SCHEDULE"].values()
        if entry["task"] == "shazlo.api.tasks.purge_old_idempotency_keys"
    ]
    assert [entry["schedule"] for entry in entries] == [86400.0]
