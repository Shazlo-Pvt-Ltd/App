"""Firebase App Check: is this request from our genuine, unmodified app?

The app gets a short-lived token from Google (Play Integrity on Android) and sends it as
`X-Firebase-AppCheck`. Like ID tokens, it is a signed statement that Core checks locally against
Google's published public keys, with no call to Google per request. The keys are published as a
JWKS rather than as certificates, and are kept by the same KeyCache as the ID-token keys.

B7a is monitor mode: every operation's token is checked, the outcome is counted (to learn how
many genuine requests carry a valid token before anything is refused) and failures are logged.
Nothing is refused here, and the check never waits for Google once the keys are in memory.
Enforcement (B7b) comes once at least 99% of mutations carry a valid token over a 7-day monitor.
"""

import enum
from collections.abc import Callable
from datetime import UTC, datetime
from functools import cache
from typing import Any

import httpx
import jwt
import structlog
from asgiref.sync import sync_to_async
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicKey
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from jwt.types import Options

from shazlo.auth.firebase import FetchedKeys, KeyCache, KeySourceError, _max_age
from shazlo.auth.identity import AuthUnavailable, InvalidToken
from shazlo.core.observability.metrics import meter

# structlog, not logging: production's JSON formatter drops stdlib `extra=` fields, and the
# fields are the point of these lines.
logger = structlog.get_logger(__name__)

HEADER = "X-Firebase-AppCheck"
ISSUER_PREFIX = "https://firebaseappcheck.googleapis.com/"
MAX_APP_ID_LENGTH = 256  # Firebase app ids are about 50 characters
MAX_LOGGED_OPERATION_NAME = 100  # characters; the client chooses the name
REQUIRED_CLAIMS = ["exp", "sub", "aud", "iss"]

REQUESTS = meter.create_counter(
    "app_check.requests",
    unit="{request}",
    description="GraphQL operations by App Check outcome and operation type",
)


class Outcome(enum.Enum):
    VALID = "valid"
    MISSING = "missing"
    INVALID = "invalid"
    EXPIRED = "expired"
    UNAVAILABLE = "unavailable"  # Google's keys could not be fetched: the app is not to blame
    ERROR = "error"  # the check itself failed (a bug in Core), logged with its traceback


# --- fetching the keys ----------------------------------------------------------------


def _rsa_keys(document: Any) -> dict[str, RSAPublicKey]:
    entries = document.get("keys") if isinstance(document, dict) else None
    if not isinstance(entries, list):
        raise ValueError("expected an object with a list of keys")
    keys: dict[str, RSAPublicKey] = {}
    for entry in entries:
        if not isinstance(entry, dict) or entry.get("kty") != "RSA":
            continue  # only RSA keys can check an RS256 signature
        kid = entry.get("kid")
        if not isinstance(kid, str) or not kid:
            continue  # no token can name it, so it can never be used
        key = jwt.PyJWK(entry, algorithm="RS256").key
        if not isinstance(key, RSAPublicKey):
            raise ValueError("not an RSA public key")
        keys[kid] = key
    if not keys:
        raise ValueError("no usable keys")
    return keys


class JwksKeySource:
    """Downloads the App Check public keys, published as a JSON Web Key Set."""

    def __init__(
        self,
        url: str,
        *,
        timeout: float = 3.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._url = url
        self._timeout = timeout
        self._transport = transport  # tests pass a fake network here

    def fetch(self) -> FetchedKeys:
        try:
            with httpx.Client(transport=self._transport, timeout=self._timeout) as client:
                response = client.get(self._url)
                response.raise_for_status()
                keys = _rsa_keys(response.json())
        except (httpx.HTTPError, jwt.PyJWTError, ValueError, TypeError) as error:
            raise KeySourceError(f"could not fetch App Check keys: {error}") from error
        return FetchedKeys(keys, _max_age(response.headers.get("cache-control", "")))


# --- checking a token -----------------------------------------------------------------


class AppCheckVerifier:
    """Checks an App Check token the way Google documents for custom backends: RS256 with the
    key named by `kid`, typ JWT, issued by App Check for our project number, our project number
    in the audience, not expired. Returns the app id (`sub`).

    Keys are looked up without waiting for Google (KeyCache.key_now): right for monitoring.
    Refusing requests on the answer (B7b) may want key_for, which waits to be sure."""

    def __init__(
        self,
        keys: KeyCache,
        *,
        project_number: str,
        leeway_seconds: int = 10,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        if not project_number:
            raise ImproperlyConfigured("FIREBASE_PROJECT_NUMBER must be set to check App Check")
        self._keys = keys
        self._issuer = f"{ISSUER_PREFIX}{project_number}"
        self._audience = f"projects/{project_number}"
        self._leeway = leeway_seconds
        self._now = now

    def verify(self, token: str) -> str:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.InvalidTokenError:
            raise InvalidToken("invalid") from None
        kid = header.get("kid")
        # Only RS256, as with ID tokens: this closes "alg: none" and "the public key as an HMAC
        # password" before any key is looked at.
        if header.get("alg") != "RS256" or header.get("typ") != "JWT":
            raise InvalidToken("invalid")
        if not isinstance(kid, str) or not kid:
            raise InvalidToken("invalid")

        key = self._keys.key_now(kid)
        try:
            claims = self._decode(token, key, {"require": REQUIRED_CLAIMS})
        except jwt.ExpiredSignatureError:
            raise InvalidToken(self._expired_or_invalid(token, key)) from None
        except jwt.InvalidTokenError:
            raise InvalidToken("invalid") from None
        return _app_id(claims)

    def _decode(self, token: str, key: RSAPublicKey, options: Options) -> dict[str, Any]:
        claims: dict[str, Any] = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            audience=self._audience,  # the token's audience is a list that must include it
            issuer=self._issuer,
            leeway=self._leeway,
            options=options,
        )
        return claims

    def _expired_or_invalid(self, token: str, key: RSAPublicKey) -> str:
        """PyJWT checks expiry before the issuer and audience, so an expired token minted for
        another project raises "expired" too. Only an expired token that is otherwise ours is
        reported as expired: that one means our app sent a stale token."""
        try:
            _app_id(self._decode(token, key, {"require": REQUIRED_CLAIMS, "verify_exp": False}))
        except (jwt.InvalidTokenError, InvalidToken):
            return "invalid"
        return "expired"


def _app_id(claims: dict[str, Any]) -> str:
    app_id = claims["sub"]
    if not isinstance(app_id, str) or not 0 < len(app_id) <= MAX_APP_ID_LENGTH:
        raise InvalidToken("invalid")
    return app_id


@cache
def get_app_check_verifier() -> AppCheckVerifier:
    """The verifier built from settings, shared by the whole process."""
    return AppCheckVerifier(
        KeyCache(
            JwksKeySource(settings.FIREBASE_APP_CHECK_JWKS_URL),
            min_refetch_interval=settings.FIREBASE_KEY_MIN_REFETCH_SECONDS,
            max_stale=settings.FIREBASE_KEY_MAX_STALE_SECONDS,
        ),
        project_number=settings.FIREBASE_PROJECT_NUMBER,
        leeway_seconds=settings.FIREBASE_CLOCK_SKEW_SECONDS,
    )


def _outcome(token: str) -> Outcome:
    try:
        get_app_check_verifier().verify(token)
    except InvalidToken as error:
        return Outcome.EXPIRED if error.extra.get("reason") == "expired" else Outcome.INVALID
    except AuthUnavailable:
        return Outcome.UNAVAILABLE
    return Outcome.VALID


# --- monitor mode (B7a) ---------------------------------------------------------------


async def _observed_outcome(token: str | None) -> Outcome:
    if not token:
        return Outcome.MISSING
    try:
        # Off the event loop: a new process's first check waits for Google's keys.
        return await sync_to_async(_outcome, thread_sensitive=False)(token)
    except Exception:
        # The monitor runs before every operation: a bug in it must not fail the operation.
        logger.exception("App Check check failed")
        return Outcome.ERROR


async def app_check_observe(token: str | None, *, operation_type: str, operation: str) -> None:
    """Check one operation's token, count the outcome and log it unless it is valid. Never
    refuses anything and never raises."""
    outcome = await _observed_outcome(token)
    REQUESTS.add(1, {"outcome": outcome.value, "operation_type": operation_type})
    if outcome is not Outcome.VALID:
        # The token is never logged: it is a credential until it expires.
        logger.info(
            "App Check token not valid",
            outcome=outcome.value,
            operation_type=operation_type,
            operation=operation[:MAX_LOGGED_OPERATION_NAME],
        )
