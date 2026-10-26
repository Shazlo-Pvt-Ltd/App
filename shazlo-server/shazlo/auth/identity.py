"""Who is calling, as proven by an identity provider.

The rest of Core knows only these types, never Firebase. Replacing the provider means
writing one new IdentityVerifier; nothing that uses a VerifiedIdentity changes.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from shazlo.core.exceptions import ApplicationError


class InvalidToken(ApplicationError):
    """The bearer token cannot be accepted.

    `reason` tells the app what to do: "expired" means refresh the token and retry once;
    anything else means sign in again. It never says which check failed.
    """

    def __init__(self, reason: str) -> None:
        super().__init__("Invalid or expired token", {"code": "unauthenticated", "reason": reason})


class AuthUnavailable(ApplicationError):
    """We cannot check tokens right now (the provider's keys cannot be fetched and none are
    cached). This is our problem, not the person's, so the app should retry, not sign out."""

    def __init__(self) -> None:
        super().__init__(
            "Sign-in is temporarily unavailable. Please try again shortly.",
            {"code": "service_unavailable"},
        )


@dataclass(frozen=True)
class VerifiedIdentity:
    uid: str  # the provider's stable id for this person
    provider: str  # how they signed in: "anonymous", "phone", "google.com" or "password"
    phone: str | None  # verified by the provider, E.164
    email: str | None
    email_verified: bool
    auth_time: datetime  # when the person last actually signed in
    issued_at: datetime  # when this token was issued
    expires_at: datetime


class IdentityVerifier(Protocol):
    def verify(self, token: str) -> VerifiedIdentity:
        """Return who the token proves, or raise InvalidToken or AuthUnavailable."""
        ...
