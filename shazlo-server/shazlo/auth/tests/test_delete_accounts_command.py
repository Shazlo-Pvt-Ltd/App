"""manage.py delete_accounts: for people who deleted their account after the backup that was
restored (docs/runbooks/backup.md)."""

import uuid
from io import StringIO

import pytest
from django.core.management import CommandError, call_command

from shazlo.auth import session
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


def run(*ids: object) -> str:
    out = StringIO()
    call_command("delete_accounts", *map(str, ids), stdout=out)
    return out.getvalue()


def test_the_person_is_erased_and_locked_out(monkeypatch: pytest.MonkeyPatch) -> None:
    revoked: list[str] = []
    forgotten: list[str] = []
    monkeypatch.setattr("shazlo.auth.services.revoke_tokens_issued_before_now", revoked.append)
    monkeypatch.setattr("shazlo.auth.services.forget_identity", forgotten.append)
    user = UserFactory.create(external_auth_id="uid-back", email="back@example.com")
    other = UserFactory.create(external_auth_id="uid-other", email="other@example.com")

    assert "1 deleted" in run(user.pk)

    user.refresh_from_db()
    other.refresh_from_db()
    assert user.deleted_at is not None
    assert user.email != "back@example.com"
    assert user.external_auth_id == "uid-back"  # the sweep removes the Firebase user, then this
    assert (revoked, forgotten) == (["uid-back"], ["uid-back"])
    assert (other.deleted_at, other.email) == (None, "other@example.com")


def test_running_it_again_changes_nothing() -> None:
    user = UserFactory.create(external_auth_id="uid-back")
    run(user.pk)
    user.refresh_from_db()
    first = user.deleted_at
    assert "0 deleted, 1 already were" in run(user.pk)
    user.refresh_from_db()
    assert user.deleted_at == first


def test_one_wrong_id_and_nobody_is_deleted() -> None:
    user = UserFactory.create()
    missing = uuid.uuid4()
    with pytest.raises(CommandError, match=str(missing)):
        run(user.pk, missing)
    user.refresh_from_db()
    assert user.deleted_at is None
    with pytest.raises(CommandError):
        run("not-an-id")


def test_staff_are_not_deleted_this_way() -> None:
    boss = UserFactory.create(is_staff=True)
    with pytest.raises(CommandError, match="staff"):
        run(boss.pk)
    boss.refresh_from_db()
    assert boss.deleted_at is None


def test_a_real_token_stops_working() -> None:
    user = UserFactory.create(external_auth_id=f"uid-{uuid.uuid4().hex}")
    run(user.pk)
    assert session.state().get(session._floor_key(str(user.external_auth_id)))
