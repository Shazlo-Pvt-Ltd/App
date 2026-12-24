"""Checkout attempts (ADR 0006): start quotes the cart, confirm places exactly that quote or
stores why not, cancel fences it off, and the sweep expires the ones left open and keeps the
personal data in them no longer than needed."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from django.db import IntegrityError, transaction

from shazlo.catalog.models import CatalogItem, VendorState
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.attempt_rules import ATTEMPT_TTL
from shazlo.orders.attempts import (
    ENDED_ATTEMPT_RETENTION,
    checkout_attempts_anonymise,
    checkout_attempts_expire,
    checkout_attempts_purge,
    checkout_cancel,
    checkout_confirm,
    checkout_start,
)
from shazlo.orders.models import (
    CartItem,
    CheckoutAttempt,
    Inventory,
    Order,
    StockReservation,
)
from shazlo.orders.services import cart_add
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.users.models import Address, ServiceablePincode, User
from shazlo.users.services import user_anonymise
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


@pytest.fixture
def buyer() -> User:
    return customer()


@pytest.fixture
def address(buyer: User) -> Address:
    return AddressFactory.create(user=buyer)


def start(
    user: User, address: Address, key: str = "start-1", method: str = "cod", **kwargs: Any
) -> CheckoutAttempt:
    return checkout_start(
        user,
        address_id=address.pk,
        payment_method=method,
        idempotency_key=key,
        now=kwargs.pop("now", NOW),
        **kwargs,
    )


def stocked_cart(user: User, quantity: int = 2, **shop_args: Any) -> tuple[CatalogItem, uuid.UUID]:
    product, variant_id = shop(**shop_args)
    cart_add(user, variant_id, quantity)
    return product, variant_id


def code_of(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def closed_with(user: User, attempt: CheckoutAttempt, at: datetime = NOW) -> dict[str, Any]:
    with pytest.raises(ApplicationError) as error:
        checkout_confirm(user, attempt.pk, now=at)
    assert code_of(error) == "attempt_closed"
    return error.value.extra


# --- start ----------------------------------------------------------------------------------


def test_start_stores_the_quote_and_places_nothing(buyer: User, address: Address) -> None:
    product, variant_id = stocked_cart(buyer, quantity=2, price=79900)

    attempt = start(buyer, address, note="  ring the bell  ")

    assert attempt.status == "open"
    assert attempt.expires_at == NOW + timedelta(minutes=30)
    assert attempt.snapshot["lines"] == [
        {
            "variant_id": str(variant_id),
            "product_id": str(product.pk),
            "vendor_id": str(product.vendor_id),
            "title": product.title,
            "size": product.variants[0].get("size") or "",
            "color": product.variants[0].get("color") or "",
            "image_url": "https://images.example.test/kurta.jpg",
            "quantity": 2,
            "unit_price_paise": 79900,
        }
    ]
    (group,) = attempt.snapshot["groups"]
    assert group["subtotal_paise"] == 159800
    assert group["total_paise"] == 159800 + group["delivery_fee_paise"]
    assert attempt.snapshot["total_paise"] == group["total_paise"]
    assert attempt.snapshot["address"]["pincode"] == address.pincode
    assert attempt.snapshot["note"] == "ring the bell"
    assert not Order.objects.exists()
    assert not StockReservation.objects.exists()
    assert Inventory.objects.get().reserved == 0
    assert CartItem.objects.count() == 1


def test_a_cart_with_two_vendors_is_quoted_as_two_groups(buyer: User, address: Address) -> None:
    stocked_cart(buyer, price=10000)
    stocked_cart(buyer, price=20000)
    snapshot = start(buyer, address).snapshot
    assert len(snapshot["groups"]) == 2
    assert snapshot["total_paise"] == sum(g["total_paise"] for g in snapshot["groups"])


def test_the_same_key_and_request_returns_the_same_attempt(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    first = start(buyer, address)
    stocked_cart(buyer)  # the cart changes; the attempt does not
    again = start(buyer, address)
    assert again.pk == first.pk
    assert again.snapshot == first.snapshot
    assert CheckoutAttempt.objects.count() == 1


def test_the_same_key_returns_its_attempt_even_after_it_ended(
    buyer: User, address: Address
) -> None:
    stocked_cart(buyer)
    first = start(buyer, address)
    checkout_cancel(buyer, first.pk, now=NOW)
    again = start(buyer, address)
    assert (again.pk, again.status) == (first.pk, "cancelled")


@pytest.mark.parametrize("change", ["address", "method", "note"])
def test_the_same_key_with_a_different_request_is_a_conflict(
    buyer: User, address: Address, change: str
) -> None:
    stocked_cart(buyer)
    first = start(buyer, address)
    other_address = AddressFactory.create(user=buyer) if change == "address" else address
    method = "upi_on_delivery" if change == "method" else "cod"
    note = "leave at the door" if change == "note" else ""
    with pytest.raises(ApplicationError) as error:
        start(buyer, other_address, method=method, note=note)
    assert error.value.extra == {"code": "idempotency_conflict", "attemptId": str(first.pk)}
    assert CheckoutAttempt.objects.count() == 1


def test_a_new_start_supersedes_the_open_attempt(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    first = start(buyer, address, key="a")
    second = start(buyer, address, key="b", now=NOW + timedelta(minutes=1))
    first.refresh_from_db()
    assert (first.status, first.reason) == ("cancelled", "superseded")
    assert first.decided_at == NOW + timedelta(minutes=1)
    assert second.status == "open"
    assert closed_with(buyer, first)["reason"] == "superseded"


def test_another_persons_open_attempt_is_not_superseded(buyer: User, address: Address) -> None:
    other = customer()
    stocked_cart(other)
    theirs = start(other, AddressFactory.create(user=other))
    stocked_cart(buyer)
    start(buyer, address)
    theirs.refresh_from_db()
    assert theirs.status == "open"


def test_a_start_that_fails_stores_nothing_and_leaves_the_open_attempt(
    buyer: User, address: Address
) -> None:
    stocked_cart(buyer)
    first = start(buyer, address, key="a")
    elsewhere = AddressFactory.create(user=buyer, pincode="110001")
    with pytest.raises(ApplicationError) as error:
        start(buyer, elsewhere, key="b")
    assert code_of(error) == "not_serviceable"
    first.refresh_from_db()
    assert first.status == "open"
    assert CheckoutAttempt.objects.count() == 1


def test_an_empty_cart_cannot_be_started(buyer: User, address: Address) -> None:
    with pytest.raises(ApplicationError) as error:
        start(buyer, address)
    assert code_of(error) == "cart_empty"
    assert not CheckoutAttempt.objects.exists()


def test_someone_elses_address_is_not_found(buyer: User) -> None:
    stocked_cart(buyer)
    with pytest.raises(ApplicationError) as error:
        start(buyer, AddressFactory.create(user=customer()))
    assert code_of(error) == "not_found"


def test_online_payment_switched_off_cannot_be_started(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    with pytest.raises(ApplicationError) as error:
        start(buyer, address, method="online")
    assert code_of(error) == "online_payments_disabled"


@pytest.mark.parametrize("key", ["", "   ", "x" * 65, "a\x00b"])
def test_a_bad_key_is_refused(buyer: User, address: Address, key: str) -> None:
    stocked_cart(buyer)
    with pytest.raises(ApplicationError) as error:
        start(buyer, address, key=key)
    assert error.value.extra["fields"] == {"idempotencyKey": "Use 1 to 64 characters"}


def test_a_total_too_large_for_the_app_to_show_is_refused(
    buyer: User, address: Address, settings: Any
) -> None:
    settings.ORDER_DELIVERY_FEE_PAISE = 0
    # Two vendors, each within the per-order limit, together above it.
    stocked_cart(buyer, quantity=20, price=60_000_000, stock=20)
    stocked_cart(buyer, quantity=20, price=60_000_000, stock=20)
    with pytest.raises(ApplicationError) as error:
        start(buyer, address)
    assert code_of(error) == "order_too_large"
    assert not CheckoutAttempt.objects.exists()


# --- confirm --------------------------------------------------------------------------------


def test_confirm_places_exactly_the_quote(buyer: User, address: Address) -> None:
    _, variant_id = stocked_cart(buyer, quantity=2, price=79900, stock=5)
    attempt = start(buyer, address)
    placed_at = NOW + timedelta(minutes=2)

    confirmed, orders = checkout_confirm(buyer, attempt.pk, now=placed_at)

    (order,) = orders
    assert confirmed.status == "committed"
    assert confirmed.decided_at == placed_at
    assert confirmed.checkout_group_id == order.checkout_group_id
    assert order.idempotency_key == str(attempt.pk)
    assert order.placed_at == placed_at
    assert order.total_paise == attempt.snapshot["total_paise"]
    assert order.address_snapshot == attempt.snapshot["address"]
    (item,) = order.items.all()
    assert (item.variant_id, item.quantity, item.unit_price_paise) == (variant_id, 2, 79900)
    assert Inventory.objects.get().reserved == 2
    assert not CartItem.objects.exists()


def test_confirming_again_returns_the_same_orders(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    _, first = checkout_confirm(buyer, attempt.pk, now=NOW)
    _, again = checkout_confirm(buyer, attempt.pk, now=NOW + timedelta(hours=2))
    assert [o.pk for o in again] == [o.pk for o in first]
    assert Order.objects.count() == 1


def test_the_order_goes_to_the_address_as_it_was_reviewed(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    reviewed = dict(attempt.snapshot["address"])
    Address.objects.filter(pk=address.pk).update(line1="Somewhere else")
    _, (order,) = checkout_confirm(buyer, attempt.pk, now=NOW)
    assert order.address_snapshot == reviewed


def test_a_changed_cart_rejects_the_attempt_and_keeps_the_cart(
    buyer: User, address: Address
) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    stocked_cart(buyer)  # added after the review

    extra = closed_with(buyer, attempt)

    assert extra == {
        "code": "attempt_closed",
        "attemptId": str(attempt.pk),
        "status": "rejected",
        "reason": "cart_changed",
        "reasonExtra": {},
    }
    attempt.refresh_from_db()
    assert (attempt.status, attempt.reason, attempt.decided_at) == (
        "rejected",
        "cart_changed",
        NOW,
    )
    assert not Order.objects.exists()
    assert CartItem.objects.count() == 2


def test_a_changed_quantity_rejects_the_attempt(buyer: User, address: Address) -> None:
    _, variant_id = stocked_cart(buyer, quantity=1)
    attempt = start(buyer, address)
    CartItem.objects.filter(variant_id=variant_id).update(quantity=3)
    assert closed_with(buyer, attempt)["reason"] == "cart_changed"


def test_a_line_that_is_no_longer_sold_rejects_the_attempt_with_its_variant(
    buyer: User, address: Address
) -> None:
    product, variant_id = stocked_cart(buyer)
    attempt = start(buyer, address)
    CatalogItem.objects.filter(pk=product.pk).update(status=CatalogItem.Status.HIDDEN)
    extra = closed_with(buyer, attempt)
    assert (extra["reason"], extra["reasonExtra"]) == (
        "cart_changed",
        {"variantIds": [str(variant_id)]},
    )


def test_a_changed_price_rejects_the_attempt(buyer: User, address: Address) -> None:
    product, _ = stocked_cart(buyer, price=79900)
    attempt = start(buyer, address)
    cheaper = [{**product.variants[0], "price_paise": 59900, "mrp_paise": 79900}]
    CatalogItem.objects.filter(pk=product.pk).update(variants=cheaper)
    assert closed_with(buyer, attempt)["reason"] == "price_changed"
    assert not Order.objects.exists()


def test_a_changed_delivery_fee_rejects_the_attempt(
    buyer: User, address: Address, settings: Any
) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    settings.ORDER_DELIVERY_FEE_PAISE += 100
    assert closed_with(buyer, attempt)["reason"] == "price_changed"


def test_short_stock_rejects_the_attempt_and_says_which(buyer: User, address: Address) -> None:
    _, variant_id = stocked_cart(buyer, quantity=3, stock=5)
    attempt = start(buyer, address)
    Inventory.objects.filter(pk=variant_id).update(on_hand=1)
    extra = closed_with(buyer, attempt)
    assert (extra["status"], extra["reason"]) == ("rejected", "stock_unavailable")
    assert extra["reasonExtra"] == {
        "lines": [{"variantId": str(variant_id), "wanted": 3, "available": 1}]
    }
    assert not StockReservation.objects.exists()


def test_an_area_no_longer_served_rejects_the_attempt(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    ServiceablePincode.objects.all().delete()
    assert closed_with(buyer, attempt)["reason"] == "not_serviceable"


def test_a_vendor_no_longer_approved_rejects_the_attempt(buyer: User, address: Address) -> None:
    product, variant_id = stocked_cart(buyer)
    attempt = start(buyer, address)
    assert product.vendor_id is not None
    VendorState.objects.create(vendor_id=product.vendor_id, status="suspended", status_version=1)
    extra = closed_with(buyer, attempt)
    assert (extra["reason"], extra["reasonExtra"]) == (
        "vendor_not_approved",
        {"variantIds": [str(variant_id)]},
    )


def test_online_payment_switched_off_after_start_rejects_the_attempt(
    buyer: User, address: Address, settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = True
    monkeypatch.setattr("shazlo.orders.checkout.online_payments_ready", lambda: True)
    stocked_cart(buyer)
    attempt = start(buyer, address, method="online")
    settings.ONLINE_PAYMENTS_ENABLED = False
    assert closed_with(buyer, attempt)["reason"] == "payment_unavailable"


def test_a_rejection_is_the_same_every_time_it_is_asked(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    stocked_cart(buyer)
    first = closed_with(buyer, attempt)
    CartItem.objects.all().delete()
    stocked_cart(buyer)  # whatever the cart is now
    assert closed_with(buyer, attempt, at=NOW + timedelta(minutes=5)) == first


def test_an_attempt_past_its_time_expires_on_confirm(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    extra = closed_with(buyer, attempt, at=NOW + timedelta(minutes=30))
    assert (extra["status"], extra["reason"]) == ("expired", "expired")
    assert not Order.objects.exists()


def test_a_cancelled_attempt_cannot_be_confirmed(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    checkout_cancel(buyer, attempt.pk, now=NOW)
    extra = closed_with(buyer, attempt)
    assert (extra["status"], extra["reason"]) == ("cancelled", "cancelled_by_customer")
    assert not Order.objects.exists()
    assert CartItem.objects.count() == 1


def test_someone_elses_attempt_is_not_found_and_untouched(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    stranger = customer()
    for act in (checkout_confirm, checkout_cancel):
        with pytest.raises(ApplicationError) as error:
            act(stranger, attempt.pk, now=NOW)
        assert error.value.extra == {"code": "not_found"}
    attempt.refresh_from_db()
    assert attempt.status == "open"


@pytest.mark.parametrize(
    "gone", [{"deleted_at": NOW}, {"is_active": False}], ids=["deleted", "deactivated"]
)
def test_an_account_deleted_or_deactivated_since_it_was_read_cannot_confirm(
    buyer: User, address: Address, gone: dict[str, Any]
) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    User.objects.filter(pk=buyer.pk).update(**gone)  # `buyer` is still the row as it was read
    with pytest.raises(ApplicationError) as error:
        checkout_confirm(buyer, attempt.pk, now=NOW)
    assert error.value.extra == {"code": "unauthenticated", "reason": "account_deleted"}
    assert not Order.objects.exists()


def test_an_unexpected_error_is_not_stored_as_a_rejection(
    buyer: User, address: Address, monkeypatch: pytest.MonkeyPatch
) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)

    def broken(user: User) -> None:
        raise ApplicationError("Something new", {"code": "something_new"})

    monkeypatch.setattr("shazlo.orders.attempts.cart_quote", broken)
    with pytest.raises(ApplicationError) as error:
        checkout_confirm(buyer, attempt.pk, now=NOW)
    assert code_of(error) == "something_new"
    attempt.refresh_from_db()
    assert attempt.status == "open"


# --- cancel ---------------------------------------------------------------------------------


def test_cancel_closes_an_open_attempt_once(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    cancelled = checkout_cancel(buyer, attempt.pk, now=NOW)
    again = checkout_cancel(buyer, attempt.pk, now=NOW + timedelta(minutes=1))
    assert (cancelled.status, cancelled.reason, cancelled.decided_at) == (
        "cancelled",
        "cancelled_by_customer",
        NOW,
    )
    assert (again.status, again.decided_at) == ("cancelled", NOW)


def test_cancel_after_a_commit_returns_the_commit(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    checkout_confirm(buyer, attempt.pk, now=NOW)
    fenced = checkout_cancel(buyer, attempt.pk, now=NOW)
    assert fenced.status == "committed"
    assert Order.objects.get().status == "placed"


def test_cancel_after_the_time_is_up_records_the_expiry(buyer: User, address: Address) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)
    fenced = checkout_cancel(buyer, attempt.pk, now=NOW + timedelta(hours=1))
    assert (fenced.status, fenced.reason) == ("expired", "expired")


# --- the expiry sweep -----------------------------------------------------------------------


def test_the_sweep_expires_only_open_attempts_past_their_time(
    buyer: User, address: Address
) -> None:
    stocked_cart(buyer)
    due = start(buyer, address, key="due")
    committed_owner = customer()
    stocked_cart(committed_owner)
    committed = start(committed_owner, AddressFactory.create(user=committed_owner))
    checkout_confirm(committed_owner, committed.pk, now=NOW)
    fresh_owner = customer()
    stocked_cart(fresh_owner)
    fresh = start(
        fresh_owner, AddressFactory.create(user=fresh_owner), now=NOW + timedelta(minutes=20)
    )

    later = NOW + timedelta(minutes=31)
    assert checkout_attempts_expire(now=later) == 1

    due.refresh_from_db()
    committed.refresh_from_db()
    fresh.refresh_from_db()
    assert (due.status, due.reason, due.decided_at) == ("expired", "expired", later)
    assert committed.status == "committed"
    assert fresh.status == "open"
    assert checkout_attempts_expire(now=later) == 0


def test_the_sweep_works_in_batches(buyer: User, address: Address, monkeypatch: Any) -> None:
    monkeypatch.setattr("shazlo.orders.attempts.EXPIRE_BATCH", 2)
    for _ in range(3):
        owner = customer()
        stocked_cart(owner)
        start(owner, AddressFactory.create(user=owner))
    later = NOW + timedelta(hours=1)
    assert checkout_attempts_expire(now=later) == 2
    assert checkout_attempts_expire(now=later) == 1


def test_the_sweep_is_on_the_beat_schedule() -> None:
    from config.celery import app

    tasks = {entry["task"] for entry in app.conf["CELERY_BEAT_SCHEDULE"].values()}
    assert "shazlo.orders.tasks.expire_checkout_attempts" in tasks


def test_the_sweep_task_runs_the_sweep(buyer: User, address: Address) -> None:
    from shazlo.orders.tasks import expire_checkout_attempts

    stocked_cart(buyer)
    attempt = start(buyer, address, now=datetime.now(UTC) - timedelta(hours=1))
    expire_checkout_attempts.delay()
    attempt.refresh_from_db()
    assert attempt.status == "expired"


# --- keeping personal data no longer than needed --------------------------------------------


def ended_without_orders(user: User, address: Address) -> list[CheckoutAttempt]:
    """One attempt of each ending that places nothing (cancelled, expired, rejected), all
    decided at NOW."""
    _, variant_id = stocked_cart(user)
    cancelled = start(user, address, key="cancelled")
    checkout_cancel(user, cancelled.pk, now=NOW)
    expired = start(user, address, key="expired", now=NOW - ATTEMPT_TTL)
    checkout_attempts_expire(now=NOW)
    rejected = start(user, address, key="rejected")
    cart_add(user, variant_id, 1)
    closed_with(user, rejected)
    ended = [CheckoutAttempt.objects.get(pk=a.pk) for a in (cancelled, expired, rejected)]
    assert [(a.status, a.decided_at) for a in ended] == [
        ("cancelled", NOW),
        ("expired", NOW),
        ("rejected", NOW),
    ]
    return ended


def committed(
    user: User, address: Address, key: str = "committed", at: datetime = NOW, **kwargs: Any
) -> CheckoutAttempt:
    stocked_cart(user)
    attempt = start(user, address, key=key, now=at, **kwargs)
    checkout_confirm(user, attempt.pk, now=at)
    attempt.refresh_from_db()
    return attempt


def test_attempts_that_placed_nothing_are_deleted_a_month_after_they_ended(
    buyer: User, address: Address
) -> None:
    ended = ended_without_orders(buyer, address)

    assert checkout_attempts_purge(now=NOW + ENDED_ATTEMPT_RETENTION - timedelta(seconds=1)) == 0
    assert checkout_attempts_purge(now=NOW + ENDED_ATTEMPT_RETENTION) == 3
    assert not CheckoutAttempt.objects.filter(pk__in=[a.pk for a in ended]).exists()


def test_committed_and_open_attempts_are_not_deleted_however_old(
    buyer: User, address: Address
) -> None:
    kept = committed(buyer, address)
    open_owner = customer()
    stocked_cart(open_owner)
    still_open = start(open_owner, AddressFactory.create(user=open_owner))

    assert checkout_attempts_purge(now=NOW + timedelta(days=365)) == 0
    assert CheckoutAttempt.objects.filter(pk__in=[kept.pk, still_open.pk]).count() == 2


def test_a_deleted_accounts_attempts_that_placed_nothing_are_deleted_at_once(
    buyer: User, address: Address
) -> None:
    ended_without_orders(buyer, address)
    kept = committed(buyer, address)
    stocked_cart(buyer)
    # Still open: it stays until it expires (its quote is blanked meanwhile).
    still_open = start(buyer, address, key="open")
    other = customer()
    ended_without_orders(other, AddressFactory.create(user=other))
    user_anonymise(buyer)

    assert checkout_attempts_purge(now=NOW) == 3
    assert set(CheckoutAttempt.objects.filter(customer=buyer)) == {kept, still_open}
    assert CheckoutAttempt.objects.filter(customer=other).count() == 3


def test_a_deleted_accounts_remaining_attempts_keep_no_address_or_note(
    buyer: User, address: Address
) -> None:
    kept = committed(buyer, address, note="leave it with the guard")
    stocked_cart(buyer)
    still_open = start(buyer, address, key="open", note="call first")
    other = customer()
    others = committed(other, AddressFactory.create(user=other), note="ring twice")
    user_anonymise(buyer)

    assert checkout_attempts_anonymise() == 2

    for attempt in (kept, still_open):
        before = attempt.snapshot
        assert all(before["address"][key] for key in ("recipient_name", "phone", "line1"))
        attempt.refresh_from_db()
        # Every key stays, so the stored quote still reads as an address; nothing else changes.
        blank = dict.fromkeys(before["address"], "")
        assert attempt.snapshot == {**before, "address": blank, "note": ""}
    untouched = others.snapshot
    others.refresh_from_db()
    assert others.snapshot == untouched


def test_blanking_a_deleted_accounts_attempts_is_safe_to_repeat(
    buyer: User, address: Address
) -> None:
    committed(buyer, address)
    user_anonymise(buyer)

    assert checkout_attempts_anonymise() == 1
    assert checkout_attempts_anonymise() == 0


def test_deleting_and_blanking_work_in_batches(monkeypatch: Any) -> None:
    monkeypatch.setattr("shazlo.orders.attempts.RETENTION_BATCH", 2)
    for _ in range(3):
        owner = customer()
        owner_address = AddressFactory.create(user=owner)
        stocked_cart(owner)
        checkout_cancel(owner, start(owner, owner_address).pk, now=NOW)
        committed(owner, owner_address)
        user_anonymise(owner)

    assert checkout_attempts_purge(now=NOW) == 2
    assert checkout_attempts_purge(now=NOW) == 1
    assert checkout_attempts_anonymise() == 2
    assert checkout_attempts_anonymise() == 1


def test_the_sweep_task_also_deletes_and_blanks(buyer: User, address: Address) -> None:
    from shazlo.orders.tasks import expire_checkout_attempts

    now = datetime.now(UTC)
    long_ago = now - ENDED_ATTEMPT_RETENTION - timedelta(days=1)
    stocked_cart(buyer)
    old = start(buyer, address, key="old", now=long_ago)
    checkout_cancel(buyer, old.pk, now=long_ago)
    leaver = customer()
    leaver_address = AddressFactory.create(user=leaver)
    kept = committed(leaver, leaver_address, at=now)
    stocked_cart(leaver)
    # Still open when the account goes: the run that expires it also deletes it.
    stale = start(leaver, leaver_address, key="stale", now=now - timedelta(hours=1))
    user_anonymise(leaver)

    expire_checkout_attempts.delay()

    assert not CheckoutAttempt.objects.filter(pk__in=[old.pk, stale.pk]).exists()
    kept.refresh_from_db()
    assert not any(kept.snapshot["address"].values())


# --- the database's own rules ---------------------------------------------------------------


def raw(user: User, **fields: Any) -> CheckoutAttempt:
    values: dict[str, Any] = {
        "customer": user,
        "idempotency_key": uuid.uuid4().hex,
        "intent": "x",
        "payment_method": "cod",
        "snapshot": {},
        "expires_at": NOW,
        **fields,
    }
    return CheckoutAttempt.objects.create(**values)


def refused(user: User, **fields: Any) -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        raw(user, **fields)


def test_a_person_can_have_only_one_open_attempt(buyer: User) -> None:
    raw(buyer)
    refused(buyer)
    raw(buyer, status="cancelled", reason="superseded", decided_at=NOW)


def test_a_key_is_used_once_per_person(buyer: User) -> None:
    raw(buyer, idempotency_key="k", status="expired", reason="expired", decided_at=NOW)
    refused(buyer, idempotency_key="k", status="expired", reason="expired", decided_at=NOW)
    raw(customer(), idempotency_key="k")


@pytest.mark.parametrize(
    "fields",
    [
        {"status": "open", "decided_at": NOW},
        {"status": "rejected", "reason": "cart_changed"},
        {"status": "rejected", "decided_at": NOW},
        {"status": "open", "reason": "expired"},
        {"status": "committed", "decided_at": NOW},
        {
            "status": "committed",
            "decided_at": NOW,
            "checkout_group_id": uuid.uuid4(),
            "reason": "expired",
        },
        {
            "status": "cancelled",
            "decided_at": NOW,
            "reason": "superseded",
            "checkout_group_id": uuid.uuid4(),
        },
        {"status": "pending"},
        {"status": "rejected", "decided_at": NOW, "reason": "because"},
        {"payment_method": "cheque"},
    ],
)
def test_an_attempt_that_does_not_add_up_is_refused(buyer: User, fields: dict[str, Any]) -> None:
    refused(buyer, **fields)


def test_a_refusal_found_after_orders_were_written_leaves_nothing_behind(
    buyer: User, address: Address, monkeypatch: pytest.MonkeyPatch
) -> None:
    stocked_cart(buyer)
    attempt = start(buyer, address)

    def refuse(*args: object, **kwargs: object) -> None:
        raise ApplicationError("Not enough stock", {"code": "stock_unavailable"})

    monkeypatch.setattr("shazlo.orders.checkout.outbox_add", refuse)  # after the order row
    assert closed_with(buyer, attempt)["reason"] == "stock_unavailable"
    assert not Order.objects.exists()
    assert not StockReservation.objects.exists()
    assert CartItem.objects.count() == 1
