import logging
import threading

import pytest

from shazlo.auth.firebase import KeyCache
from shazlo.auth.identity import AuthUnavailable, InvalidToken
from shazlo.auth.tests.firebase_support import Background, FakeClock, FakeKeySource, public_key

MAX_AGE = 1000  # seconds the fake keys stay fresh
AHEAD = 100.0  # refresh this long before they expire
MIN_INTERVAL = 30.0
MAX_STALE = 6 * 3600.0


@pytest.fixture
def source() -> FakeKeySource:
    return FakeKeySource({"kid-1": public_key()}, max_age=MAX_AGE)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def background() -> Background:
    return Background()


@pytest.fixture
def cache(source: FakeKeySource, clock: FakeClock, background: Background) -> KeyCache:
    return KeyCache(
        source,
        clock=clock,
        refresh_ahead=AHEAD,
        min_refetch_interval=MIN_INTERVAL,
        max_stale=MAX_STALE,
        spawn=background,
    )


# --- the normal case: from memory -----------------------------------------------------


def test_the_first_request_fetches_and_later_ones_use_memory(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock
) -> None:
    first = cache.key_for("kid-1")
    clock.advance(10)
    assert cache.key_for("kid-1") is first
    assert source.calls == 1


def test_many_requests_while_fresh_never_touch_the_network(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    cache.key_for("kid-1")
    for _ in range(500):
        clock.advance(1)
        cache.key_for("kid-1")
    assert source.calls == 1
    assert background.pending == []  # still well before the refresh point


# --- refreshing ahead of expiry -------------------------------------------------------


def test_near_expiry_the_request_is_answered_at_once_and_a_refresh_starts_behind_it(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    cache.key_for("kid-1")
    clock.advance(MAX_AGE - AHEAD + 1)  # inside the refresh-ahead window, not yet expired
    assert cache.key_for("kid-1") is not None
    assert source.calls == 1  # the request did not wait for Google
    assert len(background.pending) == 1


def test_only_one_background_refresh_is_started_however_many_requests_arrive(
    cache: KeyCache, clock: FakeClock, background: Background
) -> None:
    cache.key_for("kid-1")
    clock.advance(MAX_AGE - AHEAD + 1)
    for _ in range(50):
        cache.key_for("kid-1")
    assert len(background.pending) == 1


def test_the_background_refresh_brings_in_new_keys(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    cache.key_for("kid-1")
    source.keys = {"kid-1": public_key(), "kid-2": public_key("second")}
    clock.advance(MAX_AGE - AHEAD + 1)
    cache.key_for("kid-1")
    background.run_all()
    assert source.calls == 2
    clock.advance(1)
    cache.key_for("kid-2")  # now known, and no further fetch was needed
    assert source.calls == 2


def test_after_a_background_refresh_the_next_one_can_start_again_later(
    cache: KeyCache, clock: FakeClock, background: Background
) -> None:
    cache.key_for("kid-1")
    clock.advance(MAX_AGE - AHEAD + 1)
    cache.key_for("kid-1")
    background.run_all()
    clock.advance(MAX_AGE - AHEAD + 1)
    cache.key_for("kid-1")
    assert len(background.pending) == 1


def test_short_lived_keys_still_get_a_sensible_refresh_point(
    clock: FakeClock, background: Background
) -> None:
    short = FakeKeySource(max_age=60)
    cache = KeyCache(short, clock=clock, refresh_ahead=AHEAD, spawn=background)
    cache.key_for("kid-1")
    clock.advance(31)  # past half of the 60 seconds
    cache.key_for("kid-1")
    assert len(background.pending) == 1


# --- after expiry ---------------------------------------------------------------------


def test_after_expiry_the_request_refreshes_before_answering(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock
) -> None:
    cache.key_for("kid-1")
    clock.advance(MAX_AGE + 1)
    cache.key_for("kid-1")
    assert source.calls == 2


def test_a_key_that_is_gone_from_the_new_set_is_refused(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock
) -> None:
    cache.key_for("kid-1")
    source.keys = {"kid-2": public_key("second")}  # kid-1 was retired
    clock.advance(MAX_AGE + 1)
    with pytest.raises(InvalidToken):
        cache.key_for("kid-1")
    assert cache.key_for("kid-2") is not None


# --- unknown key ids ------------------------------------------------------------------


def test_an_unknown_key_id_triggers_one_refetch_and_finds_a_rotated_key(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock
) -> None:
    cache.key_for("kid-1")
    source.keys = {"kid-1": public_key(), "kid-new": public_key("second")}
    clock.advance(MIN_INTERVAL + 1)
    assert cache.key_for("kid-new") is not None
    assert source.calls == 2


def test_an_unknown_key_id_that_is_still_unknown_after_refetching_is_refused(
    cache: KeyCache, clock: FakeClock
) -> None:
    cache.key_for("kid-1")
    clock.advance(MIN_INTERVAL + 1)
    with pytest.raises(InvalidToken):
        cache.key_for("forged")


def test_a_flood_of_forged_key_ids_cannot_make_us_hammer_google(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock
) -> None:
    cache.key_for("kid-1")
    clock.advance(MIN_INTERVAL + 1)
    for number in range(200):
        with pytest.raises(InvalidToken):
            cache.key_for(f"forged-{number}")
    assert source.calls == 2  # the first fetch plus a single re-fetch, not 200


def test_after_the_pause_one_more_refetch_is_allowed(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock
) -> None:
    cache.key_for("kid-1")
    clock.advance(MIN_INTERVAL + 1)
    with pytest.raises(InvalidToken):
        cache.key_for("forged")
    clock.advance(MIN_INTERVAL + 1)
    with pytest.raises(InvalidToken):
        cache.key_for("forged-again")
    assert source.calls == 3


# --- when Google cannot be reached ----------------------------------------------------


def test_expired_keys_are_still_used_for_a_while_during_an_outage(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    cache.key_for("kid-1")
    source.fail = True
    clock.advance(MAX_AGE + 60)
    with caplog.at_level(logging.WARNING):
        assert cache.key_for("kid-1") is not None
    assert "expired Firebase signing keys" in caplog.text


def test_after_the_stale_limit_verification_fails_closed(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock
) -> None:
    cache.key_for("kid-1")
    source.fail = True
    clock.advance(MAX_AGE + MAX_STALE + 60)
    with pytest.raises(AuthUnavailable):
        cache.key_for("kid-1")


def test_with_no_keys_at_all_and_no_network_the_answer_is_unavailable_not_invalid(
    cache: KeyCache, source: FakeKeySource
) -> None:
    source.fail = True
    with pytest.raises(AuthUnavailable) as error:
        cache.key_for("kid-1")
    assert error.value.extra["code"] == "service_unavailable"  # the app retries, not signs out


def test_an_outage_is_not_hammered(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock
) -> None:
    source.fail = True
    for _ in range(100):
        with pytest.raises(AuthUnavailable):
            cache.key_for("kid-1")
        clock.advance(0.1)
    assert source.calls == 1  # all within the minimum interval


def test_recovery_after_an_outage(cache: KeyCache, source: FakeKeySource, clock: FakeClock) -> None:
    source.fail = True
    with pytest.raises(AuthUnavailable):
        cache.key_for("kid-1")
    source.fail = False
    clock.advance(MIN_INTERVAL + 1)
    assert cache.key_for("kid-1") is not None


def test_the_outage_is_logged_for_the_team(
    cache: KeyCache, source: FakeKeySource, caplog: pytest.LogCaptureFixture
) -> None:
    source.fail = True
    with caplog.at_level(logging.ERROR), pytest.raises(AuthUnavailable):
        cache.key_for("kid-1")
    assert "could not refresh Firebase signing keys" in caplog.text


# --- many requests at once ------------------------------------------------------------


def test_simultaneous_first_requests_cause_exactly_one_fetch(
    clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    slow = FakeKeySource(delay=0.3)
    cache = KeyCache(slow, clock=clock)
    start = threading.Barrier(20)
    results: list[object] = []
    caplog.set_level(logging.WARNING)

    def request() -> None:
        start.wait()
        results.append(cache.key_for("kid-1"))

    threads = [threading.Thread(target=request) for _ in range(20)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(results) == 20
    assert slow.calls == 1
    assert "expired Firebase signing keys" not in caplog.text  # the waiters got fresh keys


def test_simultaneous_requests_after_expiry_cause_one_fetch(
    clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    slow = FakeKeySource(max_age=MAX_AGE, delay=0.2)
    cache = KeyCache(slow, clock=clock, refresh_ahead=AHEAD)
    cache.key_for("kid-1")
    clock.advance(MAX_AGE + 1)
    caplog.set_level(logging.WARNING)
    start = threading.Barrier(20)

    def request() -> None:
        start.wait()
        cache.key_for("kid-1")

    threads = [threading.Thread(target=request) for _ in range(20)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert slow.calls == 2  # the first fetch plus one shared refresh
    assert "expired Firebase signing keys" not in caplog.text


# --- answering without waiting (key_now, for the App Check monitor) -----------------------


def test_without_waiting_a_new_process_still_waits_once_for_its_first_keys(
    cache: KeyCache, source: FakeKeySource
) -> None:
    assert cache.key_now("kid-1") is not None
    assert source.calls == 1


def test_without_waiting_a_fresh_key_comes_from_memory(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    first = cache.key_now("kid-1")
    clock.advance(10)
    assert cache.key_now("kid-1") is first
    assert source.calls == 1
    assert background.pending == []


def test_without_waiting_near_expiry_a_refresh_starts_behind_the_request(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    cache.key_now("kid-1")
    clock.advance(MAX_AGE - AHEAD + 1)
    assert cache.key_now("kid-1") is not None
    assert source.calls == 1
    assert len(background.pending) == 1


def test_without_waiting_expired_keys_answer_while_the_refresh_runs_behind(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    cache.key_now("kid-1")
    clock.advance(MAX_AGE + 1)
    assert cache.key_now("kid-1") is not None
    assert source.calls == 1  # the request did not wait for Google
    background.run_all()
    assert source.calls == 2


def test_without_waiting_an_unknown_key_id_is_invalid_now_and_looked_for_behind(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    cache.key_now("kid-1")
    source.keys = {"kid-1": public_key(), "kid-new": public_key("second")}
    clock.advance(MIN_INTERVAL + 1)
    with pytest.raises(InvalidToken):
        cache.key_now("kid-new")
    assert source.calls == 1
    background.run_all()
    assert cache.key_now("kid-new") is not None  # the rotated key arrived behind the request


def test_without_waiting_an_unknown_key_id_with_expired_keys_is_unavailable_not_invalid(
    cache: KeyCache, clock: FakeClock
) -> None:
    """With expired keys a key id we have not seen may be one Google has just started using."""
    cache.key_now("kid-1")
    clock.advance(MAX_AGE + 1)
    with pytest.raises(AuthUnavailable):
        cache.key_now("kid-new")


def test_without_waiting_keys_past_the_stale_limit_are_unavailable(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    cache.key_now("kid-1")
    clock.advance(MAX_AGE + MAX_STALE + 60)
    with pytest.raises(AuthUnavailable):
        cache.key_now("kid-1")
    assert source.calls == 1
    assert len(background.pending) == 1


def test_without_waiting_a_failed_first_fetch_is_not_waited_for_again(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    source.fail = True
    with pytest.raises(AuthUnavailable):
        cache.key_now("kid-1")
    clock.advance(1)
    with pytest.raises(AuthUnavailable):
        cache.key_now("kid-1")
    assert source.calls == 1  # only the very first lookup waited
    source.fail = False
    clock.advance(MIN_INTERVAL)
    with pytest.raises(AuthUnavailable):
        cache.key_now("kid-1")
    background.run_all()
    assert cache.key_now("kid-1") is not None


def test_during_an_outage_a_refresh_is_not_started_for_every_request(
    cache: KeyCache, source: FakeKeySource, clock: FakeClock, background: Background
) -> None:
    cache.key_now("kid-1")
    source.fail = True
    clock.advance(MAX_AGE + 1)
    cache.key_now("kid-1")
    background.run_all()  # the refresh fails
    for _ in range(100):
        clock.advance(0.1)
        cache.key_now("kid-1")
    assert background.pending == []  # nothing new before the minimum interval has passed
    assert source.calls == 2
