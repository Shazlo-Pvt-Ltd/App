"""User writes: user_create_guest now; later user_update, user_deactivate."""

import uuid

from django.db import transaction

from shazlo.users.models import User, UserProfile


@transaction.atomic
def user_create_guest() -> User:
    """Create an anonymous guest: no email, no phone, and a password nobody can use.

    Signing up later upgrades this same row, so the guest's swipes carry over.
    """
    user_id = uuid.uuid4()
    user = User(
        id=user_id,
        username=f"guest-{user_id.hex}",  # AbstractUser needs a unique username
        is_guest=True,
    )
    user.set_unusable_password()
    user.save()
    UserProfile.objects.create(user=user)
    return user
