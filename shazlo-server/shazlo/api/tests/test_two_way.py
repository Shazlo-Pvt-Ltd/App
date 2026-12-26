"""Core and a stand-in for the vendor-admin service (contracts/stub/) talk to each other over real
HTTP, both ways, for the whole life of an order. Nothing is faked in between: Core's server, its
publisher and its client are the real ones, and the other side knows only the contract."""

import uuid
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from django.utils import timezone

from shazlo.api.tests.internal_support import PUBLISHING_KEY_ID, PUBLISHING_SECRET, SECRET
from shazlo.api.tests.vendor_stub import load
from shazlo.orders.erasure import deleted_customers_erase
from shazlo.orders.models import Inventory, Order, OutboxEvent
from shazlo.orders.publisher import publish_due
from shazlo.orders.returns import return_request
from shazlo.orders.tests.support import customer, make_serviceable, place_order
from shazlo.users.services import user_anonymise

pytestmark = pytest.mark.django_db(transaction=True)

stub_module = load("vendor_admin")
OUTBOUND = "outbound-secret-0123456789-0123456789"


@pytest.fixture
def vendor(live_server: Any, internal_secret: None, settings: Any) -> Iterator[Any]:
    """The running stub, able to call Core, with Core set up to send to it."""
    with stub_module.running(OUTBOUND) as running:
        running.core = stub_module.Core(
            live_server.url,
            secret=SECRET,
            publishing_key_id=PUBLISHING_KEY_ID,
            publishing_secret=PUBLISHING_SECRET,
        )
        settings.OUTBOX_PUBLISHING_ENABLED = True
        settings.VENDOR_ADMIN_BASE_URL = running.url
        settings.INTERNAL_HMAC_SECRET_OUTBOUND = OUTBOUND
        make_serviceable()
        yield running


def put_on_sale(vendor: Any, stock: int = 5) -> tuple[str, uuid.UUID]:
    """What the portal does for a new brand and its first product. Returns the vendor and the
    first variant."""
    product = vendor.core.publish_example("product.published")["payload"]
    vendor_id = product["vendor_id"]
    vendor.core.publish_example("brand_profile.published")
    vendor.core.publish_example("vendor.commission_changed")
    variant_id = product["variants"][0]["variant_id"]
    counted = vendor.core.command(
        "PUT",
        f"/internal/v1/inventory/{variant_id}",
        {"on_hand": stock, "expected_version": 0, "vendor_id": vendor_id},
        actor=stub_module.vendor_user(),
    )
    assert counted.status_code == 200, counted.text
    return vendor_id, uuid.UUID(variant_id)


def statuses(vendor: Any) -> list[str]:
    return [
        event["payload"].get("to_status") or event["type"]
        for event in vendor.events
        if event["type"].startswith("order.")
    ]


def test_an_order_from_the_portals_product_to_a_refund(vendor: Any) -> None:
    vendor_id, variant_id = put_on_sale(vendor)
    order, _ = place_order(variant_id=variant_id, quantity=2)
    assert publish_due() == 1
    [placed] = vendor.events
    assert placed["payload"]["vendor_id"] == vendor_id
    assert placed["payload"]["items"][0]["variant_id"] == str(variant_id)

    # The vendor works from what the event says, not from what Core's database says.
    path = f"/internal/v1/orders/{placed['payload']['order_id']}"
    as_vendor = {"actor": stub_module.vendor_user()}
    mine = {"vendor_id": vendor_id}
    total = placed["payload"]["total_paise"]
    core = vendor.core
    assert core.command("POST", f"{path}/confirm", mine, **as_vendor).status_code == 200
    ship = mine | {"courier_name": "Delhivery", "tracking_ref": "DL1"}
    assert core.command("POST", f"{path}/ship", ship, **as_vendor).status_code == 200
    assert core.command("POST", f"{path}/deliver", {}, **as_vendor).status_code == 403
    assert core.command("POST", f"{path}/deliver", {}).status_code == 200
    collected = core.command(
        "POST", f"{path}/payment-collected", {"amount_paise": total}, key="collect-1"
    )
    assert collected.status_code == 200, collected.text
    refund = {"amount_paise": 100, "reason": "goodwill"}
    first = core.command("POST", f"{path}/refund", refund, key="refund-1")
    again = core.command("POST", f"{path}/refund", refund, key="refund-1")
    assert first.status_code == again.status_code == 202
    assert first.json() == again.json()

    publish_due()
    assert statuses(vendor) == ["order.placed", "confirmed", "shipped", "delivered"]
    kinds = [event["type"] for event in vendor.events]
    assert kinds.count("payment.captured") == kinds.count("payment.refunded") == 1
    order.refresh_from_db()
    assert (order.status, vendor.versions[str(order.pk)]) == ("delivered", order.version)
    stock = Inventory.objects.get(variant_id=variant_id)
    assert (stock.on_hand, stock.reserved) == (3, 0)
    assert vendor.refused == []


def test_a_return_of_an_order_nobody_paid_for_is_closed(vendor: Any) -> None:
    user = customer()
    order, _ = place_order(user, returnable=True, return_window_days=7)
    path = f"/internal/v1/orders/{order.pk}"
    for step in ("confirm", "ship", "deliver"):
        assert vendor.core.command("POST", f"{path}/{step}", {}).status_code == 200
    asked = return_request(user, order.pk, [order.items.get().pk], "too small")
    decision = f"/internal/v1/returns/{asked.returns.get().pk}/decision"
    assert vendor.core.command("POST", decision, {"decision": "approve"}).status_code == 200
    for _ in range(2):  # sent twice, as after an answer that was lost
        closed = vendor.core.command("POST", f"{path}/close-return", {"note": "no cash taken"})
        assert (closed.status_code, closed.json()["status"]) == (200, "refunded")
    publish_due()
    assert statuses(vendor)[-3:] == ["return_requested", "returned", "refunded"]
    assert vendor.refused == []


def test_after_an_outage_everything_arrives_once_and_in_order(vendor: Any) -> None:
    order, _ = place_order()
    vendor.answer_with = 503
    assert publish_due() == 0
    vendor.answer_with = None
    path = f"/internal/v1/orders/{order.pk}/confirm"
    assert vendor.core.command("POST", path, {}).status_code == 200
    assert publish_due() == 0  # the first event is waiting for its next try, so its order waits
    assert publish_due(now=timezone.now() + timedelta(minutes=2)) == 2
    assert statuses(vendor) == ["order.placed", "confirmed"]


def test_an_answer_that_is_lost_does_not_make_two_of_an_event(vendor: Any) -> None:
    place_order()
    vendor.drop_answers = True
    assert publish_due() == 0
    vendor.drop_answers = False
    assert publish_due(now=timezone.now() + timedelta(minutes=2)) == 1
    assert len(vendor.events) == 1
    assert OutboxEvent.objects.get().published_at is not None


def test_with_the_wrong_secret_nothing_is_lost(vendor: Any, settings: Any) -> None:
    place_order()
    settings.INTERNAL_HMAC_SECRET_OUTBOUND = "a-new-secret-0123456789-0123456789-0123"
    assert publish_due() == 0
    assert vendor.events == []
    settings.INTERNAL_HMAC_SECRET_OUTBOUND = OUTBOUND
    assert publish_due(now=timezone.now() + timedelta(minutes=2)) == 1


def test_the_nightly_comparison_finds_a_lost_order_and_gets_it_sent_again(vendor: Any) -> None:
    orders = [place_order()[0] for _ in range(3)]
    publish_due()
    lost = str(orders[1].pk)
    vendor.forget(lost)
    behind = vendor.core.orders_behind(vendor.versions)
    assert behind == [lost]
    resent = vendor.core.command(
        "POST", "/internal/v1/resend", {"kind": "order", "ids": behind}, key="night-1"
    )
    assert (resent.status_code, resent.json()) == (202, {"queued": 1})
    publish_due()
    assert vendor.core.orders_behind(vendor.versions) == []


def test_a_cancelled_order_puts_its_stock_back_and_tells_the_vendor(vendor: Any) -> None:
    vendor_id, variant_id = put_on_sale(vendor)
    order, _ = place_order(variant_id=variant_id, quantity=2)
    body = {"vendor_id": vendor_id, "reason": "damaged"}
    path = f"/internal/v1/orders/{order.pk}/cancel"
    answer = vendor.core.command("POST", path, body, actor=stub_module.vendor_user())
    assert answer.status_code == 200, answer.text
    publish_due()
    assert statuses(vendor) == ["order.placed", "cancelled"]
    assert Inventory.objects.get(variant_id=variant_id).reserved == 0


def test_a_customer_who_leaves_is_forgotten_on_both_sides(vendor: Any) -> None:
    user = customer()
    order, _ = place_order(user)
    publish_due()
    user_anonymise(user)
    deleted_customers_erase()
    publish_due()
    assert vendor.events[-1]["type"] == "customer.deleted"
    assert vendor.events[-1]["payload"]["customer_id"] == str(user.pk)
    assert Order.objects.get(pk=order.pk).customer_name == ""


def test_the_portal_cannot_touch_another_vendors_order(vendor: Any) -> None:
    order, _ = place_order()
    path = f"/internal/v1/orders/{order.pk}/confirm"
    body = {"vendor_id": str(uuid.uuid4())}
    answer = vendor.core.command("POST", path, body, actor=stub_module.vendor_user())
    assert (answer.status_code, answer.json()["extra"]["code"]) == (404, "not_found")


def test_every_answer_core_gave_matches_the_contract(vendor: Any) -> None:
    """`Core` in the stub checks each answer it reads against internal-api.openapi.json."""
    put_on_sale(vendor)
    assert vendor.core.command("GET", "/internal/v1/ping").json() == {"service": "core"}
    assert vendor.core.checked >= 5
