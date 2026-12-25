from config.env import BASE_DIR, env

SECRET_KEY = env("DJANGO_SECRET_KEY")
DEBUG = env.bool("DJANGO_DEBUG", default=False)
ALLOWED_HOSTS = env.list("DJANGO_ALLOWED_HOSTS", default=[])
CSRF_TRUSTED_ORIGINS = env.list("DJANGO_CSRF_TRUSTED_ORIGINS", default=[])
ADMIN_URL = env("DJANGO_ADMIN_URL", default="admin/")

INSTALLED_APPS = [
    "shazlo.core.admin_site.ShazloAdminConfig",  # Django's admin, with login attempts limited
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.postgres",  # GinIndex and pgvector's HnswIndex refuse to work without it
    "corsheaders",
    "strawberry_django",
    "shazlo.core",
    "shazlo.api",
    "shazlo.users",
    "shazlo.auth",
    "shazlo.catalog",
    "shazlo.feed",
    "shazlo.closets",
    "shazlo.orders",
    "shazlo.reviews",
]

MIDDLEWARE = [
    "shazlo.core.observability.middleware.request_context",
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.csp.ContentSecurityPolicyMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASES = {"default": env.db("DATABASE_URL")}
# psycopg3 pool; under ASGI this replaces CONN_MAX_AGE persistent connections.
# Added to the options in the URL (`?sslmode=verify-full`), which must not be lost.
# timeout: how long a request waits for a connection, also while the database is away. The pool's
# own 30 seconds would leave a phone hanging, and requests would pile up behind it.
DATABASES["default"].setdefault("OPTIONS", {})["pool"] = {
    "timeout": env.float("DB_POOL_TIMEOUT", default=5.0)
}

# Try a pooled connection before a request gets it: after a Postgres restart they are all dead.
DATABASES["default"]["CONN_HEALTH_CHECKS"] = True

AUTH_USER_MODEL = "users.User"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}

# Logging is configured by shazlo.core.observability (structlog + QueueHandler),
# not Django's dictConfig.
LOGGING_CONFIG = None

# GraphQL introspection is off unless a settings module turns it on (local and test only).
GRAPHQL_INTROSPECTION = False
# Only documents on the persisted-query list run (shazlo/api/persisted.py) unless a settings
# module allows query text (local and test only).
GRAPHQL_PERSISTED_QUERIES_ONLY = True
# A feed request with every capped filter full is about a third of this.
GRAPHQL_MAX_BODY_BYTES = 64 * 1024

from config.settings.accounts import *  # noqa: E402
from config.settings.catalog import *  # noqa: E402
from config.settings.celery import *  # noqa: E402
from config.settings.cors import *  # noqa: E402
from config.settings.csp import *  # noqa: E402
from config.settings.firebase import *  # noqa: E402
from config.settings.integrations import *  # noqa: E402
from config.settings.internal import *  # noqa: E402
from config.settings.observability import *  # noqa: E402
from config.settings.orders import *  # noqa: E402
from config.settings.rate_limit import *  # noqa: E402
from config.settings.redis import *  # noqa: E402
from config.settings.storages import *  # noqa: E402
