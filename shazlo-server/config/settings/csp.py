"""The Content-Security-Policy header, which Django's ContentSecurityPolicyMiddleware adds to
every answer. The admin is the only HTML Core serves: with this, a script someone managed to get
into a page (a product title, a review, an address) would not run, and the page cannot be framed
or send its forms elsewhere."""

from typing import Any
from urllib.parse import urlsplit

from django.utils.csp import CSP

from config.settings.storages import R2_ENDPOINT_URL

__all__ = ["SECURE_CSP", "content_security_policy"]


def content_security_policy(*, r2_endpoint_url: str) -> dict[str, list[Any]]:
    images: list[Any] = [CSP.SELF, "data:"]  # data: is how the admin's stylesheet holds its icons
    if r2_endpoint_url:
        # Review photos: a moderator sees them through signed links to the bucket's own address.
        endpoint = urlsplit(r2_endpoint_url)
        images.append(f"{endpoint.scheme}://{endpoint.netloc}")
    return {
        "default-src": [CSP.SELF],
        "script-src": [CSP.SELF],
        "img-src": images,
        "object-src": [CSP.NONE],
        "base-uri": [CSP.NONE],
        "form-action": [CSP.SELF],
        "frame-ancestors": [CSP.NONE],
    }


SECURE_CSP = content_security_policy(r2_endpoint_url=R2_ENDPOINT_URL)
