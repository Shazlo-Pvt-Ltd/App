"""Deleting a person's Firebase user, behind a small interface.

Only account deletion needs to talk to Firebase as an administrator. It uses a service
account (a key file kept as a deployment secret, never in the repository) to call the
Identity Toolkit admin API. Nothing here runs per request.

The endpoint and body follow the Identity Toolkit admin API; confirm them against the real
project during the end-to-end test (docs/auth-firebase-design.md, "to verify").
"""

import logging
from collections.abc import Callable
from functools import cache
from typing import Protocol

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)

DELETE_URL = "https://identitytoolkit.googleapis.com/v1/projects/{project_id}/accounts:delete"
SCOPE = "https://www.googleapis.com/auth/cloud-platform"


class AdminError(Exception):
    """Firebase could not be asked, or refused. The deletion stays pending and is retried."""


class IdentityAdmin(Protocol):
    def delete_user(self, uid: str) -> None:
        """Delete the Firebase user. Deleting one that is already gone counts as success."""
        ...


class GoogleIdentityAdmin:
    def __init__(
        self,
        project_id: str,
        access_token: Callable[[], str],
        *,
        timeout: float = 5.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._url = DELETE_URL.format(project_id=project_id)
        self._access_token = access_token
        self._timeout = timeout
        self._transport = transport  # tests pass a fake network here

    def delete_user(self, uid: str) -> None:
        try:
            token = self._access_token()
            with httpx.Client(transport=self._transport, timeout=self._timeout) as client:
                response = client.post(
                    self._url, json={"localId": uid}, headers={"Authorization": f"Bearer {token}"}
                )
        except Exception as error:  # the token provider can fail in many ways
            raise AdminError(f"could not call Firebase: {error}") from error
        if response.status_code == 200:
            return
        if response.status_code == 400 and "USER_NOT_FOUND" in response.text:
            return  # already deleted, which is what we wanted
        raise AdminError(f"Firebase answered {response.status_code}")


def _service_account_token(path: str) -> Callable[[], str]:
    from google.auth.transport.requests import Request
    from google.oauth2 import service_account

    credentials = service_account.Credentials.from_service_account_file(path, scopes=[SCOPE])

    def token() -> str:
        if not credentials.valid:
            credentials.refresh(Request())
        return str(credentials.token)

    return token


@cache
def get_identity_admin() -> IdentityAdmin | None:
    """The admin built from settings, or None when no service account is configured (then
    deletions simply stay pending until one is)."""
    if not settings.FIREBASE_SERVICE_ACCOUNT_FILE or not settings.FIREBASE_PROJECT_ID:
        return None
    return GoogleIdentityAdmin(
        settings.FIREBASE_PROJECT_ID, _service_account_token(settings.FIREBASE_SERVICE_ACCOUNT_FILE)
    )
