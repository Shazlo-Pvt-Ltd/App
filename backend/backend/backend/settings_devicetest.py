"""Settings for the app's device tests (app/.maestro): a local copy of this API with seed data.

Never deploy with these. Run the server with DJANGO_SETTINGS_MODULE=backend.settings_devicetest
(backend/backend/devicetest/serve.sh does). Compared with settings.py:

- Every value settings.py and the views read from the environment gets a dummy default, so the
  server starts without a .env. The database defaults to shazlo_devicetest on a local Postgres.
- The database must be on this machine (or a CI service container): see the check below. The
  seed command deletes everything in it.
- Order emails are written to files (DEVICE_TEST_EMAIL_DIR), never sent.
- backend.urls_devicetest adds /devicetest/: seed images, a health check and a reseed endpoint.
"""
import os

from django.core.exceptions import ImproperlyConfigured

_DUMMY_ENV = {
    'SECRET_KEY': 'device-test-only-not-a-secret',
    'DB_NAME': 'shazlo_devicetest',
    'DB_USER': 'postgres',
    'DB_PASSWORD': 'postgres',
    'DB_HOST': '127.0.0.1',
    'DB_PORT': '5432',
    'GOOGLE_CLIENT_ID': 'device-test.apps.googleusercontent.com',
    'RAZORPAY_ID': 'rzp_test_devicetest',
    'RAZORPAY_SECRET': 'device-test',
    'SUPABASE_URL': 'https://devicetest.invalid',
    # create_client() checks that the key looks like a JWT; it is never sent anywhere.
    'SUPABASE_KEY': 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.devicetest',
    'SUPABASE_MODEL': 'https://devicetest.invalid/model.pkl',
    'SUPABASE_BUCKET': 'devicetest',
    'CLOUDINARY_CLOUD_NAME': 'devicetest',
    'CLOUDINARY_API_KEY': '000000',
    'CLOUDINARY_API_SECRET': 'devicetest',
    'CLOUDINARY_SECURE': 'true',
}
for _name, _value in _DUMMY_ENV.items():
    os.environ.setdefault(_name, _value)

# The seed command empties the database. Refuse anything that is not on this machine, so a
# shell that still has production's DB_HOST exported cannot point the tests at it.
_LOCAL_DB_HOSTS = {'localhost', '127.0.0.1', '::1', 'postgres', 'db', 'host.docker.internal'}
if os.environ['DB_HOST'] not in _LOCAL_DB_HOSTS and os.environ.get('DEVICE_TEST_ALLOW_REMOTE_DB') != '1':
    raise ImproperlyConfigured(
        f"Device-test settings refuse DB_HOST={os.environ['DB_HOST']!r}: the seed command deletes "
        f"every row. Use one of {sorted(_LOCAL_DB_HOSTS)}, or set DEVICE_TEST_ALLOW_REMOTE_DB=1 "
        "for a throwaway database elsewhere."
    )

from .settings import *  # noqa: E402,F401,F403
from .settings import BASE_DIR  # noqa: E402

DEVICE_TEST = True

# Error pages and tracebacks help when a flow fails; nothing here is public.
DEBUG = True
# The Android emulator reaches the host as 10.0.2.2, or as localhost through `adb reverse`.
ALLOWED_HOSTS = ['*']

ROOT_URLCONF = 'backend.urls_devicetest'

# The brand's order email lands in a file the CI job keeps, instead of going out.
EMAIL_BACKEND = 'django.core.mail.backends.filebased.EmailBackend'
EMAIL_FILE_PATH = os.environ.get('DEVICE_TEST_EMAIL_DIR', str(BASE_DIR / 'devicetest' / 'emails'))

# Where this server can reach itself. Seed items' image_url points here, and
# /v1/items/getimage fetches it server-side like any product image.
DEVICE_TEST_PUBLIC_URL = os.environ.get('DEVICE_TEST_PUBLIC_URL', 'http://127.0.0.1:8000').rstrip('/')
