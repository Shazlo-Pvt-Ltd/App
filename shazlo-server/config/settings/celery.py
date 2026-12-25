from kombu import Queue

from config.env import env

# Broker lives on redis-state (noeviction): queued tasks must never be evicted.
CELERY_BROKER_URL = env("CELERY_BROKER_URL")
# Longer than the longest retry wait (retry_backoff_max=3600 plus jitter): with Redis, a retry
# waiting for its countdown that outlives this is handed out again and runs twice.
CELERY_BROKER_TRANSPORT_OPTIONS = {"visibility_timeout": 7200}
CELERY_TASK_IGNORE_RESULT = True
# acks_late + reject_on_worker_lost: a crashed task is redelivered, so tasks must be idempotent.
CELERY_TASK_ACKS_LATE = True
CELERY_TASK_REJECT_ON_WORKER_LOST = True
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_WORKER_HIJACK_ROOT_LOGGER = False
# Logs are JSON on stdout already (shazlo.core.observability); Celery must not swap stdout for a
# proxy that turns every write into another log record.
CELERY_WORKER_REDIRECT_STDOUTS = False
CELERY_TIMEZONE = "Asia/Kolkata"

# Three queues, so a slow kind of job cannot hold up an urgent one. Production runs a worker
# for default and notifications, and a separate one for embeddings (deploy/docker-compose.prod.yml).
#   default        everything not routed elsewhere (timers, sweeps, webhook follow-ups)
#   notifications  push messages to customers
#   embeddings     calls to the embedding service, which can be slow or unavailable
CELERY_TASK_DEFAULT_QUEUE = "default"
CELERY_TASK_QUEUES = (Queue("default"), Queue("notifications"), Queue("embeddings"))
CELERY_TASK_ROUTES = {
    "shazlo.catalog.tasks.embed_product": {"queue": "embeddings"},
    "shazlo.orders.tasks.notify_order": {"queue": "notifications"},
    "shazlo.orders.tasks.send_push": {"queue": "notifications"},
}

# Rules for every task (they are acknowledged late and redelivered if a worker dies):
# - safe to run twice: check the current state first, and write with a guard or a constraint;
# - give a time limit and retry with backoff only on errors that may pass (not on bad input);
# - queue it with transaction.on_commit, so it can never run before the data it needs exists;
# - something that must happen (not just "would be nice") also needs a sweep that finds what
#   was missed, because a queued message can be lost.
# "expires": a run not started before the next one is due is dropped, so a worker outage does
# not leave a backlog of identical runs to work through back to back.
CELERY_BEAT_SCHEDULE = {
    "finish-pending-firebase-deletions": {
        "task": "shazlo.auth.tasks.sweep_firebase_deletions",
        "schedule": 600.0,  # seconds
        "options": {"expires": 600.0},
    },
    # A product with no embedding never reaches the feed, and the publish event that queues it
    # can be lost. This finds those (and vectors from the stand-in or an older model).
    "embed-products-that-have-none": {
        "task": "shazlo.catalog.tasks.embed_missing_products",
        "schedule": 300.0,
        "options": {"expires": 300.0},
    },
    # Idempotency keys older than a week can never be replayed usefully: forget them.
    "purge-old-idempotency-keys": {
        "task": "shazlo.api.tasks.purge_old_idempotency_keys",
        "schedule": 86400.0,
        "options": {"expires": 86400.0},
    },
    # Deletes guests nobody has used for 60 days, in batches. shazlo/api/guests.py.
    "purge-old-guests": {
        "task": "shazlo.api.tasks.purge_old_guests",
        "schedule": 86400.0,
        "options": {"expires": 86400.0},
    },
    # Order timers (shazlo/orders/timers.py). The unpaid-online window is 15 minutes, so that
    # one runs every minute; the others work in hours and run every ten.
    "remind-vendors-of-unconfirmed-orders": {
        "task": "shazlo.orders.tasks.send_confirmation_reminders",
        "schedule": 600.0,
        "options": {"expires": 600.0},
    },
    "cancel-orders-the-vendor-never-confirmed": {
        "task": "shazlo.orders.tasks.cancel_unconfirmed_orders",
        "schedule": 600.0,
        "options": {"expires": 600.0},
    },
    "cancel-unpaid-online-orders": {
        "task": "shazlo.orders.tasks.cancel_unpaid_online_orders",
        "schedule": 60.0,
        "options": {"expires": 60.0},
    },
    "release-stock-held-for-cancelled-orders": {
        "task": "shazlo.orders.tasks.release_orphan_reservations",
        "schedule": 3600.0,
        "options": {"expires": 3600.0},
    },
    # Money must not be lost with a message: resend online refunds that never reached
    # Razorpay, and shout about payments no one has understood.
    "resend-pending-online-refunds": {
        "task": "shazlo.orders.tasks.resend_pending_online_refunds",
        "schedule": 600.0,
        "options": {"expires": 600.0},
    },
    "report-unreconciled-payments": {
        "task": "shazlo.orders.tasks.report_unreconciled_payments",
        "schedule": 3600.0,
        "options": {"expires": 3600.0},
    },
    # Checkout attempts live 30 minutes. Confirm checks the time itself; this keeps the status
    # that lookups report true. The same run deletes attempts that ended without orders after
    # 30 days and blanks a deleted account's attempts: account deletion relies on it for that.
    "expire-checkout-attempts": {
        "task": "shazlo.orders.tasks.expire_checkout_attempts",
        "schedule": 300.0,
        "options": {"expires": 300.0},
    },
    # Sends Core's events to the vendor-admin service (does nothing while
    # OUTBOX_PUBLISHING_ENABLED is off). shazlo/orders/publisher.py.
    "publish-outbox": {
        "task": "shazlo.orders.tasks.publish_outbox",
        "schedule": 60.0,
        "options": {"expires": 60.0},
    },
    # Blanks a deleted account's orders and writes customer.deleted: account deletion relies on it
    # for that, since users cannot reach orders. shazlo/orders/erasure.py.
    "erase-deleted-customers": {
        "task": "shazlo.orders.tasks.erase_deleted_customers",
        "schedule": 300.0,
        "options": {"expires": 300.0},
    },
    # Deletes a deleted account's swipes and taste (users cannot reach the feed either).
    "forget-deleted-accounts": {
        "task": "shazlo.feed.tasks.forget_deleted_accounts",
        "schedule": 3600.0,
        "options": {"expires": 3600.0},
    },
    # Passes a closet on when its owner's account is gone: to the longest-standing editor, or
    # deletes it if no one is left. Account deletion relies on it, since users cannot reach
    # closets. shazlo/closets/services.py.
    "settle-closet-ownership": {
        "task": "shazlo.closets.tasks.settle_closet_ownership",
        "schedule": 300.0,
        "options": {"expires": 300.0},
    },
    # Deletes review photos no review needs: unused uploads after a day, rejected reviews' after
    # 30 days, and every photo of an author who deleted their account. shazlo/reviews/photos.py.
    "sweep-review-photos": {
        "task": "shazlo.reviews.tasks.sweep_review_photos",
        "schedule": 3600.0,
        "options": {"expires": 3600.0},
    },
}
