"""Idempotency keys: a command sent twice is carried out once, and the second answer is the first.

Payment collected, a refund and a bulk stock count all move money or stock, and the vendor-admin
service retries on a timeout, so each must be safe to receive twice (docs/05-api-design.md 8.2).
"""

import uuid
from datetime import timedelta
from typing import Any

import pytest
from django.test import Client
from django.utils import timezone

from config.celery import app
from shazlo.api.models import IdempotencyKey
from shazlo.api.tasks import IDEMPOTENCY_KEY_LIFETIME, purge_old_idempotency_keys
from shazlo.api.tests.internal_support import ADMIN, VENDOR_USER, as_vendor, command
from shazlo.orders.models import Inventory, Order, OutboxEvent, Refund
from shazlo.orders.payments import payment_collect
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import delivered_order, make_serviceable, shop

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def collected() -> Order:
    order, _ = delivered_order()
    return payment_collect(order.pk, order.total_paise, "UPI-1")


def refund_url(order: Order) -> str:
    return f"/internal/v1/orders/{order.pk}/refund"


def ask_refund(client: Client, order: Order, amount: int = 1000, *, key: str | None = "k-1") -> Any:
    return command(
        client,
        "POST",
        refund_url(order),
        {"amount_paise": amount, "reason": "damaged"},
        actor=ADMIN,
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
    assert stored.scope == refund_url(order)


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
