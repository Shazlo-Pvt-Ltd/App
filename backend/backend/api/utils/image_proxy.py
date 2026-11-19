"""Allow-list and fetch for /v1/items/getimage (AUTH-FINDINGS.md D1).

The app loads every product image through that route, so it stays public. Before this it
fetched whatever URL it was given, which let anyone use the server to reach addresses only the
server can see (server-side request forgery). Now it fetches only https URLs on the image hosts
the catalogue uses, with a timeout and a size cap, and follows a redirect only to another
allowed URL.
"""

import re
from urllib.parse import urljoin, urlsplit

import requests
from decouple import Csv, config
from urllib3.util import parse_url

# Host -> pattern the URL path must match (None: any path). These are the hosts the code has
# ever written into Item.image_url / Item.images (see api/views/item_views.py and its history).
ALLOWED_IMAGE_HOSTS = {
    # Shazlo's uploads (upload_image_to_cloudinary, used by the CSV imports and seller
    # uploads): https://res.cloudinary.com/<cloud>/image/upload/... Only the "upload" delivery
    # type: "fetch" would have Cloudinary fetch any URL on the caller's behalf.
    "res.cloudinary.com": re.compile(r"^/[^/]+/image/upload/"),
    # Zara product images, stored as scraped (upload_zara_items).
    "static.zara.net": None,
    # Marks & Spencer product images, stored as scraped (upload_mns_items). Also served by
    # Cloudinary, so the same "upload"-only rule applies.
    "assets.digitalcontent.marksandspencer.app": re.compile(r"^/image/upload/"),
}

# Extra hosts (any path) from the environment, comma-separated, so a host found in production
# data can be allowed without a code change.
EXTRA_IMAGE_HOSTS = frozenset(
    h.strip().lower() for h in config("IMAGE_PROXY_EXTRA_HOSTS", default="", cast=Csv()) if h.strip()
)

TIMEOUT = (5, 15)  # seconds: connect, then each read
MAX_BYTES = 10 * 1024 * 1024
MAX_REDIRECTS = 3
MAX_URL_LENGTH = 2048


class ImageFetchError(Exception):
    """The upstream response was refused (size, redirect target or status)."""


def allowed_image_url(url):
    """Return ``url`` if the proxy may fetch it, otherwise None."""
    if not isinstance(url, str) or not url or len(url) > MAX_URL_LENGTH:
        return None
    # urllib.parse and urllib3 (which requests uses) disagree about backslashes, whitespace and
    # control characters; that is the usual way to make a check and the fetch see different
    # hosts. Real image URLs contain none of them.
    if "\\" in url or any(ord(c) <= 0x20 or ord(c) == 0x7F for c in url):
        return None
    try:
        parts = urlsplit(url)
        port = parts.port
        target = parse_url(url)  # how requests will read it
    except ValueError:
        return None
    if parts.scheme != "https" or target.scheme != "https":
        return None
    if parts.username is not None or parts.password is not None or target.auth:
        return None
    if port not in (None, 443) or target.port not in (None, 443):
        return None
    host = parts.hostname or ""
    if host != (target.host or "").lower():
        return None
    if host in ALLOWED_IMAGE_HOSTS:
        path_rule = ALLOWED_IMAGE_HOSTS[host]
    elif host in EXTRA_IMAGE_HOSTS:
        path_rule = None
    else:
        return None
    path = target.path or "/"  # urllib3 has already resolved any "/../"
    if ".." in path or "%2e" in path.lower():
        return None
    if path_rule is not None and not path_rule.match(path):
        return None
    return url


def fetch_image(url, headers):
    """GET an allowed image URL and return its body as bytes.

    ``url`` must already have passed allowed_image_url. Redirects are followed by hand, and only
    to URLs that pass it too. Raises ImageFetchError or a requests exception on failure.
    """
    for _ in range(MAX_REDIRECTS + 1):
        resp = requests.get(url, headers=headers, stream=True, timeout=TIMEOUT, allow_redirects=False)
        try:
            if 300 <= resp.status_code < 400:
                location = resp.headers.get("Location")
                next_url = allowed_image_url(urljoin(url, location)) if location else None
                if next_url is None:
                    raise ImageFetchError(f"redirect from {url} to a URL that is not allowed")
                url = next_url
                continue
            resp.raise_for_status()
            declared = resp.headers.get("Content-Length", "")
            if declared.isdigit() and int(declared) > MAX_BYTES:
                raise ImageFetchError(f"{url} is larger than {MAX_BYTES} bytes")
            body = bytearray()
            for chunk in resp.iter_content(chunk_size=64 * 1024):
                body += chunk
                if len(body) > MAX_BYTES:
                    raise ImageFetchError(f"{url} is larger than {MAX_BYTES} bytes")
            return bytes(body)
        finally:
            resp.close()
    raise ImageFetchError(f"more than {MAX_REDIRECTS} redirects")
