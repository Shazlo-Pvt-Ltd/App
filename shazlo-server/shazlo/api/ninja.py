from http import HTTPStatus

from django.conf import settings
from django.http import HttpRequest, HttpResponse
from ninja import NinjaAPI

from shazlo.catalog.apis import public_router as catalog_public_router
from shazlo.catalog.apis import router as catalog_router
from shazlo.closets.apis import public_router as closet_public_router
from shazlo.core.exceptions import ApplicationError
from shazlo.core.rate_limit import RateLimited
from shazlo.orders.webhooks import router as webhooks_router

api = NinjaAPI(
    title="Shazlo",
    version="1",
    urls_namespace="api_v1",
    docs_url="/docs" if settings.DEBUG else None,
)

api.add_router("/catalog/", catalog_router)
api.add_router("/public/", catalog_public_router)
api.add_router("/public/", closet_public_router)
api.add_router("/webhooks/", webhooks_router)


@api.exception_handler(ApplicationError)
def application_error(request: HttpRequest, exc: ApplicationError) -> HttpResponse:
    body = {"message": exc.message, "extra": exc.extra}
    if isinstance(exc, RateLimited):  # the public previews are limited per address
        response = api.create_response(request, body, status=HTTPStatus.TOO_MANY_REQUESTS)
        response["Retry-After"] = str(exc.extra["retry_after"])
        return response
    return api.create_response(request, body, status=400)
