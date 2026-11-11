"""Push notifications about orders: what is said, to whom, and when."""

import logging
import uuid
from typing import Any

import pytest

from shazlo.integrations.fcm import FcmUnavailable
from shazlo.orders import notifications
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order
from shazlo.orders.notifications import Kind, fan_out, message_for, send_to_device
from shazlo.orders.online import online_payment_start, payment_captured
from shazlo.orders.payments import payment_collect
from shazlo.orders.refunds import refund_issue, refund_process
from shazlo.orders.returns import return_decide, return_request
from shazlo.orders.services import cart_add
from shazlo.orders.tests.factories import OrderFactory
from shazlo.orders.tests.fake_fcm import FakeFcm
from shazlo.orders.tests.fake_razorpay import FakeRazorpay
from shazlo.orders.tests.support import (
    customer,
    delivered_order,
    make_serviceable,
    place_order,
    shop,
)
from shazlo.orders.transitions import order_cancel, order_confirm, order_deliver, order_ship
from shazlo.users.models import Device, User
from shazlo.users.tests.factories import AddressFactory, DeviceFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def phones(user: User, count: int = 1) -> list[Device]:
    return [
        DeviceFactory.create(user=user, push_token=f"token-{uuid.uuid4().hex}")
        for _ in range(count)
    ]


# --- the words ---------------------------------------------------------------------------------


def test_every_kind_has_a_message_with_the_order_number_and_a_data_payload() -> None:
    order = OrderFactory.build(
        number="SHZ-2026-000042", vendor_name="Jaipur Looms", status="placed"
    )
    order.pk = uuid.uuid4()
    for kind in Kind:
        message = message_for(kind, order)
        assert "SHZ-2026-000042" in message.body, kind
        assert 0 < len(message.title) <= 40 and 0 < len(message.body) <= 100, kind
        assert message.data == {
            "type": "order",
            "kind": kind.value,
            "order_id": str(order.pk),
            "status": "placed",
        }


def test_a_message_never_carries_personal_details_because_it_shows_on_a_locked_screen() -> None:
    order = OrderFactory.build(
        customer_name="Meera Joshi",
        customer_phone="+919812345678",
        address_snapshot={"line1": "4 Law Garden", "pincode": "380006"},
        note="Leave it with the guard",
        vendor_name="Jaipur Looms",
    )
    order.pk = uuid.uuid4()
    for kind in Kind:
        message = message_for(kind, order)
        text = " ".join([message.title, message.body, *message.data.values()])
        for secret in ("Meera", "Joshi", "9812345678", "Law Garden", "380006", "guard"):
            assert secret not in text, (kind, secret)


def test_a_shop_without_a_name_is_called_the_shop() -> None:
    order = OrderFactory.build(vendor_name="")
    order.pk = uuid.uuid4()
    assert "The shop" in message_for(Kind.CONFIRMED, order).body


# --- who is told and when ---------------------------------------------------------------------


def test_placing_an_order_tells_every_phone_the_customer_has(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    first, second = phones(user, 2)
    _, variant_id = shop()
    cart_add(user, variant_id, 1)

    with django_capture_on_commit_callbacks(execute=True):
        order_place(
            user,
            address_id=AddressFactory.create(user=user).pk,
            payment_method="cod",
            idempotency_key="k",
        )

    assert sorted(token for token, _ in fcm.sent) == sorted([first.push_token, second.push_token])
    assert fcm.kinds() == ["placed", "placed"]


def test_nobody_is_told_if_the_customer_has_no_phone_registered(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    with django_capture_on_commit_callbacks(execute=True):
        place_order()
    assert fcm.sent == []


def test_a_deleted_account_gets_nothing(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    phones(user)
    order, _ = place_order(user)
    User.objects.filter(pk=user.pk).update(is_active=False)
    with django_capture_on_commit_callbacks(execute=True):
        order_confirm(order.pk)
    assert fcm.sent == []


def test_other_peoples_phones_are_never_used(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    buyer, stranger = customer(), customer()
    phones(buyer)
    (stranger_phone,) = phones(stranger)
    order, _ = place_order(buyer)
    with django_capture_on_commit_callbacks(execute=True):
        order_confirm(order.pk)
    assert stranger_phone.push_token not in [token for token, _ in fcm.sent]
    assert len(fcm.sent) == 1


def test_each_step_of_an_order_tells_the_customer_once_in_order(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    phones(user)
    order, _ = place_order(user, returnable=True, return_window_days=7)
    with django_capture_on_commit_callbacks(execute=True):
        order_confirm(order.pk)
        order_ship(order.pk)
        order_deliver(order.pk)
    assert fcm.kinds() == ["confirmed", "shipped", "delivered"]


def test_the_return_story_is_told_too(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    phones(user)
    order, _ = delivered_order(user, returnable=True, return_window_days=7)
    payment_collect(order.pk, order.total_paise)
    (item,) = order.items.all()
    fcm.sent.clear()

    with django_capture_on_commit_callbacks(execute=True):
        return_request(user, order.pk, [item.pk], "wrong size")
        return_decide(order.returns.get().pk, approve=True)
        refund = refund_issue(order.pk, order.total_paise, "return")
        refund_process(refund.pk)

    assert fcm.kinds() == ["return_requested", "return_approved", "refund_sent"]


def test_a_declined_return_says_so(fcm: FakeFcm, django_capture_on_commit_callbacks: Any) -> None:
    user = customer()
    phones(user)
    order, _ = delivered_order(user, returnable=True, return_window_days=7)
    (item,) = order.items.all()
    return_request(user, order.pk, [item.pk], "x")
    fcm.sent.clear()
    with django_capture_on_commit_callbacks(execute=True):
        return_decide(order.returns.get().pk, approve=False, decline_reason="worn")
    assert fcm.kinds() == ["return_declined"]


def test_a_cancellation_tells_once_and_a_repeat_says_nothing(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    phones(user)
    order, _ = place_order(user)
    with django_capture_on_commit_callbacks(execute=True):
        order_cancel(user, order.pk)
    with django_capture_on_commit_callbacks(execute=True):
        order_cancel(user, order.pk)  # nothing changed, so nothing is announced
    assert fcm.kinds().count("cancelled") == 1


def test_cancelling_a_confirmed_order_tells_the_customer_too(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    phones(user)
    order, _ = place_order(user)
    order_confirm(order.pk)
    fcm.sent.clear()
    with django_capture_on_commit_callbacks(execute=True):
        order_cancel(user, order.pk)
    assert fcm.kinds() == ["cancelled"]


def test_a_change_that_rolls_back_announces_nothing(
    fcm: FakeFcm, monkeypatch: pytest.MonkeyPatch, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    phones(user)
    order, _ = place_order(user)

    def boom(*args: object, **kwargs: object) -> None:
        raise RuntimeError("the outbox write fails")

    monkeypatch.setattr("shazlo.orders.transitions.outbox_add", boom)
    with (
        django_capture_on_commit_callbacks(execute=True) as callbacks,
        pytest.raises(RuntimeError),
    ):
        order_cancel(user, order.pk)
    assert callbacks == []  # no callback was even registered
    assert fcm.sent == []


def test_cash_collected_is_not_announced(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    phones(user)
    order, _ = delivered_order(user)
    fcm.sent.clear()
    with django_capture_on_commit_callbacks(execute=True):
        payment_collect(order.pk, order.total_paise)
    assert fcm.sent == []


def test_an_online_payment_arriving_is_announced_but_a_late_one_for_a_cancelled_order_is_not(
    fcm: FakeFcm, razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    def online_order(user: User) -> tuple[Order, str]:
        _, variant_id = shop(price=79900)
        cart_add(user, variant_id, 2)
        (order,) = order_place(
            user,
            address_id=AddressFactory.create(user=user).pk,
            payment_method="online",
            idempotency_key=uuid.uuid4().hex,
        )
        intent = online_payment_start([order])
        assert intent is not None
        return order, intent.razorpay_order_id

    paid_user, late_user = customer(), customer()
    phones(paid_user)
    phones(late_user)
    paid, paid_provider = online_order(paid_user)
    late, late_provider = online_order(late_user)
    order_cancel(late_user, late.pk)
    fcm.sent.clear()

    with django_capture_on_commit_callbacks(execute=True):
        payment_captured(paid_provider, "pay_1", paid.total_paise, {})
        payment_captured(late_provider, "pay_2", late.total_paise, {})

    assert fcm.kinds() == ["payment_received"]  # only the order that is still alive


def test_a_refund_for_a_cancelled_paid_order_tells_the_customer_when_it_is_sent(
    fcm: FakeFcm, razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    phones(user)
    _, variant_id = shop(price=79900)
    cart_add(user, variant_id, 2)
    (order,) = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key="k",
    )
    intent = online_payment_start([order])
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", order.total_paise, {})
    with django_capture_on_commit_callbacks(execute=True):
        order_cancel(user, order.pk)
    fcm.sent.clear()

    from shazlo.orders.models import Refund

    with django_capture_on_commit_callbacks(execute=True):
        # What the refund.processed webhook does: an online refund is finished by Razorpay.
        refund_process(Refund.objects.get().pk, provider_refund_id="rfnd_1")

    assert fcm.kinds() == ["refund_sent"]


# --- the per-phone design --------------------------------------------------------------------


def test_one_task_is_queued_per_phone(monkeypatch: pytest.MonkeyPatch) -> None:
    user = customer()
    first, second = phones(user, 2)
    order, _ = place_order(user)
    queued: list[tuple[Any, ...]] = []
    from shazlo.orders import tasks

    monkeypatch.setattr(tasks.send_push, "delay", lambda *args: queued.append(args))

    assert fan_out(order.pk, Kind.CONFIRMED) == 2

    assert sorted(device for _, _, device in queued) == sorted([str(first.pk), str(second.pk)])
    assert {(order_id, kind) for order_id, kind, _ in queued} == {(str(order.pk), "confirmed")}


def test_a_phone_that_is_briefly_unreachable_fails_alone_and_the_others_are_not_repeated(
    fcm: FakeFcm,
) -> None:
    user = customer()
    flaky, steady = phones(user, 2)
    order, _ = place_order(user)
    fcm.unreachable_tokens.add(flaky.push_token)

    with pytest.raises(FcmUnavailable):
        send_to_device(order.pk, Kind.SHIPPED, flaky.pk)  # the task would retry this one
    send_to_device(order.pk, Kind.SHIPPED, steady.pk)
    assert [t for t, _ in fcm.sent] == [steady.push_token]

    fcm.unreachable_tokens.clear()
    send_to_device(order.pk, Kind.SHIPPED, flaky.pk)  # the retry reaches only the flaky phone
    assert sorted(t for t, _ in fcm.sent) == sorted([steady.push_token, flaky.push_token])


def test_a_phone_fcm_says_is_gone_is_forgotten_and_the_rest_still_get_the_message(
    fcm: FakeFcm,
) -> None:
    user = customer()
    gone, kept = phones(user, 2)
    order, _ = place_order(user)
    fcm.invalid_tokens.add(gone.push_token)

    send_to_device(order.pk, Kind.DELIVERED, gone.pk)
    send_to_device(order.pk, Kind.DELIVERED, kept.pk)

    assert not Device.objects.filter(pk=gone.pk).exists()
    assert Device.objects.filter(pk=kept.pk).exists()
    assert [t for t, _ in fcm.sent] == [kept.push_token]


def test_a_message_fcm_refuses_is_logged_and_never_raised(
    fcm: FakeFcm, caplog: pytest.LogCaptureFixture
) -> None:
    user = customer()
    (phone,) = phones(user)
    order, _ = place_order(user)
    fcm.refuse = True
    with caplog.at_level(logging.ERROR):
        assert send_to_device(order.pk, Kind.PLACED, phone.pk) is None
    assert any("refused" in r.getMessage() for r in caplog.records)
    assert Device.objects.filter(
        pk=phone.pk
    ).exists()  # a refused message does not forget the phone


def test_an_order_or_phone_that_has_gone_is_quietly_skipped(fcm: FakeFcm) -> None:
    user = customer()
    (phone,) = phones(user)
    order, _ = place_order(user)
    assert send_to_device(uuid.uuid4(), Kind.PLACED, phone.pk) is None
    assert send_to_device(order.pk, Kind.PLACED, uuid.uuid4()) is None
    assert fcm.sent == []
    assert notifications.fan_out(uuid.uuid4(), Kind.PLACED) == 0


def test_a_push_failure_never_undoes_the_order_change(
    fcm: FakeFcm, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    (phone,) = phones(user)
    order, _ = place_order(user)
    fcm.unreachable_tokens.add(phone.push_token)

    with django_capture_on_commit_callbacks(execute=True):
        confirmed = order_confirm(order.pk)

    assert confirmed.status == "confirmed"
    assert Order.objects.get(pk=order.pk).status == "confirmed"
