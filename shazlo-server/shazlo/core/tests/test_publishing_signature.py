"""The vendor portal's publishing signature, checked against the worked examples in its
contract (contracts/publishing), so Core and the sender agree on the same numbers."""

from dataclasses import replace
from typing import Any

import pytest

from shazlo.core.publishing_signature import (
    PublishedRequest,
    PublishingVerdict,
    publishing_signature,
    verify_publishing,
)

# The worked example (test vector) from the vendor portal's contract. Test values only.
SECRET = "shazlo-contract-test-secret-not-for-production"
TIMESTAMP = 1792750800
BODY = (
    b'{"event_id":"d2c8a7b1-3e5f-4092-8b4c-6f9e1d8b2c35","type":"brand_profile.unpublished",'
    b'"version":4,"occurred_at":"2026-10-24T08:00:00Z","producer":"vendor-api","aggregate":'
    b'{"type":"brand_profile","id":"3f0c8a52-6b0e-4a8b-9c1d-2a7d5e9b1c10"},"payload":'
    b'{"vendor_id":"3f0c8a52-6b0e-4a8b-9c1d-2a7d5e9b1c10","reason":"vendor_suspended",'
    b'"unpublished_at":"2026-10-24T08:00:00Z"}}'
)
EVENT = PublishedRequest("POST", "/internal/v1/events", "", BODY)
SIGNATURE = "v2=2b5e7c6277d7aecbd8f30ea647db492a922b5b7106641f541799f01fad3487e2"
# The contract's GET, with its parameters sent out of order.
CURSOR = "cursor=3f0c8a52-6b0e-4a8b-9c1d-2a7d5e9b1c10"
VERSIONS = PublishedRequest(
    "GET", "/internal/v1/versions", f"limit=500&{CURSOR}&aggregate_type=product", b""
)
VERSIONS_SIGNATURE = "v2=ce74a01896768d4b8905349772d44329f692724e82b07d323a46bc149dc83999"
# The same event signed the old way, which left the method, path and query unsigned.
OLD_SIGNATURE = "v1=634f5e1066ac490d1e347ddf886c874a5083ec5f01b38c706c069e3056470785"
KEYS = {"k1": SECRET}


def verdict(**changes: Any) -> PublishingVerdict:
    call: dict[str, Any] = {
        "keys": KEYS,
        "key_id": "k1",
        "timestamp": str(TIMESTAMP),
        "signature": SIGNATURE,
        "request": EVENT,
        "now": TIMESTAMP,
        "max_skew_seconds": 60,
    } | changes
    return verify_publishing(**call)


def test_the_worked_example_body_is_the_371_bytes_the_contract_says() -> None:
    assert len(BODY) == 371


def test_the_worked_examples_produce_the_contracts_signatures() -> None:
    assert publishing_signature(SECRET, TIMESTAMP, EVENT) == SIGNATURE
    assert publishing_signature(SECRET, TIMESTAMP, VERSIONS) == VERSIONS_SIGNATURE


def test_the_worked_examples_verify() -> None:
    assert verdict() is PublishingVerdict.OK
    assert verdict(request=VERSIONS, signature=VERSIONS_SIGNATURE) is PublishingVerdict.OK


def test_the_old_signature_that_covers_only_the_body_is_refused() -> None:
    assert verdict(signature=OLD_SIGNATURE) is PublishingVerdict.BAD_SIGNATURE


def signed(query: str) -> str:
    request = PublishedRequest("GET", "/internal/v1/versions", query, b"")
    return publishing_signature(SECRET, TIMESTAMP, request)


def test_parameters_with_different_names_may_arrive_in_any_order() -> None:
    assert signed("b=2&a=1") == signed("a=1&b=2")


@pytest.mark.parametrize("other", ["a=2&a=1", "a=1", "a=1&a=2&b", "a=1&a=%32", "a=1&a=2&"])
def test_any_other_change_to_the_query_changes_the_signature(other: str) -> None:
    assert signed(other) != signed("a=1&a=2")


def test_a_second_active_key_is_accepted_during_a_rotation() -> None:
    rotated = {"k1": SECRET, "k2": "another-secret"}
    signed_with_k2 = publishing_signature("another-secret", TIMESTAMP, EVENT)
    assert verdict(keys=rotated, key_id="k2", signature=signed_with_k2) is PublishingVerdict.OK
    assert verdict(keys=rotated) is PublishingVerdict.OK


@pytest.mark.parametrize("key_id", ["k9", "", "k 1", "x" * 33])
def test_a_key_that_is_unknown_or_malformed_is_refused(key_id: str) -> None:
    assert verdict(key_id=key_id) is PublishingVerdict.UNKNOWN_KEY


def test_a_key_with_an_empty_secret_is_refused() -> None:
    assert verdict(keys={"k1": ""}) is PublishingVerdict.UNKNOWN_KEY


@pytest.mark.parametrize("timestamp", ["", "1792750800.5", "-1792750800", "１２", "1" * 13])
def test_a_timestamp_that_is_not_whole_seconds_is_refused(timestamp: str) -> None:
    assert verdict(timestamp=timestamp) is PublishingVerdict.BAD_TIMESTAMP


@pytest.mark.parametrize("drift", [61, -61])
def test_a_timestamp_more_than_60_seconds_away_is_stale(drift: int) -> None:
    assert verdict(now=TIMESTAMP + drift) is PublishingVerdict.STALE


@pytest.mark.parametrize("drift", [60, -60])
def test_60_seconds_away_is_still_accepted(drift: int) -> None:
    assert verdict(now=TIMESTAMP + drift) is PublishingVerdict.OK


@pytest.mark.parametrize(
    "change",
    [
        {"request": replace(EVENT, body=BODY + b" ")},  # any change to the bytes
        {"request": replace(EVENT, method="PUT")},
        {"request": replace(EVENT, path="/internal/v1/versions")},
        {"request": replace(EVENT, query="a=1")},
        {"timestamp": str(TIMESTAMP + 1), "now": TIMESTAMP + 1},  # signed for another moment
        {"signature": SIGNATURE.upper().replace("V2=", "v2=")},  # upper-case hex
        {"signature": SIGNATURE[3:]},  # no prefix
        {"signature": "v2=" + "0" * 64},
        {"keys": {"k1": SECRET + "x"}},  # another secret
    ],
)
def test_anything_else_is_a_bad_signature(change: dict[str, Any]) -> None:
    assert verdict(**change) is PublishingVerdict.BAD_SIGNATURE


def test_a_request_with_a_line_break_in_a_signed_field_is_refused() -> None:
    """Two different requests could otherwise share one signed text."""
    request = replace(VERSIONS, query="a=1\nb")
    with pytest.raises(ValueError, match="line break"):
        publishing_signature(SECRET, TIMESTAMP, request)
    assert verdict(request=request) is PublishingVerdict.BAD_SIGNATURE
