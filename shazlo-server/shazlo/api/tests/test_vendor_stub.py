"""The stand-in for the vendor-admin service (contracts/stub/) follows the contract: it accepts what
Core may send, refuses the rest with the answers the contract gives, and the checker that will be
run against the real service passes against it and fails against a careless one."""

import json
import uuid
from collections.abc import Iterator
from typing import Any

import httpx
import pytest

from shazlo.api.tests.vendor_stub import load

stub_module = load("vendor_admin")
checker = load("check_receiver")

SECRET = "outbound-secret-0123456789-0123456789"
EVENTS = "/internal/v1/events"


@pytest.fixture
def stub() -> Iterator[Any]:
    with stub_module.running(SECRET) as running:
        yield running


def example(event_type: str, **payload: Any) -> dict[str, Any]:
    return stub_module.example_event(event_type, **payload)


def deliver(stub: Any, event: Any, **changes: Any) -> httpx.Response:
    body = event if isinstance(event, bytes) else json.dumps(event).encode()
    headers = stub_module.signed_headers(
        changes.pop("secret", SECRET), "POST", EVENTS, body, service="core"
    )
    headers.update(changes)
    return httpx.post(stub.url + EVENTS, content=body, headers=headers)


# --- its signing is written from the document, not from Core's code -----------------------------

REFUND = "/internal/v1/orders/9b2f0c5e-6f43-4f5e-9a47-0d6f5f3b1c21/refund"
CURSOR = "eyJraW5kIjogIm9yZGVyIiwgImlkIjogIjliMmYwYzVlLTZmNDMtNGY1ZS05YTQ3LTBkNmY1ZjNiMWMyMSJ9"


@pytest.mark.parametrize(
    ("method", "path", "query", "body", "actor", "key", "nonce", "expected"),
    [
        (
            "POST",
            REFUND,
            "",
            b'{"amount_paise":100,"reason":"goodwill"}',
            "admin_user:aaaaaaaa-0000-4000-8000-000000000001",
            "refund-1",
            "n7Qp2xK9mT4vB8cLzR1wYe",
            "fa8305b6cb3bc0d481bb7b37575c8dcc5f6e0497c3e1b5a8adb1985970aad38e",
        ),
        (
            "GET",
            "/internal/v1/versions",
            f"kind=order&cursor={CURSOR}",
            b"",
            "",
            "",
            "Zk3uV9sH1qL7dN5pXa2WcM8r",
            "e2b2ba16f67a376cffb0f799a480fcbad7f274876d19a248695011d79bd4a366",
        ),
        (
            "GET",
            "/internal/v1/ping",
            "kind=order,inventory&zeta=1&flag&kind=a+b&%C3%A9=%C3%A9",
            b"",
            "",
            "",
            "Qw8rT2yU5iO1pA4sD7fG0hJ3",
            "6658f31dbdb5d6f1d1c7aa30bc1fa115b9fccd499f230a6144bd3c1f79de9f72",
        ),
    ],
)
def test_it_signs_the_documents_worked_examples(
    method: str,
    path: str,
    query: str,
    body: bytes,
    actor: str,
    key: str,
    nonce: str,
    expected: str,
) -> None:
    made = stub_module.signature(
        "whsec-test-0123456789", 1731400000, method, path, query, body, "vendor", actor, key, nonce
    )
    assert made == expected


# --- receiving ----------------------------------------------------------------------------------


def test_it_uses_nothing_of_cores() -> None:
    for name in ("vendor_admin", "check_receiver"):
        source = (load(name).__file__ or "").strip()
        with open(source, encoding="utf-8") as file:
            text = file.read()
        assert "shazlo." not in text.replace("shazlo-internal", "")
        assert "django" not in text.lower()


@pytest.mark.parametrize("event_type", stub_module.EVENT_TYPES)
def test_every_type_core_sends_is_accepted_once_and_then_a_duplicate(
    stub: Any, event_type: str
) -> None:
    event = example(event_type)
    first, second = deliver(stub, event), deliver(stub, event)
    assert (first.status_code, first.json()["status"]) == (200, "accepted")
    assert (second.status_code, second.json()["status"]) == (200, "duplicate")
    assert [held["event_id"] for held in stub.events] == [event["event_id"]]


def test_an_older_version_of_an_order_is_stale(stub: Any) -> None:
    order_id = str(uuid.uuid4())
    assert deliver(stub, example("order.placed", order_id=order_id, version=3)).json() == {
        "status": "accepted"
    }
    late = deliver(stub, example("order.placed", order_id=order_id, version=3))
    assert (late.status_code, late.json()["status"]) == (200, "stale")
    assert stub.versions == {order_id: 3}


def test_a_field_it_does_not_know_is_ignored(stub: Any) -> None:
    event = example("order.placed", gift_wrap=True) | {"trace": "x"}
    assert deliver(stub, event).status_code == 200


def test_the_same_event_id_with_another_body_is_a_conflict(stub: Any) -> None:
    event = example("order.placed")
    deliver(stub, event)
    changed = event | {"payload": event["payload"] | {"note": "leave it at the door"}}
    answer = deliver(stub, changed)
    assert (answer.status_code, answer.json()["extra"]["code"]) == (409, "idempotency_conflict")


@pytest.mark.parametrize(
    "broken",
    [
        b"not json",
        b"[]",
        {"type": "order.placed"},
        example("order.placed") | {"type": "order.exploded"},
        example("order.placed") | {"version": 0},
        example("order.placed", total_paise="lots"),
        example("customer.deleted", customer_id="not-an-id"),
    ],
)
def test_an_event_that_breaks_the_contract_is_refused_and_not_kept(stub: Any, broken: Any) -> None:
    answer = deliver(stub, broken)
    assert answer.status_code == 422, answer.text
    assert answer.json()["extra"]["code"] in (
        "validation_error",
        "invalid_event",
        "unknown_event_type",
    )
    assert stub.events == []


@pytest.mark.parametrize(
    "changes",
    [
        {"secret": "another-secret-0123456789-0123456789"},
        {"X-Service": "vendor"},
        {"X-Signature": "0" * 64},
        {"X-Signature": ""},
        {"X-Timestamp": "1731400000"},
        {"X-Timestamp": "soon"},
        {"X-Nonce": "short"},
        {"X-Actor": "admin_user:aaaaaaaa-0000-4000-8000-000000000001"},
        {"Idempotency-Key": "slipped-in"},
    ],
)
def test_a_call_that_core_did_not_sign_is_refused(stub: Any, changes: dict[str, str]) -> None:
    answer = deliver(stub, example("order.placed"), **changes)
    assert answer.status_code == 401
    assert answer.json() == {"message": "Unauthenticated", "extra": {"code": "unauthenticated"}}
    assert stub.events == []


def test_a_captured_call_works_only_once(stub: Any) -> None:
    body = json.dumps(example("order.placed")).encode()
    headers = stub_module.signed_headers(SECRET, "POST", EVENTS, body, service="core")
    codes = [
        httpx.post(stub.url + EVENTS, content=body, headers=headers).status_code for _ in range(2)
    ]
    assert codes == [200, 401]


def test_other_paths_and_verbs_are_not_served(stub: Any) -> None:
    assert httpx.get(stub.url + EVENTS).status_code == 405
    assert httpx.post(stub.url + EVENTS + "/", content=b"{}").status_code == 404


def test_without_a_secret_it_does_not_start() -> None:
    with pytest.raises(ValueError, match="secret"), stub_module.running(""):
        pass


# --- the checker --------------------------------------------------------------------------------


def test_the_checker_passes_against_the_stub(stub: Any) -> None:
    results = checker.check(stub.url, SECRET)
    assert len(results) >= 15
    assert [result for result in results if not result.passed] == []


@pytest.mark.parametrize(
    ("careless", "caught"),
    [
        ("no_signature_check", "wrong secret"),
        ("no_replay_check", "sent a second time"),
        ("no_schema_check", "breaks its schema"),
        ("no_deduplication", "same event again"),
        ("no_clock_check", "old timestamp"),
    ],
)
def test_the_checker_catches_a_careless_receiver(careless: str, caught: str) -> None:
    with stub_module.running(SECRET, careless={careless}) as running:
        failed = [result.name for result in checker.check(running.url, SECRET) if not result.passed]
    assert any(caught in name for name in failed), failed


def test_the_checker_says_so_when_nobody_answers() -> None:
    results = checker.check("http://127.0.0.1:9", SECRET)
    assert not any(result.passed for result in results)
    assert "ConnectError" in results[0].detail or "refused" in results[0].detail
