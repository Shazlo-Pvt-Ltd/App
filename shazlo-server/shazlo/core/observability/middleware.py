import re
import uuid
from collections.abc import Callable

import structlog
from asgiref.sync import iscoroutinefunction
from django.http import HttpRequest, HttpResponse
from django.utils.decorators import sync_and_async_middleware

# A caller's own words here end up in every log line and in the answer, so only short plain ones
# are kept: an id, or a version such as "4.0.0 (112)".
_PLAIN = re.compile(r"[A-Za-z0-9 ._:+()-]{1,64}")


def _plain(value: str | None) -> str | None:
    return value if value and _PLAIN.fullmatch(value) else None


def _request_id(value: str | None) -> str:
    return _plain(value) or uuid.uuid4().hex


def _bind(request: HttpRequest) -> str:
    structlog.contextvars.clear_contextvars()
    request_id = _request_id(request.headers.get("X-Request-Id"))
    structlog.contextvars.bind_contextvars(
        request_id=request_id,
        app_version=_plain(request.headers.get("X-App-Version")),
    )
    return request_id


@sync_and_async_middleware
def request_context(get_response: Callable) -> Callable:
    """Binds request_id / app_version into every log line for this request.
    user_id is bound by the auth middleware once it exists."""
    if iscoroutinefunction(get_response):

        async def amiddleware(request: HttpRequest) -> HttpResponse:
            request_id = _bind(request)
            response = await get_response(request)
            response["X-Request-Id"] = request_id
            return response

        return amiddleware

    def middleware(request: HttpRequest) -> HttpResponse:
        request_id = _bind(request)
        response = get_response(request)
        response["X-Request-Id"] = request_id
        return response

    return middleware
