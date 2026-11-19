"""Who is acting behind a command: the `X-Actor` header, and what each kind of actor may do.

The vendor-admin service signs every call, which proves the call came from it. It does not say
which of its users asked, so each command also carries `X-Actor: vendor_user:<uuid>` or
`admin_user:<uuid>`. Core records the id in the order's history (`order_status_events.actor_id`)
when the command moves the order to a new status, and in one log line per command (there is no
audit-log table), scopes a vendor user to its own orders and stock, and refuses an admin-only
command to a vendor user.
"""

import logging
import re
import uuid
from dataclasses import dataclass

from django.http import HttpRequest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.states import Actor

logger = logging.getLogger(__name__)

_ACTOR = re.compile(r"^(vendor_user|admin_user):([0-9a-fA-F-]{36})$")
_KINDS = {"vendor_user": Actor.VENDOR, "admin_user": Actor.ADMIN}


@dataclass(frozen=True)
class CommandActor:
    actor: Actor  # VENDOR or ADMIN: what the order's rules are applied as
    user_id: uuid.UUID  # the person in the vendor-admin service, kept in the order's history


def _invalid(field: str, message: str) -> ApplicationError:
    return ApplicationError(
        "Invalid request", {"code": "validation_error", "fields": {field: message}}
    )


def command_actor(request: HttpRequest) -> CommandActor:
    """The actor named by `X-Actor`. A missing or malformed header is refused: a command nobody
    can be held to account for must not run."""
    match = _ACTOR.match(request.headers.get("X-Actor", ""))
    if match is None:
        raise _invalid("X-Actor", "Send vendor_user:<uuid> or admin_user:<uuid>")
    try:
        user_id = uuid.UUID(match.group(2))
    except ValueError:
        raise _invalid("X-Actor", "The id must be a UUID") from None
    return CommandActor(actor=_KINDS[match.group(1)], user_id=user_id)


def admin_only(actor: CommandActor) -> CommandActor:
    if actor.actor is not Actor.ADMIN:
        raise ApplicationError("Only an admin may do this", {"code": "forbidden"})
    return actor


def vendor_scope(actor: CommandActor, vendor_id: uuid.UUID | None) -> uuid.UUID | None:
    """The vendor a command is limited to. A vendor user must name its vendor, so it can only
    reach its own orders and stock (another vendor's look missing). An admin may name one or
    act on any."""
    if actor.actor is Actor.VENDOR and vendor_id is None:
        raise _invalid("vendorId", "A vendor user must send its vendor_id")
    return vendor_id


def log_command(name: str, actor: CommandActor, target: object) -> None:
    """One line per command, so who did what is on record even where the data itself keeps only
    the kind of actor (a refund, a payment). The request id is added by the logging setup."""
    logger.info(
        "internal command %s on %s by %s %s", name, target, actor.actor.value, actor.user_id
    )
