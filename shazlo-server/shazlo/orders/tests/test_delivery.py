"""Pure rules for sending outbox events: when to try again, and what each answer means."""

from datetime import UTC, datetime, timedelta

import pytest

from shazlo.orders.delivery import MAX_ATTEMPTS, Outcome, next_attempt_at, outcome

NOW = datetime(2026, 12, 13, 10, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    ("attempts", "wait"),
    [
        (1, timedelta(minutes=1)),
        (2, timedelta(minutes=5)),
        (3, timedelta(minutes=30)),
        (4, timedelta(hours=2)),
        (5, timedelta(hours=12)),
    ],
)
def test_a_failed_try_waits_longer_each_time(attempts: int, wait: timedelta) -> None:
    assert next_attempt_at(attempts, NOW) == NOW + wait


def test_after_the_sixth_try_an_event_has_failed_for_good() -> None:
    assert MAX_ATTEMPTS == 6
    assert next_attempt_at(6, NOW) is None
    assert next_attempt_at(7, NOW) is None


def test_there_is_no_wait_before_a_try_has_been_made() -> None:
    with pytest.raises(ValueError):
        next_attempt_at(0, NOW)


@pytest.mark.parametrize("status", ["accepted", "duplicate", "stale"])
def test_every_answer_the_receiver_gives_a_handled_event_counts_as_delivered(status: str) -> None:
    assert outcome(200, {"event_id": "e", "status": status}) is Outcome.DELIVERED
    assert outcome(202, {"status": status}) is Outcome.DELIVERED


@pytest.mark.parametrize(
    "body", [{"status": "queued"}, {"status": None}, {}, [], "accepted", None, {"ok": True}]
)
def test_a_success_status_without_a_known_answer_is_tried_again(body: object) -> None:
    """A 200 that is not the receiver's answer is probably not the receiver (a proxy, a wrong
    address). Nothing says the event was stored, so it is sent again later."""
    assert outcome(200, body) is Outcome.RETRY


@pytest.mark.parametrize("status_code", [400, 409, 413, 422])
def test_a_refusal_of_the_event_itself_is_final(status_code: int) -> None:
    """Sending the same event again can only get the same answer."""
    assert outcome(status_code, {"extra": {"code": "invalid_event"}}) is Outcome.REFUSED


@pytest.mark.parametrize(
    "status_code", [401, 403, 404, 405, 408, 425, 429, 500, 502, 503, 504, 301, 302]
)
def test_an_answer_about_the_service_or_the_setup_is_tried_again(status_code: int) -> None:
    """A wrong secret or clock (401), a wrong address (404, 405), a redirect, overload or an
    outage: each can be fixed without changing the event, and it is sent again once it is."""
    assert outcome(status_code, None) is Outcome.RETRY


def test_no_answer_at_all_is_tried_again() -> None:
    assert outcome(None, None) is Outcome.RETRY
