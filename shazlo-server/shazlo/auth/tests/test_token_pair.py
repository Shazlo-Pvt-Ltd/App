import uuid
from datetime import timedelta

import pytest
from django.conf import settings
from django.db import IntegrityError
from django.utils import timezone

from shazlo.auth.jwt import decode_access_token
from shazlo.auth.models import RefreshToken
from shazlo.auth.services import hash_refresh_token, issue_token_pair
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


def test_the_access_token_names_the_user_and_a_customer_role() -> None:
    user = UserFactory.create(is_guest=False)
    claims = decode_access_token(issue_token_pair(user).access_token)
    assert (claims.user_id, claims.role) == (user.id, "customer")


def test_a_guest_gets_the_guest_role() -> None:
    user = UserFactory.create(is_guest=True)
    assert decode_access_token(issue_token_pair(user).access_token).role == "guest"


def test_only_the_hash_of_the_refresh_token_is_stored() -> None:
    pair = issue_token_pair(UserFactory.create())
    stored = RefreshToken.objects.get()
    assert stored.token_hash == hash_refresh_token(pair.refresh_token)
    assert pair.refresh_token not in stored.token_hash
    assert len(stored.token_hash) == 64


def test_refresh_tokens_are_unique_and_unguessable() -> None:
    user = UserFactory.create()
    first, second = issue_token_pair(user), issue_token_pair(user)
    assert first.refresh_token != second.refresh_token
    assert len(first.refresh_token) >= 43  # 32 random bytes, base64url


def test_a_login_starts_a_new_family() -> None:
    user = UserFactory.create()
    issue_token_pair(user)
    issue_token_pair(user)
    assert RefreshToken.objects.values("family_id").distinct().count() == 2


def test_passing_a_family_keeps_the_chain_linked() -> None:
    user = UserFactory.create()
    family = uuid.uuid4()
    issue_token_pair(user, family_id=family)
    issue_token_pair(user, family_id=family)
    assert set(RefreshToken.objects.values_list("family_id", flat=True)) == {family}


def test_the_refresh_token_expires_after_the_configured_time() -> None:
    before = timezone.now()
    issue_token_pair(UserFactory.create())
    expires_at = RefreshToken.objects.get().expires_at
    assert before + settings.JWT_REFRESH_TTL <= expires_at
    assert expires_at <= timezone.now() + settings.JWT_REFRESH_TTL


def test_a_new_refresh_token_is_neither_used_nor_revoked() -> None:
    issue_token_pair(UserFactory.create())
    stored = RefreshToken.objects.get()
    assert stored.used_at is None
    assert stored.revoked_at is None


def test_the_reported_access_expiry_matches_the_token() -> None:
    pair = issue_token_pair(UserFactory.create())
    claims = decode_access_token(pair.access_token)
    assert abs(claims.expires_at - pair.access_expires_at) < timedelta(seconds=2)


def test_the_database_refuses_a_duplicate_token_hash() -> None:
    user = UserFactory.create()
    expires = timezone.now() + timedelta(days=1)
    RefreshToken.objects.create(
        user=user, token_hash="a" * 64, family_id=uuid.uuid4(), expires_at=expires
    )
    with pytest.raises(IntegrityError):
        RefreshToken.objects.create(
            user=user, token_hash="a" * 64, family_id=uuid.uuid4(), expires_at=expires
        )
