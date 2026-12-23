"""Helpers for testing Firebase token verification without any network.

We generate our own RSA key pair, sign tokens that look like Firebase ID tokens, and hand the
public key to the verifier through a fake key source, the same way Google's keys arrive in
production.
"""

import base64
import hashlib
import hmac
import json
import threading
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from functools import cache
from typing import Any

import jwt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey, RSAPublicKey
from cryptography.x509.oid import NameOID

from shazlo.auth.firebase import FetchedKeys, KeySourceError
from shazlo.auth.identity import VerifiedIdentity

PROJECT_ID = "shazlo-test"
ISSUER = f"https://securetoken.google.com/{PROJECT_ID}"


@cache
def private_key(name: str = "default") -> RSAPrivateKey:
    """One RSA key per name, made once per test run (generating keys is slow)."""
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def public_key(name: str = "default") -> RSAPublicKey:
    return private_key(name).public_key()


def certificate_pem(name: str = "default") -> str:
    """A self-signed certificate holding the public key, shaped like Google's published ones."""
    key = private_key(name)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test")])
    now = datetime.now(UTC)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=30))
        .sign(key, hashes.SHA256())
    )
    return certificate.public_bytes(serialization.Encoding.PEM).decode()


def payload(
    *,
    uid: str = "uid-123",
    provider: str = "anonymous",
    phone: str | None = None,
    email: str | None = None,
    email_verified: bool = False,
    project_id: str = PROJECT_ID,
    issued_at: datetime | None = None,
    expires_in: int = 3600,
    auth_time: datetime | None = None,
) -> dict[str, Any]:
    issued = issued_at or datetime.now(UTC)
    claims: dict[str, Any] = {
        "iss": f"https://securetoken.google.com/{project_id}",
        "aud": project_id,
        "sub": uid,
        "user_id": uid,
        "iat": int(issued.timestamp()),
        "exp": int(issued.timestamp()) + expires_in,
        "auth_time": int((auth_time or issued).timestamp()),
        "firebase": {"sign_in_provider": provider, "identities": {}},
    }
    if phone:
        claims["phone_number"] = phone
        claims["firebase"]["identities"] = {"phone": [phone]}
    if email:
        claims["email"] = email
        claims["email_verified"] = email_verified
    return claims


def mint(
    *,
    kid: str | None = "kid-1",
    key_name: str = "default",
    overrides: dict[str, Any] | None = None,
    remove: tuple[str, ...] = (),
    **claim_options: Any,
) -> str:
    """Sign a token the way Firebase does (RS256, with a `kid` header)."""
    claims = payload(**claim_options)
    claims.update(overrides or {})
    for name in remove:
        claims.pop(name, None)
    headers = {"kid": kid} if kid is not None else {}
    return jwt.encode(claims, private_key(key_name), algorithm="RS256", headers=headers)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def forge_hs256_with_public_key(kid: str = "kid-1", key_name: str = "default") -> str:
    """The classic attack: an HS256 token "signed" with the public key's PEM as the password.
    Built by hand, because PyJWT itself refuses to make one."""
    pem = public_key(key_name).public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT", "kid": kid}).encode())
    body = _b64(json.dumps(payload()).encode())
    signature = hmac.new(pem, f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{_b64(signature)}"


def raw_token(header: dict[str, Any], claims: dict[str, Any] | None = None) -> str:
    """A token assembled by hand with the given header and a junk signature, for headers that
    PyJWT will not create. A correct verifier refuses it before looking at the signature."""
    body = _b64(json.dumps(claims if claims is not None else payload()).encode())
    return f"{_b64(json.dumps(header).encode())}.{body}.{_b64(b'not-a-signature')}"


def tamper_payload(token: str, **changes: Any) -> str:
    """Change claims in a signed token without re-signing it."""
    header, body, signature = token.split(".")
    claims = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    claims.update(changes)
    return f"{header}.{_b64(json.dumps(claims).encode())}.{signature}"


class FakeKeySource:
    """Stands in for Google: serves the test public keys, and can fail or be slow."""

    def __init__(
        self,
        keys: dict[str, RSAPublicKey] | None = None,
        *,
        max_age: int = 3600,
        delay: float = 0.0,
    ) -> None:
        self.keys = keys if keys is not None else {"kid-1": public_key()}
        self.max_age = max_age
        self.delay = delay
        self.fail = False
        self.calls = 0
        self._lock = threading.Lock()

    def fetch(self) -> FetchedKeys:
        with self._lock:
            self.calls += 1
        if self.delay:
            time.sleep(self.delay)
        if self.fail:
            raise KeySourceError("fake outage")
        return FetchedKeys(dict(self.keys), self.max_age)


class FakeClock:
    """A clock the test moves by hand."""

    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class Background:
    """Collects work the key cache wants to do in the background so a test can run it by hand."""

    def __init__(self) -> None:
        self.pending: list[Callable[[], None]] = []

    def __call__(self, work: Callable[[], None]) -> None:
        self.pending.append(work)

    def run_all(self) -> None:
        work, self.pending = self.pending, []
        for job in work:
            job()


class FirebaseKit:
    """What the app does, for tests: mint the ID tokens a phone would send."""

    def token(self, *, uid: str | None = None, **options: Any) -> str:
        """A valid token. Each call is a new person unless `uid` is given."""
        return mint(uid=uid or new_uid(), **options)

    def phone_token(self, *, uid: str | None = None, phone: str = "+919000000001") -> str:
        return self.token(uid=uid, provider="phone", phone=phone)

    def password_token(
        self, *, uid: str | None = None, email: str = "asha@example.com", verified: bool = False
    ) -> str:
        """An email and password sign-in. The email starts unverified, as it does in Firebase,
        until the person clicks the link in the verification email."""
        return self.token(uid=uid, provider="password", email=email, email_verified=verified)

    def google_token(
        self, *, uid: str | None = None, email: str = "asha@example.com", verified: bool = True
    ) -> str:
        return self.token(uid=uid, provider="google.com", email=email, email_verified=verified)


def new_uid() -> str:
    return f"uid-{uuid.uuid4().hex[:16]}"


def identity(
    *,
    uid: str | None = None,
    provider: str = "phone",
    phone: str | None = "+919000000001",
    email: str | None = None,
    email_verified: bool = False,
    signed_in_seconds_ago: float = 0,
    issued_seconds_ago: float = 0,
) -> VerifiedIdentity:
    """A VerifiedIdentity built directly, for testing services that take one."""
    now = datetime.now(UTC)
    return VerifiedIdentity(
        uid=uid or new_uid(),
        provider=provider,
        phone=phone if provider != "anonymous" else None,
        email=email,
        email_verified=email_verified,
        auth_time=now - timedelta(seconds=signed_in_seconds_ago),
        issued_at=now - timedelta(seconds=issued_seconds_ago),
        expires_at=now + timedelta(hours=1),
    )
