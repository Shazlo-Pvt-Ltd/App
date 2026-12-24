from .base import *

DATABASES["default"]["OPTIONS"] = {}
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
CELERY_TASK_ALWAYS_EAGER = True
OTEL_ENABLED = False
GRAPHQL_INTROSPECTION = True
GRAPHQL_PERSISTED_QUERIES_ONLY = False
SHOW_SCRAPED_PRODUCTS = True  # off, as in production, in api/tests/test_scraped_products.py
RATE_LIMITS_ENABLED = False  # rate-limit tests switch it on with the rate_limits fixture

# Paid and outside services stay off whatever a developer's .env says; a test that needs one
# switches it on with a fake in its place (the razorpay and fcm fixtures, modal mocks).
USE_MODAL = False
USE_FCM = False
USE_RAZORPAY = False
USE_R2 = False
USE_WHATSAPP = False
ONLINE_PAYMENTS_ENABLED = False
FIREBASE_PROJECT_NUMBER = ""  # App Check off; the monitor's tests set it with fake Google keys
