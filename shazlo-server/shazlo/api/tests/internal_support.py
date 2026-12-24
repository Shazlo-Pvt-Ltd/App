"""Calling the internal API the way the vendor-admin service does: signed, over the exact bytes.

A signature covers the method, the path, the query, the body, the sender, the actor, the
idempotency key and a one-time nonce (shazlo.core.signing). A helper that knows all of them signs
at once. `signed_headers(body)` on its own does not know the path, so it leaves a placeholder
that the test client replaces at send time, once the request is complete, the way a real sender
signs just before it sends. Every helper makes a new nonce on every call: reuse a headers dict
to test a replay on purpose.
"""

import json
import secrets
import time
import uuid
from pathlib import Path
from typing import Any

from django.core.handlers.wsgi import WSGIRequest
from django.test import Client
from django.test.client import FakePayload
from jsonschema import Draft202012Validator

from shazlo.core.publishing_signature import PublishedRequest, publishing_signature
from shazlo.core.signing import SignedRequest, sign

SECRET = "inbound-secret-0123456789-0123456789"
PREVIOUS_SECRET = "retiring-secret-0123456789-0123456789"
CONTRACT = Path(__file__).resolve().parents[4] / "contracts" / "internal-api.openapi.json"

ADMIN_ID = uuid.UUID("aaaaaaaa-0000-4000-8000-000000000001")
VENDOR_USER_ID = uuid.UUID("bbbbbbbb-0000-4000-8000-000000000002")
ADMIN = f"admin_user:{ADMIN_ID}"
VENDOR_USER = f"vendor_user:{VENDOR_USER_ID}"

# What stands in for the signature until the test client sends the request: "auto:<secret>".
AUTO = "auto"


def fresh_nonce() -> str:
    """32 characters of [A-Za-z0-9_-], never the same twice."""
    return secrets.token_urlsafe(24)


def signed_headers(
    body: bytes = b"",
    *,
    timestamp: int | None = None,
    secret: str = SECRET,
    service: str = "vendor",
    signature: str | None = None,
    method: str | None = None,
    path: str | None = None,
    query: str = "",
    actor: str | None = None,
    key: str | None = None,
    nonce: str | None = None,
) -> dict[str, Any]:
    """The headers of a signed call, as Django's test client takes them.

    With `path` the signature is made now, over exactly the method, path, query, body, actor and
    key given here. Without it the signature is made when the client sends the request, over what
    is really sent (so the body passed here is not what is signed). `signature=` puts that text
    in the header as it is. `actor` and `key` become headers.
    """
    stamp = int(time.time()) if timestamp is None else timestamp
    headers: dict[str, Any] = {
        "HTTP_X_SERVICE": service,
        "HTTP_X_TIMESTAMP": str(stamp),
        "HTTP_X_NONCE": fresh_nonce() if nonce is None else nonce,
        "HTTP_X_REQUEST_ID": "req-1",
    }
    if actor is not None:
        headers["HTTP_X_ACTOR"] = actor
    if key is not None:
        headers["HTTP_IDEMPOTENCY_KEY"] = key
    if signature is not None:
        headers["HTTP_X_SIGNATURE"] = signature
    elif path is not None:
        verb = method or ("POST" if body else "GET")
        covered = SignedRequest(
            method=verb,
            path=path,
            query=query,
            body=body,
            service=service,
            actor=actor or "",
            idempotency_key=(key or "").strip(),  # the route trims it, so the sender signs it so
            nonce=headers["HTTP_X_NONCE"],
        )
        headers["HTTP_X_SIGNATURE"] = sign(secret, stamp, covered)
    else:
        headers["HTTP_X_SIGNATURE"] = f"{AUTO}:{secret}"
    return headers


def sign_on_send(environ: dict[str, Any]) -> dict[str, Any]:
    """Replace a placeholder signature with the real one, computed over the request as it is
    about to be sent. Anything else is returned untouched."""
    placeholder = environ.get("HTTP_X_SIGNATURE", "")
    if not placeholder.startswith(f"{AUTO}:"):
        return environ
    stream = environ.get("wsgi.input")  # a GET has none
    body = stream.read() if stream is not None else b""
    environ = {**environ, "wsgi.input": FakePayload(body)}
    # Django's own reading of the request, so path and headers come out as the server sees them.
    seen = WSGIRequest({**environ, "wsgi.input": FakePayload(body)})
    try:
        covered = SignedRequest(
            method=seen.method or "",
            path=seen.path,
            query=seen.META.get("QUERY_STRING", ""),
            body=body,
            service=seen.headers.get("X-Service", ""),
            actor=seen.headers.get("X-Actor", ""),
            idempotency_key=seen.headers.get("Idempotency-Key", "").strip(),
            nonce=seen.headers.get("X-Nonce", ""),
        )
        signature = sign(
            placeholder.removeprefix(f"{AUTO}:"), int(seen.headers.get("X-Timestamp", "")), covered
        )
    except ValueError:
        signature = "0" * 64  # a request that cannot be signed (a bad timestamp or field)
    return {**environ, "HTTP_X_SIGNATURE": signature}


def send(client: Client, method: str, path: str, body: bytes, headers: dict[str, Any]) -> Any:
    """Send a request whose headers are already made, for tests that reuse or change them."""
    verb = getattr(client, method.lower())
    if method.upper() in ("GET", "HEAD"):
        return verb(path, **headers)
    return verb(path, data=body, content_type="application/json", **headers)


def post_signed(client: Client, path: str, payload: Any) -> Any:
    """POST this JSON, signed over the exact bytes that are sent."""
    body = json.dumps(payload).encode()
    headers = signed_headers(body, method="POST", path=path)
    return client.post(path, data=body, content_type="application/json", **headers)


PUBLISHED_EVENTS = "/internal/v1/events"
PUBLISHING_KEY_ID = "k1"
PUBLISHING_SECRET = "publishing-secret-0123456789-0123456789"


def published_headers(
    body: bytes,
    *,
    event_id: str | None = None,
    key_id: str = PUBLISHING_KEY_ID,
    secret: str = PUBLISHING_SECRET,
    timestamp: int | None = None,
    signature: str | None = None,
    method: str = "POST",
    path: str = PUBLISHED_EVENTS,
    query: str = "",
) -> dict[str, Any]:
    """The headers of a published event, signed the vendor portal's way (contracts/publishing):
    `v2=` over the method, path, query and body, and `Idempotency-Key` equal to the event id."""
    stamp = int(time.time()) if timestamp is None else timestamp
    request = PublishedRequest(method, path, query, body)
    headers: dict[str, Any] = {
        "HTTP_X_SHAZLO_KEY_ID": key_id,
        "HTTP_X_SHAZLO_TIMESTAMP": str(stamp),
        "HTTP_X_SHAZLO_SIGNATURE": signature or publishing_signature(secret, stamp, request),
    }
    if event_id is not None:
        headers["HTTP_IDEMPOTENCY_KEY"] = event_id
    return headers


def post_published(client: Client, event: Any, **header_changes: Any) -> Any:
    """POST one event to /internal/v1/events as the vendor portal does: signed over the exact
    bytes sent, with the event id as the Idempotency-Key. `header_changes` go to
    `published_headers` (for example another key or timestamp)."""
    body = json.dumps(event).encode()
    event_id = event.get("event_id") if isinstance(event, dict) else None
    header_changes.setdefault("event_id", str(event_id) if event_id is not None else None)
    headers = published_headers(body, **header_changes)
    return client.post(PUBLISHED_EVENTS, data=body, content_type="application/json", **headers)


def command(
    client: Client,
    method: str,
    path: str,
    payload: Any = None,
    *,
    actor: str | None = ADMIN,
    key: str | None = None,
) -> Any:
    """A signed command with its actor and, if given, its idempotency key."""
    body = b"" if payload is None else json.dumps(payload).encode()
    route, _, query = path.partition("?")
    headers = signed_headers(body, method=method, path=route, query=query, actor=actor, key=key)
    return send(client, method, path, body, headers)


def as_vendor(vendor_id: uuid.UUID, **body: Any) -> dict[str, Any]:
    """A body that names the vendor, as a vendor user must."""
    return {"vendor_id": str(vendor_id), **body}


def assert_matches_contract(schema_name: str, body: Any) -> None:
    """The answer must satisfy the schema the contract publishes under that name."""
    spec = json.loads(CONTRACT.read_text(encoding="utf-8"))
    schema = {"$ref": f"#/components/schemas/{schema_name}", "components": spec["components"]}
    Draft202012Validator(schema).validate(body)
