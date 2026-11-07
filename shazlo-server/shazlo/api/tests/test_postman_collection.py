"""The Postman collection must stay true to the API it exercises.

Every GraphQL request in postman/shazlo-core.postman_collection.json is parsed and validated
against schema.graphql (the committed export of the real schema), so a renamed field or a typo
fails here instead of in somebody's Postman. Every {{variable}} a request uses must be defined.
"""

import json
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from graphql import build_schema, parse, validate

ROOT = Path(__file__).resolve().parents[3]  # shazlo-server
COLLECTION = json.loads((ROOT / "postman/shazlo-core.postman_collection.json").read_text("utf-8"))
ENVIRONMENT = json.loads(
    (ROOT / "postman/shazlo-local.postman_environment.json").read_text("utf-8")
)
SCHEMA = build_schema((ROOT / "schema.graphql").read_text("utf-8"))


def requests(items: list[dict[str, Any]] | None = None) -> Iterator[dict[str, Any]]:
    for item in COLLECTION["item"] if items is None else items:
        if "item" in item:
            yield from requests(item["item"])
        else:
            yield item


GRAPHQL = [r for r in requests() if r["request"].get("body", {}).get("mode") == "graphql"]


def test_the_collection_has_requests_for_every_phase() -> None:
    names = " ".join(r["name"] for r in requests())
    for needle in ("feed", "swipeRecord", "closetCreate", "cartAdd", "orderPlace", "orderCancel"):
        assert needle in names, f"no request for {needle}"
    assert len(GRAPHQL) > 80


@pytest.mark.parametrize("request_", GRAPHQL, ids=[r["name"][:70] for r in GRAPHQL])
def test_every_graphql_request_is_valid_against_the_schema(request_: dict[str, Any]) -> None:
    body = request_["request"]["body"]["graphql"]
    errors = validate(SCHEMA, parse(body["query"]))
    assert not errors, [e.message for e in errors]
    json.loads(body["variables"])  # the variables are valid JSON (Postman fills the {{ }} first)


def test_every_variable_a_request_uses_is_defined() -> None:
    defined = {v["key"] for v in COLLECTION["variable"]} | {v["key"] for v in ENVIRONMENT["values"]}
    used = set(re.findall(r"\{\{([^}$]+)\}\}", json.dumps(COLLECTION)))
    assert used <= defined, sorted(used - defined)


def test_the_environment_has_no_secrets_filled_in() -> None:
    for value in ENVIRONMENT["values"]:
        if value["key"] in {"WEB_API_KEY", "password", "password_b", "email", "email_b"}:
            assert value["value"] == "", f"{value['key']} must not be committed with a value"


def test_the_demo_ids_match_the_seed_command() -> None:
    from shazlo.api.management.commands.seed_demo_catalog import demo_id, variant_id

    values = {v["key"]: v["value"] for v in COLLECTION["variable"]}
    assert values["demo_single"] == str(demo_id("single"))
    assert values["demo_sized"] == str(demo_id("sized"))
    assert values["demo_scraped"] == str(demo_id("scraped"))
    assert values["demo_single_variant"] == str(variant_id("single", "M"))
    assert values["demo_sized_variant"] == str(variant_id("sized", "S"))
    assert values["demo_scraped_variant"] == str(variant_id("scraped", "M"))
    if "demo_sized_variant_l" in values:  # sold out in the seed: the out-of-stock case
        assert values["demo_sized_variant_l"] == str(variant_id("sized", "L"))
