"""Idempotency keys for commands that must not happen twice (docs/05-api-design.md section 8.2).

`run_once` makes a command safe to send again. The first request with a key claims it, does the
work and stores the answer, all in one transaction. A repeat finds the stored answer and returns
it without touching anything. Two copies arriving at the same moment cannot both run: the second
waits at the claim until the first commits, then finds its answer.
"""

import hashlib
from collections.abc import Callable
from typing import Any

from django.db import IntegrityError, transaction
from django.http import HttpRequest

from shazlo.api.models import IdempotencyKey
from shazlo.core.exceptions import ApplicationError

MAX_KEY_LENGTH = 100  # the length of IdempotencyKey.key

# The status and the JSON body of an answer.
Answer = tuple[int, dict[str, Any]]


def sent_key(request: HttpRequest) -> str:
    """The Idempotency-Key header as the routes read it, trimmed ("" if there is none). The
    signature covers this exact value (shazlo.core.signing), so the door reads it here too."""
    return request.headers.get("Idempotency-Key", "").strip()


def idempotency_key(request: HttpRequest, *, required: bool) -> str | None:
    key = sent_key(request)
    if not key:
        if required:
            raise _invalid("Send an Idempotency-Key that is different for every command")
        return None
    if len(key) > MAX_KEY_LENGTH:
        raise _invalid(f"At most {MAX_KEY_LENGTH} characters")
    return key


def _invalid(message: str) -> ApplicationError:
    return ApplicationError(
        "Invalid request",
        {"code": "validation_error", "fields": {"Idempotency-Key": message}},
    )


def run_once(request: HttpRequest, key: str | None, command: Callable[[], Answer]) -> Answer:
    """Run `command` once per key and route; a repeat gets the first answer.

    Without a key the command just runs. If `command` raises (a refused command), the whole
    transaction is rolled back, the claim with it, so nothing is remembered about the attempt.
    """
    if key is None:
        return command()
    scope = request.path
    digest = hashlib.sha256(request.body).hexdigest()
    with transaction.atomic():
        claim = _claim(scope, key, digest)
        if isinstance(claim, IdempotencyKey):
            return claim.status_code, claim.response
        status, body = command()
        IdempotencyKey.objects.filter(pk=claim).update(status_code=status, response=body)
        return status, body


def _claim(scope: str, key: str, digest: str) -> int | IdempotencyKey:
    """Claim the key: the new row's id if it was free, or the stored answer if it was taken.

    The insert sits in a savepoint, so losing the race does not poison the surrounding
    transaction. Losing means waiting for the winner to commit (the unique index makes the second
    insert wait), after which its row is plainly visible.
    """
    try:
        with transaction.atomic():
            return IdempotencyKey.objects.create(
                scope=scope, key=key, request_hash=digest, status_code=0, response={}
            ).pk
    except IntegrityError:
        stored = IdempotencyKey.objects.get(scope=scope, key=key)
        if stored.request_hash != digest:
            raise ApplicationError(
                "This Idempotency-Key was already used for a different request",
                {"code": "idempotency_conflict"},
            ) from None
        return stored
