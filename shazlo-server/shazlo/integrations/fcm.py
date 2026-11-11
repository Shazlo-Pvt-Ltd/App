"""Firebase Cloud Messaging: send one push message to one phone.

With USE_FCM off (local development and tests) nothing leaves the machine: messages are written
to the log instead, so the rest of the system behaves the same and no test needs a network.

The request follows FCM's HTTP v1 API (POST projects/<id>/messages:send, a bearer token from a
service account with the firebase.messaging scope). It is written from the public documentation
and has NOT been run against a real Firebase project here: send one real message from staging
before relying on it. The service account that deletes Firebase users
(FIREBASE_SERVICE_ACCOUNT_FILE) is reused and must be allowed to send messages.
"""

import enum
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import cache
from typing import Protocol

import httpx
from django.conf import settings

logger = logging.getLogger(__name__)

SEND_URL = "https://fcm.googleapis.com/v1/projects/{project_id}/messages:send"
SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
TIMEOUT_SECONDS = 10.0


class FcmUnavailable(Exception):
    """FCM could not be reached, is overloaded, or our credentials need refreshing. Retry."""


class FcmRejected(Exception):
    """FCM refused the message itself (a bad payload, say). Retrying will not help."""


class SendResult(enum.Enum):
    SENT = "sent"
    INVALID_TOKEN = "invalid_token"  # noqa: S105 - not a secret: the phone is gone, forget it


@dataclass(frozen=True)
class PushMessage:
    title: str
    body: str
    data: dict[str, str] = field(default_factory=dict)


class FcmClient(Protocol):
    def send(self, token: str, message: PushMessage) -> SendResult: ...


class LoggingFcmClient:
    """Stands in for FCM when USE_FCM is off: logs what would have been sent."""

    def send(self, token: str, message: PushMessage) -> SendResult:
        logger.info("push (not sent, USE_FCM is off): %s | %s", message.title, message.body)
        return SendResult.SENT


class HttpFcmClient:
    def __init__(
        self,
        project_id: str,
        access_token: Callable[[], str],
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._url = SEND_URL.format(project_id=project_id)
        self._access_token = access_token
        self._transport = transport  # tests pass a fake network here

    def send(self, token: str, message: PushMessage) -> SendResult:
        body = {
            "message": {
                "token": token,
                "notification": {"title": message.title, "body": message.body},
                "data": message.data,
                "android": {"priority": "high"},
            }
        }
        try:
            access = self._access_token()
            with httpx.Client(transport=self._transport, timeout=TIMEOUT_SECONDS) as http:
                response = http.post(
                    self._url, json=body, headers={"Authorization": f"Bearer {access}"}
                )
        except Exception as error:  # the token provider can fail in many ways
            raise FcmUnavailable(f"could not call FCM: {error}") from error
        if response.status_code == 401:
            # Our access token was refused although its clock says it is still good (revoked,
            # or the key was rotated): make the retry fetch a new one.
            invalidate = getattr(self._access_token, "invalidate", None)
            if callable(invalidate):
                invalidate()
        return self._read(response)

    @staticmethod
    def _error_codes(response: httpx.Response) -> set[str]:
        """FCM's own error codes from an error answer (details[].errorCode), if it has any."""
        try:
            details = response.json()["error"].get("details", [])
            return {
                str(d["errorCode"]) for d in details if isinstance(d, dict) and "errorCode" in d
            }
        except (ValueError, KeyError, TypeError, AttributeError):
            return set()

    @classmethod
    def _read(cls, response: httpx.Response) -> SendResult:
        status = response.status_code
        if status == 200:
            return SendResult.SENT
        if "UNREGISTERED" in cls._error_codes(response):
            # Only this means the phone is gone. A plain 404 can be the whole project not being
            # found, and SENDER_ID_MISMATCH a token from another Firebase project (staging and
            # production mixed up): deleting phones then would wipe everyone's.
            return SendResult.INVALID_TOKEN
        if status in (401, 429) or status >= 500:
            raise FcmUnavailable(f"FCM answered {status}")
        raise FcmRejected(f"FCM answered {status}: {response.text[:200]}")


class _ServiceAccountToken:
    """An OAuth access token for FCM from a service account key, refreshed when it expires or
    when FCM refuses it."""

    def __init__(self, path: str) -> None:
        from google.oauth2 import service_account

        self._credentials = service_account.Credentials.from_service_account_file(
            path, scopes=[SCOPE]
        )

    def __call__(self) -> str:
        from google.auth.transport.requests import Request

        if not self._credentials.valid:
            self._credentials.refresh(Request())
        return str(self._credentials.token)

    def invalidate(self) -> None:
        self._credentials.token = None  # not valid without a token: the next call refreshes


def _service_account_token(path: str) -> Callable[[], str]:
    return _ServiceAccountToken(path)


def fcm_is_configured() -> bool:
    return bool(
        settings.USE_FCM and settings.FIREBASE_PROJECT_ID and settings.FIREBASE_SERVICE_ACCOUNT_FILE
    )


@cache
def _real_client() -> FcmClient:
    return HttpFcmClient(
        settings.FIREBASE_PROJECT_ID, _service_account_token(settings.FIREBASE_SERVICE_ACCOUNT_FILE)
    )


def get_fcm_client() -> FcmClient:
    """The real client when push is on and configured, otherwise the one that only logs."""
    if fcm_is_configured():
        return _real_client()
    return LoggingFcmClient()
