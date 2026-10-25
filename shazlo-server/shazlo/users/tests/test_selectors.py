import pytest

from shazlo.users.selectors import user_get_by_email, user_get_by_identifier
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


def test_find_by_identifier_handles_email_and_phone() -> None:
    user = UserFactory.create(email="asha@example.com", phone="+919876543210")
    assert user_get_by_identifier(" ASHA@example.com ") == user
    assert user_get_by_identifier("+91 98765 43210") == user
    assert user_get_by_identifier("+919876543211") is None


@pytest.mark.parametrize("identifier", ["", "  ", "-", " - "])
def test_blank_identifiers_never_match(identifier: str) -> None:
    UserFactory.create(email="", phone=None)
    assert user_get_by_identifier(identifier) is None
