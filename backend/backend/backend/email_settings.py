"""Email settings for cash-on-delivery order emails, read from the environment.

Production needs EMAIL_HOST, EMAIL_HOST_USER and EMAIL_HOST_PASSWORD (any SMTP
provider). Without EMAIL_HOST nothing is sent or printed (the email carries the
customer's name, phone and address, which must not reach the log) and the order
stays marked "not notified" so `manage.py send_order_emails` can send it once
SMTP is set up.
"""
import json

from decouple import config

EMAIL_HOST = config('EMAIL_HOST', default='')
EMAIL_BACKEND = (
    'django.core.mail.backends.smtp.EmailBackend'
    if EMAIL_HOST
    else 'django.core.mail.backends.dummy.EmailBackend'
)
EMAIL_PORT = config('EMAIL_PORT', default=587, cast=int)
EMAIL_HOST_USER = config('EMAIL_HOST_USER', default='')
EMAIL_HOST_PASSWORD = config('EMAIL_HOST_PASSWORD', default='')
EMAIL_USE_TLS = config('EMAIL_USE_TLS', default=True, cast=bool)
EMAIL_USE_SSL = config('EMAIL_USE_SSL', default=False, cast=bool)
# Emails go out inside the order request, one per store, so keep this short;
# an email that times out is resent by `manage.py send_order_emails`.
EMAIL_TIMEOUT = config('EMAIL_TIMEOUT', default=10, cast=int)
DEFAULT_FROM_EMAIL = config('DEFAULT_FROM_EMAIL', default='Shazlo Orders <orders@shazlo.store>')

# Orders for a store with no email on file go here, marked "forward to the brand".
ORDERS_FALLBACK_EMAIL = config('ORDERS_FALLBACK_EMAIL', default='connect@shazlo.store')
# Optional copy of every order email, for Shazlo's own records.
ORDERS_BCC_EMAIL = config('ORDERS_BCC_EMAIL', default='')
# Order emails for stores that are not signed-up brands, as JSON:
# {"bonkers corner": "orders@example.com"}. Store names match case-insensitively.
STORE_ORDER_EMAILS = {
    str(store).strip().lower(): str(email).strip()
    for store, email in json.loads(config('STORE_ORDER_EMAILS', default='{}') or '{}').items()
}
