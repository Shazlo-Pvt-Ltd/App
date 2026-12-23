"""Core's Django admin site: the stock one, with a limit on login attempts.

The admin is served on the public API host, Django does not limit its login, and every attempt
runs the slow password hash, even for a username that does not exist. The limits are checked
before Django looks at the password, so a refused attempt is neither a guess nor a hash.

The AppConfig lives here, not in an apps.py: Django picks an installed app's config from its
apps.py, and an AdminConfig subclass there would be taken for that app's own.
"""

import hashlib
import unicodedata
from http import HTTPStatus
from typing import Any

from django.contrib import admin
from django.contrib.admin.apps import AdminConfig
from django.contrib.auth.decorators import login_not_required
from django.http import HttpRequest, HttpResponse
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache

from shazlo.core.rate_limit import RateLimited, Rule, client_ip, hit

# The same as vendor-admin's admin login (docs/05-api-design.md section 9).
ADMIN_LOGIN_PER_IP = Rule("admin_login_ip", limit=5, window_seconds=60)
# Counted across every address, so guessing one account from many addresses is stopped too.
# Someone who knows a staff username can keep it locked; staff still have shell access.
ADMIN_LOGIN_PER_USERNAME = Rule("admin_login_username", limit=10, window_seconds=3600)


def _username_subject(username: str) -> str:
    """The username as Django's login form reads it (trimmed, NFKC), hashed so usernames do not
    sit in plain text in Redis keys."""
    normalised = unicodedata.normalize("NFKC", username.strip())
    return hashlib.sha256(normalised.encode()).hexdigest()


def _too_many_attempts(refused: RateLimited) -> HttpResponse:
    retry_after = refused.extra["retry_after"]
    return HttpResponse(
        f"Too many login attempts. Try again in {retry_after} seconds.",
        status=HTTPStatus.TOO_MANY_REQUESTS,
        content_type="text/plain; charset=utf-8",
        headers={"Retry-After": str(retry_after)},
    )


class ShazloAdminSite(admin.AdminSite):
    @method_decorator(never_cache)
    @login_not_required
    def login(self, request: HttpRequest, extra_context: dict[str, Any] | None = None) -> Any:
        if request.method == "POST":
            try:
                hit(ADMIN_LOGIN_PER_IP, client_ip(request))
                hit(ADMIN_LOGIN_PER_USERNAME, _username_subject(request.POST.get("username", "")))
            except RateLimited as refused:
                return _too_many_attempts(refused)
        return super().login(request, extra_context)


class ShazloAdminConfig(AdminConfig):
    default_site = "shazlo.core.admin_site.ShazloAdminSite"
