"""Idempotency keys for commands that must not happen twice (docs/05-api-design.md section 8.2).

`run_once` makes a command safe to send again. The first request with a key claims it, does the
work and stores the answer, all in one transaction. A repeat finds the stored answer and returns
it without touching anything. Two copies arriving at the same moment cannot both run: the second
waits at the claim until the first commits, then finds its answer.

A key belongs to one route and the thing that route acts on (the order, by its id however that id
is spelled), and to the person who used it: the same key from another actor is a conflict, not a
borrowed answer. The request is compared by what it says, not by the bytes it was sent as.
"""

import hashlib
import json
import uuid
from collections.abc import Callable, Mapping
from typing import Any

from django.db import IntegrityError, transaction
from django.http import HttpRequest

from shazlo.api.internal.actors import command_actor
from shazlo.api.models import IdempotencyKey
from shazlo.core.exceptions import ApplicationError

MAX_KEY_LENGTH = 100  # the length of IdempotencyKey.key

# The status and the JSON body of an answer.
Answer = tuple[int, dict[str, Any]]


def sent_key(request: HttpRequest) -> str:
    """The Idempotency-Key header as the routes read it, trimmed the way `str.strip()` trims it
    ("" if there is none). The signature covers this exact value (shazlo.core.signing), so the door
    reads it here too, and a sender signs the key trimmed the same way."""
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
    """Run `command` once per key, route and target; a repeat gets the first answer.

    Without a key the command just runs. If `command` raises (a refused command), the whole
    transaction is rolled back, the claim with it, so nothing is remembered about the attempt.
    """
    if key is None:
        return command()
    scope = scope_of(request)
    digest = fingerprint(request.body, command_actor(request).user_id)
    with transaction.atomic():
        claim = _claim(scope, key, digest)
        if isinstance(claim, IdempotencyKey):
            return claim.status_code, claim.response
        status, body = command()
        IdempotencyKey.objects.filter(pk=claim).update(status_code=status, response=body)
        return status, body


def scope_of(request: HttpRequest) -> str:
    """What a key is unique within: the route and the id it acts on, e.g.
    `internal_v1:refund:<order id>`. A route with no id in its path (bulk stock) is just its name.

    This is built from the route Django resolved, not from the text of the path, so every way of
    writing the same id is the same scope.
    """
    match = request.resolver_match
    if match is None:
        raise RuntimeError("run_once needs a request that went through the URL resolver")
    return ":".join(filter(None, [match.view_name, target_of(match.kwargs)]))


def target_of(path_kwargs: Mapping[str, Any]) -> str:
    """The ids a route acts on, each as the canonical text of a UUID (lower case with hyphens, so
    `{ABC...}`, `urn:uuid:...` and the hyphen-less form all come out alike), in the order of the
    names they have in the path. Empty if the path holds none.

    A route is only ever reached with ids Ninja has already parsed as UUIDs, and everything it
    accepts, `uuid.UUID` accepts as the same value. If one cannot be read here it is refused:
    guessing would let two spellings of one id be two scopes again.
    """
    ids: list[str] = []
    for name in sorted(path_kwargs):
        try:
            ids.append(str(uuid.UUID(str(path_kwargs[name]))))
        except ValueError:
            raise ApplicationError(
                "Invalid request",
                {"code": "validation_error", "fields": {name: "Must be a UUID"}},
            ) from None
    return ":".join(ids)


def fingerprint(body: bytes, actor_id: uuid.UUID) -> str:
    """A hash of who asked and what, to tell a repeat from a different request under one key.

    The body counts by what it says: it is read as JSON and written out in one fixed way, so a
    retry that orders its keys differently, or has other spaces, is still the same request. The
    actor is part of it, so a key cannot be used by someone else. A body that is not JSON never
    gets here (Ninja has refused it already), but if one did it is hashed as the bytes it is,
    under a different label, so it cannot be mistaken for a JSON one.
    """
    try:
        meaning = json.dumps(json.loads(body), sort_keys=True, separators=(",", ":")).encode()
        label = b"json"
    except (ValueError, RecursionError):
        meaning, label = body, b"raw"
    return hashlib.sha256(b"\n".join([label, str(actor_id).encode(), meaning])).hexdigest()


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
