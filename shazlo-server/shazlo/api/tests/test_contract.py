"""The contract files in contracts/ are sound and agree with the code that serves them.

These tests need no database. They guard the contract itself: a schema that is invalid, an
example that does not match its schema, a schema so loose it accepts anything, an error code the
API cannot give a status to. Checks of Core's real traffic against these files come with the code
that sends and receives it.
"""

import copy
import json
import re
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator, ValidationError

from shazlo.api.internal.api import internal_api
from shazlo.api.internal.errors import UNMAPPED, status_for

CONTRACTS = Path(__file__).resolve().parents[4] / "contracts"
EVENTS_DIR = CONTRACTS / "events"
ENVELOPE = EVENTS_DIR / "envelope.schema.json"
OPENAPI = CONTRACTS / "internal-api.openapi.json"

# docs/05-api-design.md section 8.4. Listed here on purpose: dropping an event from the contract
# must be a decision someone makes in a test, not an accident.
EXPECTED_EVENTS = {
    "product.published",
    "product.updated",
    "product.unpublished",
    "vendor.status_changed",
    "vendor.commission_changed",
    "order.placed",
    "order.status_changed",
    "payment.captured",
    "payment.refunded",
    "order.confirmation_overdue",
    "customer.deleted",
}
# The fields each payload must carry (docs/05-api-design.md 8.4). Written out here, not read from
# the schemas: a test that took its cases from the schema would pass when a schema lost a field.
_ORDER = {
    "order_id",
    "number",
    "vendor_id",
    "vendor_name",
    "customer_id",
    "checkout_group_id",
    "status",
    "payment_method",
    "payment_status",
    "subtotal_paise",
    "delivery_fee_paise",
    "discount_paise",
    "total_paise",
    "commission_bps",
    "commission_paise",
    "vendor_net_paise",
    "placed_at",
    "version",
}
_PRODUCT = {
    "product_id",
    "vendor_id",
    "vendor_name",
    "commission_bps",
    "title",
    "category_slug",
    "category_name",
    "gender",
    "min_price_paise",
    "max_price_paise",
    "version",
}
_PAYMENT = {"order_ids", "amount_paise", "occurred_at"}
# One code for each status the internal API can answer with (200 and 202 are successes).
ALL_STATUS_CODES = (
    "",  # 400: a code nobody mapped
    "unauthenticated",
    "forbidden",
    "not_found",
    "invalid_transition",
    "validation_error",
    "rate_limited",
)
EXPECTED_REQUIRED = {
    "product.published": _PRODUCT,
    "product.updated": _PRODUCT,
    "product.unpublished": {"product_id", "reason", "version"},
    "vendor.status_changed": {"vendor_id", "status", "version"},
    "vendor.commission_changed": {"vendor_id", "commission_bps", "effective_from", "version"},
    "order.placed": _ORDER | {"customer_name", "customer_phone", "address", "items"},
    "order.status_changed": {
        "order_id",
        "number",
        "vendor_id",
        "from_status",
        "to_status",
        "payment_status",
        "reason",
        "occurred_at",
        "version",
    },
    "payment.captured": _PAYMENT,
    "payment.refunded": _PAYMENT,
    "order.confirmation_overdue": {"order_id", "vendor_id", "due_at"},
    "customer.deleted": {"customer_id"},
}
SIGNATURE_HEADERS = {"X-Service", "X-Timestamp", "X-Signature", "X-Request-Id"}
NEEDS_IDEMPOTENCY_KEY = {
    ("post", "/internal/v1/inventory/bulk"),
    ("post", "/internal/v1/orders/{id}/payment-collected"),
    ("post", "/internal/v1/orders/{id}/refund"),
    ("post", "/internal/v1/resend"),  # raises versions and writes events: not safe to repeat
}


def load(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def validator(schema: dict[str, Any]) -> Draft202012Validator:
    return Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)


EVENT_SCHEMAS = {
    path.name.removesuffix(".schema.json"): load(path)
    for path in sorted(EVENTS_DIR.glob("*.schema.json"))
    if path != ENVELOPE
}


# --- the event schemas ------------------------------------------------------------------------


def test_the_contract_has_exactly_the_events_the_design_names() -> None:
    assert set(EVENT_SCHEMAS) == EXPECTED_EVENTS


@pytest.mark.parametrize(
    "path", [ENVELOPE, *EVENTS_DIR.glob("*.schema.json")], ids=lambda p: p.name
)
def test_every_schema_is_a_valid_json_schema(path: Path) -> None:
    Draft202012Validator.check_schema(load(path))


@pytest.mark.parametrize("event_type", sorted(EVENT_SCHEMAS))
def test_every_example_matches_its_schema(event_type: str) -> None:
    schema = EVENT_SCHEMAS[event_type]
    assert schema["examples"], "every event schema carries at least one example"
    for example in schema["examples"]:
        validator(schema).validate(example)


def test_each_payload_requires_the_fields_the_design_names() -> None:
    assert set(EXPECTED_REQUIRED) == EXPECTED_EVENTS
    for event_type, schema in EVENT_SCHEMAS.items():
        assert set(schema["required"]) == EXPECTED_REQUIRED[event_type], event_type


def _required_fields() -> list[tuple[str, str]]:
    return [
        (event_type, field)
        for event_type, fields in sorted(EXPECTED_REQUIRED.items())
        for field in sorted(fields)
    ]


@pytest.mark.parametrize(("event_type", "field"), _required_fields())
def test_a_required_field_really_is_required(event_type: str, field: str) -> None:
    """Guards against a schema so loose it accepts anything: take each required field out of the
    example and the schema must object."""
    schema = EVENT_SCHEMAS[event_type]
    broken = copy.deepcopy(schema["examples"][0])
    del broken[field]
    with pytest.raises(ValidationError):
        validator(schema).validate(broken)


@pytest.mark.parametrize("event_type", sorted(EVENT_SCHEMAS))
def test_a_new_field_in_a_payload_is_allowed(event_type: str) -> None:
    """Events are add-only: a sender may add a field and receivers must accept it."""
    schema = EVENT_SCHEMAS[event_type]
    extended = {**schema["examples"][0], "a_field_added_later": 1}
    validator(schema).validate(extended)


# --- the envelope -----------------------------------------------------------------------------


def test_the_envelope_names_exactly_the_event_types_that_have_a_schema() -> None:
    assert set(load(ENVELOPE)["properties"]["type"]["enum"]) == set(EVENT_SCHEMAS)


@pytest.mark.parametrize("event_type", sorted(EVENT_SCHEMAS))
def test_an_example_wrapped_in_an_envelope_is_a_valid_delivery(event_type: str) -> None:
    envelope = {
        "event_id": "5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b04",
        "type": event_type,
        "version": 1,
        "occurred_at": "2026-11-12T09:30:00+05:30",
        "producer": "core",
        "payload": EVENT_SCHEMAS[event_type]["examples"][0],
    }
    validator(load(ENVELOPE)).validate(envelope)


def test_an_envelope_with_an_unknown_type_is_refused() -> None:
    envelope = copy.deepcopy(load(ENVELOPE)["examples"][0])
    envelope["type"] = "order.teleported"
    with pytest.raises(ValidationError):
        validator(load(ENVELOPE)).validate(envelope)


# --- the HTTP API -----------------------------------------------------------------------------


def _operations() -> list[tuple[str, str, dict[str, Any]]]:
    spec = load(OPENAPI)
    return [
        (method, path, operation)
        for path, item in spec["paths"].items()
        for method, operation in item.items()
    ]


def _parameter_names(operation: dict[str, Any]) -> set[str]:
    spec = load(OPENAPI)
    names = set()
    for parameter in operation["parameters"]:
        if "$ref" in parameter:
            parameter = spec["components"]["parameters"][parameter["$ref"].rsplit("/", 1)[1]]
        names.add(parameter["name"])
    return names


def test_the_api_description_is_a_valid_openapi_document() -> None:
    spec = load(OPENAPI)
    assert spec["openapi"].startswith("3.1")
    assert spec["paths"]


def test_every_internal_route_lives_under_internal_v1() -> None:
    assert all(path.startswith("/internal/v1/") for _, path, _ in _operations())


@pytest.mark.parametrize(("method", "path", "operation"), _operations(), ids=lambda v: str(v)[:40])
def test_every_call_carries_the_signature_headers(
    method: str, path: str, operation: dict[str, Any]
) -> None:
    assert _parameter_names(operation) >= SIGNATURE_HEADERS


def test_only_the_dangerous_to_repeat_commands_require_an_idempotency_key() -> None:
    needing = {
        (method, path)
        for method, path, operation in _operations()
        if "Idempotency-Key" in _parameter_names(operation)
    }
    assert needing == NEEDS_IDEMPOTENCY_KEY


def test_every_internal_reference_in_the_description_resolves() -> None:
    spec = load(OPENAPI)

    def walk(node: Any) -> list[str]:
        if isinstance(node, dict):
            found = [node["$ref"]] if isinstance(node.get("$ref"), str) else []
            return found + [ref for value in node.values() for ref in walk(value)]
        if isinstance(node, list):
            return [ref for value in node for ref in walk(value)]
        return []

    for ref in walk(spec):
        if ref.startswith("#/"):
            target: Any = spec
            for part in ref[2:].split("/"):
                target = target[part]  # a KeyError here names the broken reference
        else:
            assert (CONTRACTS / "events" / ref).exists(), f"{ref} is not a file in events/"


def _declared_error_codes() -> list[tuple[str, str]]:
    return sorted(
        {
            (path, code)
            for _, path, operation in _operations()
            for code in operation.get("x-error-codes", [])
        }
    )


@pytest.mark.parametrize(("path", "code"), _declared_error_codes())
def test_every_error_code_a_command_can_return_has_a_status(path: str, code: str) -> None:
    """A code missing from the status table would come out as 422 by accident."""
    assert status_for(code) != UNMAPPED, f"{code} (returned by {path}) has no status"


def test_every_status_the_description_offers_is_one_the_api_can_give() -> None:
    possible = {200, 202, *(status_for(code) for code in ALL_STATUS_CODES)}
    for _, path, operation in _operations():
        offered = {int(status) for status in operation["responses"]}
        assert offered <= possible, f"{path} offers statuses the API never gives"


def _normal(path: str) -> str:
    """/orders/{id}/confirm and /orders/{order_id}/confirm are the same route."""
    return re.sub(r"\{[^}]*\}", "{}", path)


def test_the_api_serves_exactly_the_routes_the_contract_describes() -> None:
    """A route in the contract that the code lacks is a promise broken; a route in the code that
    the contract lacks is an undocumented way in. Either way, a test must say so."""
    served = {
        (method.upper(), _normal(path))
        for path, item in internal_api.get_openapi_schema(path_prefix="/internal/v1")[
            "paths"
        ].items()
        for method in item
    }
    described = {(method.upper(), _normal(path)) for method, path, _ in _operations()}
    assert served == described
