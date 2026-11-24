"""The vendor portal's publishing signature, checked against the worked example in its contract
(contracts/README.md, "Signing"), so Core and the sender agree on the same numbers."""

import pytest

from shazlo.core.publishing_signature import (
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
SIGNATURE = "v1=634f5e1066ac490d1e347ddf886c874a5083ec5f01b38c706c069e3056470785"
KEYS = {"k1": SECRET}


def verdict(**changes: object) -> PublishingVerdict:
    call: dict[str, object] = {
        "keys": KEYS,
        "key_id": "k1",
        "timestamp": str(TIMESTAMP),
        "signature": SIGNATURE,
        "body": BODY,
        "now": TIMESTAMP,
        "max_skew_seconds": 60,
    } | changes
    return verify_publishing(**call)  # type: ignore[arg-type]


def test_the_worked_example_body_is_the_371_bytes_the_contract_says() -> None:
    assert len(BODY) == 371


def test_the_worked_example_produces_the_contracts_signature() -> None:
    assert publishing_signature(SECRET, TIMESTAMP, BODY) == SIGNATURE


def test_the_worked_example_verifies() -> None:
    assert verdict() is PublishingVerdict.OK


def test_a_second_active_key_is_accepted_during_a_rotation() -> None:
    rotated = {"k1": SECRET, "k2": "another-secret"}
    signed_with_k2 = publishing_signature("another-secret", TIMESTAMP, BODY)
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
        {"body": BODY + b" "},  # any change to the bytes, even white space
        {"timestamp": str(TIMESTAMP + 1), "now": TIMESTAMP + 1},  # signed for another moment
        {"signature": SIGNATURE.upper().replace("V1=", "v1=")},  # upper-case hex
        {"signature": SIGNATURE[3:]},  # no prefix
        {"signature": "v1=" + "0" * 64},
        {"keys": {"k1": SECRET + "x"}},  # another secret
    ],
)
def test_anything_else_is_a_bad_signature(change: dict[str, object]) -> None:
    assert verdict(**change) is PublishingVerdict.BAD_SIGNATURE
