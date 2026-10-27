import logging
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
import redis
from django.test import RequestFactory

from shazlo.core import rate_limit
from shazlo.core.rate_limit import RateLimited, Rule, check, clear, client_ip, hit, record

pytestmark = pytest.mark.usefixtures("rate_limits")

RULE = Rule("unit", limit=3, window_seconds=60)


def refused(rule: Rule, subject: str) -> RateLimited:
    with pytest.raises(RateLimited) as error:
        hit(rule, subject)
    return error.value


# --- hit ------------------------------------------------------------------------------


def test_events_up_to_the_limit_pass_and_the_next_is_refused() -> None:
    for _ in range(RULE.limit):
        hit(RULE, "a")
    error = refused(RULE, "a")
    assert error.extra["code"] == "rate_limited"
    assert 1 <= error.extra["retry_after"] <= RULE.window_seconds


def test_subjects_are_counted_separately() -> None:
    for _ in range(RULE.limit):
        hit(RULE, "a")
    hit(RULE, "b")  # someone else is not affected


def test_rules_are_counted_separately() -> None:
    other = Rule("other", limit=3, window_seconds=60)
    for _ in range(RULE.limit):
        hit(RULE, "a")
    hit(other, "a")


def test_refused_events_do_not_extend_the_window() -> None:
    for _ in range(RULE.limit):
        hit(RULE, "a")
    first = refused(RULE, "a").extra["retry_after"]
    time.sleep(1.1)
    second = refused(RULE, "a").extra["retry_after"]
    assert second < first  # the clock kept running; hammering does not lock you out longer


def test_the_window_ends_and_counting_starts_again() -> None:
    quick = Rule("quick", limit=1, window_seconds=1)
    hit(quick, "a")
    refused(quick, "a")
    time.sleep(1.2)
    hit(quick, "a")


def test_a_burst_of_simultaneous_requests_lets_exactly_the_limit_through() -> None:
    rule = Rule("burst", limit=5, window_seconds=60)

    def attempt(_: int) -> bool:
        try:
            hit(rule, "a")
            return True
        except RateLimited:
            return False

    with ThreadPoolExecutor(max_workers=20) as pool:
        results = list(pool.map(attempt, range(40)))
    assert results.count(True) == 5


# --- check, record, clear -------------------------------------------------------------


def test_check_does_not_count_and_record_does_not_refuse() -> None:
    for _ in range(10):
        check(RULE, "a")  # never uses up the allowance
    for _ in range(RULE.limit):
        record(RULE, "a")  # counts without complaining
    with pytest.raises(RateLimited):
        check(RULE, "a")


def test_check_passes_until_the_limit_is_reached_exactly() -> None:
    for _ in range(RULE.limit - 1):
        record(RULE, "a")
    check(RULE, "a")
    record(RULE, "a")
    with pytest.raises(RateLimited):
        check(RULE, "a")


def test_clear_forgets_the_count() -> None:
    for _ in range(RULE.limit):
        record(RULE, "a")
    clear(RULE, "a")
    check(RULE, "a")


def test_clear_only_affects_that_subject() -> None:
    for _ in range(RULE.limit):
        record(RULE, "a")
        record(RULE, "b")
    clear(RULE, "a")
    with pytest.raises(RateLimited):
        check(RULE, "b")


# --- switched off and Redis down ------------------------------------------------------


def test_nothing_is_counted_or_refused_when_limits_are_off(settings: Any) -> None:
    settings.RATE_LIMITS_ENABLED = False
    for _ in range(RULE.limit * 3):
        hit(RULE, "a")
    check(RULE, "a")
    record(RULE, "a")
    clear(RULE, "a")
    settings.RATE_LIMITS_ENABLED = True
    for _ in range(RULE.limit):
        hit(RULE, "a")  # the counter never moved while it was off


def test_a_redis_outage_lets_requests_through_and_is_logged(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def broken() -> Any:
        raise redis.ConnectionError("redis is down")

    monkeypatch.setattr(rate_limit, "state", broken)
    with caplog.at_level(logging.ERROR):
        for _ in range(RULE.limit * 3):
            hit(RULE, "a")
        check(RULE, "a")
        record(RULE, "a")
        clear(RULE, "a")
    assert "rate limit store unavailable" in caplog.text


# --- client_ip ------------------------------------------------------------------------


def request_from(address: str, **headers: str) -> Any:
    return RequestFactory().post("/graphql", REMOTE_ADDR=address, headers=headers)


def test_the_connection_address_is_used_by_default() -> None:
    assert client_ip(request_from("203.0.113.7")) == "203.0.113.7"


def test_a_forwarded_header_is_ignored_unless_configured(settings: Any) -> None:
    settings.CLIENT_IP_HEADER = ""
    request = request_from("203.0.113.7", **{"CF-Connecting-IP": "198.51.100.9"})
    assert client_ip(request) == "203.0.113.7"  # a caller cannot pick their own IP


def test_remote_addr_means_the_connection_address_and_is_never_read_as_a_header(
    settings: Any,
) -> None:
    """The special value must not be treated as a header name, or a caller could send a
    "Remote-Addr" header and choose their own IP."""
    settings.CLIENT_IP_HEADER = "REMOTE_ADDR"
    request = request_from("203.0.113.7", **{"Remote-Addr": "198.51.100.9"})
    assert client_ip(request) == "203.0.113.7"


def test_remote_addr_is_recognised_in_any_case(settings: Any) -> None:
    settings.CLIENT_IP_HEADER = "remote_addr"
    request = request_from("203.0.113.7", **{"Remote-Addr": "198.51.100.9"})
    assert client_ip(request) == "203.0.113.7"


def test_the_configured_header_is_used(settings: Any) -> None:
    settings.CLIENT_IP_HEADER = "CF-Connecting-IP"
    request = request_from("10.0.0.5", **{"CF-Connecting-IP": " 198.51.100.9 "})
    assert client_ip(request) == "198.51.100.9"


@pytest.mark.parametrize("value", ["", "garbage", "1.2.3.4, 5.6.7.8", "999.1.1.1"])
def test_a_bad_header_value_falls_back_to_the_connection_address(settings: Any, value: str) -> None:
    settings.CLIENT_IP_HEADER = "CF-Connecting-IP"
    assert client_ip(request_from("10.0.0.5", **{"CF-Connecting-IP": value})) == "10.0.0.5"


def test_ipv6_callers_are_grouped_by_their_64() -> None:
    one = client_ip(request_from("2001:db8:1:2:aaaa:bbbb:cccc:dddd"))
    two = client_ip(request_from("2001:db8:1:2:1111:2222:3333:4444"))
    other = client_ip(request_from("2001:db8:1:3::1"))
    assert one == two == "2001:db8:1:2::/64"
    assert other != one


def test_no_usable_address_gives_a_shared_bucket() -> None:
    assert client_ip(request_from("")) == "unknown"
