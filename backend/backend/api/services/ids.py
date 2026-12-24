import uuid


def parse_uuid(value):
    """Return ``value`` as a UUID, or None when it is missing or malformed.

    Filtering a UUID column by a malformed string raises inside Django, which
    the views used to turn into a 500.
    """
    if not value:
        return None
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError, AttributeError):
        return None
