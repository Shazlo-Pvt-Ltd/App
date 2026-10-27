"""The auth rate limits and how they are applied.

Firebase already throttles its own sign-in, OTP and SMS calls. These guard what Firebase never
sees: Core's own operations, where each call can write to our database.

They are applied in the GraphQL resolvers, not in the services: who is calling and from where
is a transport detail, and the services stay easy to test and reuse. The numbers are starting
values to tune. The per-IP limits are generous because many phones share one address on a
mobile network.
"""

from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.context import context_of
from shazlo.core.rate_limit import Rule, client_ip, hit

# Each startSession can create a user row, and anyone can mint anonymous Firebase users.
START_SESSION_PER_IP = Rule("start_session_ip", limit=30, window_seconds=3600)
START_SESSION_PER_UID = Rule("start_session_uid", limit=10, window_seconds=60)
COMPLETE_SIGN_UP_PER_UID = Rule("complete_sign_up_uid", limit=10, window_seconds=3600)
ACCOUNT_DELETE_PER_UID = Rule("account_delete_uid", limit=5, window_seconds=86400)


async def enforce_per_ip(info: Info, rule: Rule) -> None:
    await sync_to_async(hit, thread_sensitive=False)(rule, client_ip(context_of(info).request))


async def enforce_per_uid(rule: Rule, uid: str) -> None:
    await sync_to_async(hit, thread_sensitive=False)(rule, uid)
