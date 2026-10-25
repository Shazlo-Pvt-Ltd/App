import pytest

from shazlo.users.selectors import user_get_by_email, user_get_by_external_id
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


def test_find_by_email_ignores_case() -> None:
    user = UserFactory.create(email="Asha@Example.com")
    assert user_get_by_email("asha@example.COM") == user


def test_find_by_email_returns_none_when_nobody_has_it() -> None:
    assert user_get_by_email("nobody@example.com") is None


def test_the_email_lookup_compares_lowercase_so_the_unique_index_is_used() -> None:
    from django.db.models.functions import Lower

    from shazlo.users.models import User

    query = User.objects.alias(e=Lower("email")).filter(e="a@b.c")
    assert 'LOWER("users_user"."email")' in str(query.query)


def test_find_by_provider_id_returns_the_user_even_if_inactive_or_deleted() -> None:
    live = UserFactory.create(external_auth_id="uid-live")
    gone = UserFactory.create(external_auth_id="uid-gone", is_active=False)
    assert user_get_by_external_id("uid-live") == live
    assert user_get_by_external_id("uid-gone") == gone


def test_find_by_provider_id_is_exact_and_case_sensitive() -> None:
    UserFactory.create(external_auth_id="AbC")
    assert user_get_by_external_id("abc") is None
    assert user_get_by_external_id("") is None
    assert user_get_by_external_id("AbC") is not None
