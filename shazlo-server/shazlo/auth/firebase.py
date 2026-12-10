"""Verify Firebase ID tokens locally, with no call to Firebase per request.

A token is a signed statement. Google publishes the public keys that check the signature, so
Core fetches them once, keeps them in memory, and verifies every request with plain maths
(docs/auth-firebase-design.md section 2). Three parts:

- GoogleKeySource: downloads the public keys.
- KeyCache: keeps them, refreshes them before they expire, and refuses to be hammered.
- FirebaseVerifier: checks a token's signature and claims against those keys.
"""

import logging
import re
import threading
import time
from collections.abc import Callable, Collection
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache
from typing import Any, Protocol

import httpx
import jwt
from cryptography import x509
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicKey
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

from shazlo.auth.identity import AuthUnavailable, IdentityVerifier, InvalidToken, VerifiedIdentity

logger = logging.getLogger(__name__)

DEFAULT_MAX_AGE_SECONDS = 3600
MIN_MAX_AGE_SECONDS = 60
MAX_MAX_AGE_SECONDS = 86400
MAX_UID_LENGTH = 128  # Firebase's own limit

# --- fetching the keys ----------------------------------------------------------------


class KeySourceError(Exception):
    """The public keys could not be fetched or understood."""


@dataclass(frozen=True)
class FetchedKeys:
    keys: dict[str, RSAPublicKey]  # key id to public key
    max_age_seconds: int  # how long Google says these keys may be kept


class KeySource(Protocol):
    def fetch(self) -> FetchedKeys: ...


def _max_age(cache_control: str) -> int:
    match = re.search(r"max-age=(\d+)", cache_control)
    seconds = int(match.group(1)) if match else DEFAULT_MAX_AGE_SECONDS
    return min(max(seconds, MIN_MAX_AGE_SECONDS), MAX_MAX_AGE_SECONDS)


def _public_key(pem: str) -> RSAPublicKey:
    key = x509.load_pem_x509_certificate(pem.encode()).public_key()
    if not isinstance(key, RSAPublicKey):
        raise ValueError("not an RSA key")
    return key


class GoogleKeySource:
    """Downloads Google's published certificates and reads the public key from each."""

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
                certificates = response.json()
            if not isinstance(certificates, dict) or not certificates:
                raise ValueError("expected a non-empty object of key id to certificate")
            keys = {str(kid): _public_key(pem) for kid, pem in certificates.items()}
        except (httpx.HTTPError, ValueError, TypeError, AttributeError) as error:
            raise KeySourceError(f"could not fetch signing keys: {error}") from error
        return FetchedKeys(keys, _max_age(response.headers.get("cache-control", "")))


# --- keeping the keys -----------------------------------------------------------------


def _spawn_thread(work: Callable[[], None]) -> None:
    threading.Thread(target=work, daemon=True, name="firebase-key-refresh").start()


class KeyCache:
    """Public keys in memory.

    - Normal case: a key is found in memory, no I/O, no waiting.
    - Shortly before the keys expire, the next request starts a refresh in the background
      and still uses the current keys, so nobody waits for Google.
    - After expiry, or for a key id we have never seen, the request refreshes first. Only
      one refresh runs at a time, and attempts are at least `min_refetch_interval` apart,
      so a flood of forged key ids (or an outage) cannot hammer Google.
    - If Google cannot be reached, expired keys are still used for up to `max_stale`
      seconds, then verification fails closed (AuthUnavailable).
    """

    def __init__(
        self,
        source: KeySource,
        *,
        clock: Callable[[], float] = time.monotonic,
        refresh_ahead: float = 60.0,
        min_refetch_interval: float = 30.0,
        max_stale: float = 6 * 3600.0,
        spawn: Callable[[Callable[[], None]], None] = _spawn_thread,
    ) -> None:
        self._source = source
        self._clock = clock
        self._refresh_ahead = refresh_ahead
        self._min_refetch_interval = min_refetch_interval
        self._max_stale = max_stale
        self._spawn = spawn

        self._lock = threading.Lock()
        # Replaced as a whole, never edited in place, so readers need no lock.
        self._keys: dict[str, RSAPublicKey] = {}
        self._fresh_until = 0.0
        self._refresh_at = 0.0
        self._last_attempt = float("-inf")
        self._generation = 0  # counts successful refreshes
        self._refreshing = False

    def key_for(self, kid: str) -> RSAPublicKey:
        now = self._clock()
        key = self._keys.get(kid)
        if key is not None and now < self._fresh_until:
            if now >= self._refresh_at:
                self._refresh_in_background()
            return key

        # The key is unknown, or the keys have expired: refresh before answering.
        refreshed = self._refresh(self._generation)
        key = self._keys.get(kid)
        if key is not None and refreshed:
            return key
        if key is not None:
            # Known but expired, and Google cannot be reached right now.
            if now - self._fresh_until <= self._max_stale:
                logger.warning("using expired Firebase signing keys, refresh is failing")
                return key
            raise AuthUnavailable
        if not self._keys:
            raise AuthUnavailable  # never had any keys, so nothing can be checked
        raise InvalidToken("invalid")  # a key id nobody published

    def key_now(self, kid: str) -> RSAPublicKey:
        """Like key_for, but never waits for Google, except for a new process's first fetch
        (otherwise its first requests would all look like an outage).

        For a caller that only observes, such as the App Check monitor, whose check must not add
        a network wait to the operation it watches. Anything to fetch is fetched in the
        background, and the answer comes from memory: a fresh key, or an expired one within
        `max_stale`. A key id the fresh keys lack is InvalidToken, as in key_for, though a
        just-rotated key is then refused until the refresh behind it lands. Otherwise
        AuthUnavailable.
        """
        if self._last_attempt == float("-inf"):
            return self.key_for(kid)
        now = self._clock()
        key = self._keys.get(kid)
        fresh = now < self._fresh_until
        if key is None or now >= self._refresh_at:
            self._refresh_in_background()
        if key is not None and now - self._fresh_until <= self._max_stale:
            return key
        if fresh:
            raise InvalidToken("invalid")
        raise AuthUnavailable

    def _refresh_in_background(self) -> None:
        # Too soon after the last attempt the refresh would do nothing, so no thread is started.
        if self._refreshing or self._clock() - self._last_attempt < self._min_refetch_interval:
            return
        self._refreshing = True
        seen = self._generation

        def work() -> None:
            try:
                self._refresh(seen)
            finally:
                self._refreshing = False

        self._spawn(work)

    def _refresh(self, seen_generation: int) -> bool:
        """Fetch new keys. Returns False if that did not happen (failed, or too soon after
        the last attempt). `seen_generation` lets callers that waited on the lock notice that
        another request already refreshed, so only one fetch happens."""
        with self._lock:
            if self._generation != seen_generation:
                return True
            now = self._clock()
            if now - self._last_attempt < self._min_refetch_interval:
                return False
            self._last_attempt = now
            try:
                fetched = self._source.fetch()
            except KeySourceError:
                logger.error("could not refresh Firebase signing keys", exc_info=True)
                return False
            now = self._clock()
            self._keys = fetched.keys
            self._fresh_until = now + fetched.max_age_seconds
            self._refresh_at = self._fresh_until - min(
                self._refresh_ahead, fetched.max_age_seconds / 2
            )
            self._generation += 1
            return True


# --- checking a token -----------------------------------------------------------------


def _timestamp(value: Any) -> datetime:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise InvalidToken("invalid")
    try:
        return datetime.fromtimestamp(value, UTC)
    except (OverflowError, OSError, ValueError):
        raise InvalidToken("invalid") from None


class FirebaseVerifier:
    """Checks a Firebase ID token the way Google documents: RS256 signature with the key
    named by `kid`, issuer, audience (our project id), expiry, issue time, sign-in time and
    a non-empty subject, plus our own allow-list of sign-in methods."""

    def __init__(
        self,
        keys: KeyCache,
        *,
        project_id: str,
        allowed_providers: Collection[str],
        leeway_seconds: int = 10,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        if not project_id:
            raise ImproperlyConfigured("FIREBASE_PROJECT_ID must be set to verify sign-ins")
        self._keys = keys
        self._project_id = project_id
        self._issuer = f"https://securetoken.google.com/{project_id}"
        self._allowed_providers = frozenset(allowed_providers)
        self._leeway = leeway_seconds
        self._now = now

    def verify(self, token: str) -> VerifiedIdentity:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.InvalidTokenError:
            raise InvalidToken("invalid") from None
        kid = header.get("kid")
        # Only RS256. Refusing everything else closes the "alg: none" and
        # "sign with the public key as a password" tricks before any key is looked at.
        if header.get("alg") != "RS256" or not isinstance(kid, str) or not kid:
            raise InvalidToken("invalid")

        key = self._keys.key_for(kid)
        try:
            claims = jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                audience=self._project_id,
                issuer=self._issuer,
                leeway=self._leeway,
                options={"require": ["exp", "iat", "auth_time", "sub", "aud", "iss"]},
            )
        except jwt.ExpiredSignatureError:
            # The signature is checked before the expiry, so this token really was ours.
            raise InvalidToken("expired") from None
        except jwt.InvalidTokenError:
            raise InvalidToken("invalid") from None

        uid = claims["sub"]
        if not isinstance(uid, str) or not 0 < len(uid) <= MAX_UID_LENGTH:
            raise InvalidToken("invalid")

        auth_time = _timestamp(claims["auth_time"])
        if (auth_time - self._now()).total_seconds() > self._leeway:
            raise InvalidToken("invalid")  # "signed in" in the future

        firebase = claims.get("firebase")
        provider = firebase.get("sign_in_provider") if isinstance(firebase, dict) else None
        if not isinstance(provider, str):
            raise InvalidToken("invalid")
        if provider not in self._allowed_providers:
            raise InvalidToken("provider_not_allowed")

        phone = claims.get("phone_number")
        email = claims.get("email")
        return VerifiedIdentity(
            uid=uid,
            provider=provider,
            phone=phone if isinstance(phone, str) else None,
            email=email if isinstance(email, str) else None,
            email_verified=claims.get("email_verified") is True,
            auth_time=auth_time,
            issued_at=_timestamp(claims["iat"]),
            expires_at=_timestamp(claims["exp"]),
        )


@cache
def get_verifier() -> IdentityVerifier:
    """The verifier built from settings, shared by the whole process."""
    return FirebaseVerifier(
        KeyCache(
            GoogleKeySource(settings.FIREBASE_CERTS_URL),
            min_refetch_interval=settings.FIREBASE_KEY_MIN_REFETCH_SECONDS,
            max_stale=settings.FIREBASE_KEY_MAX_STALE_SECONDS,
        ),
        project_id=settings.FIREBASE_PROJECT_ID,
        allowed_providers=settings.FIREBASE_ALLOWED_PROVIDERS,
        leeway_seconds=settings.FIREBASE_CLOCK_SKEW_SECONDS,
    )
