"""guests_purge: delete guests nobody uses any more (docs/auth-firebase-design.md section 6).

Anyone who opens the app once gets a guest row, so without this the users table only grows. It is
here, above every other app, because "nobody uses it" is a question about swipes.
"""

import time
import uuid
from datetime import datetime, timedelta

from django.db import transaction
from django.db.models import PROTECT, Exists, OuterRef, QuerySet
from django.utils import timezone

from shazlo.auth.session import forget_identity
from shazlo.feed.models import SwipeEvent
from shazlo.users.models import User

# A guest goes when they were created, and last swiped, longer ago than this.
GUEST_LIFETIME = timedelta(days=60)
# One transaction deletes at most this many, so it never holds its locks for long.
BATCH = 1000
# A run starts no new batch after this long; what is left waits for the next day's run.
RUN_SECONDS = 200


def old_guests(now: datetime) -> QuerySet[User]:
    cutoff = now - GUEST_LIFETIME
    recent_swipes = SwipeEvent.objects.filter(user=OuterRef("pk"), created_at__gte=cutoff)
    guests = User.objects.filter(
        ~Exists(recent_swipes),
        is_guest=True,
        created_at__lt=cutoff,
        is_staff=False,
        deleted_at__isnull=True,  # a deleted account's row stays until its Firebase user is gone
    )
    # Orders, checkout attempts and reviews may not lose their person. A guest can have none, but
    # one that did would otherwise fail the whole batch, every day.
    for relation in User._meta.related_objects:
        if relation.on_delete is PROTECT:
            theirs = {relation.field.name: OuterRef("pk")}
            guests = guests.filter(
                ~Exists(relation.related_model._default_manager.filter(**theirs))
            )
    return guests


def guests_purge(*, now: datetime | None = None) -> int:
    """Delete them with their swipes, taste, profile and devices. Returns how many.

    Their anonymous Firebase user is left alone: it holds no personal data, and if the person does
    come back its token still works and the app gets a new guest (startSession).
    """
    now = now or timezone.now()
    started = time.monotonic()
    total = 0
    while True:
        found, deleted = _purge_batch(now)
        total += deleted
        if found < BATCH or time.monotonic() - started > RUN_SECONDS:
            return total


def _purge_batch(now: datetime) -> tuple[int, int]:
    """One batch: how many were found, and how many of them were deleted."""
    uids: list[str | None]
    with transaction.atomic():
        # A row someone else holds (a sign-up, a swipe being stored) is in use: skip it.
        locked: list[uuid.UUID] = list(
            old_guests(now)
            .select_for_update(of=("self",), skip_locked=True)
            .order_by("created_at")
            .values_list("pk", flat=True)[:BATCH]
        )
        # Asked again now that the rows are held: a swipe may have been stored in between, and
        # from here on a new one has to wait for this transaction.
        guests = old_guests(now).filter(pk__in=locked)
        uids = list(guests.values_list("external_auth_id", flat=True))
        guests.delete()
    for uid in uids:
        if uid is not None:
            forget_identity(uid)
    return len(locked), len(uids)
