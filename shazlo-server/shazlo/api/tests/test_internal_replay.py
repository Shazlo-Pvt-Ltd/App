"""A captured request cannot be sent again.

Inside the signature's 60 seconds, a request seen on the wire used to be valid as many times as
the attacker liked. These tests capture a real signed request, send it once, and then try to use
it a second time, on the same route and on others. They also cover what the check must not do:
count a refused call against the sender, use up a nonce on a forged call, or let a call through
when it cannot tell whether it is a replay.
"""

import json
import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

import pytest
import redis
from django.test import Client, RequestFactory

from shazlo.api.internal import auth, replay
from shazlo.api.models import IdempotencyKey
from shazlo.api.tests.internal_support import (
    ADMIN,
    fresh_nonce,
    send,
    signed_headers,
)
from shazlo.core.rate_limit import Rule
from shazlo.core.redis import state
from shazlo.orders.models import Order, OutboxEvent, Refund
from shazlo.orders.payments import payment_collect
from shazlo.orders.tests.support import delivered_order, make_serviceable, place_order
from shazlo.orders.transitions import order_confirm, order_ship

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]

PING = "/internal/v1/ping"
VERSIONS = "/internal/v1/versions"
RESEND = "/internal/v1/resend"
UNAUTHENTICATED = {"message": "Unauthenticated", "extra": {"code": "unauthenticated"}}


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


@dataclass
class Captured:
    """A request as the sender made it. Sending it more than once is what an eavesdropper does."""

    method: str
    path: str
    body: bytes
    headers: dict[str, Any]

    def send(
        self,
        client: Client,
        *,
        path: str | None = None,
        headers: dict[str, Any] | None = None,
    ) -> Any:
        return send(
            client, self.method, path or self.path, self.body, {**self.headers, **(headers or {})}
        )


def capture(
    method: str,
    path: str,
    payload: Any = None,
    *,
    actor: str | None = ADMIN,
    key: str | None = None,
) -> Captured:
    body = b"" if payload is None else json.dumps(payload).encode()
    route, _, query = path.partition("?")
    headers = signed_headers(body, method=method, path=route, query=query, actor=actor, key=key)
    return Captured(method, path, body, headers)


def paid_order() -> Order:
    order, _ = delivered_order()
    return payment_collect(order.pk, order.total_paise, "UPI-1")


# --- a request is accepted once ---------------------------------------------------------------


def test_a_signed_request_sent_a_second_time_is_refused_like_any_other_bad_call(
    client: Client, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.WARNING)
    ping = capture("GET", PING, actor=None)
    assert ping.send(client).status_code == 200
    again = ping.send(client)
    assert (again.status_code, again.json()) == (401, UNAUTHENTICATED)
    assert "internal call refused: replayed_nonce" in caplog.text
    assert ping.headers["HTTP_X_NONCE"] not in caplog.text  # the nonce never goes to the log


def test_a_captured_refund_replayed_as_it_is_refunds_once(client: Client) -> None:
    order = paid_order()
    refund = capture(
        "POST",
        f"/internal/v1/orders/{order.pk}/refund",
        {"amount_paise": 100, "reason": "goodwill"},
        key="k-1",
    )
    assert refund.send(client).status_code == 202
    for _ in range(3):
        assert refund.send(client).status_code == 401
    assert Refund.objects.filter(order=order).count() == 1


def test_a_captured_refund_cannot_be_replayed_onto_another_order(client: Client) -> None:
    mine, victim = paid_order(), paid_order()
    body = {"amount_paise": 100, "reason": "goodwill"}
    refund = capture("POST", f"/internal/v1/orders/{mine.pk}/refund", body, key="k-1")
    assert refund.send(client).status_code == 202

    stolen = refund.send(
        client,
        path=f"/internal/v1/orders/{victim.pk}/refund",
        headers={"HTTP_IDEMPOTENCY_KEY": "attacker-chosen"},
    )
    assert stolen.status_code == 401
    assert not Refund.objects.filter(order=victim).exists()


def test_a_signed_health_check_does_not_open_another_route(client: Client) -> None:
    ping = capture("GET", PING, actor=None)
    assert ping.send(client).status_code == 200
    assert ping.send(client, path=f"{VERSIONS}?kind=order").status_code == 401


def test_a_signature_for_confirm_cannot_be_replayed_as_deliver_by_another_actor(
    client: Client,
) -> None:
    mine, _ = place_order()
    target, _ = place_order()
    order_confirm(target.pk)
    order_ship(target.pk)
    confirm = capture("POST", f"/internal/v1/orders/{mine.pk}/confirm", {})
    assert confirm.send(client).status_code == 200

    forged = f"admin_user:{uuid.uuid4()}"
    replay_as_deliver = confirm.send(
        client,
        path=f"/internal/v1/orders/{target.pk}/deliver",
        headers={"HTTP_X_ACTOR": forged},
    )
    assert replay_as_deliver.status_code == 401
    assert Order.objects.get(pk=target.pk).status == "shipped"
    assert not target.events.filter(actor_id=uuid.UUID(forged.split(":")[1])).exists()


def test_one_captured_resend_replayed_three_times_raises_the_version_once(client: Client) -> None:
    order, _ = place_order()
    before = Order.objects.get(pk=order.pk).version
    resend = capture("POST", RESEND, {"kind": "order", "ids": [str(order.pk)]}, key="r-1")
    statuses = [resend.send(client).status_code for _ in range(3)]
    assert statuses == [202, 401, 401]
    assert Order.objects.get(pk=order.pk).version == before + 1
    rows = OutboxEvent.objects.filter(aggregate_id=order.pk, type="order.placed")
    assert rows.count() == 2  # the one written when the order was placed, and one resend


# --- the nonce is what makes it once ----------------------------------------------------------


def test_two_different_requests_cannot_share_a_nonce(client: Client) -> None:
    nonce = fresh_nonce()
    first = signed_headers(b"", method="GET", path=PING, nonce=nonce)
    second = signed_headers(b"", method="GET", path=VERSIONS, nonce=nonce)
    assert send(client, "GET", PING, b"", first).status_code == 200
    assert send(client, "GET", VERSIONS, b"", second).status_code == 401


def test_the_nonce_is_remembered_for_twice_the_clock_window_and_a_little_more(
    client: Client, settings: Any
) -> None:
    settings.INTERNAL_HMAC_MAX_SKEW_SECONDS = 60
    ping = capture("GET", PING, actor=None)
    assert ping.send(client).status_code == 200
    ttl = state().ttl(replay.nonce_key(ping.headers["HTTP_X_NONCE"]))
    # A request can be accepted as late as skew seconds after its timestamp and as early as skew
    # seconds before it, so the nonce has to outlive a window of twice that (125 s here).
    assert 120 <= ttl <= 125


def test_a_forged_call_does_not_use_up_a_nonce(client: Client) -> None:
    """Claiming happens after the signature is checked: anyone who can reach the door must not
    be able to fill the store, or burn a nonce the real sender is about to use."""
    nonce = fresh_nonce()
    forged = signed_headers(b"", method="GET", path=PING, nonce=nonce, signature="0" * 64)
    assert send(client, "GET", PING, b"", forged).status_code == 401
    assert state().get(replay.nonce_key(nonce)) is None

    real = signed_headers(b"", method="GET", path=PING, nonce=nonce)
    assert send(client, "GET", PING, b"", real).status_code == 200


def test_a_stale_request_does_not_use_up_its_nonce(client: Client) -> None:
    nonce = fresh_nonce()
    old = signed_headers(
        b"", method="GET", path=PING, nonce=nonce, timestamp=int(time.time()) - 600
    )
    assert send(client, "GET", PING, b"", old).status_code == 401
    assert state().get(replay.nonce_key(nonce)) is None


def test_two_copies_arriving_at_the_same_moment_are_not_both_let_in() -> None:
    headers = signed_headers(b"", method="GET", path=PING)
    barrier = threading.Barrier(8)

    def arrive() -> bool:
        request = RequestFactory().generic("GET", PING, **headers)
        barrier.wait(timeout=20)
        try:
            auth.InternalAuth()(request)
        except auth.AuthenticationError:
            return False
        return True

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: arrive(), range(8)))
    assert results.count(True) == 1


# --- a replay does not cost the real sender anything ------------------------------------------


@pytest.fixture
def tight_limit(monkeypatch: pytest.MonkeyPatch, rate_limits: Any) -> None:
    monkeypatch.setattr(auth, "RATE", Rule("internal_inbound_test", limit=3, window_seconds=60))


def test_replays_of_a_captured_request_do_not_use_up_the_real_senders_budget(
    client: Client, tight_limit: None
) -> None:
    captured = capture("GET", PING, actor=None)
    assert [captured.send(client).status_code for _ in range(6)] == [200, 401, 401, 401, 401, 401]
    # One call has been counted, so two more fit and the next is slowed down.
    for _ in range(2):
        assert (
            send(client, "GET", PING, b"", signed_headers(b"", method="GET", path=PING)).status_code
            == 200
        )
    last = send(client, "GET", PING, b"", signed_headers(b"", method="GET", path=PING))
    assert last.status_code == 429


# --- when the store cannot answer -------------------------------------------------------------


class DownStore:
    """A Redis that cannot be reached."""

    def set(self, *args: Any, **kwargs: Any) -> Any:
        raise redis.ConnectionError("connection refused")


@pytest.fixture
def store_down(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(replay, "state", lambda: DownStore())


def test_when_the_store_is_down_a_call_is_refused_with_503_and_the_route_does_not_run(
    client: Client, store_down: None, caplog: pytest.LogCaptureFixture
) -> None:
    order = paid_order()
    refund = capture(
        "POST",
        f"/internal/v1/orders/{order.pk}/refund",
        {"amount_paise": 100, "reason": "goodwill"},
        key="k-1",
    )
    response = refund.send(client)
    assert response.status_code == 503
    assert response.json()["extra"] == {"code": "service_unavailable"}
    assert not Refund.objects.exists()
    assert not IdempotencyKey.objects.exists()
    assert "replay store unavailable" in caplog.text


def test_a_forged_call_is_still_a_plain_401_while_the_store_is_down(
    client: Client, store_down: None
) -> None:
    forged = signed_headers(b"", method="GET", path=PING, signature="0" * 64)
    assert send(client, "GET", PING, b"", forged).status_code == 401


def test_a_call_that_the_store_cannot_vouch_for_is_not_counted_against_the_budget(
    client: Client, store_down: None, tight_limit: None
) -> None:
    for _ in range(5):
        assert (
            send(client, "GET", PING, b"", signed_headers(b"", method="GET", path=PING)).status_code
            == 503
        )
