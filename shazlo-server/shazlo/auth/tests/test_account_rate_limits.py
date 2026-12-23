"""The rate limits on the account operations (B22): address and device writes per person, and
the public serviceability check per network."""

import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.auth import account_graphql
from shazlo.auth.tests.customers import code_of, make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.core.rate_limit import Rule

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("rate_limits")]

SAVE = "mutation ($input: AddressInput!) { addressSave(input: $input) { id } }"
DELETE = "mutation ($id: UUID!) { addressDelete(id: $id) }"
REGISTER = "mutation ($t: String!) { deviceRegister(pushToken: $t, platform: ANDROID) }"
UNREGISTER = "mutation ($t: String!) { deviceUnregister(pushToken: $t) }"
SERVICEABLE = "query ($p: String!) { serviceability(pincode: $p) }"
ADDRESS = {
    "recipientName": "Asha",
    "phone": "+919000000001",
    "line1": "12 Law Garden",
    "city": "Ahmedabad",
    "state": "Gujarat",
    "pincode": "380009",
}
LIMIT = 3

# Read before the fixture below swaps in small ones, to check the numbers production uses.
REAL = {
    name: getattr(account_graphql, name)
    for name in ("ADDRESS_WRITE_PER_USER", "DEVICE_WRITE_PER_USER", "SERVICEABILITY_PER_IP")
}


@pytest.fixture(autouse=True)
def small_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    for name, rule in REAL.items():
        monkeypatch.setattr(account_graphql, name, Rule(rule.name, LIMIT, 60))


def call(
    query: str,
    variables: dict[str, Any],
    *,
    token: str | None = None,
    ip: str = "203.0.113.1",
) -> dict[str, Any]:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    response = Client().post(
        "/graphql",
        {"query": query, "variables": variables},
        content_type="application/json",
        REMOTE_ADDR=ip,
        headers=headers,
    )
    body: dict[str, Any] = response.json()
    return body


def test_address_writes_are_limited_per_person(firebase: FirebaseKit) -> None:
    _, token = make_customer(firebase)
    for _ in range(LIMIT - 1):
        assert code_of(call(SAVE, {"input": ADDRESS}, token=token)) != "rate_limited"
    assert code_of(call(DELETE, {"id": str(uuid.uuid4())}, token=token)) != "rate_limited"
    assert code_of(call(SAVE, {"input": ADDRESS}, token=token)) == "rate_limited"
    assert code_of(call(DELETE, {"id": str(uuid.uuid4())}, token=token)) == "rate_limited"
    # Someone else is not affected.
    _, other = make_customer(firebase, "Ravi")
    assert code_of(call(SAVE, {"input": ADDRESS}, token=other)) != "rate_limited"


def test_device_writes_are_limited_per_person(firebase: FirebaseKit) -> None:
    _, token = make_guest(firebase)  # guests register devices too
    for i in range(LIMIT - 1):
        assert code_of(call(REGISTER, {"t": f"token-{i}"}, token=token)) is None
    assert code_of(call(UNREGISTER, {"t": "token-0"}, token=token)) is None
    assert code_of(call(REGISTER, {"t": "one-too-many"}, token=token)) == "rate_limited"
    assert code_of(call(UNREGISTER, {"t": "token-1"}, token=token)) == "rate_limited"
    _, other = make_guest(firebase)
    assert code_of(call(REGISTER, {"t": "other-token"}, token=other)) is None


def test_the_public_serviceability_check_is_limited_per_network() -> None:
    for _ in range(LIMIT):
        assert code_of(call(SERVICEABLE, {"p": "380009"})) is None
    assert code_of(call(SERVICEABLE, {"p": "380009"})) == "rate_limited"
    assert code_of(call(SERVICEABLE, {"p": "380009"}, ip="198.51.100.2")) is None


def test_the_numbers_production_uses() -> None:
    limits = {name: (rule.limit, rule.window_seconds) for name, rule in REAL.items()}
    assert limits == {
        "ADDRESS_WRITE_PER_USER": (30, 60),
        "DEVICE_WRITE_PER_USER": (30, 60),
        # Generous: the app may ask as someone types, and many phones share an IPv4 address.
        "SERVICEABILITY_PER_IP": (300, 60),
    }
