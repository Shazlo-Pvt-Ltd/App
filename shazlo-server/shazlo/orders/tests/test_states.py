"""The order state machine: pure rules, no database."""

import itertools
from datetime import UTC, datetime, timedelta

import pytest

from shazlo.orders.states import (
    TERMINAL,
    Actor,
    InvalidTransition,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    can_confirm,
    can_transition,
    check_transition,
    needs_refund_on_cancel,
    next_statuses,
    return_window_open,
)

S, W = OrderStatus, Actor

# The table, written out a second time on purpose: (from, to, who may do it). A change to the
# rules in states.py must be made here too, which is what makes it a review point.
ALLOWED = {
    (S.PLACED, S.CONFIRMED, frozenset({W.VENDOR, W.ADMIN})),
    (S.PLACED, S.CANCELLED, frozenset({W.CUSTOMER, W.VENDOR, W.ADMIN, W.SYSTEM})),
    (S.CONFIRMED, S.SHIPPED, frozenset({W.VENDOR, W.ADMIN})),
    (S.CONFIRMED, S.CANCELLED, frozenset({W.CUSTOMER, W.VENDOR, W.ADMIN})),
    (S.SHIPPED, S.DELIVERED, frozenset({W.ADMIN})),
    (S.DELIVERED, S.RETURN_REQUESTED, frozenset({W.CUSTOMER})),
    (S.RETURN_REQUESTED, S.RETURNED, frozenset({W.VENDOR, W.ADMIN})),
    (S.RETURN_REQUESTED, S.DELIVERED, frozenset({W.VENDOR, W.ADMIN})),
    (S.RETURNED, S.REFUNDED, frozenset({W.ADMIN, W.SYSTEM})),
}


def test_every_one_of_the_256_combinations_matches_the_written_out_table() -> None:
    expected = {(src, dst, who) for src, dst, actors in ALLOWED for who in actors}
    for src, dst, who in itertools.product(S, S, W):
        assert can_transition(src, dst, who) == ((src, dst, who) in expected), (src, dst, who)


def test_where_an_order_can_go_next() -> None:
    assert next_statuses(S.PLACED) == {S.CONFIRMED, S.CANCELLED}
    assert next_statuses(S.CONFIRMED) == {S.SHIPPED, S.CANCELLED}
    assert next_statuses(S.SHIPPED) == {S.DELIVERED}
    assert next_statuses(S.DELIVERED) == {S.RETURN_REQUESTED}
    assert next_statuses(S.RETURN_REQUESTED) == {S.RETURNED, S.DELIVERED}
    assert next_statuses(S.RETURNED) == {S.REFUNDED}
    assert next_statuses(S.CANCELLED) == frozenset()
    assert next_statuses(S.REFUNDED) == frozenset()


def test_next_statuses_can_be_narrowed_to_one_actor() -> None:
    assert next_statuses(S.PLACED, W.CUSTOMER) == {S.CANCELLED}
    assert next_statuses(S.PLACED, W.VENDOR) == {S.CONFIRMED, S.CANCELLED}
    assert next_statuses(S.SHIPPED, W.VENDOR) == frozenset()


def test_cancelled_and_refunded_are_the_only_dead_ends() -> None:
    assert {S.CANCELLED, S.REFUNDED} == TERMINAL


def test_nothing_moves_to_itself() -> None:
    assert not any(can_transition(s, s, who) for s in S for who in W)


def test_every_state_is_reachable_from_placed_and_every_order_can_finish() -> None:
    def reachable(start: OrderStatus) -> set[OrderStatus]:
        seen, todo = {start}, [start]
        while todo:
            for nxt in next_statuses(todo.pop()):
                if nxt not in seen:
                    seen.add(nxt)
                    todo.append(nxt)
        return seen

    assert reachable(S.PLACED) == set(S)
    for start in S:  # from anywhere there is a way to a dead end
        assert reachable(start) & TERMINAL


def test_a_customer_cannot_do_the_vendors_or_operations_steps() -> None:
    assert not can_transition(S.PLACED, S.CONFIRMED, W.CUSTOMER)
    assert not can_transition(S.CONFIRMED, S.SHIPPED, W.CUSTOMER)
    assert not can_transition(S.SHIPPED, S.DELIVERED, W.CUSTOMER)
    assert not can_transition(S.RETURN_REQUESTED, S.RETURNED, W.CUSTOMER)


def test_only_the_customer_asks_for_a_return_and_only_after_delivery() -> None:
    assert can_transition(S.DELIVERED, S.RETURN_REQUESTED, W.CUSTOMER)
    assert not can_transition(S.DELIVERED, S.RETURN_REQUESTED, W.VENDOR)
    assert not can_transition(S.SHIPPED, S.RETURN_REQUESTED, W.CUSTOMER)


def test_the_timer_may_cancel_an_unconfirmed_order_but_not_a_confirmed_one() -> None:
    assert can_transition(S.PLACED, S.CANCELLED, W.SYSTEM)
    assert not can_transition(S.CONFIRMED, S.CANCELLED, W.SYSTEM)


def test_nobody_cancels_once_it_has_shipped() -> None:
    # Open question for the business: a delivery that fails after shipping has no way out yet.
    assert not any(can_transition(S.SHIPPED, S.CANCELLED, who) for who in W)
    assert not any(can_transition(S.DELIVERED, S.CANCELLED, who) for who in W)


def test_a_refused_move_says_who_tried_what() -> None:
    with pytest.raises(
        InvalidTransition, match="customer cannot move an order from placed to shipped"
    ) as caught:
        check_transition(S.PLACED, S.SHIPPED, W.CUSTOMER)
    error = caught.value
    assert (error.source, error.target, error.actor) == (S.PLACED, S.SHIPPED, W.CUSTOMER)


def test_a_legal_move_passes_silently() -> None:
    check_transition(S.PLACED, S.CONFIRMED, W.VENDOR)


@pytest.mark.parametrize(
    ("method", "payment", "expected"),
    [
        (PaymentMethod.ONLINE, PaymentStatus.PAID, True),
        (PaymentMethod.ONLINE, PaymentStatus.PENDING, False),
        (PaymentMethod.ONLINE, PaymentStatus.FAILED, False),
        (PaymentMethod.ONLINE, PaymentStatus.REFUNDED, False),
        (PaymentMethod.COD, PaymentStatus.PENDING, True),
        (PaymentMethod.UPI_ON_DELIVERY, PaymentStatus.PENDING, True),
    ],
)
def test_only_a_paid_online_order_can_be_confirmed(
    method: PaymentMethod, payment: PaymentStatus, expected: bool
) -> None:
    assert can_confirm(method, payment) is expected


def test_cancelling_a_paid_order_means_a_refund() -> None:
    assert needs_refund_on_cancel(PaymentStatus.PAID)
    assert not any(needs_refund_on_cancel(p) for p in PaymentStatus if p is not PaymentStatus.PAID)


DELIVERED = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)


def test_the_return_window_includes_the_last_second_and_not_the_next() -> None:
    last = DELIVERED + timedelta(days=7)
    assert return_window_open(DELIVERED, last, 7)
    assert not return_window_open(DELIVERED, last + timedelta(seconds=1), 7)


def test_a_product_with_no_return_window_cannot_be_returned() -> None:
    assert not return_window_open(DELIVERED, DELIVERED, 0)
    assert not return_window_open(DELIVERED, DELIVERED, -1)


def test_the_window_is_open_straight_after_delivery() -> None:
    assert return_window_open(DELIVERED, DELIVERED, 7)
