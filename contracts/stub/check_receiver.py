"""Checks that a vendor-admin service receives Core's events the way the contract says.

    INTERNAL_HMAC_SECRET_OUTBOUND=... uv run --with jsonschema python check_receiver.py http://localhost:8001

It plays Core: it sends the example of every event, and then what a careless receiver would let
through (a wrong secret, a captured call, an old timestamp, a broken event). Exit code 0 when
every answer is right, 1 when one is not.

Use a test service only: the events it sends name orders and customers that do not exist. Run it
against the stand-in in this folder to see it pass (vendor_admin.py).
"""

import argparse
import json
import os
import sys
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import vendor_admin as contract

HANDLED = ("accepted", "duplicate", "stale")
OTHER_SECRET = "not-the-secret-0123456789-0123456789"  # noqa: S105 - wrong on purpose


@dataclass(frozen=True)
class Result:
    name: str
    passed: bool
    detail: str


class Sender:
    def __init__(self, base_url: str, secret: str) -> None:
        self.base_url, self.secret = base_url, secret

    def headers(self, body: bytes, **changes: Any) -> dict[str, str]:
        options = {"secret": self.secret, "service": "core", "target": contract.EVENTS_PATH}
        options |= changes
        return contract.signed_headers(
            options.pop("secret"), "POST", options.pop("target"), body, **options
        )

    def send(self, event: Any, headers: dict[str, str] | None = None, **changes: Any) -> Any:
        body = event if isinstance(event, bytes) else json.dumps(event).encode()
        return contract.request(
            self.base_url,
            "POST",
            contract.EVENTS_PATH,
            body,
            headers or self.headers(body, **changes),
            timeout=10.0,
        )


def _status(answer: Any) -> str:
    try:
        body = answer.json()
    except ValueError:
        return ""
    return str(body.get("status", "")) if isinstance(body, dict) else ""


def _expect(answer: Any, codes: tuple[int, ...], status: tuple[str, ...] = ()) -> str:
    """Empty when the answer is one of these, or what it was instead."""
    if answer.status_code in codes and (not status or _status(answer) in status):
        return ""
    wanted = " or ".join(map(str, codes)) + (
        f" with status {' or '.join(status)}" if status else ""
    )
    return f"answered {answer.status_code} {answer.text[:200]!r}, not {wanted}"


def _cases(core: Sender) -> list[tuple[str, Callable[[], str]]]:
    example = contract.example_event
    taken, refused, unsigned = (200, 202), (400, 413, 422), (401,)

    def twice(first: Any, second: Any, codes: tuple[int, ...], status: tuple[str, ...] = ()) -> str:
        return _expect(core.send(first), taken, HANDLED) or _expect(
            core.send(second), codes, status
        )

    def same_again() -> str:
        event = example("order.placed")
        return twice(event, event, taken, ("duplicate",))

    def same_id_other_body() -> str:
        event = example("order.placed")
        changed = event | {"payload": event["payload"] | {"note": "leave it at the door"}}
        return twice(event, changed, (409,))

    def older_version() -> str:
        order_id = str(uuid.uuid4())
        newer = example("order.placed", order_id=order_id, version=3)
        return twice(newer, example("order.placed", order_id=order_id, version=2), taken, HANDLED)

    def captured() -> str:
        body = json.dumps(example("order.placed")).encode()
        headers = core.headers(body)
        return _expect(core.send(body, headers), taken, HANDLED) or _expect(
            core.send(body, headers), unsigned
        )

    def changed_after_signing() -> str:
        event = example("order.placed")
        headers = core.headers(json.dumps(event).encode())
        return _expect(core.send(example("order.placed"), headers), unsigned)

    def without(name: str) -> str:
        body = json.dumps(example("order.placed")).encode()
        headers = {key: value for key, value in core.headers(body).items() if key != name}
        return _expect(core.send(body, headers), unsigned)

    def refuses(event: Any, codes: tuple[int, ...] = refused, **changes: Any) -> Callable[[], str]:
        return lambda: _expect(core.send(event, **changes), codes)

    now = int(time.time())
    placed = example("order.placed")
    return [
        *(
            (
                f"takes {event_type}",
                lambda event_type=event_type: _expect(
                    core.send(example(event_type)), taken, HANDLED
                ),
            )
            for event_type in contract.EVENT_TYPES
        ),
        ("the same event again is a duplicate", same_again),
        ("the same event_id with another body is a conflict", same_id_other_body),
        ("an older version of an order is not an error", older_version),
        (
            "a field it does not know is ignored",
            lambda: _expect(core.send(example("order.placed", new_field=1)), taken, HANDLED),
        ),
        (
            "a call signed with the wrong secret is refused",
            refuses(placed, unsigned, secret=OTHER_SECRET),
        ),
        ("a captured call sent a second time is refused", captured),
        ("a body changed after signing is refused", changed_after_signing),
        (
            "a signature made for another path is refused",
            refuses(placed, unsigned, target="/internal/v1/ping"),
        ),
        ("a call from another service is refused", refuses(placed, unsigned, service="vendor")),
        ("an old timestamp is refused", refuses(placed, unsigned, timestamp=now - 300)),
        ("a timestamp in the future is refused", refuses(placed, unsigned, timestamp=now + 300)),
        *(
            (f"a call without {name} is refused", lambda name=name: without(name))
            for name in ("X-Signature", "X-Timestamp", "X-Nonce", "X-Service")
        ),
        (
            "an event that breaks its schema is refused",
            refuses(example("order.placed", total_paise="lots")),
        ),
        (
            "an event without a payload is refused",
            refuses({k: v for k, v in placed.items() if k != "payload"}),
        ),
        ("a type it does not know is refused", refuses(placed | {"type": "order.exploded"})),
        ("a body that is not JSON is refused", refuses(b"not json")),
    ]


def check(base_url: str, secret: str) -> list[Result]:
    results = []
    for name, case in _cases(Sender(base_url.rstrip("/"), secret)):
        try:
            detail = case()
        except OSError as error:  # no connection, a timeout, a hang-up
            detail = f"no answer: {type(error).__name__}: {error}"
        results.append(Result(name, not detail, detail))
    return results


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Check a vendor-admin service against the contract."
    )
    parser.add_argument("base_url", help="for example http://localhost:8001")
    options = parser.parse_args()
    secret = os.environ.get("INTERNAL_HMAC_SECRET_OUTBOUND", "")
    if not secret:
        parser.error("set INTERNAL_HMAC_SECRET_OUTBOUND to the secret the service expects")
    results = check(options.base_url, secret)
    for result in results:
        print("ok  " if result.passed else "FAIL", result.name)
        if result.detail:
            print("     ", result.detail)
    failed = sum(not result.passed for result in results)
    print(f"{len(results) - failed} of {len(results)} right.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
