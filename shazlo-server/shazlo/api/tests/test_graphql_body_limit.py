"""The size limit on /graphql request bodies (B8).

The largest legitimate body is a feed request with every list filter full of the longest
names, written in a script that JSON escapes (about 45 KB, two thirds of the limit). Anything
larger is refused with 413 before it is parsed or anyone is authenticated. Caddy has a looser
limit of its own in front, so the refusal clients see is this one.
"""

import json
import re
import uuid
from pathlib import Path
from typing import Any

import pytest
from django.conf import settings
from django.test import Client

from shazlo.api import views
from shazlo.feed.graphql import ColorFamily
from shazlo.feed.services import (
    MAX_BRAND,
    MAX_BRANDS,
    MAX_CATEGORIES,
    MAX_CATEGORY,
    MAX_CITIES,
    MAX_CITY,
    MAX_FABRIC,
    MAX_FABRICS,
    MAX_STORES,
)

pytestmark = pytest.mark.django_db

ROOT = Path(__file__).resolve().parents[3]  # shazlo-server
QUERY = b'{"query": "{ serverVersion }"}'
CADDY_SIZES = {"KB": 1000, "KiB": 1024, "MB": 1000**2, "MiB": 1024**2}


class Recorder:
    def __init__(self) -> None:
        self.added: list[dict[str, str]] = []

    def add(self, amount: int, attributes: dict[str, str]) -> None:
        assert amount == 1
        self.added.append(dict(attributes))


def post(body: bytes) -> Any:
    response = Client().post("/graphql", body, content_type="application/json")
    return response


def padded(size: int) -> bytes:
    """A valid request of exactly `size` bytes: JSON allows trailing white space."""
    return QUERY + b" " * (size - len(QUERY))


def assert_too_large(response: Any) -> None:
    assert response.status_code == 413
    assert response["Content-Type"] == "application/json"
    assert response.json() == {
        "data": None,
        "errors": [
            {
                "message": "Request body too large",
                "extensions": {
                    "code": "payload_too_large",
                    "extra": {"code": "payload_too_large"},
                },
            }
        ],
    }


def test_the_limit_is_64_kib() -> None:
    assert settings.GRAPHQL_MAX_BODY_BYTES == 64 * 1024


def test_a_body_at_the_limit_is_not_refused_for_its_size() -> None:
    response = post(padded(settings.GRAPHQL_MAX_BODY_BYTES))
    assert response.status_code == 200
    assert response.json() == {"data": {"serverVersion": settings.APP_VERSION}}


def test_one_byte_more_is_refused_even_before_it_is_read_as_json(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    refusals = Recorder()
    monkeypatch.setattr(views, "REFUSED", refusals)
    assert_too_large(post(padded(settings.GRAPHQL_MAX_BODY_BYTES + 1)))
    assert_too_large(post(b"x" * (settings.GRAPHQL_MAX_BODY_BYTES + 1)))  # not JSON at all
    assert refusals.added == [{"code": "payload_too_large"}] * 2


def test_a_body_django_refuses_to_read_is_a_413_not_a_400(settings: Any) -> None:
    """Django raises instead of reading more than DATA_UPLOAD_MAX_MEMORY_SIZE; left alone that
    is a 400 with no GraphQL body."""
    settings.DATA_UPLOAD_MAX_MEMORY_SIZE = 1000
    assert_too_large(post(padded(1001)))


def test_a_feed_request_with_every_list_filter_full_fits(settings: Any) -> None:
    """Gujarati letters are three bytes in UTF-8 and six once escaped in JSON; this counts the
    escaped form, the larger. Category slugs and materials can be Gujarati too."""
    letter = "અ"  # GUJARATI LETTER A
    body = {
        "extensions": {"persistedQuery": {"version": 1, "sha256Hash": "sha256:" + "0" * 64}},
        "operationName": "Feed",
        "variables": {
            "input": {
                "gender": "WOMEN",
                "minPricePaise": 0,
                "maxPricePaise": 10_000_000,
                "source": "vendor",
                "minDiscountPercent": 10,
                "colors": [color.name for color in ColorFamily],
                "cities": [letter * MAX_CITY] * MAX_CITIES,
                "brands": [letter * MAX_BRAND] * MAX_BRANDS,
                "fabric": [letter * MAX_FABRIC] * MAX_FABRICS,
                "categories": [letter * MAX_CATEGORY] * MAX_CATEGORIES,
                "vendorIds": [str(uuid.uuid4()) for _ in range(MAX_STORES)],
            }
        },
    }
    encoded = json.dumps(body).encode()
    assert len(encoded) * 4 < settings.GRAPHQL_MAX_BODY_BYTES * 3  # a quarter of it to spare
    assert post(encoded).status_code == 200


def caddy_limit_for_graphql() -> int:
    """The `request_body` limit the Caddyfile puts on /graphql, in bytes."""
    caddyfile = (ROOT / "deploy/Caddyfile").read_text("utf-8")
    matcher = re.search(r"^\s*@(\w+)\s+path\s+/graphql\s*$", caddyfile, re.MULTILINE)
    assert matcher, "no named matcher for /graphql"
    block = re.search(
        rf"^\s*request_body\s+@{matcher[1]}\s*\{{\s*max_size\s+(\d+)(\w+)\s*\}}",
        caddyfile,
        re.MULTILINE,
    )
    assert block, "no request_body limit for /graphql"
    return int(block[1]) * CADDY_SIZES[block[2]]


def test_caddy_caps_graphql_bodies_above_the_view_limit() -> None:
    """Caddy stops a huge body before Django buffers it. It is looser than the view, so the
    413 clients see is the view's, with a GraphQL body; the Caddyfile is mounted from the host,
    so its number could otherwise drift below the view's unnoticed."""
    assert caddy_limit_for_graphql() > settings.GRAPHQL_MAX_BODY_BYTES
