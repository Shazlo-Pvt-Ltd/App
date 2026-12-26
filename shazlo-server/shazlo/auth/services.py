"""The account lifecycle: start_session, complete_sign_up, delete_account.

Who the person is comes from the identity provider (see session.py). These functions take the
verified identity, never request fields, so nothing a client sends can name another account.
The one exception, delete_accounts, is for manage.py only.
"""

import uuid
from collections.abc import Sequence
from functools import partial

from django.db import transaction

from shazlo.auth.deletion import enqueue_firebase_deletion
from shazlo.auth.identity import InvalidToken, VerifiedIdentity
from shazlo.auth.session import (
    forget_identity,
    require_recent_sign_in,
    revoke_tokens_issued_before_now,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import Gender, User
from shazlo.users.services import user_anonymise, user_complete_sign_up, user_get_or_create_guest


def start_session(identity: VerifiedIdentity) -> User:
    """The Core user for this identity, creating a guest the first time it is seen.

    Idempotent and safe under simultaneous calls. It is the only operation that creates users.
    """
    user = user_get_or_create_guest(identity.uid)
    if not user.is_active or user.deleted_at is not None:
        raise InvalidToken("account_deleted")
    return user


def complete_sign_up(
    identity: VerifiedIdentity,
    user_id: uuid.UUID,
    *,
    terms_version: str,
    privacy_version: str,
    birth_year: int | None,
    gender: Gender = Gender.UNSPECIFIED,
    first_name: str = "",
) -> User:
    """Turn the signed-in guest into a customer.

    The phone number and email come from the verified token. The person must have linked a
    phone, Google or a verified email and password (an anonymous sign-in proves nothing),
    signed in within the last few minutes, and accepted the terms and privacy policy.
    """
    if identity.provider == "anonymous":
        raise ApplicationError(
            "Verify your phone number or sign in with Google first",
            {"code": "verification_required"},
        )
    phone = identity.phone
    email = identity.email if identity.email_verified else None
    if phone is None and email is None:
        if identity.provider == "password" and identity.email:
            # An email and password account starts unverified: the person must click the link in
            # the email first. Said before the recency rule, so someone who simply has not
            # verified yet is told that, not asked to sign in again.
            raise ApplicationError(
                "Verify your email address first", {"code": "email_not_verified"}
            )
        raise ApplicationError(
            "Verify your phone number or sign in with Google first",
            {"code": "verification_required"},
        )
    require_recent_sign_in(identity)
    user = user_complete_sign_up(
        user_id,
        phone=phone,
        email=email,
        first_name=first_name,
        gender=gender,
        birth_year=birth_year,
        terms_version=terms_version,
        privacy_version=privacy_version,
    )
    forget_identity(identity.uid)  # the cached role said "guest"
    return user


def delete_account(identity: VerifiedIdentity, user_id: uuid.UUID) -> None:
    """Delete the signed-in person's account.

    One transaction anonymises the Core row. Then the person is locked out everywhere at once
    (the revocation floor and the dropped cache entry), and the Firebase user is removed by
    the deletion job. If anything after the commit fails, the row is already inactive.
    """
    require_recent_sign_in(identity)
    with transaction.atomic():
        user = User.objects.select_for_update().filter(pk=user_id).first()
        if user is None:
            raise InvalidToken("account_deleted")
        if user.deleted_at is None:
            user_anonymise(user)
            transaction.on_commit(partial(enqueue_firebase_deletion, user.id))
    revoke_tokens_issued_before_now(identity.uid)
    forget_identity(identity.uid)


def delete_accounts(user_ids: Sequence[uuid.UUID]) -> int:
    """Delete these accounts without the person being there: they asked before a backup was
    restored, and it brought them back. All or none. Returns how many were not deleted yet."""
    with transaction.atomic():
        users = list(User.objects.select_for_update().filter(pk__in=user_ids).order_by("pk"))
        if missing := set(user_ids) - {user.pk for user in users}:
            raise ApplicationError(f"no such account: {', '.join(sorted(map(str, missing)))}")
        if any(user.is_staff for user in users):
            raise ApplicationError("one of these is staff: use the admin")
        waiting = [user for user in users if user.deleted_at is None]
        uids = [user.external_auth_id for user in waiting if user.external_auth_id]
        for user in waiting:
            user_anonymise(user)
            transaction.on_commit(partial(enqueue_firebase_deletion, user.id))
    for uid in uids:
        revoke_tokens_issued_before_now(uid)
        forget_identity(uid)
    return len(waiting)
