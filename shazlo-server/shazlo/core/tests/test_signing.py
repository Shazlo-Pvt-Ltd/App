"""Signing of calls between Core and the vendor-admin service.

The golden values were computed with the standard library alone (hmac and hashlib), not with the
code under test, so they pin the format a second implementation must reproduce.
"""

import pytest

from shazlo.core import signing
from shazlo.core.signing import Verdict, sign, verify

SECRET = "whsec-test-0123456789"
NOW = 1731400000
SKEW = 60

GOLDEN = [
    (NOW, b'{"a":1}', "f4c0ac5f2c3182135756903910def8844bee4c1e7d0836d85d201f012ae4d405"),
    (NOW, b"", "25f3ecaffdb21160ae63475eb9cec8f543f07a582970d9d5aba0cb154fcec980"),
    (
        NOW + 60,
        '{"name":"Ría"}'.encode(),
        "953cea4e88126cbfd0c06006b27f40eebc778de2f618afd36a55f442fe9c1847",
    ),
]


def check(
    *,
    timestamp: str = str(NOW),
    signature: str | None = None,
    body: bytes = b'{"a":1}',
    secret: str = SECRET,
    now: int = NOW,
) -> Verdict:
    if signature is None:
        signature = sign(SECRET, int(timestamp), body)
    return verify(secret, timestamp, signature, body, now=now, max_skew_seconds=SKEW)


# --- the signature itself ---------------------------------------------------------------------


@pytest.mark.parametrize(("timestamp", "body", "expected"), GOLDEN)
def test_the_signature_matches_the_independently_computed_value(
    timestamp: int, body: bytes, expected: str
) -> None:
    assert sign(SECRET, timestamp, body) == expected


def test_a_request_signed_by_the_sender_is_accepted() -> None:
    assert check() is Verdict.OK


def test_changing_the_body_by_one_byte_breaks_the_signature() -> None:
    good = sign(SECRET, NOW, b'{"a":1}')
    assert check(body=b'{"a":2}', signature=good) is Verdict.BAD_SIGNATURE


def test_the_timestamp_is_part_of_what_is_signed() -> None:
    """Replaying an old signature under a fresh timestamp must not work."""
    old = sign(SECRET, NOW - 5, b'{"a":1}')
    assert check(signature=old) is Verdict.BAD_SIGNATURE


def test_the_wrong_secret_is_refused() -> None:
    assert check(secret="another-secret") is Verdict.BAD_SIGNATURE


def test_an_empty_secret_refuses_everything_even_a_signature_made_with_it() -> None:
    """Nothing configured must never mean "accept": anyone could sign with an empty secret."""
    forged = sign("", NOW, b'{"a":1}')
    assert check(secret="", signature=forged) is Verdict.BAD_SIGNATURE


@pytest.mark.parametrize(
    "signature",
    ["", "deadbeef", "f4c0ac5f".upper(), "ß" * 64, "f4c0ac5f2c318213\u0000"],
)
def test_a_malformed_signature_is_refused_without_an_error(signature: str) -> None:
    assert check(signature=signature) is Verdict.BAD_SIGNATURE


def test_the_signature_is_expected_in_lower_case_hex() -> None:
    upper = sign(SECRET, NOW, b'{"a":1}').upper()
    assert check(signature=upper) is Verdict.BAD_SIGNATURE


def test_the_signature_is_compared_in_constant_time(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[tuple[str, str]] = []

    def spy(a: str, b: str) -> bool:
        seen.append((a, b))
        return a == b

    monkeypatch.setattr(signing.hmac, "compare_digest", spy)
    assert check() is Verdict.OK
    assert len(seen) == 1


# --- the clock --------------------------------------------------------------------------------


@pytest.mark.parametrize("offset", [-SKEW, 0, SKEW])
def test_a_request_within_the_window_is_accepted(offset: int) -> None:
    assert check(timestamp=str(NOW + offset)) is Verdict.OK


@pytest.mark.parametrize("offset", [-SKEW - 1, SKEW + 1, -3600, 3600])
def test_a_request_outside_the_window_is_stale_in_either_direction(offset: int) -> None:
    assert check(timestamp=str(NOW + offset)) is Verdict.STALE


def test_a_stale_request_is_refused_before_its_signature_is_looked_at() -> None:
    """A wrong signature on an old request still says "stale": the cheap check comes first."""
    assert check(timestamp=str(NOW - 3600), signature="wrong") is Verdict.STALE


@pytest.mark.parametrize(
    "timestamp",
    ["", "abc", "-5", "+5", " 5", "5 ", "1.5", "1e9", "١٢٣", "9" * 13],
)
def test_a_timestamp_that_is_not_plain_whole_seconds_is_refused(timestamp: str) -> None:
    verdict = verify(SECRET, timestamp, "anything", b"", now=NOW, max_skew_seconds=SKEW)
    assert verdict is Verdict.BAD_TIMESTAMP
