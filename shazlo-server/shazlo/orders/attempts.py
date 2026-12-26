"""Checkout attempts (ADR 0006): checkout in two steps, bound to what the person reviewed.

checkout_start stores a quote of the cart (lines, prices, the address as it is, the method) and
places nothing. checkout_confirm places exactly that quote or nothing. Whatever stops it is
stored on the attempt before the error is returned, so a confirm that arrives late, or again,
can never revive an attempt: nothing leaves a terminal status (attempt_rules.py).

Locks are always taken in the same order: the person, the attempt, the cart, then the stock
(ascending). Two confirms of one attempt, or a confirm and a cancel, therefore take turns.
"""

import uuid
from datetime import datetime, timedelta
from typing import Any

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.attempt_rules import (
    ATTEMPT_TTL,
    AttemptReason,
    AttemptStatus,
    intent_of,
    quote_difference,
    rejection_reason,
)
from shazlo.orders.checkout import (
    MAX_ORDER_PAISE,
    CartQuote,
    CheckoutRequest,
    address_snapshot,
    cart_quote,
    checkout_request,
    deliverable_address,
    first_image_url,
    lock_person,
    orders_create,
    orders_for_key,
    payment_method_check,
    serviceable_check,
    withdrawn_lines_dropped,
)
from shazlo.orders.models import CheckoutAttempt, Order
from shazlo.orders.states import PaymentMethod
from shazlo.users.models import Address, User

# The expiry sweep closes at most this many per run; a backlog is worked off over several runs.
EXPIRE_BATCH = 500
# An attempt that ended without orders is kept this long, so support can see why a checkout
# stopped, then deleted with the copy of the address and the note it holds.
ENDED_ATTEMPT_RETENTION = timedelta(days=30)
# The retention sweep deletes, and blanks, at most this many per run.
RETENTION_BATCH = 500
_ENDED_WITHOUT_ORDERS = [
    AttemptStatus.REJECTED.value,
    AttemptStatus.CANCELLED.value,
    AttemptStatus.EXPIRED.value,
]


def _not_found() -> ApplicationError:
    return ApplicationError("Not found", {"code": "not_found"})


def attempt_closed(attempt: CheckoutAttempt) -> ApplicationError:
    """The stored outcome, the same every time it is asked for."""
    return ApplicationError(
        "This checkout has already ended",
        {
            "code": "attempt_closed",
            "attemptId": str(attempt.pk),
            "status": attempt.status,
            "reason": attempt.reason,
            "reasonExtra": attempt.reason_extra,
        },
    )


def _snapshot(quote: CartQuote, address: dict[str, str], note: str) -> dict[str, Any]:
    return {
        "lines": [
            {
                "variant_id": str(line.variant.id),
                "product_id": str(line.product.pk),
                "vendor_id": str(line.product.vendor_id),
                "title": line.product.title,
                "size": line.variant.size or "",
                "color": line.variant.color or "",
                "image_url": first_image_url(line.product),
                "quantity": line.quantity,
                "unit_price_paise": line.variant.price_paise,
            }
            for lines, _ in quote.groups
            for line in lines
        ],
        "groups": [
            {
                "vendor_id": str(lines[0].product.vendor_id),
                "vendor_name": lines[0].product.vendor_name,
                "subtotal_paise": totals.subtotal_paise,
                "delivery_fee_paise": totals.delivery_fee_paise,
                "total_paise": totals.total_paise,
            }
            for lines, totals in quote.groups
        ],
        "total_paise": quote.total_paise,
        "address": address,
        "note": note,
    }


def checkout_start(
    user: User,
    *,
    address_id: uuid.UUID,
    payment_method: str,
    idempotency_key: str,
    note: str = "",
    now: datetime | None = None,
) -> CheckoutAttempt:
    """Quote the cart for review. Places nothing and holds no stock.

    The same key with the same request returns the same attempt, whatever its status, for as
    long as the attempt is kept (checkout_attempts_purge); the same key with a different request
    is idempotency_conflict. A new attempt cancels the person's open
    one (reason superseded), so only the latest review can be confirmed.
    """
    request = checkout_request(idempotency_key, payment_method, note)
    intent = intent_of(str(address_id), request.method.value, request.note)
    now = now or timezone.now()

    with withdrawn_lines_dropped(user), transaction.atomic():
        lock_person(user)
        existing = CheckoutAttempt.objects.filter(
            customer=user, idempotency_key=request.key
        ).first()
        if existing is not None:
            if existing.intent != intent:
                raise ApplicationError(
                    "This key was used for a different checkout",
                    {"code": "idempotency_conflict", "attemptId": str(existing.pk)},
                )
            return existing
        payment_method_check(request.method)
        address = deliverable_address(user, address_id)
        quote = cart_quote(user)
        # Each vendor's order is within the limit, but the total is shown as a 32-bit Int too.
        if quote.total_paise > MAX_ORDER_PAISE:
            raise ApplicationError(
                "This order is too large to place at once", {"code": "order_too_large"}
            )

        CheckoutAttempt.objects.filter(customer=user, status=AttemptStatus.OPEN.value).update(
            status=AttemptStatus.CANCELLED.value,
            reason=AttemptReason.SUPERSEDED.value,
            decided_at=now,
            updated_at=now,
        )
        return CheckoutAttempt.objects.create(
            customer=user,
            idempotency_key=request.key,
            intent=intent,
            payment_method=request.method.value,
            snapshot=_snapshot(quote, address_snapshot(address), request.note),
            expires_at=now + ATTEMPT_TTL,
        )


def _locked(user: User, attempt_id: uuid.UUID) -> CheckoutAttempt:
    attempt = (
        CheckoutAttempt.objects.select_for_update().filter(pk=attempt_id, customer=user).first()
    )
    if attempt is None:
        raise _not_found()
    return attempt


def _close(
    attempt: CheckoutAttempt,
    status: AttemptStatus,
    reason: AttemptReason,
    now: datetime,
    extra: dict[str, Any] | None = None,
) -> None:
    attempt.status = status.value
    attempt.reason = reason.value
    attempt.reason_extra = extra or {}
    attempt.decided_at = now
    attempt.save(update_fields=["status", "reason", "reason_extra", "decided_at", "updated_at"])


def _is_expired(attempt: CheckoutAttempt, now: datetime) -> bool:
    return attempt.status == AttemptStatus.OPEN.value and attempt.expires_at <= now


def checkout_attempt_orders(attempt: CheckoutAttempt) -> list[Order]:
    """The orders a committed attempt placed (none for any other status)."""
    if attempt.status != AttemptStatus.COMMITTED.value:
        return []
    return orders_for_key(attempt.customer, str(attempt.pk))


def checkout_confirm(
    user: User, attempt_id: uuid.UUID, *, now: datetime | None = None
) -> tuple[CheckoutAttempt, list[Order]]:
    """Place the attempt's quote as orders, or close the attempt and raise attempt_closed.

    A committed attempt returns its orders again, so a confirm repeated after a lost response is
    safe. Every other terminal attempt raises attempt_closed with its stored reason.
    """
    now = now or timezone.now()
    with transaction.atomic():
        lock_person(user)
        attempt = _locked(user, attempt_id)
        if attempt.status == AttemptStatus.COMMITTED.value:
            return attempt, checkout_attempt_orders(attempt)
        if _is_expired(attempt, now):
            _close(attempt, AttemptStatus.EXPIRED, AttemptReason.EXPIRED, now)
        elif attempt.status == AttemptStatus.OPEN.value:
            try:
                # A savepoint: a refusal undoes only the placing. Withdrawn lines are taken out
                # after it, in the same transaction that stores why the attempt ended.
                with withdrawn_lines_dropped(user), transaction.atomic():
                    return attempt, _commit(user, attempt, now)
            except ApplicationError as error:
                reason = rejection_reason(str(error.extra.get("code", "")))
                if reason is None:
                    raise
                extra = {k: v for k, v in error.extra.items() if k != "code"}
                _close(attempt, AttemptStatus.REJECTED, reason, now, extra)
    # Raised after the transaction has committed, so the closing is stored first.
    raise attempt_closed(attempt)


def _commit(user: User, attempt: CheckoutAttempt, now: datetime) -> list[Order]:
    stored = attempt.snapshot
    method = PaymentMethod(attempt.payment_method)
    payment_method_check(method)
    quote = cart_quote(user)  # locks the cart
    difference = quote_difference(stored, _snapshot(quote, stored["address"], stored["note"]))
    if difference is not None:
        raise ApplicationError("Your bag changed after you reviewed it", {"code": difference.value})
    serviceable_check(stored["address"]["pincode"])
    group_id = uuid.uuid4()
    orders = orders_create(
        user,
        quote,
        request=CheckoutRequest(key=str(attempt.pk), method=method, note=stored["note"]),
        address=stored["address"],
        checkout_group_id=group_id,
        placed_at=now,
    )
    attempt.status = AttemptStatus.COMMITTED.value
    attempt.decided_at = now
    attempt.checkout_group_id = group_id
    attempt.save(update_fields=["status", "decided_at", "checkout_group_id", "updated_at"])
    return orders


def checkout_cancel(
    user: User, attempt_id: uuid.UUID, *, now: datetime | None = None
) -> CheckoutAttempt:
    """The fence: after this returns, the attempt can never place an order. An open attempt is
    cancelled; a terminal one (committed included) is returned as it is."""
    now = now or timezone.now()
    with transaction.atomic():
        lock_person(user)
        attempt = _locked(user, attempt_id)
        if _is_expired(attempt, now):
            _close(attempt, AttemptStatus.EXPIRED, AttemptReason.EXPIRED, now)
        elif attempt.status == AttemptStatus.OPEN.value:
            _close(attempt, AttemptStatus.CANCELLED, AttemptReason.CANCELLED_BY_CUSTOMER, now)
        return attempt


def checkout_attempts_expire(*, now: datetime | None = None) -> int:
    """The sweep: close open attempts past their time. Confirm checks the time itself, so this
    only keeps statuses true for lookups. Returns how many were closed."""
    now = now or timezone.now()
    due = CheckoutAttempt.objects.filter(
        status=AttemptStatus.OPEN.value, expires_at__lte=now
    ).values("pk")[:EXPIRE_BATCH]
    # The status is in the UPDATE's own filter: an attempt a confirm committed while this waited
    # for its row is re-checked after the wait and left alone.
    return CheckoutAttempt.objects.filter(pk__in=due, status=AttemptStatus.OPEN.value).update(
        status=AttemptStatus.EXPIRED.value,
        reason=AttemptReason.EXPIRED.value,
        decided_at=now,
        updated_at=now,
    )


def checkout_attempts_purge(*, now: datetime | None = None) -> int:
    """Delete attempts that ended without orders: 30 days after they ended, or at once if the
    account has been deleted. Committed ones stay with their orders. Returns how many."""
    now = now or timezone.now()
    due = CheckoutAttempt.objects.filter(
        Q(decided_at__lte=now - ENDED_ATTEMPT_RETENTION) | Q(customer__deleted_at__isnull=False),
        status__in=_ENDED_WITHOUT_ORDERS,
    ).values("pk")[:RETENTION_BATCH]
    deleted, _ = CheckoutAttempt.objects.filter(pk__in=due).delete()
    return deleted


def checkout_attempts_anonymise() -> int:
    """Blank the address and the note in the attempts a deleted account still has: committed
    ones, kept with their orders, and an open one until it expires. Account deletion cannot do
    it, since users sits below orders, so the sweep does. Returns how many were blanked."""
    # Every key a stored address has, all empty, so the quote still reads as an address.
    blank = dict.fromkeys(address_snapshot(Address()), "")
    due = list(
        CheckoutAttempt.objects.filter(customer__deleted_at__isnull=False)
        .exclude(snapshot__address=blank, snapshot__note="")
        .only("pk", "snapshot")[:RETENTION_BATCH]
    )
    now = timezone.now()
    for attempt in due:
        attempt.snapshot = {**attempt.snapshot, "address": blank, "note": ""}
        attempt.updated_at = now
    CheckoutAttempt.objects.bulk_update(due, ["snapshot", "updated_at"])
    return len(due)
