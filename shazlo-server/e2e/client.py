"""What the end-to-end run speaks to Core with: the app's own GraphQL documents, sent the way the
app sends them (by id), and the vendor service's signed commands.
"""

import itertools
import json
import re
import secrets
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from shazlo.core.publishing_signature import PublishedRequest, publishing_signature
from shazlo.core.signing import SignedRequest, sign

_OPERATION = re.compile(r"\b(?:query|mutation)\s+(\w+)")


class Documents:
    """The app build's persisted-documents.json, by operation name."""

    def __init__(self, path: Path) -> None:
        self.text_by_id: dict[str, str] = json.loads(path.read_text("utf-8"))
        self.id_by_name: dict[str, str] = {}
        for document_id, text in self.text_by_id.items():
            match = _OPERATION.search(text)
            if match:
                self.id_by_name[match.group(1)] = document_id
        self.used: set[str] = set()


@dataclass
class Answer:
    status: int
    data: dict[str, Any] | None
    errors: list[dict[str, Any]]

    @property
    def code(self) -> str | None:
        if not self.errors:
            return None
        code = (self.errors[0].get("extensions") or {}).get("code")
        return str(code) if code is not None else None

    @property
    def ok(self) -> bool:
        return self.status == 200 and not self.errors and self.data is not None

    def __str__(self) -> str:
        return f"HTTP {self.status} data={json.dumps(self.data)[:300]} errors={self.errors}"


_addresses = itertools.count(10)


class App:
    """One phone: its own token and its own network address."""

    def __init__(self, base: str, documents: Documents, token: str | None = None) -> None:
        self.documents = documents
        self.token = token
        number = next(_addresses)
        self.http = httpx.Client(
            base_url=base,
            timeout=30,
            # What Cloudflare and Caddy add in front of Core in production.
            headers={
                "X-Forwarded-Proto": "https",
                "CF-Connecting-IP": f"198.18.{number // 250}.{number % 250 + 1}",
            },
        )

    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"} if self.token else {}

    def run(self, operation: str, /, **variables: Any) -> Answer:
        document_id = self.documents.id_by_name[operation]
        self.documents.used.add(operation)
        return self.post(
            {
                "operationName": operation,
                "variables": variables,
                "extensions": {"persistedQuery": {"version": 1, "sha256Hash": document_id}},
            }
        )

    def post(self, body: Any) -> Answer:
        return _answer(self.http.post("/graphql", json=body, headers=self.headers()))


def _answer(response: httpx.Response) -> Answer:
    try:
        body = response.json()
    except ValueError:
        return Answer(response.status_code, None, [{"message": response.text[:200]}])
    if not isinstance(body, dict):
        return Answer(response.status_code, None, [{"message": str(body)[:200]}])
    return Answer(response.status_code, body.get("data"), body.get("errors") or [])


class Vendor:
    """The vendor-admin service and the vendor portal: every call signed (docs/05-api-design.md
    8.1 for commands, contracts/publishing for published events)."""

    def __init__(self, base: str, secret: str, publishing_secret: str) -> None:
        self.secret = secret
        self.publishing_secret = publishing_secret
        self._version = itertools.count(1)
        self.admin = f"admin_user:{uuid.uuid4()}"
        self.http = httpx.Client(base_url=base, timeout=30, headers={"X-Forwarded-Proto": "https"})

    def send(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        *,
        actor: str | None = None,
        key: str | None = None,
        secret: str | None = None,
        nonce: str | None = None,
        sent_path: str | None = None,
    ) -> httpx.Response:
        data = json.dumps(body or {}).encode()
        timestamp = int(time.time())
        nonce = nonce or secrets.token_urlsafe(24)
        actor = actor or self.admin
        request = SignedRequest(
            method=method,
            path=path,
            query="",
            body=data,
            service="vendor",
            actor=actor,
            idempotency_key=key or "",
            nonce=nonce,
        )
        headers = {
            "Content-Type": "application/json",
            "X-Service": "vendor",
            "X-Actor": actor,
            "X-Timestamp": str(timestamp),
            "X-Nonce": nonce,
            "X-Signature": sign(secret or self.secret, timestamp, request),
        }
        if key:
            headers["Idempotency-Key"] = key
        return self.http.request(method, sent_path or path, content=data, headers=headers)

    def publish(
        self,
        event_type: str,
        aggregate: str,
        aggregate_id: str,
        payload: dict[str, Any],
        *,
        event_id: str | None = None,
        version: int | None = None,
        secret: str | None = None,
    ) -> httpx.Response:
        event_id = event_id or str(uuid.uuid4())
        body = json.dumps(
            {
                "event_id": event_id,
                "type": event_type,
                "version": version or next(self._version) + 1,
                "occurred_at": "2026-10-23T10:15:00Z",
                "producer": "vendor-api",
                "aggregate": {"type": aggregate, "id": aggregate_id},
                "payload": payload,
            }
        ).encode()
        timestamp = int(time.time())
        signed = PublishedRequest(method="POST", path="/internal/v1/events", query="", body=body)
        headers = {
            "Content-Type": "application/json",
            "Idempotency-Key": event_id,
            "X-Shazlo-Key-Id": "k1",
            "X-Shazlo-Timestamp": str(timestamp),
            "X-Shazlo-Signature": publishing_signature(
                secret or self.publishing_secret, timestamp, signed
            ),
        }
        return self.http.post("/internal/v1/events", content=body, headers=headers)
