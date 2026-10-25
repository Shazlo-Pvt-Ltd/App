"""Finishing an account deletion: removing the person's Firebase user.

Deleting an account commits in Core first (the person is locked out at once). The Firebase
user is removed afterwards, and a deletion that has not finished is easy to find:

    users.deleted_at IS NOT NULL  AND  users.external_auth_id IS NOT NULL

Everything here is safe to run twice, so a lost job, a Firebase outage or a Redis loss only
delays the clean-up; the sweep (manage.py finish_firebase_deletions) picks up what is left.
"""

import logging
import uuid

from shazlo.auth.identity_admin import AdminError, IdentityAdmin, get_identity_admin
from shazlo.users.models import User

logger = logging.getLogger(__name__)


def pending_deletion_ids(limit: int = 100) -> list[uuid.UUID]:
    return list(
        User.objects.filter(deleted_at__isnull=False, external_auth_id__isnull=False)
        .order_by("deleted_at")
        .values_list("id", flat=True)[:limit]
    )


def finish_firebase_deletion(user_id: uuid.UUID, admin: IdentityAdmin | None = None) -> bool:
    """Delete this user's Firebase user, then clear the id from the Core row. True when done
    (or when there was nothing to do), False if it must be retried."""
    user = User.objects.filter(
        pk=user_id, deleted_at__isnull=False, external_auth_id__isnull=False
    ).first()
    if user is None or user.external_auth_id is None:
        return True
    admin = admin or get_identity_admin()
    if admin is None:
        logger.error(
            "Firebase deletion not configured, leaving it pending", extra={"user": str(user_id)}
        )
        return False
    try:
        admin.delete_user(user.external_auth_id)
    except AdminError:
        logger.error("Firebase deletion failed, will retry", exc_info=True)
        return False
    # Only after Firebase has confirmed: the id is free again and the deletion is complete.
    User.objects.filter(pk=user.pk).update(external_auth_id=None)
    return True


def sweep_pending_deletions(
    limit: int = 100, admin: IdentityAdmin | None = None
) -> tuple[int, int]:
    """Try every pending deletion. Returns (finished, still pending)."""
    finished = failed = 0
    for user_id in pending_deletion_ids(limit):
        if finish_firebase_deletion(user_id, admin):
            finished += 1
        else:
            failed += 1
    return finished, failed


def enqueue_firebase_deletion(user_id: uuid.UUID) -> None:
    """Called right after an account deletion commits.

    There is no background worker yet (it arrives with Phase 2), so this only records that a
    deletion is waiting; the sweep command does the work and can run from a scheduler. When
    Celery is wired in, this becomes a task that calls finish_firebase_deletion with retries.
    """
    logger.info("Firebase deletion waiting for the sweep", extra={"user": str(user_id)})
