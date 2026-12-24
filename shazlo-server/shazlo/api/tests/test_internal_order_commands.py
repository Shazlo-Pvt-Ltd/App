"""The commands the vendor-admin service sends about orders: confirm, ship, cancel, deliver,
delivery details, payment collected, refund and a return's decision."""

import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import (
    ADMIN,
    ADMIN_ID,
    VENDOR_USER,
    VENDOR_USER_ID,
    as_vendor,
    assert_matches_contract,
    command,
)
from shazlo.catalog.models import VendorState
from shazlo.orders.models import Inventory, Order, OutboxEvent, Payment, Refund, Return
from shazlo.orders.payments import payment_collect
from shazlo.orders.refunds import refund_issue, refund_process
from shazlo.orders.returns import return_decide, return_request
from shazlo.orders.tests.support import customer, make_serviceable, place_order
from shazlo.orders.transitions import order_confirm, order_deliver, order_ship

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


# --- setting the scene -----------------------------------------------------------------------


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


def confirmed(**kwargs: Any) -> Order:
    order, _ = place_order(**kwargs)
    order_confirm(order.pk)
    return reload(order)


def shipped() -> Order:
    order = confirmed()
    order_ship(order.pk)
    return reload(order)


def delivered(**kwargs: Any) -> Order:
    order, _ = place_order(**kwargs)
    order_confirm(order.pk)
    order_ship(order.pk)
    order_deliver(order.pk)
    return reload(order)


def collected() -> Order:
    order = delivered()
    return payment_collect(order.pk, order.total_paise, "UPI-1")


def url(order: Order, action: str) -> str:
    return f"/internal/v1/orders/{order.pk}/{action}"


def send(
    client: Client,
    order: Order,
    action: str,
    payload: Any = None,
    *,
    actor: str | None = ADMIN,
    key: str | None = None,
) -> Any:
    return command(
        client, "POST", url(order, action), {} if payload is None else payload, actor=actor, key=key
    )


def code_of(response: Any) -> str:
    return str(response.json()["extra"]["code"])


# --- confirm ---------------------------------------------------------------------------------


def test_a_vendor_user_confirms_its_order(client: Client) -> None:
    order, _ = place_order()
    response = send(client, order, "confirm", as_vendor(order.vendor_id), actor=VENDOR_USER)
    assert response.status_code == 200, response.content
    assert response.json()["status"] == "confirmed"
    assert_matches_contract("OrderState", response.json())
    event = order.events.get(to_status="confirmed")
    assert (event.actor_type, event.actor_id) == ("vendor", VENDOR_USER_ID)


def test_an_admin_may_confirm_without_naming_a_vendor(client: Client) -> None:
    order, _ = place_order()
    response = send(client, order, "confirm")
    assert response.status_code == 200
    event = order.events.get(to_status="confirmed")
    assert (event.actor_type, event.actor_id) == ("admin", ADMIN_ID)


def test_a_vendor_user_must_say_which_vendor_it_is(client: Client) -> None:
    order, _ = place_order()
    response = send(client, order, "confirm", {}, actor=VENDOR_USER)
    assert response.status_code == 422
    assert code_of(response) == "validation_error"
    assert reload(order).status == "placed"


def test_another_vendors_user_cannot_reach_the_order(client: Client) -> None:
    order, _ = place_order()
    response = send(client, order, "confirm", as_vendor(uuid.uuid4()), actor=VENDOR_USER)
    assert response.status_code == 404
    assert code_of(response) == "not_found"
    assert reload(order).status == "placed"


def test_an_unknown_order_is_not_found(client: Client) -> None:
    response = command(client, "POST", f"/internal/v1/orders/{uuid.uuid4()}/confirm", {})
    assert (response.status_code, code_of(response)) == (404, "not_found")


def test_an_order_id_that_is_not_a_uuid_is_a_validation_error(client: Client) -> None:
    response = command(client, "POST", "/internal/v1/orders/not-a-uuid/confirm", {})
    assert (response.status_code, code_of(response)) == (422, "validation_error")


def test_confirming_twice_returns_the_order_and_changes_nothing(client: Client) -> None:
    order, _ = place_order()
    first = send(client, order, "confirm")
    again = send(client, order, "confirm")
    assert again.status_code == 200
    assert again.json() == first.json()


def test_a_cancelled_order_cannot_be_confirmed(client: Client) -> None:
    order, _ = place_order()
    send(client, order, "cancel", {"reason": "customer asked"})
    response = send(client, order, "confirm")
    assert (response.status_code, code_of(response)) == (409, "invalid_transition")


def test_an_online_order_must_be_paid_before_it_is_confirmed(client: Client) -> None:
    order, _ = place_order()
    Order.objects.filter(pk=order.pk).update(payment_method="online", payment_status="pending")
    response = send(client, order, "confirm")
    assert (response.status_code, code_of(response)) == (409, "payment_pending")


def test_a_vendor_that_is_not_approved_cannot_confirm(client: Client) -> None:
    order, _ = place_order()
    VendorState.objects.create(vendor_id=order.vendor_id, status="suspended", status_version=1)
    response = send(client, order, "confirm")
    assert (response.status_code, code_of(response)) == (403, "vendor_not_approved")
    assert reload(order).status == "placed"


@pytest.mark.parametrize(
    "actor",
    [
        None,
        "",
        "admin_user",
        "admin_user:",
        "admin_user:not-a-uuid",
        f"customer_user:{ADMIN_ID}",
        f"admin_user:{ADMIN_ID}x",
        f" admin_user:{ADMIN_ID}",
    ],
)
def test_a_command_without_a_proper_actor_does_nothing(client: Client, actor: str | None) -> None:
    order, _ = place_order()
    response = send(client, order, "confirm", actor=actor)
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert reload(order).status == "placed"


# --- ship ------------------------------------------------------------------------------------


def test_a_vendor_user_ships_a_confirmed_order_with_its_courier(client: Client) -> None:
    order = confirmed()
    response = send(
        client,
        order,
        "ship",
        as_vendor(order.vendor_id, courier_name="Delhivery", tracking_ref="DL123"),
        actor=VENDOR_USER,
    )
    assert response.status_code == 200, response.content
    body = response.json()
    assert (body["status"], body["courier"], body["tracking_ref"]) == (
        "shipped",
        "Delhivery",
        "DL123",
    )
    assert_matches_contract("OrderState", body)


def test_an_order_that_is_not_confirmed_cannot_be_shipped(client: Client) -> None:
    order, _ = place_order()
    response = send(client, order, "ship", as_vendor(order.vendor_id), actor=VENDOR_USER)
    assert (response.status_code, code_of(response)) == (409, "invalid_transition")


@pytest.mark.parametrize(
    "fields", [{"courier_name": "c" * 61}, {"tracking_ref": "t" * 81}, {"courier_name": 5}]
)
def test_a_courier_that_does_not_fit_is_refused_not_cut_short(
    client: Client, fields: dict[str, Any]
) -> None:
    order = confirmed()
    response = send(client, order, "ship", as_vendor(order.vendor_id, **fields), actor=VENDOR_USER)
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert reload(order).status == "confirmed"


def test_another_vendors_user_cannot_ship_the_order(client: Client) -> None:
    order = confirmed()
    response = send(client, order, "ship", as_vendor(uuid.uuid4()), actor=VENDOR_USER)
    assert (response.status_code, code_of(response)) == (404, "not_found")


# --- cancel ----------------------------------------------------------------------------------


def test_a_vendor_user_cancels_and_the_stock_goes_back(client: Client) -> None:
    order, variant_id = place_order(quantity=2)
    assert Inventory.objects.get(pk=variant_id).reserved == 2
    response = send(
        client,
        order,
        "cancel",
        as_vendor(order.vendor_id, reason="out of fabric"),
        actor=VENDOR_USER,
    )
    assert response.status_code == 200, response.content
    assert response.json()["status"] == "cancelled"
    assert Inventory.objects.get(pk=variant_id).reserved == 0
    assert order.events.get(to_status="cancelled").reason == "out of fabric"


def test_an_admin_may_cancel_without_naming_a_vendor(client: Client) -> None:
    order, _ = place_order()
    response = send(client, order, "cancel", {"reason": "address not serviceable"})
    assert response.status_code == 200
    assert order.events.get(to_status="cancelled").actor_id == ADMIN_ID


@pytest.mark.parametrize("reason", [None, "", "   ", "x" * 201])
def test_a_cancellation_needs_a_reason_of_a_sensible_length(
    client: Client, reason: str | None
) -> None:
    order, _ = place_order()
    payload = {} if reason is None else {"reason": reason}
    response = send(client, order, "cancel", payload)
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert reload(order).status == "placed"


def test_another_vendors_user_cannot_cancel_the_order(client: Client) -> None:
    order, variant_id = place_order(quantity=2)
    response = send(
        client,
        order,
        "cancel",
        as_vendor(uuid.uuid4(), reason="not mine to cancel"),
        actor=VENDOR_USER,
    )
    assert (response.status_code, code_of(response)) == (404, "not_found")
    assert reload(order).status == "placed"
    assert Inventory.objects.get(pk=variant_id).reserved == 2  # the stock is still held


def test_a_shipped_order_cannot_be_cancelled(client: Client) -> None:
    order = shipped()
    response = send(client, order, "cancel", {"reason": "changed my mind"})
    assert (response.status_code, code_of(response)) == (409, "invalid_transition")


# --- deliver ---------------------------------------------------------------------------------


def test_an_admin_marks_a_shipped_order_delivered_with_a_note(client: Client) -> None:
    order = shipped()
    response = send(client, order, "deliver", {"note": "left with the guard"})
    assert response.status_code == 200, response.content
    assert response.json()["status"] == "delivered"
    assert order.events.get(to_status="delivered").reason == "left with the guard"


def test_a_vendor_user_cannot_mark_an_order_delivered(client: Client) -> None:
    order = shipped()
    response = send(client, order, "deliver", {}, actor=VENDOR_USER)
    assert (response.status_code, code_of(response)) == (403, "forbidden")
    assert reload(order).status == "shipped"


def test_an_order_that_has_not_shipped_cannot_be_delivered(client: Client) -> None:
    order = confirmed()
    response = send(client, order, "deliver", {})
    assert (response.status_code, code_of(response)) == (409, "invalid_transition")


def test_delivering_twice_returns_the_order(client: Client) -> None:
    order = shipped()
    first = send(client, order, "deliver", {})
    again = send(client, order, "deliver", {})
    assert (again.status_code, again.json()) == (200, first.json())


# --- delivery details --------------------------------------------------------------------------


def test_an_admin_records_the_courier_of_a_confirmed_order(client: Client) -> None:
    order = confirmed()
    response = send(client, order, "delivery", {"courier_name": "Blue Dart", "tracking_ref": "B9"})
    assert response.status_code == 200, response.content
    body = response.json()
    assert (body["courier"], body["tracking_ref"], body["status"]) == (
        "Blue Dart",
        "B9",
        "confirmed",
    )


def test_a_vendor_user_cannot_record_delivery_details(client: Client) -> None:
    order = confirmed()
    response = send(client, order, "delivery", {"courier_name": "X"}, actor=VENDOR_USER)
    assert (response.status_code, code_of(response)) == (403, "forbidden")


def test_delivery_details_are_refused_for_an_order_not_yet_confirmed(client: Client) -> None:
    order, _ = place_order()
    response = send(client, order, "delivery", {"courier_name": "X"})
    assert (response.status_code, code_of(response)) == (409, "invalid_transition")


def test_delivery_details_too_long_are_refused(client: Client) -> None:
    order = confirmed()
    response = send(client, order, "delivery", {"courier_name": "c" * 61})
    assert (response.status_code, code_of(response)) == (422, "validation_error")


# --- payment collected -------------------------------------------------------------------------


def test_an_admin_records_cash_collected_on_delivery(client: Client) -> None:
    order = delivered()
    response = send(
        client,
        order,
        "payment-collected",
        {"amount_paise": order.total_paise, "reference": "CASH-7"},
        key="k-1",
    )
    assert response.status_code == 200, response.content
    assert response.json()["payment_status"] == "paid"
    assert_matches_contract("OrderState", response.json())
    assert Payment.objects.get(order=order).status == "paid"
    assert OutboxEvent.objects.filter(aggregate_id=order.pk, type="payment.captured").exists()


def test_the_amount_must_be_exactly_the_order_total(client: Client) -> None:
    order = delivered()
    response = send(
        client, order, "payment-collected", {"amount_paise": order.total_paise - 1}, key="k-1"
    )
    assert (response.status_code, code_of(response)) == (409, "amount_mismatch")
    assert reload(order).payment_status == "pending"


def test_nothing_is_collected_before_delivery(client: Client) -> None:
    order = shipped()
    response = send(
        client, order, "payment-collected", {"amount_paise": order.total_paise}, key="k-1"
    )
    assert (response.status_code, code_of(response)) == (409, "not_delivered")


def test_an_online_payment_is_not_recorded_by_hand(client: Client) -> None:
    order = delivered()
    Order.objects.filter(pk=order.pk).update(payment_method="online")
    response = send(
        client, order, "payment-collected", {"amount_paise": order.total_paise}, key="k-1"
    )
    assert (response.status_code, code_of(response)) == (409, "online_payment")


def test_a_vendor_user_cannot_record_a_payment(client: Client) -> None:
    order = delivered()
    response = send(
        client,
        order,
        "payment-collected",
        {"amount_paise": order.total_paise},
        actor=VENDOR_USER,
        key="k-1",
    )
    assert (response.status_code, code_of(response)) == (403, "forbidden")


@pytest.mark.parametrize("amount", [0, -5, "1000", 1000.0, 1000.5, None, True])
def test_the_amount_must_be_a_whole_positive_number_of_paise(client: Client, amount: Any) -> None:
    order = delivered()
    response = send(client, order, "payment-collected", {"amount_paise": amount}, key="k-1")
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert reload(order).payment_status == "pending"


# --- refund ----------------------------------------------------------------------------------


def test_a_cash_refund_is_handed_back_and_recorded_in_one_call(client: Client) -> None:
    order = collected()
    response = send(
        client, order, "refund", {"amount_paise": 10000, "reason": "damaged"}, key="r-1"
    )
    assert response.status_code == 202, response.content
    body = response.json()
    assert (body["status"], body["amount_paise"], body["order_id"]) == (
        "processed",
        10000,
        str(order.pk),
    )
    assert_matches_contract("RefundState", body)
    refund = Refund.objects.get(pk=body["refund_id"])
    assert refund.reference == f"admin_user:{ADMIN_ID}"  # who handed the money back
    assert OutboxEvent.objects.filter(aggregate_id=order.pk, type="payment.refunded").exists()


def test_refunding_everything_marks_the_order_refunded(client: Client) -> None:
    order = collected()
    send(client, order, "refund", {"amount_paise": order.total_paise, "reason": "all"}, key="r-1")
    assert reload(order).payment_status == "refunded"


def test_an_online_refund_is_left_for_the_payment_provider(client: Client) -> None:
    order = collected()
    Payment.objects.filter(order=order).update(provider="razorpay")
    response = send(client, order, "refund", {"amount_paise": 5000, "reason": "damaged"}, key="r-1")
    assert response.status_code == 202, response.content
    assert response.json()["status"] == "pending"  # the provider finishes it
    assert Refund.objects.get().status == "pending"


def test_more_than_was_paid_cannot_be_refunded(client: Client) -> None:
    order = collected()
    response = send(
        client, order, "refund", {"amount_paise": order.total_paise + 1, "reason": "x"}, key="r-1"
    )
    assert (response.status_code, code_of(response)) == (409, "refund_too_large")
    assert not Refund.objects.exists()


def test_nothing_can_be_refunded_on_an_unpaid_order(client: Client) -> None:
    order = delivered()
    response = send(client, order, "refund", {"amount_paise": 100, "reason": "x"}, key="r-1")
    assert (response.status_code, code_of(response)) == (409, "nothing_to_refund")


def test_a_vendor_user_cannot_refund(client: Client) -> None:
    order = collected()
    response = send(
        client, order, "refund", {"amount_paise": 100, "reason": "x"}, actor=VENDOR_USER, key="r-1"
    )
    assert (response.status_code, code_of(response)) == (403, "forbidden")
    assert not Refund.objects.exists()


@pytest.mark.parametrize(
    "payload",
    [
        {"amount_paise": 0, "reason": "x"},
        {"amount_paise": 100.5, "reason": "x"},
        {"amount_paise": "100", "reason": "x"},
        {"amount_paise": 100, "reason": ""},
        {"amount_paise": 100, "reason": "r" * 301},
        {"reason": "x"},
        {"amount_paise": 100},
    ],
)
def test_a_refund_needs_a_positive_whole_amount_and_a_reason(
    client: Client, payload: dict[str, Any]
) -> None:
    order = collected()
    response = send(client, order, "refund", payload, key="r-1")
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert not Refund.objects.exists()


# --- a return's decision ---------------------------------------------------------------------


def return_requested() -> tuple[Order, Return]:
    user = customer()
    order, _ = place_order(user, quantity=2, returnable=True, return_window_days=7)
    order_confirm(order.pk)
    order_ship(order.pk)
    order_deliver(order.pk)
    order = reload(order)
    return_request(user, order.pk, [item.pk for item in order.items.all()], "too small")
    return order, Return.objects.get(order=order)


def decide(client: Client, ret: Return, payload: Any, *, actor: str = VENDOR_USER) -> Any:
    return command(client, "POST", f"/internal/v1/returns/{ret.pk}/decision", payload, actor=actor)


def test_a_vendor_user_approves_a_return_and_the_stock_comes_back(client: Client) -> None:
    order, ret = return_requested()
    variant_id = order.items.get().variant_id
    before = Inventory.objects.get(pk=variant_id).on_hand
    response = decide(client, ret, as_vendor(order.vendor_id, decision="approve"))
    assert response.status_code == 200, response.content
    assert response.json()["status"] == "returned"
    assert Inventory.objects.get(pk=variant_id).on_hand == before + 2
    event = order.events.get(to_status="returned")
    assert (event.actor_type, event.actor_id) == ("vendor", VENDOR_USER_ID)


def test_declining_a_return_puts_the_order_back_to_delivered(client: Client) -> None:
    order, ret = return_requested()
    response = decide(
        client, ret, as_vendor(order.vendor_id, decision="decline", reason="worn and washed")
    )
    assert response.status_code == 200, response.content
    assert response.json()["status"] == "delivered"


def test_declining_needs_a_reason(client: Client) -> None:
    order, ret = return_requested()
    response = decide(client, ret, as_vendor(order.vendor_id, decision="decline"))
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert reload(order).status == "return_requested"


def test_a_decision_cannot_be_changed(client: Client) -> None:
    order, ret = return_requested()
    decide(client, ret, as_vendor(order.vendor_id, decision="approve"))
    response = decide(client, ret, as_vendor(order.vendor_id, decision="decline", reason="no"))
    assert (response.status_code, code_of(response)) == (409, "already_decided")


def test_the_same_decision_again_is_fine(client: Client) -> None:
    order, ret = return_requested()
    first = decide(client, ret, as_vendor(order.vendor_id, decision="approve"))
    again = decide(client, ret, as_vendor(order.vendor_id, decision="approve"))
    assert (again.status_code, again.json()) == (200, first.json())


def test_another_vendors_user_cannot_decide_the_return(client: Client) -> None:
    _, ret = return_requested()
    response = decide(client, ret, as_vendor(uuid.uuid4(), decision="approve"))
    assert (response.status_code, code_of(response)) == (404, "not_found")


def test_an_admin_may_decide_without_naming_a_vendor(client: Client) -> None:
    _, ret = return_requested()
    response = decide(client, ret, {"decision": "approve"}, actor=ADMIN)
    assert response.status_code == 200, response.content


def test_a_decision_other_than_approve_or_decline_is_refused(client: Client) -> None:
    order, ret = return_requested()
    response = decide(client, ret, as_vendor(order.vendor_id, decision="maybe"))
    assert (response.status_code, code_of(response)) == (422, "validation_error")


def test_an_unknown_return_is_not_found(client: Client) -> None:
    response = command(
        client,
        "POST",
        f"/internal/v1/returns/{uuid.uuid4()}/decision",
        {"decision": "approve"},
        actor=ADMIN,
    )
    assert (response.status_code, code_of(response)) == (404, "not_found")


# --- closing a return that leaves nothing to refund --------------------------------------------


def returned(*, collect: bool = False, refund_first: bool = False) -> Order:
    order, ret = return_requested()
    if collect or refund_first:
        payment_collect(order.pk, order.total_paise)
    if refund_first:
        refund_process(refund_issue(order.pk, order.total_paise, "goodwill").pk)
    return_decide(ret.pk, approve=True)
    return reload(order)


@pytest.mark.parametrize("refund_first", [False, True], ids=["cash never collected", "paid back"])
def test_an_admin_closes_a_return_with_nothing_to_refund(
    client: Client, refund_first: bool
) -> None:
    order = returned(refund_first=refund_first)
    refused = send(client, order, "refund", {"amount_paise": 100, "reason": "x"}, key="k")
    assert (refused.status_code, code_of(refused)) == (409, "nothing_to_refund")

    response = send(client, order, "close-return", {"note": "the courier never took cash"})

    assert response.status_code == 200, response.content
    assert_matches_contract("OrderState", response.json())
    assert response.json()["status"] == "refunded"
    assert response.json()["version"] == order.version + 1
    assert response.json()["payment_status"] == order.payment_status  # no money has moved
    event = order.events.get(to_status="refunded")
    assert (event.actor_type, event.actor_id) == ("admin", ADMIN_ID)
    assert event.reason == "the courier never took cash"
    sent = OutboxEvent.objects.filter(aggregate_id=order.pk, type="order.status_changed")
    assert sent.latest("version").payload["to_status"] == "refunded"


def test_closing_a_return_twice_changes_nothing(client: Client) -> None:
    order = returned()
    first = send(client, order, "close-return")
    again = send(client, order, "close-return", {"note": "again"})
    assert first.status_code == again.status_code == 200
    assert again.json() == first.json()
    assert order.events.filter(to_status="refunded").count() == 1


def test_a_customer_is_not_told_that_money_was_sent_when_none_was(
    client: Client, monkeypatch: pytest.MonkeyPatch, django_capture_on_commit_callbacks: Any
) -> None:
    told: list[Any] = []
    monkeypatch.setattr("shazlo.orders.notifications._queue", lambda _, kind: told.append(kind))
    order = returned()
    with django_capture_on_commit_callbacks(execute=True):
        assert send(client, order, "close-return").status_code == 200
    assert told == []


def test_a_return_is_not_closed_while_the_customer_is_owed_money(client: Client) -> None:
    order = returned(collect=True)
    response = send(client, order, "close-return")
    assert (response.status_code, code_of(response)) == (409, "refund_due")
    # A small refund is not the price of the goods.
    refund_process(refund_issue(order.pk, 100, "goodwill").pk)
    assert code_of(send(client, order, "close-return")) == "refund_due"
    assert reload(order).status == "returned"


def test_only_an_admin_closes_a_return(client: Client) -> None:
    order = returned()
    body = as_vendor(order.vendor_id)
    response = send(client, order, "close-return", body, actor=VENDOR_USER)
    assert (response.status_code, code_of(response)) == (403, "forbidden")
    assert reload(order).status == "returned"


def test_an_order_that_was_not_returned_is_not_closed(client: Client) -> None:
    for order in (confirmed(), delivered(), reload(return_requested()[0])):
        response = send(client, order, "close-return")
        assert (response.status_code, code_of(response)) == (409, "invalid_transition")
        assert reload(order).status == order.status
    unknown = command(client, "POST", f"/internal/v1/orders/{uuid.uuid4()}/close-return", {})
    assert (unknown.status_code, code_of(unknown)) == (404, "not_found")


def test_a_note_too_long_does_not_close_the_return(client: Client) -> None:
    order = returned()
    response = send(client, order, "close-return", {"note": "x" * 201})
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert reload(order).status == "returned"
