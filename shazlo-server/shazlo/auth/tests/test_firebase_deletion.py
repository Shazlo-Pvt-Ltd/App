import io
import json
import logging
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from shazlo.auth import deletion
from shazlo.auth.deletion import (
    enqueue_firebase_deletion,
    finish_firebase_deletion,
    pending_deletion_ids,
    sweep_pending_deletions,
)
from shazlo.auth.identity_admin import AdminError, GoogleIdentityAdmin, get_identity_admin
from shazlo.auth.tests.firebase_support import new_uid
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


class FakeAdmin:
    def __init__(self, *, fail: bool = False) -> None:
        self.fail = fail
        self.deleted: list[str] = []

    def delete_user(self, uid: str) -> None:
        if self.fail:
            raise AdminError("firebase is down")
        self.deleted.append(uid)


def pending(uid: str | None = None, *, minutes_after_midnight: int = 0) -> User:
    """An account that was deleted in Core whose Firebase user is still there."""
    deleted_at = datetime(2026, 10, 25, tzinfo=UTC) + timedelta(minutes=minutes_after_midnight)
    return UserFactory.create(
        external_auth_id=uid or new_uid(), is_active=False, deleted_at=deleted_at
    )


# --- finishing one deletion -----------------------------------------------------------


def test_a_confirmed_deletion_clears_the_provider_id() -> None:
    user = pending("uid-1")
    admin = FakeAdmin()
    assert finish_firebase_deletion(user.id, admin) is True
    assert admin.deleted == ["uid-1"]
    user.refresh_from_db()
    assert user.external_auth_id is None  # no longer pending


def test_a_failed_deletion_stays_pending_and_reports_it(caplog: pytest.LogCaptureFixture) -> None:
    user = pending("uid-1")
    with caplog.at_level(logging.ERROR):
        assert finish_firebase_deletion(user.id, FakeAdmin(fail=True)) is False
    user.refresh_from_db()
    assert user.external_auth_id == "uid-1"
    assert "Firebase deletion failed" in caplog.text


def test_without_a_configured_admin_the_deletion_stays_pending(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(deletion, "get_identity_admin", lambda: None)
    user = pending("uid-1")
    with caplog.at_level(logging.ERROR):
        assert finish_firebase_deletion(user.id) is False
    user.refresh_from_db()
    assert user.external_auth_id == "uid-1"
    assert "not configured" in caplog.text


def test_the_production_log_names_the_user_whose_deletion_is_left_pending(
    monkeypatch: pytest.MonkeyPatch, production_log: io.StringIO
) -> None:
    monkeypatch.setattr(deletion, "get_identity_admin", lambda: None)
    user = pending("uid-1")
    finish_firebase_deletion(user.id)
    lines = [json.loads(text) for text in production_log.getvalue().splitlines()]
    event = "Firebase deletion not configured, leaving it pending"
    [line] = [line for line in lines if line["event"] == event]
    assert line.get("user") == str(user.id)


def test_the_production_log_names_the_user_whose_deletion_failed(
    production_log: io.StringIO,
) -> None:
    user = pending("uid-1")
    finish_firebase_deletion(user.id, FakeAdmin(fail=True))
    lines = [json.loads(text) for text in production_log.getvalue().splitlines()]
    [line] = [line for line in lines if line["event"] == "Firebase deletion failed, will retry"]
    assert line.get("user") == str(user.id)
    assert line["exception"][0]["exc_type"] == "AdminError"  # the traceback is still there


def test_there_is_nothing_to_do_for_an_account_that_is_not_pending() -> None:
    admin = FakeAdmin()
    live = UserFactory.create(external_auth_id="uid-live")  # not deleted
    finished = UserFactory.create(
        external_auth_id=None, is_active=False, deleted_at="2026-10-25T10:00:00Z"
    )
    assert finish_firebase_deletion(live.id, admin) is True
    assert finish_firebase_deletion(finished.id, admin) is True
    assert admin.deleted == []  # a live account is never touched


def test_finishing_twice_is_safe() -> None:
    user = pending("uid-1")
    admin = FakeAdmin()
    finish_firebase_deletion(user.id, admin)
    finish_firebase_deletion(user.id, admin)
    assert admin.deleted == ["uid-1"]


# --- the sweep ------------------------------------------------------------------------


def test_the_sweep_finds_only_pending_deletions_oldest_first() -> None:
    later = pending(minutes_after_midnight=20)  # created first, but deleted later
    UserFactory.create(external_auth_id=new_uid())  # live
    UserFactory.create(external_auth_id=None, is_active=False, deleted_at="2026-10-25T10:00:00Z")
    earlier = pending(minutes_after_midnight=10)
    assert pending_deletion_ids() == [earlier.id, later.id]


def test_the_sweep_respects_its_limit() -> None:
    for _ in range(5):
        pending()
    assert len(pending_deletion_ids(limit=3)) == 3


def test_the_sweep_finishes_what_it_can_and_counts_the_rest() -> None:
    pending()
    pending()
    assert sweep_pending_deletions(admin=FakeAdmin()) == (2, 0)
    pending()
    assert sweep_pending_deletions(admin=FakeAdmin(fail=True)) == (0, 1)


def test_the_command_reports_and_fails_loudly_when_something_is_still_pending(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(deletion, "get_identity_admin", lambda: FakeAdmin())
    pending()
    call_command("finish_firebase_deletions")
    assert "finished 1, still pending 0" in capsys.readouterr().out

    monkeypatch.setattr(deletion, "get_identity_admin", lambda: FakeAdmin(fail=True))
    pending()
    with pytest.raises(CommandError, match="1 deletion"):
        call_command("finish_firebase_deletions")


def test_the_production_log_names_the_user_whose_deletion_waits_for_the_sweep(
    caplog: pytest.LogCaptureFixture, production_log: io.StringIO
) -> None:
    caplog.set_level(logging.INFO, logger="shazlo.auth.deletion")
    user = pending()
    enqueue_firebase_deletion(user.id)
    lines = [json.loads(text) for text in production_log.getvalue().splitlines()]
    [line] = [line for line in lines if line["event"] == "Firebase deletion waiting for the sweep"]
    assert line.get("user") == str(user.id)


# --- the Firebase admin client --------------------------------------------------------


def admin_with(handler: Any, *, token: Any = lambda: "access-token") -> GoogleIdentityAdmin:
    return GoogleIdentityAdmin("my-project", token, transport=httpx.MockTransport(handler))


def test_the_request_has_the_right_address_credentials_and_body() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.update(
            url=str(request.url),
            auth=request.headers["authorization"],
            body=json.loads(request.content),
        )
        return httpx.Response(200, json={})

    admin_with(handler).delete_user("uid-1")
    assert seen == {
        "url": "https://identitytoolkit.googleapis.com/v1/projects/my-project/accounts:delete",
        "auth": "Bearer access-token",
        "body": {"localId": "uid-1"},
    }


def test_a_user_that_is_already_gone_counts_as_deleted() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"error": {"message": "USER_NOT_FOUND"}})

    admin_with(handler).delete_user("uid-1")  # does not raise


@pytest.mark.parametrize("status", [400, 401, 403, 429, 500, 503])
def test_any_other_answer_is_an_error_so_it_is_retried(status: int) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, json={"error": {"message": "NOPE"}})

    with pytest.raises(AdminError):
        admin_with(handler).delete_user("uid-1")


def test_a_network_failure_is_an_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timed out", request=request)

    with pytest.raises(AdminError):
        admin_with(handler).delete_user("uid-1")


def test_a_failure_to_get_an_access_token_is_an_error() -> None:
    def no_token() -> str:
        raise RuntimeError("service account file is broken")

    with pytest.raises(AdminError):
        admin_with(lambda request: httpx.Response(200), token=no_token).delete_user("uid-1")


def test_no_admin_is_built_without_a_service_account(settings: Any) -> None:
    get_identity_admin.cache_clear()
    settings.FIREBASE_SERVICE_ACCOUNT_FILE = ""
    settings.FIREBASE_PROJECT_ID = "my-project"
    assert get_identity_admin() is None
    get_identity_admin.cache_clear()


def test_no_admin_is_built_without_a_project_id(settings: Any) -> None:
    get_identity_admin.cache_clear()
    settings.FIREBASE_SERVICE_ACCOUNT_FILE = "/some/key.json"
    settings.FIREBASE_PROJECT_ID = ""
    assert get_identity_admin() is None
    get_identity_admin.cache_clear()
