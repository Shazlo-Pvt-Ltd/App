"""The Django admin's login, with a limit on attempts per username.

The admin is served on the public API host and Django does not limit its login, so passwords
could be tried without end. The count is checked before Django looks at the password. It is kept
in this process's memory (CACHES['admin_login']), which is enough while the service runs one
process (gunicorn.conf.py); a restart clears it.

Someone who knows an admin's username can keep it locked by trying it; restarting the service
unlocks it.
"""

import hashlib
import unicodedata

from django.contrib import admin
from django.core.cache import caches
from django.http import HttpResponse

ATTEMPTS = 10
WINDOW_SECONDS = 3600


def attempt_allowed(username):
    """Count one attempt at this username (as Django's login form reads it) and say if it may go on."""
    name = unicodedata.normalize('NFKC', username.strip())
    key = hashlib.sha256(name.encode('utf-8', 'surrogatepass')).hexdigest()
    cache = caches['admin_login']
    cache.add(key, 0, WINDOW_SECONDS)
    try:
        return cache.incr(key) <= ATTEMPTS
    except ValueError:  # it expired between the two calls: this is the first of a new window
        cache.set(key, 1, WINDOW_SECONDS)
        return True


def login(request):
    if request.method == 'POST' and not attempt_allowed(request.POST.get('username', '')):
        return HttpResponse(
            'Too many login attempts. Try again in an hour.',
            status=429,
            content_type='text/plain; charset=utf-8',
            headers={'Retry-After': str(WINDOW_SECONDS)},
        )
    return admin.site.login(request)
