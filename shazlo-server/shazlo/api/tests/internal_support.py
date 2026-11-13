"""Calling the internal API the way the vendor-admin service does: signed, over the exact bytes."""

import json
import time
from typing import Any

from django.test import Client

from shazlo.core.signing import sign

SECRET = "inbound-secret-0123456789-0123456789"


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
