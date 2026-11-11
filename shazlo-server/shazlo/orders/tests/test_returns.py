"""Returns: asking, the vendor deciding, and the stock coming back."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.inventory import stock_lock
from shazlo.orders.models import Inventory, Order, OrderStatusEvent, Return, ReturnItem
from shazlo.orders.returns import return_decide, return_request
from shazlo.orders.states import Actor
from shazlo.orders.tests.support import customer, make_serviceable, place_order
from shazlo.orders.transitions import order_confirm, order_deliver, order_ship
from shazlo.users.models import User

pytestmark = pytest.mark.django_db

DELIVERED_AT = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def delivered(
    user: User | None = None, *, returnable: bool = True, days: int = 7, quantity: int = 2
) -> tuple[Order, uuid.UUID]:
    """An order that has been delivered (at a known moment) of a product with this return policy."""
    order, variant_id = place_order(
        user, quantity=quantity, returnable=returnable, return_window_days=days
    )
    order_confirm(order.pk)
    order_ship(order.pk)
    order_deliver(order.pk)
    Order.objects.filter(pk=order.pk).update(delivered_at=DELIVERED_AT)
    return Order.objects.get(pk=order.pk), variant_id


def code(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def item_ids(order: Order) -> list[uuid.UUID]:
    return [i.pk for i in order.items.all()]


def on_hand(variant_id: uuid.UUID) -> int:
    return Inventory.objects.get(pk=variant_id).on_hand


# --- asking ---------------------------------------------------------------------------------


def test_a_customer_asks_to_return_a_delivered_item_inside_its_window() -> None:
    user = customer()
    order, _ = delivered(user)

    result = return_request(
        user, order.pk, item_ids(order), "too small", now=DELIVERED_AT + timedelta(days=3)
    )

    assert result.status == "return_requested"
    request = Return.objects.get()
    assert (request.status, request.reason, request.requested_by) == (
        "requested",
        "too small",
        user,
    )
    (line,) = ReturnItem.objects.all()
    assert (line.order_item_id, line.quantity) == (item_ids(order)[0], 2)  # the whole line
    last = OrderStatusEvent.objects.filter(order=order).last()
    assert last is not None
    assert (last.from_status, last.to_status, last.actor_type) == (
        "delivered",
        "return_requested",
        "customer",
    )


def test_the_last_second_of_the_window_still_counts_and_the_next_does_not() -> None:
    user = customer()
    order, _ = delivered(user, days=7)
    last = DELIVERED_AT + timedelta(days=7)
    with pytest.raises(ApplicationError) as caught:
        return_request(user, order.pk, item_ids(order), "late", now=last + timedelta(seconds=1))
    assert code(caught) == "return_not_allowed"
    assert caught.value.extra["items"] == {str(item_ids(order)[0]): "window_closed"}
    assert not Return.objects.exists()
    assert return_request(user, order.pk, item_ids(order), "on time", now=last).status == (
        "return_requested"
    )


def test_an_item_whose_product_does_not_allow_returns_is_refused() -> None:
    user = customer()
    order, _ = delivered(user, returnable=False, days=0)
    with pytest.raises(ApplicationError) as caught:
        return_request(user, order.pk, item_ids(order), "no", now=DELIVERED_AT)
    assert caught.value.extra["items"] == {str(item_ids(order)[0]): "not_returnable"}
    assert Order.objects.get(pk=order.pk).status == "delivered"


def test_the_window_the_item_had_when_it_was_bought_is_the_one_that_counts() -> None:
    from shazlo.catalog.models import CatalogItem

    user = customer()
    order, _ = delivered(user, days=7)
    CatalogItem.objects.update(returnable=False, return_window_days=0)  # the vendor changes policy
    assert return_request(user, order.pk, item_ids(order), "ok", now=DELIVERED_AT).status == (
        "return_requested"
    )


@pytest.mark.parametrize("stage", ["placed", "confirmed", "shipped"])
def test_an_order_that_is_not_delivered_cannot_be_returned(stage: str) -> None:
    user = customer()
    order, _ = place_order(user, returnable=True, return_window_days=7)
    if stage in ("confirmed", "shipped"):
        order_confirm(order.pk)
    if stage == "shipped":
        order_ship(order.pk)
    with pytest.raises(ApplicationError) as caught:
        return_request(user, order.pk, item_ids(order), "x")
    assert code(caught) == "invalid_transition"


def test_you_must_choose_items_and_give_a_reason() -> None:
    user = customer()
    order, _ = delivered(user)
    with pytest.raises(ApplicationError) as none:
        return_request(user, order.pk, [], "reason")
    assert code(none) == "validation_error"
    for bad in ("", "   ", "x" * 301):
        with pytest.raises(ApplicationError) as caught:
            return_request(user, order.pk, item_ids(order), bad)
        assert code(caught) == "validation_error"


def test_an_item_from_another_order_or_someone_elses_order_is_not_found() -> None:
    user = customer()
    mine, _ = delivered(user)
    other, _ = delivered(customer())
    with pytest.raises(ApplicationError) as foreign_item:
        return_request(user, mine.pk, item_ids(other), "x", now=DELIVERED_AT)
    assert code(foreign_item) == "not_found"
    with pytest.raises(ApplicationError) as foreign_order:
        return_request(user, other.pk, item_ids(other), "x", now=DELIVERED_AT)
    assert code(foreign_order) == "not_found"
    assert not Return.objects.exists()


def test_someone_elses_order_is_not_found_whatever_state_it_is_in() -> None:
    """If it answered anything else for an order that is not delivered, it would reveal that
    the order exists."""
    placed, _ = place_order(customer(), returnable=True, return_window_days=7)
    with pytest.raises(ApplicationError) as caught:
        return_request(customer(), placed.pk, item_ids(placed), "x")
    assert code(caught) == "not_found"


def test_while_a_return_is_open_a_second_request_is_refused() -> None:
    user = customer()
    order, _ = delivered(user)
    return_request(user, order.pk, item_ids(order), "first", now=DELIVERED_AT)
    with pytest.raises(ApplicationError) as caught:
        return_request(user, order.pk, item_ids(order), "second", now=DELIVERED_AT)
    assert code(caught) == "invalid_transition"
    assert Return.objects.count() == 1


# --- deciding ---------------------------------------------------------------------------------


def requested(user: User | None = None) -> tuple[Return, Order, uuid.UUID]:
    user = user or customer()
    order, variant_id = delivered(user, quantity=2)
    return_request(user, order.pk, item_ids(order), "wrong size", now=DELIVERED_AT)
    return Return.objects.get(order=order), order, variant_id


def test_approving_a_return_puts_the_units_back_on_the_shelf() -> None:
    request, order, variant_id = requested()
    assert on_hand(variant_id) == 8  # 10 minus the 2 that shipped

    result = return_decide(request.pk, approve=True, now=DELIVERED_AT + timedelta(days=2))

    assert result.status == "returned"
    request.refresh_from_db()
    assert request.status == "approved"
    assert request.resolved_at == DELIVERED_AT + timedelta(days=2)
    assert on_hand(variant_id) == 10
    last = OrderStatusEvent.objects.filter(order=order).last()
    assert last is not None
    assert (last.from_status, last.to_status) == ("return_requested", "returned")


def test_declining_sends_the_order_back_to_delivered_and_needs_a_reason() -> None:
    request, order, variant_id = requested()
    with pytest.raises(ApplicationError) as caught:
        return_decide(request.pk, approve=False)
    assert code(caught) == "validation_error"

    result = return_decide(request.pk, approve=False, decline_reason="worn and washed")

    assert result.status == "delivered"
    request.refresh_from_db()
    assert (request.status, request.decline_reason) == ("declined", "worn and washed")
    assert on_hand(variant_id) == 8  # nothing came back
    assert result.delivered_at == DELIVERED_AT  # the delivery time is not reset


def test_after_a_decline_the_customer_may_ask_again() -> None:
    user = customer()
    request, order, _ = requested(user)
    return_decide(request.pk, approve=False, decline_reason="no")
    return_request(user, order.pk, item_ids(order), "again", now=DELIVERED_AT)
    assert Return.objects.filter(order=order).count() == 2


def test_the_same_decision_twice_changes_nothing() -> None:
    request, order, variant_id = requested()
    return_decide(request.pk, approve=True)
    version = Order.objects.get(pk=order.pk).version
    return_decide(request.pk, approve=True)
    assert Order.objects.get(pk=order.pk).version == version
    assert on_hand(variant_id) == 10  # restocked once, not twice


def test_a_decision_cannot_be_changed() -> None:
    request, _, _ = requested()
    return_decide(request.pk, approve=True)
    with pytest.raises(ApplicationError) as caught:
        return_decide(request.pk, approve=False, decline_reason="changed my mind")
    assert code(caught) == "already_decided"


def test_only_the_vendor_who_sold_it_may_decide() -> None:
    request, order, _ = requested()
    with pytest.raises(ApplicationError) as caught:
        return_decide(request.pk, approve=True, vendor_id=uuid.uuid4())
    assert code(caught) == "not_found"
    request.refresh_from_db()
    assert request.status == "requested"
    assert return_decide(request.pk, approve=True, vendor_id=order.vendor_id).status == "returned"


def test_an_unknown_return_is_not_found() -> None:
    with pytest.raises(ApplicationError) as caught:
        return_decide(uuid.uuid4(), approve=True)
    assert code(caught) == "not_found"


def test_the_customer_cannot_decide_their_own_return() -> None:
    request, _, _ = requested()
    with pytest.raises(ApplicationError) as caught:
        return_decide(request.pk, approve=True, actor=Actor.CUSTOMER)
    assert code(caught) == "invalid_transition"
    request.refresh_from_db()
    assert request.status == "requested"  # the failed move rolled the decision back


def test_a_failed_restock_rolls_the_whole_approval_back(monkeypatch: pytest.MonkeyPatch) -> None:
    request, order, variant_id = requested()

    def boom(*args: object, **kwargs: object) -> None:
        raise RuntimeError("restock fails")

    monkeypatch.setattr("shazlo.orders.returns.stock_restock", boom)
    with pytest.raises(RuntimeError):
        return_decide(request.pk, approve=True)

    request.refresh_from_db()
    assert request.status == "requested"
    assert Order.objects.get(pk=order.pk).status == "return_requested"
    assert on_hand(variant_id) == 8
    assert stock_lock([variant_id])  # and the row is not left locked
