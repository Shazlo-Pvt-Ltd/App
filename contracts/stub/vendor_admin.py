"""A stand-in for the vendor-admin service, written from this folder and docs/05-api-design.md
section 8 alone. It shares no code with Core.

It does the two things that service has to do:

- **receive** Core's events on POST /internal/v1/events: check the signature, the clock and the
  nonce, check the event against events/*.schema.json, keep it once, and answer as the contract
  says (`VendorAdmin`);
- **call** Core: signed commands, and published events signed the portal's way (`Core`). Every
  answer is checked against internal-api.openapi.json.

Core's tests run it (shazlo/api/tests/test_two_way.py). To run it by hand, for a Core on the same
machine with OUTBOX_PUBLISHING_ENABLED=true and VENDOR_ADMIN_BASE_URL=http://localhost:8001:

    INTERNAL_HMAC_SECRET_OUTBOUND=... uv run --with jsonschema python vendor_admin.py --port 8001

It prints each event's type and answer, never what is in it. It is for development and tests: it
forgets everything when it stops.
"""

import argparse
import copy
import hashlib
import hmac
import http.client
import json
import os
import re
import secrets
import threading
import time
import uuid
from collections.abc import Collection, Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from functools import cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, quote, urlencode, urlsplit

from jsonschema import Draft202012Validator

CONTRACTS = Path(__file__).resolve().parents[1]
EVENTS_PATH = "/internal/v1/events"
MAX_SKEW_SECONDS = 60
MAX_BODY_BYTES = 2_621_440
NONCE = re.compile(r"[A-Za-z0-9_-]{16,64}")
DIGITS = re.compile(r"[0-9]{1,12}")


@cache
def _read(name: str) -> Any:
    return json.loads((CONTRACTS / name).read_text(encoding="utf-8"))


EVENT_TYPES: tuple[str, ...] = tuple(
    _read("events/envelope.schema.json")["properties"]["type"]["enum"]
)


def problems(schema: Any, value: Any) -> list[str]:
    """What is wrong with `value`, at most 20 lines; empty when nothing is."""
    found = Draft202012Validator(
        schema, format_checker=Draft202012Validator.FORMAT_CHECKER
    ).iter_errors(value)
    return [f"{'.'.join(map(str, error.path))}: {error.message}" for error in found][:20]


# --- signing (section 8.1) ----------------------------------------------------------------------


def signature(
    secret: str,
    timestamp: int,
    method: str,
    path: str,
    query: str,
    body: bytes,
    service: str,
    actor: str,
    key: str,
    nonce: str,
) -> str:
    pairs = sorted(parse_qsl(query, keep_blank_values=True), key=lambda pair: pair[0])
    text = "\n".join(
        [
            "shazlo-internal-v2",
            str(timestamp),
            method.upper(),
            quote(path, safe="/"),
            urlencode(pairs),
            hashlib.sha256(body).hexdigest(),
            service,
            actor,
            key.strip(),
            nonce,
        ]
    )
    return hmac.new(secret.encode(), text.encode(), hashlib.sha256).hexdigest()


def signed_headers(
    secret: str,
    method: str,
    target: str,
    body: bytes = b"",
    *,
    service: str,
    actor: str = "",
    key: str = "",
    timestamp: int | None = None,
) -> dict[str, str]:
    """Fresh headers for one attempt: a retry needs new ones, because a nonce works once."""
    path, _, query = target.partition("?")
    stamp = int(time.time()) if timestamp is None else timestamp
    nonce = secrets.token_urlsafe(24)
    headers = {
        "Content-Type": "application/json",
        "X-Service": service,
        "X-Timestamp": str(stamp),
        "X-Nonce": nonce,
        "X-Signature": signature(
            secret, stamp, method, path, query, body, service, actor, key, nonce
        ),
    }
    if actor:
        headers["X-Actor"] = actor
    if key:
        headers["Idempotency-Key"] = key
    return headers


# --- receiving Core's events --------------------------------------------------------------------


def _error(status: int, code: str, message: str, **extra: Any) -> tuple[int, dict[str, Any]]:
    return status, {"message": message, "extra": {"code": code, **extra}}


def _no_constant(name: str) -> None:
    raise ValueError(f"{name} is not JSON")


class VendorAdmin:
    """What the receiver holds and decides. `careless` leaves a check out on purpose, to show that
    check_receiver.py notices."""

    def __init__(self, secret: str, careless: Collection[str] = ()) -> None:
        if not secret:
            raise ValueError("the secret Core signs its events with is not set")
        self.url = ""
        self.core: Core  # set by whoever wants this side to call Core
        self.events: list[dict[str, Any]] = []
        self.versions: dict[str, int] = {}  # the newest version of each order
        self.refused: list[str] = []
        self.answer_with: int | None = None  # an outage: answer every call with this status
        self.drop_answers = False  # do the work, then hang up without answering
        self._secret = secret
        self._careless = frozenset(careless)
        self._bodies: dict[str, bytes] = {}
        self._nonces: dict[str, float] = {}
        self._lock = threading.Lock()

    def receive(self, path: str, headers: Any, body: bytes) -> tuple[int, dict[str, Any]]:
        if self.answer_with is not None:
            return _error(self.answer_with, "service_unavailable", "Unavailable")
        if len(body) > MAX_BODY_BYTES:
            return _error(413, "payload_too_large", "The body is too large")
        with self._lock:
            if not self._is_from_core(path, headers, body):
                status, answer = _error(401, "unauthenticated", "Unauthenticated")
            else:
                status, answer = self._handle(body)
            if status != 200:
                self.refused.append(answer["extra"]["code"])
        return status, answer

    def forget(self, order_id: str) -> None:
        """Lose an order, as a restore from an old backup would."""
        self.versions.pop(order_id, None)
        lost = [e for e in self.events if e["payload"].get("order_id") == order_id]
        self.events = [event for event in self.events if event not in lost]
        for event in lost:
            self._bodies.pop(event["event_id"], None)

    def _is_from_core(self, path: str, headers: Any, body: bytes) -> bool:
        now = time.time()
        stamp, nonce = headers.get("X-Timestamp", ""), headers.get("X-Nonce", "")
        service = headers.get("X-Service", "")
        if service != "core" or not DIGITS.fullmatch(stamp) or not NONCE.fullmatch(nonce):
            return False
        if abs(now - int(stamp)) > MAX_SKEW_SECONDS and "no_clock_check" not in self._careless:
            return False
        route, _, query = path.partition("?")
        expected = signature(
            self._secret,
            int(stamp),
            "POST",
            route,
            query,
            body,
            service,
            headers.get("X-Actor", ""),
            headers.get("Idempotency-Key", ""),
            nonce,
        )
        given = headers.get("X-Signature", "")
        if "no_signature_check" not in self._careless and not hmac.compare_digest(
            expected.encode(), given.encode("utf-8", "replace")
        ):
            return False
        # Only a call that passed everything else uses up its nonce.
        keep = 2 * MAX_SKEW_SECONDS + 5
        self._nonces = {seen: at for seen, at in self._nonces.items() if now - at < keep}
        if nonce in self._nonces and "no_replay_check" not in self._careless:
            return False
        self._nonces[nonce] = now
        return True

    def _handle(self, body: bytes) -> tuple[int, dict[str, Any]]:
        try:
            event = json.loads(body, parse_constant=_no_constant)
        except (ValueError, RecursionError):
            return _error(422, "validation_error", "Cannot parse request body")
        if not isinstance(event, dict) or not isinstance(event.get("event_id"), str):
            return _error(422, "validation_error", "Not an event")
        if "no_schema_check" not in self._careless:
            if event.get("type") not in EVENT_TYPES:
                return _error(422, "unknown_event_type", "Unknown event type")
            wrong = problems(_read("events/envelope.schema.json"), event) or problems(
                _read(f"events/{event['type']}.schema.json"), event["payload"]
            )
            if wrong:
                return _error(422, "invalid_event", "The event breaks the contract", problems=wrong)
        event_id = event["event_id"]
        # Core sends a retry with the same bytes, but the same meaning is enough.
        meaning = json.dumps(event, sort_keys=True).encode()
        if event_id in self._bodies and "no_deduplication" not in self._careless:
            if self._bodies[event_id] != meaning:
                return _error(409, "idempotency_conflict", "This event_id was another event")
            return 200, {"status": "duplicate"}
        self._bodies[event_id] = meaning
        payload = event.get("payload") or {}
        order_id, version = payload.get("order_id"), payload.get("version")
        if isinstance(order_id, str) and isinstance(version, int):
            if version <= self.versions.get(order_id, 0):
                return 200, {"status": "stale"}
            self.versions[order_id] = version
        self.events.append(event)
        return 200, {"status": "accepted"}


def _handler(service: VendorAdmin, log: bool) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def do_POST(self) -> None:
            length = self.headers.get("Content-Length", "")
            if not DIGITS.fullmatch(length):
                self.close_connection = True
                return self._answer(411, None)
            if int(length) > MAX_BODY_BYTES:
                self.close_connection = True  # the body is left unread
                return self._answer(*_error(413, "payload_too_large", "The body is too large"))
            body = self.rfile.read(int(length))
            if self.path.partition("?")[0] != EVENTS_PATH:
                return self._answer(404, None)
            status, answer = service.receive(self.path, self.headers, body)
            if log:
                kind = service.events[-1]["type"] if answer.get("status") == "accepted" else ""
                print(status, answer.get("status") or answer["extra"]["code"], kind, flush=True)
            if service.drop_answers:
                self.close_connection = True
                return None
            return self._answer(status, answer)

        def do_GET(self) -> None:
            self._answer(405 if self.path.partition("?")[0] == EVENTS_PATH else 404, None)

        do_PUT = do_PATCH = do_DELETE = do_GET

        def _answer(self, status: int, answer: Any) -> None:
            body = b"" if answer is None else json.dumps(answer).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            if self.close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: Any) -> None:
            pass

    return Handler


@contextmanager
def running(
    secret: str,
    *,
    host: str = "127.0.0.1",
    port: int = 0,
    careless: Collection[str] = (),
    log: bool = False,
) -> Iterator[VendorAdmin]:
    """The service, listening. Port 0 picks a free one; the address is in `.url`."""
    service = VendorAdmin(secret, careless)
    server = ThreadingHTTPServer((host, port), _handler(service, log))
    service.url = f"http://{host}:{server.server_address[1]}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield service
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


# --- calling Core -------------------------------------------------------------------------------


@dataclass(frozen=True)
class Answer:
    status_code: int
    text: str

    def json(self) -> Any:
        return json.loads(self.text)


def request(
    base_url: str, method: str, target: str, body: bytes, headers: dict[str, str], timeout: float
) -> Answer:
    """One HTTP call. Redirects are not followed: a signature covers one path."""
    parts = urlsplit(base_url)
    kind = http.client.HTTPSConnection if parts.scheme == "https" else http.client.HTTPConnection
    connection = kind(parts.hostname or "", parts.port, timeout=timeout)
    try:
        connection.request(method, parts.path.rstrip("/") + target, body or None, headers)
        response = connection.getresponse()
        return Answer(response.status, response.read().decode("utf-8", "replace"))
    finally:
        connection.close()


def admin_user() -> str:
    return f"admin_user:{uuid.uuid4()}"


def vendor_user() -> str:
    return f"vendor_user:{uuid.uuid4()}"


class Core:
    """Core, as this side sees it."""

    def __init__(
        self,
        base_url: str,
        *,
        secret: str,
        publishing_key_id: str,
        publishing_secret: str,
        headers: dict[str, str] | None = None,
        timeout: float = 30.0,
    ) -> None:
        self.checked = 0  # answers that were checked against the contract
        self._base_url = base_url
        self._secret = secret
        self._publishing = (publishing_key_id, publishing_secret)
        self._headers = headers or {}  # inside production: Host and X-Forwarded-Proto
        self._timeout = timeout
        self._admin = admin_user()

    def command(
        self, method: str, target: str, payload: Any = None, *, actor: str = "", key: str = ""
    ) -> Answer:
        """A signed call. Without `actor` it is made as an admin."""
        body = b"" if payload is None else json.dumps(payload).encode()
        headers = signed_headers(
            self._secret,
            method,
            target,
            body,
            service="vendor",
            actor=actor or self._admin,
            key=key,
        )
        return self._send(method, target, body, headers)

    def publish(self, event: dict[str, Any]) -> Answer:
        """One event of the portal's, signed its way (publishing/)."""
        body = json.dumps(event).encode()
        key_id, secret = self._publishing
        stamp = str(int(time.time()))
        # v2: the version, time, method, path and query, then the body, joined by line feeds.
        signed = f"v2\n{stamp}\nPOST\n{EVENTS_PATH}\n".encode() + body
        made = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
        headers = {
            "Content-Type": "application/json",
            "X-Shazlo-Key-Id": key_id,
            "X-Shazlo-Timestamp": stamp,
            "X-Shazlo-Signature": f"v2={made}",
            "Idempotency-Key": event["event_id"],
        }
        return self._send("POST", EVENTS_PATH, body, headers)

    def publish_example(self, name: str) -> dict[str, Any]:
        """Publish the contract's own example of this event; fails unless Core takes it."""
        for folder in ("publishing/examples", "publishing/proposed"):
            for path in (f"{folder}/{name}.json", f"{folder}/{name}.example.json"):
                if (CONTRACTS / path).is_file():
                    event = copy.deepcopy(_read(path))
                    answer = self.publish(event)
                    if answer.status_code != 200 or answer.json()["status"] != "accepted":
                        raise AssertionError(f"{name}: {answer.status_code} {answer.text}")
                    return event
        raise LookupError(f"the contract has no example of {name}")

    def orders_behind(self, held: dict[str, int]) -> list[str]:
        """The nightly comparison: the orders whose version in Core is not the one held here."""
        behind, cursor = [], ""
        while True:
            target = "/internal/v1/versions?kind=order" + (f"&cursor={cursor}" if cursor else "")
            answer = self.command("GET", target)
            if answer.status_code != 200:
                raise AssertionError(f"versions: {answer.status_code} {answer.text}")
            page = answer.json()
            behind += [row["id"] for row in page["items"] if held.get(row["id"]) != row["version"]]
            cursor = page["next_cursor"]
            if not cursor:
                return behind

    def _send(self, method: str, target: str, body: bytes, headers: dict[str, str]) -> Answer:
        answer = request(
            self._base_url, method, target, body, self._headers | headers, self._timeout
        )
        self._check(method, target.partition("?")[0], answer)
        return answer

    def _check(self, method: str, path: str, answer: Answer) -> None:
        """The answer must be one the contract lists for this route, in the shape it gives."""
        spec = _read("internal-api.openapi.json")
        for route, verbs in spec["paths"].items():
            if re.fullmatch(re.sub(r"\{\w+\}", "[^/]+", route), path) and method.lower() in verbs:
                listed = verbs[method.lower()]["responses"].get(str(answer.status_code))
                break
        else:
            raise AssertionError(f"{method} {path} is not in the contract")
        if listed is None:
            raise AssertionError(f"{method} {path} answered {answer.status_code}, not listed")
        if "$ref" in listed:
            listed = spec["components"]["responses"][listed["$ref"].rpartition("/")[2]]
        schema = listed["content"]["application/json"]["schema"]
        wrong = problems({**schema, "components": spec["components"]}, answer.json())
        if wrong:
            raise AssertionError(f"{method} {path} {answer.status_code}: {wrong}")
        self.checked += 1


# --- examples -----------------------------------------------------------------------------------


def example_event(event_type: str, **payload: Any) -> dict[str, Any]:
    """A valid event of Core's, from the example in its schema, with ids of its own so that two
    never meet. `payload` changes fields."""
    body = copy.deepcopy(_read(f"events/{event_type}.schema.json")["examples"][0])
    for name in ("order_id", "customer_id"):
        if name in body:
            body[name] = str(uuid.uuid4())
    if "order_ids" in body:
        body["order_ids"] = [str(uuid.uuid4()) for _ in body["order_ids"]]
    envelope = copy.deepcopy(_read("events/envelope.schema.json")["examples"][0])
    return envelope | {
        "event_id": str(uuid.uuid4()),
        "type": event_type,
        "payload": body | payload,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="A stand-in for the vendor-admin service.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    options = parser.parse_args()
    secret = os.environ.get("INTERNAL_HMAC_SECRET_OUTBOUND", "")
    if not secret:
        parser.error("set INTERNAL_HMAC_SECRET_OUTBOUND to the secret Core signs its events with")
    with running(secret, host=options.host, port=options.port, log=True) as service:
        print(f"Listening on {service.url}{EVENTS_PATH}", flush=True)
        with suppress(KeyboardInterrupt):
            threading.Event().wait()


if __name__ == "__main__":
    main()
