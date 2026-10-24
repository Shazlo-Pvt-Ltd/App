import pytest

from shazlo.auth import services
from shazlo.auth.jwt import decode_access_token
from shazlo.auth.models import RefreshToken
from shazlo.auth.services import guest_start, hash_refresh_token
from shazlo.users.models import User

pytestmark = pytest.mark.django_db


def test_guest_start_returns_a_guest_and_a_token_that_names_them() -> None:
    user, tokens = guest_start()
    claims = decode_access_token(tokens.access_token)
    assert user.is_guest is True
    assert (claims.user_id, claims.role) == (user.id, "guest")


def test_guest_start_stores_a_refresh_token_for_the_new_guest() -> None:
    user, tokens = guest_start()
    stored = RefreshToken.objects.get(user=user)
    assert stored.token_hash == hash_refresh_token(tokens.refresh_token)


def test_each_call_creates_a_separate_guest() -> None:
    first, _ = guest_start()
    second, _ = guest_start()
    assert first.id != second.id
    assert User.objects.filter(is_guest=True).count() == 2


def test_a_failure_while_issuing_tokens_leaves_no_orphan_guest(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail(*args: object, **kwargs: object) -> None:
        raise RuntimeError("token signing is down")

    monkeypatch.setattr(services, "issue_token_pair", fail)
    with pytest.raises(RuntimeError):
        guest_start()
    assert User.objects.count() == 0
