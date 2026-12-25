"""The contract files in contracts/ are sound and agree with the code that serves them.

These tests need no database. They guard the contract itself: a schema that is invalid, an
example that does not match its schema, a schema so loose it accepts anything, an error code the
API cannot give a status to. Checks of Core's real traffic against these files come with the code
that sends and receives it.
"""

import copy
import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator, ValidationError
from pydantic import BaseModel
from referencing import Registry, Resource

from shazlo.api.internal.api import internal_api
from shazlo.api.internal.errors import UNMAPPED, status_for
from shazlo.catalog.events import (
    BrandProfilePublished,
    BrandProfileUnpublished,
    ProductPublished,
    ProductUnpublished,
    VendorCommissionChanged,
    VendorStatusChanged,
)

CONTRACTS = Path(__file__).resolve().parents[4] / "contracts"
EVENTS_DIR = CONTRACTS / "events"
ENVELOPE = EVENTS_DIR / "envelope.schema.json"
OPENAPI = CONTRACTS / "internal-api.openapi.json"

# The events Core sends (docs/05-api-design.md section 8.4). Listed here on purpose: dropping an
# event from the contract must be a decision someone makes in a test, not an accident. The events
# Core receives are the vendor portal's (contracts/publishing/), checked further down.
EXPECTED_EVENTS = {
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
_PAYMENT = {"order_ids", "amount_paise", "occurred_at"}
# One code for each status the internal API can answer with (200 and 202 are successes).
ALL_STATUS_CODES = (
    "",  # 400: a code nobody mapped
    "unauthenticated",
    "forbidden",
    "not_found",
    "invalid_transition",
    "payload_too_large",
    "validation_error",
    "rate_limited",
    "service_unavailable",
)
EXPECTED_REQUIRED = {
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
SIGNATURE_HEADERS = {"X-Service", "X-Timestamp", "X-Nonce", "X-Signature", "X-Request-Id"}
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


PUBLISHING_HEADERS = {"X-Shazlo-Key-Id", "X-Shazlo-Timestamp", "X-Shazlo-Signature"}


@pytest.mark.parametrize(("method", "path", "operation"), _operations(), ids=lambda v: str(v)[:40])
def test_every_call_carries_the_signature_headers(
    method: str, path: str, operation: dict[str, Any]
) -> None:
    """Core's signing on every call, except the vendor portal's publishing events, which carry
    the portal's own (contracts/publishing/)."""
    expected = (
        PUBLISHING_HEADERS if operation.get("x-signing") == "publishing" else SIGNATURE_HEADERS
    )
    assert _parameter_names(operation) >= expected


def test_only_the_dangerous_to_repeat_commands_require_an_idempotency_key() -> None:
    """Among Core's commands. A published event carries its event id as the key (the portal's
    contract), which is checked in test_internal_events.py."""
    needing = {
        (method, path)
        for method, path, operation in _operations()
        if "Idempotency-Key" in _parameter_names(operation)
        and operation.get("x-signing") != "publishing"
    }
    assert needing == NEEDS_IDEMPOTENCY_KEY


def _references(node: Any) -> list[str]:
    """Every `$ref` in a parsed JSON document."""
    if isinstance(node, dict):
        found = [node["$ref"]] if isinstance(node.get("$ref"), str) else []
        return found + [ref for value in node.values() for ref in _references(value)]
    if isinstance(node, list):
        return [ref for value in node for ref in _references(value)]
    return []


@pytest.mark.parametrize(
    "path", sorted(CONTRACTS.rglob("*.json")), ids=lambda p: p.relative_to(CONTRACTS).as_posix()
)
def test_every_reference_in_the_contract_resolves(path: Path) -> None:
    """A `$ref` is read from the folder of the file that holds it: `#/components/...` points
    inside that file, `events/envelope.schema.json` at another one. A reference that only works
    when read from some other folder would break every tool that follows it."""
    document = load(path)
    for ref in _references(document):
        file_part, _, pointer = ref.partition("#")
        target = document
        if file_part:
            assert (path.parent / file_part).is_file(), f"{ref} is not a file next to {path.name}"
            target = load(path.parent / file_part)
        for part in filter(None, pointer.split("/")):
            target = target[part]  # a KeyError here names the broken pointer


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


# --- the contract's limits are the code's limits ----------------------------------------------
#
# `test_the_api_serves_exactly_the_routes_the_contract_describes` above compares only which routes
# exist. A body that the contract says is at most 500 rows but the code accepts 5,000 (or the other
# way round) is as much a broken promise, and nothing noticed. These tests compare, for every
# route's request body and for every inbound event payload, the names of the fields, which are
# required, and the numeric, length and size limits. Only those keywords are compared, so a
# description or an example can change freely. Where the two differ, the contract is made to say
# what the code does.

LIMIT_KEYWORDS = (
    "minimum",
    "maximum",
    "minLength",
    "maxLength",
    "minItems",
    "maxItems",
    "maxProperties",
)
Shape = dict[str, dict[str, Any]]


def _resolver(root: dict[str, Any]) -> Callable[[dict[str, Any]], dict[str, Any]]:
    """Follow `$ref`s (inside `root`, or to a file in contracts/events) and take the real branch
    of an optional (`anyOf` with null) field."""

    def resolve(node: dict[str, Any]) -> dict[str, Any]:
        while True:
            if "$ref" in node:
                ref = node["$ref"]
                if ref.startswith("#/"):
                    target: Any = root
                    for part in ref[2:].split("/"):
                        target = target[part]
                    node = target
                else:
                    node = load(CONTRACTS / ref)
            elif "anyOf" in node:
                (node,) = [n for n in node["anyOf"] if n.get("type") != "null"]
            else:
                return node

    return resolve


def _shape(node: dict[str, Any], resolve: Callable[[dict[str, Any]], dict[str, Any]]) -> Shape:
    """Every field of a schema, by path (`rows[].on_hand`): what it requires, its limits, and
    whether it is a fixed value (`const`, `enum`)."""
    found: Shape = {}

    def visit(raw: dict[str, Any], path: str) -> None:
        node = resolve(raw)
        found[path] = {
            "required": sorted(node.get("required", [])),
            "limits": {k: node[k] for k in LIMIT_KEYWORDS if k in node},
            "fixed": "const" in node or "enum" in node,
        }
        for name, child in node.get("properties", {}).items():
            visit(child, f"{path}.{name}" if path else name)
        if "items" in node:
            visit(node["items"], f"{path}[]")

    visit(node, "")
    return found


def _differences(contract: Shape, code: Shape) -> list[str]:
    """What the two say differently. A field that is one fixed value on either side has no limits
    to compare: the contract says `minimum: 1` for an envelope version, the code accepts only 1."""
    found = []
    for path in sorted(set(contract) | set(code)):
        said, done = contract.get(path), code.get(path)
        if said is None or done is None:
            found.append(
                f"{path or '(body)'}: only in the {'code' if said is None else 'contract'}"
            )
            continue
        if said["required"] != done["required"]:
            found.append(
                f"{path}: required {said['required']} in the contract, "
                f"{done['required']} in the code"
            )
        if not (said["fixed"] or done["fixed"]) and said["limits"] != done["limits"]:
            found.append(
                f"{path}: limits {said['limits']} in the contract, {done['limits']} in the code"
            )
    return found


def _served_openapi() -> dict[str, Any]:
    schema: dict[str, Any] = internal_api.get_openapi_schema(path_prefix="/internal/v1")
    return schema


def _body_shape(operation: dict[str, Any], root: dict[str, Any]) -> Shape:
    body = operation.get("requestBody")
    if body is None:
        return {}
    schema = body["content"]["application/json"]["schema"]
    return _shape(schema, _resolver(root))


def _query_shape(operation: dict[str, Any], root: dict[str, Any]) -> Shape:
    """The query parameters (the contract writes the signature headers as shared `$ref`s)."""
    resolve = _resolver(root)
    found: Shape = {}
    for parameter in operation.get("parameters", []):
        if parameter.get("in") == "query":
            for path, facts in _shape(parameter["schema"], resolve).items():
                found[f"?{parameter['name']}{path}"] = facts
    return found


def _operations_by_route(spec: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {
        (method.upper(), _normal(path)): operation
        for path, item in spec["paths"].items()
        for method, operation in item.items()
    }


@pytest.mark.parametrize("route", sorted(_operations_by_route(load(OPENAPI))), ids=str)
def test_every_routes_request_shape_and_limits_are_what_the_code_enforces(
    route: tuple[str, str],
) -> None:
    contract, served = load(OPENAPI), _served_openapi()
    in_contract = _operations_by_route(contract)[route]
    in_code = _operations_by_route(served)[route]
    assert _differences(_body_shape(in_contract, contract), _body_shape(in_code, served)) == []
    assert _differences(_query_shape(in_contract, contract), _query_shape(in_code, served)) == []


def test_the_guard_notices_a_limit_that_differs() -> None:
    """A guard that cannot fail guards nothing."""
    contract = copy.deepcopy(load(OPENAPI))
    row = contract["paths"]["/internal/v1/inventory/bulk"]["post"]["requestBody"]["content"][
        "application/json"
    ]["schema"]["properties"]["rows"]
    row["maxItems"] = 5000
    served = _served_openapi()
    route = ("POST", "/internal/v1/inventory/bulk")
    said = _body_shape(_operations_by_route(contract)[route], contract)
    assert _differences(said, _body_shape(_operations_by_route(served)[route], served)) == [
        "rows: limits {'minItems': 1, 'maxItems': 5000} in the contract, "
        "{'minItems': 1, 'maxItems': 500} in the code"
    ]


# --- the vendor portal's publishing contract (contracts/publishing/, ADR 0010) ----------------
#
# Copied unchanged from the portal. These tests check the copy is sound and that Core's payload
# models agree with it: the same fields, the same required ones, and the same limit wherever the
# portal sets one. Core may add a limit only where the portal sets none, and each one is listed
# below (and in publishing/README.md section 1), so a new one is a decision.

PUBLISHING = CONTRACTS / "publishing"
PUBLISHED_EVENTS = {
    "brand_profile.published",
    "brand_profile.unpublished",
    "product.published",
    "product.unpublished",
    "vendor.status_changed",
}
# The payload models Core reads the portal's events with.
PUBLISHED_MODELS: dict[str, type[BaseModel]] = {
    "brand_profile.published": BrandProfilePublished,
    "brand_profile.unpublished": BrandProfileUnpublished,
    "product.published": ProductPublished,
    "product.unpublished": ProductUnpublished,
    "vendor.status_changed": VendorStatusChanged,
}
INT4 = 2147483647
# (event, field path): the limits Core adds where the portal's schema sets none.
CORE_ADDED_LIMITS: dict[tuple[str, str], dict[str, int]] = {
    ("product.published", "variants"): {"maxItems": 200},
    ("product.published", "category"): {"maxLength": 120},
    ("product.published", "subcategory"): {"maxLength": 120},
    ("product.published", "variants[].price_paise"): {"maximum": INT4},
    ("product.published", "variants[].mrp_paise"): {"maximum": INT4},
    ("product.published", "weight_grams"): {"maximum": INT4},
    ("product.published", "images[].url"): {"minLength": 1, "maxLength": 500},
    ("product.published", "images[].position"): {"maximum": 1000},
    ("brand_profile.published", "categories"): {"maxItems": 20},
    ("brand_profile.published", "categories[]"): {"minLength": 1, "maxLength": 120},
    # The portal's pattern for the slug already needs one character; Core says it as a length.
    ("brand_profile.published", "slug"): {"minLength": 1},
    ("brand_profile.published", "logo_url"): {"maxLength": 500},
    ("brand_profile.published", "banner_url"): {"maxLength": 500},
    ("brand_profile.published", "website_url"): {"maxLength": 500},
    ("brand_profile.published", "instagram_handle"): {"maxLength": 60},
    ("brand_profile.published", "price_range.min_paise"): {"maximum": INT4},
    ("brand_profile.published", "price_range.max_paise"): {"maximum": INT4},
}
# Fields Core reads that the portal does not send yet: Core's proposed additions (publishing/
# README.md section 3), optional so that they can be sent once the portal adds them.
CORE_PROPOSED_FIELDS = {
    ("brand_profile.published", "city"),
    ("brand_profile.published", "sells"),
    ("brand_profile.published", "size_charts"),  # and everything inside it
    ("product.published", "size_group"),
}


def _proposed(event_type: str, path: str) -> bool:
    return any(
        event == event_type and (path == field or path.startswith(f"{field}["))
        for event, field in CORE_PROPOSED_FIELDS
    )


def _publishing_schema(event_type: str) -> dict[str, Any]:
    schema: dict[str, Any] = load(PUBLISHING / "schemas" / f"{event_type}.schema.json")
    return schema


def _publishing_validator(schema: dict[str, Any]) -> Draft202012Validator:
    """The portal's schemas refer to their envelope by its `$id`, as JSON Schema resolves it."""
    envelope = load(PUBLISHING / "schemas" / "envelope.schema.json")
    registry: Registry[Any] = Registry().with_resource(
        envelope["$id"], Resource.from_contents(envelope)
    )
    return Draft202012Validator(
        schema, registry=registry, format_checker=Draft202012Validator.FORMAT_CHECKER
    )


def _payload_schema(schema: dict[str, Any]) -> dict[str, Any]:
    payload: dict[str, Any] = schema["allOf"][1]["properties"]["payload"]
    return payload


def test_the_publishing_contract_has_exactly_the_portals_events() -> None:
    schemas = {
        path.name.removesuffix(".schema.json")
        for path in (PUBLISHING / "schemas").glob("*.schema.json")
    }
    assert schemas - {"envelope"} == PUBLISHED_EVENTS
    examples = {path.stem for path in (PUBLISHING / "examples").glob("*.json")}
    assert examples == PUBLISHED_EVENTS
    assert set(
        load(PUBLISHING / "schemas" / "envelope.schema.json")["properties"]["type"]["enum"]
    ) == (PUBLISHED_EVENTS)


@pytest.mark.parametrize("path", sorted(PUBLISHING.rglob("*.schema.json")), ids=lambda p: p.name)
def test_every_publishing_schema_is_a_valid_json_schema(path: Path) -> None:
    Draft202012Validator.check_schema(load(path))


@pytest.mark.parametrize("event_type", sorted(PUBLISHED_EVENTS))
def test_every_publishing_example_matches_its_schema(event_type: str) -> None:
    example = load(PUBLISHING / "examples" / f"{event_type}.json")
    _publishing_validator(_publishing_schema(event_type)).validate(example)


def test_the_proposed_commission_event_is_a_sound_schema_with_a_matching_example() -> None:
    """Only its payload is checked: the portal's envelope does not list the type yet (that is
    part of the proposal)."""
    schema = load(PUBLISHING / "proposed" / "vendor.commission_changed.schema.json")
    Draft202012Validator.check_schema(schema)
    example = load(PUBLISHING / "proposed" / "vendor.commission_changed.example.json")
    validator(_payload_schema(schema)).validate(example["payload"])


def _publishing_differences(event_type: str, contract: Shape, code: Shape) -> list[str]:
    """What the two say differently, allowing only Core's listed additions."""
    found = []
    for path in sorted(set(contract) | set(code)):
        said, done = contract.get(path), code.get(path)
        if said is None:
            if not _proposed(event_type, path):
                found.append(f"{path}: only in the code")
            continue
        if done is None:
            found.append(f"{path}: in the contract, but Core does not read it")
            continue
        if said["required"] != done["required"]:
            found.append(f"{path}: required {said['required']} in the contract, {done['required']}")
        if said["fixed"] or done["fixed"]:
            continue
        for keyword, value in said["limits"].items():
            if done["limits"].get(keyword) != value:
                found.append(f"{path}: {keyword} {value} in the contract, not in the code")
        added = {k: v for k, v in done["limits"].items() if k not in said["limits"]}
        if added != CORE_ADDED_LIMITS.get((event_type, path), {}):
            found.append(f"{path}: Core adds {added}, not the listed additions")
    return found


@pytest.mark.parametrize("event_type", sorted(PUBLISHED_MODELS))
def test_every_published_events_fields_and_limits_are_what_the_code_enforces(
    event_type: str,
) -> None:
    model_schema = PUBLISHED_MODELS[event_type].model_json_schema()
    in_code = _shape(model_schema, _resolver(model_schema))
    payload = _payload_schema(_publishing_schema(event_type))
    in_contract = _shape(payload, _resolver(payload))
    assert _publishing_differences(event_type, in_contract, in_code) == []


def test_the_proposed_commission_events_fields_and_limits_are_what_the_code_enforces() -> None:
    model_schema = VendorCommissionChanged.model_json_schema()
    payload = _payload_schema(
        load(PUBLISHING / "proposed" / "vendor.commission_changed.schema.json")
    )
    in_contract, in_code = (
        _shape(payload, _resolver(payload)),
        _shape(model_schema, _resolver(model_schema)),
    )
    assert _publishing_differences("vendor.commission_changed", in_contract, in_code) == []


def test_the_publishing_guard_notices_a_limit_that_differs() -> None:
    """A guard that cannot fail guards nothing: the portal tightening a limit must fail here."""
    payload = copy.deepcopy(_payload_schema(_publishing_schema("product.published")))
    payload["properties"]["title"]["maxLength"] = 100
    model_schema = ProductPublished.model_json_schema()
    in_code = _shape(model_schema, _resolver(model_schema))
    differences = _publishing_differences(
        "product.published", _shape(payload, _resolver(payload)), in_code
    )
    assert differences == ["title: maxLength 100 in the contract, not in the code"]


# --- error codes ------------------------------------------------------------------------------

README = CONTRACTS / "README.md"
# Codes the orders modules raise that no internal command can reach: customers' own actions, and
# the checkout. Listed so that a NEW code in those modules is a decision, not an oversight.
NOT_REACHABLE_FROM_THE_INTERNAL_API = {
    "return_not_allowed",
    "stock_unavailable",
    "payment_unavailable",
    "refund_not_failed",  # the Django admin's "send again" only
}
INTERNAL_CALLS = ("transitions", "payments", "refunds", "returns", "inventory", "resend")


def test_every_code_the_services_behind_the_commands_can_raise_has_a_status() -> None:
    """refund_sent_by_provider and refund_due were raised by the refund services and had no
    status, so they would have come out as a 400 by accident."""
    orders = Path(__file__).resolve().parents[2] / "orders"
    raised = {
        code
        for module in INTERNAL_CALLS
        if (orders / f"{module}.py").exists()
        for code in re.findall(r'"code": "([a-z_]+)"', (orders / f"{module}.py").read_text("utf-8"))
    }
    unmapped = {
        c for c in raised - NOT_REACHABLE_FROM_THE_INTERNAL_API if status_for(c) == UNMAPPED
    }
    assert not unmapped, f"no status for {sorted(unmapped)}"


@pytest.mark.parametrize("code", ["refund_sent_by_provider", "refund_due"])
def test_the_refund_state_codes_are_conflicts(code: str) -> None:
    assert status_for(code) == 409


def test_the_readmes_error_table_lists_exactly_the_codes_with_their_statuses() -> None:
    """The table in contracts/README.md is what the vendor-admin team reads; errors.py is what
    answers. They must say the same."""
    from shazlo.api.internal.errors import _STATUS_BY_CODE

    in_code: dict[int, set[str]] = {}
    for code, status in _STATUS_BY_CODE.items():
        in_code.setdefault(int(status), set()).add(code)
    in_readme: dict[int, set[str]] = {}
    for number, cell in re.findall(r"^\| (\d{3}) \| (.+) \|$", README.read_text("utf-8"), re.M):
        codes = set(re.findall(r"`([a-z_]+)`", cell))
        if codes:  # the 400 row describes a gap, it lists no code
            in_readme[int(number)] = codes
    assert in_readme == in_code


# --- who may call what ------------------------------------------------------------------------


def _admin_only_in_the_contract() -> set[str]:
    """The last path segment of every command the contract says only an admin may send."""
    return {
        path.rsplit("/", 1)[1]
        for _, path, operation in _operations()
        if operation.get("x-actor") == "admin_user"
    }


def test_the_contract_and_the_readme_name_the_same_admin_only_commands() -> None:
    """resend raises any order's version and queues its full snapshot, so it is admin-only like
    the refund. The README sentence that lists them must say the same as the contract."""
    sentence = re.search(r"Admin-only commands \((.*?)\)", README.read_text("utf-8"))
    assert sentence is not None
    in_readme = set(re.findall(r"`([a-z-]+)`", sentence.group(1)))
    assert in_readme == _admin_only_in_the_contract()
    assert "resend" in in_readme


def test_resend_says_it_can_answer_forbidden() -> None:
    operation = load(OPENAPI)["paths"]["/internal/v1/resend"]["post"]
    assert operation["x-actor"] == "admin_user"
    assert "forbidden" in operation["x-error-codes"]
