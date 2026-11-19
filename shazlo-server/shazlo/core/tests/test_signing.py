"""Signing of calls between Core and the vendor-admin service.

The golden values were computed with the standard library alone (hmac, hashlib and urllib), not
with the code under test, so they pin the format a second implementation must reproduce. They are
the worked examples in docs/05-api-design.md 8.1.
"""

import dataclasses
from pathlib import Path

import pytest

from shazlo.core import signing
from shazlo.core.signing import SignedRequest, Verdict, canonical_string, sign, verify

SECRET = "whsec-test-0123456789"
REFUND_SECRET_NOTE = f"the secret `{SECRET}`"
PREVIOUS = "whsec-previous-0123456789"
NOW = 1731400000
SKEW = 60
NONCE = "n7Qp2xK9mT4vB8cLzR1wYe"

ADMIN = "admin_user:aaaaaaaa-0000-4000-8000-000000000001"
REFUND_PATH = "/internal/v1/orders/9b2f0c5e-6f43-4f5e-9a47-0d6f5f3b1c21/refund"
REFUND_BODY = b'{"amount_paise":100,"reason":"goodwill"}'

# A command: POST with a body, an actor and an idempotency key.
REFUND = SignedRequest(
    method="POST",
    path=REFUND_PATH,
    query="",
    body=REFUND_BODY,
    service="vendor",
    actor=ADMIN,
    idempotency_key="refund-1",
    nonce=NONCE,
)
REFUND_STRING = (
    "shazlo-internal-v2\n"
    "1731400000\n"
    "POST\n"
    f"{REFUND_PATH}\n"
    "\n"  # no query
    "b6b83673cd64e05f8bcf71c1dde0b2bbb7afcabc8585e391d0d7d4a5fc0126b5\n"  # sha256 of the body
    "vendor\n"
    f"{ADMIN}\n"
    "refund-1\n"
    "n7Qp2xK9mT4vB8cLzR1wYe"
)
REFUND_SIGNATURE = "fa8305b6cb3bc0d481bb7b37575c8dcc5f6e0497c3e1b5a8adb1985970aad38e"

# A real cursor, as GET /versions hands it out as `next_cursor`: URL-safe base64, without padding,
# of {"kind": "order", "id": "9b2f0c5e-6f43-4f5e-9a47-0d6f5f3b1c21"}.
CURSOR = "eyJraW5kIjogIm9yZGVyIiwgImlkIjogIjliMmYwYzVlLTZmNDMtNGY1ZS05YTQ3LTBkNmY1ZjNiMWMyMSJ9"

# A read: GET with a query written out of order, no body, no actor and no key.
VERSIONS = SignedRequest(
    method="GET",
    path="/internal/v1/versions",
    query=f"kind=order&cursor={CURSOR}",
    body=b"",
    service="vendor",
    actor="",
    idempotency_key="",
    nonce="Zk3uV9sH1qL7dN5pXa2WcM8r",
)
VERSIONS_STRING = (
    "shazlo-internal-v2\n"
    "1731400000\n"
    "GET\n"
    "/internal/v1/versions\n"
    f"cursor={CURSOR}&kind=order\n"  # the pairs ordered by name
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n"  # sha256 of nothing
    "vendor\n"
    "\n"  # no actor
    "\n"  # no idempotency key
    "Zk3uV9sH1qL7dN5pXa2WcM8r"
)
VERSIONS_SIGNATURE = "e2b2ba16f67a376cffb0f799a480fcbad7f274876d19a248695011d79bd4a366"

# A query that has to be written out again: a repeated name (the two pairs keep their order), a name
# with no "=", a comma, a "+", and a name that is not ASCII. "é" sorts after "zeta" as a character,
# but before it as "%C3%A9": the pairs are ordered by the decoded name.
QUERY = SignedRequest(
    method="GET",
    path="/internal/v1/ping",
    query="kind=order,inventory&zeta=1&flag&kind=a+b&%C3%A9=%C3%A9",
    body=b"",
    service="vendor",
    actor="",
    idempotency_key="",
    nonce="Qw8rT2yU5iO1pA4sD7fG0hJ3",
)
QUERY_STRING = (
    "shazlo-internal-v2\n"
    "1731400000\n"
    "GET\n"
    "/internal/v1/ping\n"
    "flag=&kind=order%2Cinventory&kind=a+b&zeta=1&%C3%A9=%C3%A9\n"
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n"  # sha256 of nothing
    "vendor\n"
    "\n"  # no actor
    "\n"  # no idempotency key
    "Qw8rT2yU5iO1pA4sD7fG0hJ3"
)
QUERY_SIGNATURE = "6658f31dbdb5d6f1d1c7aa30bc1fa115b9fccd499f230a6144bd3c1f79de9f72"


def check(
    request: SignedRequest = REFUND,
    *,
    timestamp: str = str(NOW),
    signature: str | None = None,
    secret: str = SECRET,
    previous_secret: str = "",
    signed_with: str = SECRET,
    signed_request: SignedRequest | None = None,
    now: int = NOW,
) -> Verdict:
    """Verify `request`. By default it carries a signature made over that same request."""
    if signature is None:
        signature = sign(signed_with, int(timestamp), signed_request or request)
    return verify(
        secret,
        timestamp,
        signature,
        request,
        now=now,
        max_skew_seconds=SKEW,
        previous_secret=previous_secret,
    )


# --- the worked examples ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("request_", "expected"),
    [(REFUND, REFUND_STRING), (VERSIONS, VERSIONS_STRING), (QUERY, QUERY_STRING)],
)
def test_the_signed_text_matches_the_independently_written_example(
    request_: SignedRequest, expected: str
) -> None:
    assert canonical_string(NOW, request_) == expected


@pytest.mark.parametrize(
    ("request_", "expected"),
    [(REFUND, REFUND_SIGNATURE), (VERSIONS, VERSIONS_SIGNATURE), (QUERY, QUERY_SIGNATURE)],
)
def test_the_signature_matches_the_independently_computed_value(
    request_: SignedRequest, expected: str
) -> None:
    assert sign(SECRET, NOW, request_) == expected


def test_the_example_signature_verifies() -> None:
    assert check(signature=REFUND_SIGNATURE) is Verdict.OK


# --- the signature covers everything that gives a request its meaning --------------------------

CHANGES = {
    "method": {"method": "PUT"},
    "path": {"path": REFUND_PATH.replace("9b2f", "9b2e")},
    "query": {"query": "a=1"},
    "body": {"body": b'{"amount_paise":101,"reason":"goodwill"}'},
    "sender": {"service": "core"},
    "actor": {"actor": "admin_user:aaaaaaaa-0000-4000-8000-000000000002"},
    "idempotency key": {"idempotency_key": "refund-2"},
    "nonce": {"nonce": "another-nonce-0123456789"},
}


@pytest.mark.parametrize("change", CHANGES.values(), ids=CHANGES.keys())
def test_a_signature_is_good_for_exactly_the_request_it_was_made_over(
    change: dict[str, object],
) -> None:
    """Take a valid signature and change one thing the request says: it no longer verifies."""
    other = dataclasses.replace(REFUND, **change)  # type: ignore[arg-type]
    assert check(other, signature=REFUND_SIGNATURE) is Verdict.BAD_SIGNATURE


def test_the_timestamp_is_part_of_what_is_signed() -> None:
    """Replaying an old signature under a fresh timestamp must not work."""
    old = sign(SECRET, NOW - 5, REFUND)
    assert check(signature=old) is Verdict.BAD_SIGNATURE


def test_the_method_is_upper_cased_before_it_is_signed() -> None:
    lower = dataclasses.replace(REFUND, method="post")
    assert sign(SECRET, NOW, lower) == REFUND_SIGNATURE


def test_the_order_of_the_query_does_not_matter_but_the_order_of_a_repeated_name_does() -> None:
    one = dataclasses.replace(VERSIONS, query=f"cursor={CURSOR}&kind=order")
    assert sign(SECRET, NOW, one) == VERSIONS_SIGNATURE
    first = dataclasses.replace(VERSIONS, query="kind=a&kind=b")
    swapped = dataclasses.replace(VERSIONS, query="kind=b&kind=a")
    assert sign(SECRET, NOW, first) != sign(SECRET, NOW, swapped)


def test_a_blank_query_value_is_kept_and_written_the_same_either_way() -> None:
    assert signing.canonical_query("a&b=") == "a=&b="
    assert signing.canonical_query("b=2&a=1") == "a=1&b=2"
    assert signing.canonical_query("") == ""


@pytest.mark.parametrize(
    "path",
    [
        "/internal/v1/ping\nPOST",
        "/internal/v1/orders/x\n/refund",
        "/a\n\n\n\nb",
        "/ünïcode/ 🙂",
    ],
)
def test_a_line_break_in_a_path_cannot_move_a_field_boundary(path: str) -> None:
    """A decoded %0A would otherwise let one request pose as another: the signed text must always
    have exactly ten fields, whatever the path holds."""
    text = canonical_string(NOW, dataclasses.replace(REFUND, path=path))
    assert text.count("\n") == 9
    assert "\n" not in text.split("\n")[3]


def test_two_requests_whose_fields_only_differ_by_where_a_line_break_falls_are_not_signable() -> (
    None
):
    """An actor and an idempotency key that, joined, read the same as another pair: refused."""
    one = dataclasses.replace(REFUND, actor="x\ny", idempotency_key="z")
    two = dataclasses.replace(REFUND, actor="x", idempotency_key="y\nz")
    for request in (one, two):
        with pytest.raises(ValueError, match="line break"):
            sign(SECRET, NOW, request)
        assert check(request, signature="0" * 64) is Verdict.BAD_FIELD


# --- verifying --------------------------------------------------------------------------------


def test_a_request_signed_by_the_sender_is_accepted() -> None:
    assert check() is Verdict.OK


def test_changing_the_body_by_one_byte_breaks_the_signature() -> None:
    changed = dataclasses.replace(REFUND, body=REFUND_BODY + b" ")
    assert check(changed, signed_request=REFUND) is Verdict.BAD_SIGNATURE


def test_the_wrong_secret_is_refused() -> None:
    assert check(secret="another-secret") is Verdict.BAD_SIGNATURE


def test_an_empty_secret_refuses_everything_even_a_signature_made_with_it() -> None:
    """Nothing configured must never mean "accept": anyone could sign with an empty secret."""
    assert check(secret="", signed_with="") is Verdict.BAD_SIGNATURE


@pytest.mark.parametrize(
    "signature",
    ["", "deadbeef", REFUND_SIGNATURE.upper(), "ß" * 64, "fa8305b6\u0000"],
)
def test_a_malformed_signature_is_refused_without_an_error(signature: str) -> None:
    assert check(signature=signature) is Verdict.BAD_SIGNATURE


def test_the_signature_is_expected_in_lower_case_hex() -> None:
    assert check(signature=REFUND_SIGNATURE.upper()) is Verdict.BAD_SIGNATURE


def test_the_signature_is_compared_in_constant_time(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[tuple[str, str]] = []

    def spy(a: str, b: str) -> bool:
        seen.append((a, b))
        return a == b

    monkeypatch.setattr(signing.hmac, "compare_digest", spy)
    assert check() is Verdict.OK
    assert len(seen) == 1


# --- the nonce --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "nonce",
    [
        "",
        "a" * 15,  # one short
        "a" * 65,  # one long
        "has a space in it 123456",
        "plus+and/slash=0123456789",
        "newline\n0123456789abcdef",
        "ünicode-0123456789abcdef",
        "١" * 20,  # digits of another script
    ],
)
def test_a_nonce_of_the_wrong_shape_is_refused_before_its_signature_is_looked_at(
    nonce: str,
) -> None:
    request = dataclasses.replace(REFUND, nonce=nonce)
    assert check(request, signature="wrong") is Verdict.BAD_NONCE


@pytest.mark.parametrize("nonce", ["a" * 16, "a" * 64, "A-b_C-0123456789_x", NONCE])
def test_a_nonce_of_sixteen_to_sixty_four_safe_characters_is_accepted(nonce: str) -> None:
    assert check(dataclasses.replace(REFUND, nonce=nonce)) is Verdict.OK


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
    verdict = verify(SECRET, timestamp, "anything", REFUND, now=NOW, max_skew_seconds=SKEW)
    assert verdict is Verdict.BAD_TIMESTAMP


# --- rotating the secret ----------------------------------------------------------------------


def test_a_signature_made_with_the_previous_secret_is_accepted_and_says_so() -> None:
    verdict = check(previous_secret=PREVIOUS, signed_with=PREVIOUS)
    assert verdict is Verdict.OK_RETIRING


def test_the_current_secret_still_wins_while_a_previous_one_is_set() -> None:
    assert check(previous_secret=PREVIOUS) is Verdict.OK


def test_a_third_secret_is_refused_while_a_previous_one_is_set() -> None:
    assert check(previous_secret=PREVIOUS, signed_with="neither-0123456789") is (
        Verdict.BAD_SIGNATURE
    )


def test_the_previous_secret_is_not_accepted_when_none_is_set() -> None:
    assert check(previous_secret="", signed_with=PREVIOUS) is Verdict.BAD_SIGNATURE


def test_an_empty_previous_secret_is_never_a_way_in() -> None:
    """With no previous secret, a signature made with the empty string must not pass."""
    assert check(previous_secret="", signed_with="") is Verdict.BAD_SIGNATURE


def test_the_previous_secret_does_not_work_without_a_current_one() -> None:
    assert check(secret="", previous_secret=PREVIOUS, signed_with=PREVIOUS) is Verdict.BAD_SIGNATURE


def test_both_secrets_are_compared_in_constant_time(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[tuple[str, str]] = []

    def spy(a: str, b: str) -> bool:
        seen.append((a, b))
        return a == b

    monkeypatch.setattr(signing.hmac, "compare_digest", spy)
    # Signed with the current secret, so a short-circuit would skip the second comparison.
    assert check(previous_secret=PREVIOUS) is Verdict.OK
    assert len(seen) == 2


def test_the_previous_secret_gets_the_same_cheap_checks() -> None:
    old = check(previous_secret=PREVIOUS, signed_with=PREVIOUS, timestamp=str(NOW - 3600))
    assert old is Verdict.STALE


# --- the documentation ------------------------------------------------------------------------


def test_the_worked_examples_in_the_api_design_are_these_ones() -> None:
    """A second implementation checks itself against the examples in the document, so the
    document must show exactly what is tested here."""
    document = (
        (Path(__file__).resolve().parents[4] / "docs" / "05-api-design.md")
        .read_text(encoding="utf-8")
        .replace("\r\n", "\n")
    )
    for text, expected in [
        (REFUND_STRING, REFUND_SIGNATURE),
        (VERSIONS_STRING, VERSIONS_SIGNATURE),
        (QUERY_STRING, QUERY_SIGNATURE),
    ]:
        assert text in document
        assert expected in document
    assert REFUND_SECRET_NOTE in document
