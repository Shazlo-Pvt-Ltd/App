"""The per-IP limit on browsing (B22). Guests cost nothing to create, so a per-person limit alone
can be dodged with many guests; this one counts every caller on the same network."""

from typing import Any

import pytest
from django.test import Client

from shazlo.auth.tests.customers import code_of
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.core.rate_limit import Rule
from shazlo.feed import graphql as feed_graphql

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("rate_limits")]

FEED = "query { feed(input: {}) { slateId } }"
FILTER_OPTIONS = "query { feedFilterOptions { categories { slug } } }"
STORES = "query { stores { name } }"
LIMIT = 3
REAL_FEED_PER_IP = feed_graphql.FEED_PER_IP  # read before the fixture swaps in a small one


@pytest.fixture(autouse=True)
def small_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(feed_graphql, "FEED_PER_IP", Rule("feed_ip", LIMIT, 60))


def call(query: str, token: str, *, ip: str = "203.0.113.1") -> dict[str, Any]:
    response = Client().post(
        "/graphql",
        {"query": query},
        content_type="application/json",
        REMOTE_ADDR=ip,
        headers={"Authorization": f"Bearer {token}"},
    )
    body: dict[str, Any] = response.json()
    return body


def guest(firebase: FirebaseKit, ip: str = "203.0.113.1") -> str:
    token = firebase.token()
    assert code_of(call("mutation { startSession { id } }", token, ip=ip)) is None
    return token


def test_guests_on_one_network_share_the_browsing_allowance(firebase: FirebaseKit) -> None:
    guests = [guest(firebase) for _ in range(LIMIT + 1)]
    for token in guests[:LIMIT]:
        assert code_of(call(FEED, token)) is None
    refused = call(FEED, guests[LIMIT])  # a fresh guest, well under their own limit
    assert code_of(refused) == "rate_limited"
    assert refused["errors"][0]["extensions"]["extra"]["retry_after"] > 0


def test_another_network_has_its_own_allowance(firebase: FirebaseKit) -> None:
    token = guest(firebase)
    for _ in range(LIMIT + 1):
        call(FEED, token)
    other = guest(firebase, ip="198.51.100.2")
    assert code_of(call(FEED, other, ip="198.51.100.2")) is None


@pytest.mark.parametrize("query", [FEED, FILTER_OPTIONS, STORES])
def test_one_guest_over_their_own_limit_does_not_use_up_the_networks_allowance(
    firebase: FirebaseKit, monkeypatch: pytest.MonkeyPatch, query: str
) -> None:
    """The per-person limit is checked first, so requests it refuses are not counted against
    everyone else behind the same address."""
    monkeypatch.setattr(feed_graphql, "FEED_PER_USER", Rule("feed_user", LIMIT - 1, 60))
    greedy, other = guest(firebase), guest(firebase)
    for _ in range(LIMIT * 5):
        call(query, greedy)
    assert code_of(call(query, other)) is None


@pytest.mark.parametrize("query", [FEED, FILTER_OPTIONS, STORES])
def test_every_browsing_query_counts_and_is_refused(firebase: FirebaseKit, query: str) -> None:
    token = guest(firebase)
    for browse in (FEED, FILTER_OPTIONS, STORES):
        assert code_of(call(browse, token)) is None
    assert code_of(call(query, token)) == "rate_limited"


def test_the_allowance_is_ten_people_browsing_at_full_speed() -> None:
    # Phones on a mobile network often share one IPv4 address; IPv6 is grouped by /64.
    assert (REAL_FEED_PER_IP.limit, REAL_FEED_PER_IP.window_seconds) == (
        feed_graphql.FEED_PER_USER.limit * 10,
        feed_graphql.FEED_PER_USER.window_seconds,
    )
