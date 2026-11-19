"""The checks that keep values the database cannot store out of Core."""

from datetime import UTC, datetime, timedelta, timezone
from typing import Any

import pytest
from pydantic import BaseModel, Field, ValidationError

from shazlo.core.storable import (
    MAX_PROBLEMS,
    Moment,
    Text,
    check_json_shape,
    problem_lines,
    storable_moment,
    storable_text,
)


def nested(levels: int, leaf: Any = "x") -> Any:
    value = leaf
    for _ in range(levels):
        value = [value]
    return value


# --- text -----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text", ["", "plain", "Kurta, 100% cotton", "naïve café", "कुर्ता", "tab\there"]
)
def test_ordinary_text_is_kept_as_it_is(text: str) -> None:
    assert storable_text(text) == text


@pytest.mark.parametrize("text", ["a\u0000b", "\u0000", "bad \ud800 half", "\udfff"])
def test_nul_and_lone_surrogates_are_refused(text: str) -> None:
    with pytest.raises(ValueError):
        storable_text(text)


def test_the_text_type_checks_length_first_and_then_content() -> None:
    class Body(BaseModel):
        reason: Text = Field(min_length=1, max_length=5)

    assert Body(reason="fine").reason == "fine"
    for bad in ("", "toolong", "a\u0000b"):
        with pytest.raises(ValidationError):
            Body(reason=bad)


# --- time -----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "when",
    [
        datetime(2000, 1, 1, tzinfo=UTC),
        datetime(2026, 11, 12, 9, 30, tzinfo=timezone(timedelta(hours=5, minutes=30))),
        datetime(2199, 12, 31, 23, 59, tzinfo=UTC),
        datetime(2026, 11, 12, 9, 30),  # no zone: read as UTC, still in range
    ],
)
def test_a_time_in_the_sane_range_is_kept(when: datetime) -> None:
    assert storable_moment(when) == when


@pytest.mark.parametrize(
    "when",
    [
        datetime(1999, 12, 31, 23, 59, tzinfo=UTC),
        datetime(2200, 1, 1, tzinfo=UTC),
        datetime.min.replace(tzinfo=timezone(timedelta(hours=5, minutes=30))),
        datetime.max.replace(tzinfo=timezone(timedelta(hours=-5))),
        datetime.min,
        datetime.max,
    ],
)
def test_a_time_near_the_ends_of_the_calendar_is_refused(when: datetime) -> None:
    with pytest.raises(ValueError):
        storable_moment(when)


def test_the_moment_type_refuses_it_in_a_model() -> None:
    class Event(BaseModel):
        at: Moment

    with pytest.raises(ValidationError):
        Event(at="0001-01-01T00:00:00+05:30")  # type: ignore[arg-type]


# --- the walk -------------------------------------------------------------------------------


def test_a_plain_document_passes() -> None:
    check_json_shape({"a": [1, 2.5, "x", None, True, {"b": ["c"]}]}, max_depth=8)


def test_the_depth_limit_is_exact_and_only_objects_and_arrays_count() -> None:
    check_json_shape(nested(7), max_depth=8)  # the list of lists is level 1 to 7
    check_json_shape(nested(8), max_depth=8)
    with pytest.raises(ValueError, match="nested more than 8 levels"):
        check_json_shape(nested(9), max_depth=8)
    check_json_shape({"a": {"b": 1}}, max_depth=2)
    with pytest.raises(ValueError):
        check_json_shape({"a": {"b": {"c": 1}}}, max_depth=2)


@pytest.mark.parametrize("levels", [10_000, 200_000])
def test_a_document_nested_far_past_the_recursion_limit_is_refused_not_a_crash(
    levels: int,
) -> None:
    """json.loads gives up long before this, but a document built in memory can be this deep:
    the walk is a loop, so it must answer with the depth error and never a RecursionError."""
    with pytest.raises(ValueError, match="nested more than"):
        check_json_shape(nested(levels), max_depth=8)


def test_a_nul_is_found_in_a_value_in_a_key_and_deep_inside() -> None:
    with pytest.raises(ValueError, match="payload.title"):
        check_json_shape({"title": "a\u0000b"}, max_depth=8, name="payload")
    with pytest.raises(ValueError, match="payload.\\(key\\)"):
        check_json_shape({"a\u0000b": 1}, max_depth=8, name="payload")
    with pytest.raises(ValueError, match="payload.attributes.care.1"):
        check_json_shape({"attributes": {"care": ["ok", "a\u0000b"]}}, max_depth=8, name="payload")


def test_a_lone_surrogate_is_found() -> None:
    with pytest.raises(ValueError):
        check_json_shape(["bad \ud800 text"], max_depth=8)


@pytest.mark.parametrize("number", [float("nan"), float("inf"), float("-inf")])
def test_nan_and_infinity_are_refused(number: float) -> None:
    with pytest.raises(ValueError, match="NaN and infinity"):
        check_json_shape({"weight": [number]}, max_depth=8)


def test_the_error_names_where_without_echoing_the_value() -> None:
    with pytest.raises(ValueError) as error:
        check_json_shape({"notes": ["fine", "secret\u0000text"]}, max_depth=8, name="payload")
    message = str(error.value)
    assert "payload.notes.1" in message
    assert "secret" not in message


# --- long lists of problems -----------------------------------------------------------------


def test_a_short_list_of_problems_is_kept_whole() -> None:
    assert problem_lines(["a", "b"]) == ["a", "b"]
    assert len(problem_lines(["x"] * MAX_PROBLEMS)) == MAX_PROBLEMS


def test_a_long_list_is_cut_and_says_how_many_were_left_out() -> None:
    lines = problem_lines(f"problem {i}" for i in range(500))
    assert len(lines) == MAX_PROBLEMS + 1
    assert lines[:2] == ["problem 0", "problem 1"]
    assert lines[-1] == "... and 480 more"


def test_one_very_long_problem_is_cut_short() -> None:
    (line,) = problem_lines(["x" * 10_000])
    assert len(line) == 200
