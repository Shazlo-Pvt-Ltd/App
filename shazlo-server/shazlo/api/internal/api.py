"""The internal API: signed calls between the vendor-admin service and Core, at /internal/v1.

Not for apps and not for browsers. It is reachable only on the Docker network (Caddy answers 404
for /internal/* on the public address), and every route sits behind `InternalAuth`. The shapes
are in contracts/ at the repository root.
"""

from django.http import HttpRequest, HttpResponse
from ninja import NinjaAPI
from ninja.errors import AuthenticationError, HttpError, ValidationError

from shazlo.api.internal.auth import InternalAuth
from shazlo.api.internal.errors import status_for
from shazlo.api.internal.events import router as events_router
from shazlo.api.internal.order_commands import router as order_commands_router
from shazlo.api.internal.reconcile import router as reconcile_router
from shazlo.api.internal.stock_commands import router as stock_commands_router
from shazlo.core.exceptions import ApplicationError
from shazlo.core.rate_limit import RateLimited
from shazlo.core.storable import problem_lines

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


@internal_api.exception_handler(HttpError)
def _http_error(request: HttpRequest, exc: HttpError) -> HttpResponse:
    """Errors Ninja raises itself, such as a body that is not JSON (Ninja's own status is 400):
    put them in the same shape as every other answer instead of Ninja's plain {"detail": ...}.
    The status comes from the code, so a body that is not JSON is 422 `validation_error`, with
    neither `problems` nor `fields`."""
    codes = {400: "validation_error", 403: "forbidden", 404: "not_found"}
    code = codes.get(exc.status_code, "error")
    body = {"message": str(exc), "extra": {"code": code}}
    return internal_api.create_response(request, body, status=status_for(code))


@internal_api.exception_handler(ValidationError)
def _invalid_request(request: HttpRequest, exc: ValidationError) -> HttpResponse:
    """A request that does not match its schema: 422 `validation_error`, with the problems (at
    most 20, each saying where: `body.body.<field>`, `path.<name>`, `query.<name>`) in
    `extra.problems`. Checks made by the rules instead of the schema use `extra.fields`."""
    problems = problem_lines(
        f"{'.'.join(str(part) for part in error.get('loc', ()))}: {error.get('msg', '')}"
        for error in exc.errors
    )
    body = {
        "message": "Invalid request",
        "extra": {"code": "validation_error", "problems": problems},
    }
    return internal_api.create_response(request, body, status=status_for("validation_error"))


@internal_api.exception_handler(ApplicationError)
def _application_error(request: HttpRequest, exc: ApplicationError) -> HttpResponse:
    code = str(exc.extra.get("code", ""))
    response = internal_api.create_response(
        request, {"message": exc.message, "extra": exc.extra}, status=status_for(code)
    )
    if isinstance(exc, RateLimited):
        response["Retry-After"] = str(exc.extra["retry_after"])
    return response


internal_api.add_router("", events_router)
internal_api.add_router("", order_commands_router)
internal_api.add_router("", stock_commands_router)
internal_api.add_router("", reconcile_router)


@internal_api.get("/ping")
def ping(request: HttpRequest) -> dict[str, str]:
    """A signed health check: proves the secret, the clock and the route all work."""
    return {"service": "core"}
