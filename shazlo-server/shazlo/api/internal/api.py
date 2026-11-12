"""The internal API: signed calls between the vendor-admin service and Core, at /internal/v1.

Not for apps and not for browsers. It is reachable only on the Docker network (Caddy answers 404
for /internal/* on the public address), and every route sits behind `InternalAuth`. The shapes
are in contracts/ at the repository root.
"""

from django.http import HttpRequest, HttpResponse
from ninja import NinjaAPI
from ninja.errors import AuthenticationError

from shazlo.api.internal.auth import InternalAuth
from shazlo.api.internal.errors import status_for
from shazlo.core.exceptions import ApplicationError
from shazlo.core.rate_limit import RateLimited

internal_api = NinjaAPI(
    title="Shazlo internal",
    version="1",
    urls_namespace="internal_v1",
    docs_url=None,  # never publish a map of the internal routes
    openapi_url=None,
    auth=InternalAuth(),
)


@internal_api.exception_handler(AuthenticationError)
def _unauthenticated(request: HttpRequest, exc: AuthenticationError) -> HttpResponse:
    body = {"message": "Unauthenticated", "extra": {"code": "unauthenticated"}}
    return internal_api.create_response(request, body, status=status_for("unauthenticated"))


@internal_api.exception_handler(ApplicationError)
def _application_error(request: HttpRequest, exc: ApplicationError) -> HttpResponse:
    code = str(exc.extra.get("code", ""))
    response = internal_api.create_response(
        request, {"message": exc.message, "extra": exc.extra}, status=status_for(code)
    )
    if isinstance(exc, RateLimited):
        response["Retry-After"] = str(exc.extra["retry_after"])
    return response


@internal_api.get("/ping")
def ping(request: HttpRequest) -> dict[str, str]:
    """A signed health check: proves the secret, the clock and the route all work."""
    return {"service": "core"}
