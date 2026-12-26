from .base import *

DEBUG = True
ALLOWED_HOSTS = ["*"]
GRAPHQL_INTROSPECTION = True
GRAPHQL_PERSISTED_QUERIES_ONLY = False
SHOW_SCRAPED_PRODUCTS = env.bool("SHOW_SCRAPED_PRODUCTS", default=True)

# GraphiQL and the API docs exist only here. Both load themselves from a CDN and start with an
# inline script, which the real policy (config/settings/csp.py) refuses.
_CDNS = ["https://unpkg.com", "https://cdn.jsdelivr.net"]
SECURE_CSP = {
    **SECURE_CSP,
    "script-src": ["'self'", "'unsafe-inline'", *_CDNS],
    "style-src": ["'self'", "'unsafe-inline'", *_CDNS],
    "img-src": [*SECURE_CSP["img-src"], *_CDNS, "https://django-ninja.dev"],
    "font-src": ["'self'", "data:", *_CDNS],
    "connect-src": ["'self'", *_CDNS],
    "worker-src": ["'self'", "blob:"],
}
