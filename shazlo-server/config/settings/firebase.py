from config.env import env

# Firebase Authentication proves who a person is; Core verifies the ID token itself
# (docs/auth-firebase-design.md). The project id is the token audience. It is left empty by
# default and the verifier refuses to start without it, so a missing value fails loudly.
FIREBASE_PROJECT_ID = env("FIREBASE_PROJECT_ID", default="")

# Sign-in methods Core accepts: "anonymous" (guests), "phone", "google.com".
FIREBASE_ALLOWED_PROVIDERS: list[str] = env.list(
    "FIREBASE_ALLOWED_PROVIDERS", default=["anonymous", "phone", "google.com"]
)

# Sensitive calls (sign-up completion, account deletion) need a sign-in this recent.
FIREBASE_MAX_SIGN_IN_AGE_SECONDS = env.int("FIREBASE_MAX_SIGN_IN_AGE_SECONDS", default=300)

# Allowed difference between our clock and Google's when checking token times.
FIREBASE_CLOCK_SKEW_SECONDS = env.int("FIREBASE_CLOCK_SKEW_SECONDS", default=10)

# Where Google publishes the public keys that sign Firebase ID tokens.
FIREBASE_CERTS_URL = env(
    "FIREBASE_CERTS_URL",
    default="https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com",
)

# Public key cache: how long an unknown key id may trigger a re-fetch (seconds between
# fetch attempts), and how long old keys may be used if Google cannot be reached.
FIREBASE_KEY_MIN_REFETCH_SECONDS = env.int("FIREBASE_KEY_MIN_REFETCH_SECONDS", default=30)
FIREBASE_KEY_MAX_STALE_SECONDS = env.int("FIREBASE_KEY_MAX_STALE_SECONDS", default=6 * 3600)
