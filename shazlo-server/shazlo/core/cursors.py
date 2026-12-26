"""Times inside paging cursors, which come back from callers and may be anything."""

from datetime import UTC, datetime


def cursor_time(text: str) -> datetime:
    """The moment a cursor names, in UTC. ValueError for anything Core would not have written,
    including a time whose UTC value falls outside the calendar (9999-12-31 at -23:59)."""
    stamp = datetime.fromisoformat(text)
    if stamp.tzinfo is None:
        raise ValueError("a cursor's time has a zone")
    try:
        return stamp.astimezone(UTC)
    except OverflowError as error:
        raise ValueError("a cursor's time is out of range") from error
