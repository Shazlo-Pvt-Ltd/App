from config.env import env

# Every integration is off unless explicitly enabled.

USE_MODAL = env.bool("USE_MODAL", default=False)
MODAL_EMBED_URL = env("MODAL_EMBED_URL", default="").strip()
# Sent as a bearer token when set; optional today. Stripped: a value pasted with a newline
# would otherwise fail every call (catalog.E005 refuses whatever else a header cannot carry).
MODAL_TOKEN = env("MODAL_TOKEN", default="").strip()
# True where fake embeddings would be a mistake (production sets it): the server then refuses to
# start unless USE_MODAL is on. Local development and tests leave it off and get stand-ins.
EMBEDDINGS_REQUIRE_REAL_MODEL = env.bool("EMBEDDINGS_REQUIRE_REAL_MODEL", default=False)

USE_RAZORPAY = env.bool("USE_RAZORPAY", default=False)
RAZORPAY_KEY_ID = env("RAZORPAY_KEY_ID", default="")
RAZORPAY_KEY_SECRET = env("RAZORPAY_KEY_SECRET", default="")
RAZORPAY_WEBHOOK_SECRET = env("RAZORPAY_WEBHOOK_SECRET", default="")

# Push notifications through Firebase Cloud Messaging. Off: messages are only written to the log.
# On: needs FIREBASE_PROJECT_ID and FIREBASE_SERVICE_ACCOUNT_FILE (the service account must be
# allowed to send messages).
USE_FCM = env.bool("USE_FCM", default=False)

USE_WHATSAPP = env.bool("USE_WHATSAPP", default=False)
WHATSAPP_API_URL = env("WHATSAPP_API_URL", default="")
WHATSAPP_TOKEN = env("WHATSAPP_TOKEN", default="")
