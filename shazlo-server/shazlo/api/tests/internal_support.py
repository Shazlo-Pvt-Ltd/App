"""Calling the internal API the way the vendor-admin service does: signed, over the exact bytes."""

import json
import time
import uuid
from pathlib import Path
from typing import Any

from django.test import Client
from jsonschema import Draft202012Validator

from shazlo.core.signing import sign

SECRET = "inbound-secret-0123456789-0123456789"
CONTRACT = Path(__file__).resolve().parents[4] / "contracts" / "internal-api.openapi.json"

ADMIN_ID = uuid.UUID("aaaaaaaa-0000-4000-8000-000000000001")
VENDOR_USER_ID = uuid.UUID("bbbbbbbb-0000-4000-8000-000000000002")
ADMIN = f"admin_user:{ADMIN_ID}"
VENDOR_USER = f"vendor_user:{VENDOR_USER_ID}"


def signed_headers(
    body: bytes = b"",
    *,
    timestamp: int | None = None,
    secret: str = SECRET,
    service: str = "vendor",
    signature: str | None = None,
) -> dict[str, Any]:
    stamp = int(time.time()) if timestamp is None else timestamp
    return {
        "HTTP_X_SERVICE": service,
        "HTTP_X_TIMESTAMP": str(stamp),
        "HTTP_X_SIGNATURE": signature if signature is not None else sign(secret, stamp, body),
        "HTTP_X_REQUEST_ID": "req-1",
    }


def post_signed(client: Client, path: str, payload: Any) -> Any:
    """POST this JSON, signed over the exact bytes that are sent."""
    body = json.dumps(payload).encode()
    return client.post(path, data=body, content_type="application/json", **signed_headers(body))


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
    headers = signed_headers(body)
    if actor is not None:
        headers["HTTP_X_ACTOR"] = actor
    if key is not None:
        headers["HTTP_IDEMPOTENCY_KEY"] = key
    send = getattr(client, method.lower())
    if method.upper() == "GET":
        return send(path, **headers)
    return send(path, data=body, content_type="application/json", **headers)


def as_vendor(vendor_id: uuid.UUID, **body: Any) -> dict[str, Any]:
    """A body that names the vendor, as a vendor user must."""
    return {"vendor_id": str(vendor_id), **body}


def assert_matches_contract(schema_name: str, body: Any) -> None:
    """The answer must satisfy the schema the contract publishes under that name."""
    spec = json.loads(CONTRACT.read_text(encoding="utf-8"))
    schema = {"$ref": f"#/components/schemas/{schema_name}", "components": spec["components"]}
    Draft202012Validator(schema).validate(body)
