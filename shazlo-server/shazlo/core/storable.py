"""Values that pass a type check but cannot be stored, and how to refuse them at the door.

A request or an event can be well formed JSON, signed, and shaped exactly like its schema, and
still hold something the database or a library cannot take: a NUL character (Postgres text and
JSON refuse it), a number past the column's range, a string with a lone surrogate (it cannot be
encoded as UTF-8), a list nested thousands of levels deep (the JSON codec runs out of stack), or
a NaN (it is not valid JSON for Postgres). Each of those, left alone, is a 500 after a valid
signature, and for an event a 500 is retried until the sender gives up: a poison pill.

So everything that reaches storage is checked here first, and refused with a 4xx that names the
field. This module is plain Python plus pydantic: the API schemas and the event handlers share
the same limits and the same type.
"""

import math
from collections.abc import Iterable
from datetime import UTC, datetime
from typing import Annotated

from pydantic import AfterValidator

# The largest value of a PostgreSQL `integer` column. Django's PositiveIntegerField is one, so is
# every version counter and every amount of paise in Core.
INT4_MAX = 2_147_483_647
# The largest value of a PositiveSmallIntegerField (`smallint`).
INT2_MAX = 32_767

# The most "problems" an error echoes back. A request full of mistakes must not make an answer
# larger than the request itself.
MAX_PROBLEMS = 20
_MAX_PROBLEM_LENGTH = 200


def text_problem(text: str) -> str | None:
    """Why the database or the UTF-8 codec would refuse this text, or None if they would not."""
    if "\x00" in text:
        return "must not contain the NUL character"
    if not text.isascii():  # only non-ASCII text can hold a lone surrogate
        try:
            text.encode("utf-8")
        except UnicodeEncodeError:
            return "must be valid text (it holds a lone surrogate)"
    return None


def storable_text(value: str) -> str:
    """The text unchanged, or ValueError if a database or the UTF-8 codec would refuse it."""
    problem = text_problem(value)
    if problem is not None:
        raise ValueError(problem)
    return value


# A str the database can hold. Add the length with `Field(max_length=...)`.
Text = Annotated[str, AfterValidator(storable_text)]

# Times a sender may name. A date near the ends of Python's calendar is valid ISO 8601, and
# Postgres stores it, but once the offset is applied the value no longer fits `datetime`, so the
# row can never be read back (every query that loads it fails). The range is wide enough for any
# real clock and narrow enough to stay far from both ends.
_EARLIEST = datetime(2000, 1, 1, tzinfo=UTC)
_LATEST = datetime(2200, 1, 1, tzinfo=UTC)


def storable_moment(value: datetime) -> datetime:
    """The time unchanged, or ValueError if it is outside 2000-01-01 to 2199-12-31 (UTC)."""
    moment = value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    if not _EARLIEST <= moment < _LATEST:
        raise ValueError("must be between the years 2000 and 2199")
    return value


# A datetime that can be stored and read back.
Moment = Annotated[datetime, AfterValidator(storable_moment)]


class NotStorable(ValueError):
    """A value inside parsed JSON that cannot be stored: where it is and what is wrong with it."""

    def __init__(self, where: str, problem: str) -> None:
        self.where, self.problem = where, problem
        super().__init__(f"{where}: {problem}")


# Where a value is, as a chain of (parent, key) links: cheap to extend for every node, and only
# turned into text ("payload.attributes.care.1") when there is something to report.
_Link = tuple["_Link | None", str | int]


def check_json_shape(value: object, *, max_depth: int, name: str = "value") -> None:
    """Refuse parsed JSON that is too deeply nested, or holds a string or a number that cannot be
    stored. Raises NotStorable saying where, e.g. "payload.attributes.fit: ..." (`name` is the
    root).

    Walks with a stack and never calls itself, so a hostile document cannot make the walk fail
    with a RecursionError: the depth check is what stops it. The root counts as depth 1, and only
    objects and arrays add depth. Strings are checked as keys as well as values. A body can be
    megabytes of small values, so a scalar is looked at where it is found, not pushed and popped.
    """
    stack: list[tuple[dict[str, object] | list[object], int, _Link]] = []
    if isinstance(value, dict | list):
        stack.append((value, 1, (None, name)))
    else:
        _check_scalar(value, (None, name))
    while stack:
        node, depth, link = stack.pop()
        if depth > max_depth:
            raise NotStorable(_where(link), f"nested more than {max_depth} levels deep")
        if isinstance(node, dict):
            for key, child in node.items():
                problem = text_problem(key)
                if problem is not None:
                    raise NotStorable(_where((link, "(key)")), problem)
                if isinstance(child, dict | list):
                    stack.append((child, depth + 1, (link, key)))
                else:
                    _check_scalar(child, (link, key))
        else:
            for index, child in enumerate(node):
                if isinstance(child, dict | list):
                    stack.append((child, depth + 1, (link, index)))
                else:
                    _check_scalar(child, (link, index))


def _check_scalar(value: object, link: _Link) -> None:
    if isinstance(value, str):
        problem = text_problem(value)
        if problem is not None:
            raise NotStorable(_where(link), problem)
    elif isinstance(value, float) and not math.isfinite(value):
        raise NotStorable(_where(link), "NaN and infinity are not allowed")


def _where(link: _Link) -> str:
    parts: list[str] = []
    node: _Link | None = link
    while node is not None:
        node, key = node
        parts.append(str(key)[:40])
    return ".".join(reversed(parts))[:100]


def problem_lines(problems: Iterable[str]) -> list[str]:
    """At most MAX_PROBLEMS lines, each cut short, then a line saying how many were left out."""
    lines = [line[:_MAX_PROBLEM_LENGTH] for line in problems]
    if len(lines) <= MAX_PROBLEMS:
        return lines
    return [*lines[:MAX_PROBLEMS], f"... and {len(lines) - MAX_PROBLEMS} more"]
