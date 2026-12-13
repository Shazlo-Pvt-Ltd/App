from config.env import env

# Signed calls between Core and the vendor-admin service (docs/architecture.md section 5).
# One secret per direction. Empty means "not configured": production refuses to start without them,
# and refuses the same value for both (a captured outbound call would then pass as an inbound one).
INTERNAL_HMAC_SECRET_INBOUND = env(
    "INTERNAL_HMAC_SECRET_INBOUND", default=""
)  # vendor-admin -> core
# The inbound secret being retired during a rotation. While it is set, a signature made with it is
# accepted too. Empty (the normal state) means there is none. docs/05-api-design.md 8.1.
INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS = env("INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS", default="")
INTERNAL_HMAC_SECRET_OUTBOUND = env(
    "INTERNAL_HMAC_SECRET_OUTBOUND", default=""
)  # core -> vendor-admin
INTERNAL_HMAC_MAX_SKEW_SECONDS = env.int("INTERNAL_HMAC_MAX_SKEW_SECONDS", default=60)

# The vendor portal's publishing events (POST /internal/v1/events and its reconciliation call) are
# signed with its own scheme (contracts/README.md, "Signing"): a key id names the secret, and two
# keys may be active during a rotation. Written as `k1=secret,k2=secret` (hex secrets, so neither
# `,` nor `=` appears in one). Empty means "not configured": every event is refused, and
# production refuses to start. The window and the size limit are the contract's.
VENDOR_PUBLISHING_KEYS: dict[str, str] = env.dict("VENDOR_PUBLISHING_KEYS", default={})
VENDOR_PUBLISHING_MAX_SKEW_SECONDS = 60
VENDOR_PUBLISHING_MAX_BODY_BYTES = 256 * 1024
VENDOR_ADMIN_BASE_URL = env("VENDOR_ADMIN_BASE_URL", default="http://vendor:8001")
# Send Core's events (the outbox) to the vendor-admin service. Off until that service receives
# them: while off, events wait in the outbox and nothing is lost; switched on, the backlog goes out
# in order. docs/05-api-design.md 8.3.
OUTBOX_PUBLISHING_ENABLED = env.bool("OUTBOX_PUBLISHING_ENABLED", default=False)
INTERNAL_CALL_TIMEOUT_SECONDS = env.float("INTERNAL_CALL_TIMEOUT_SECONDS", default=3.0)
