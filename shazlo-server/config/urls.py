from django.conf import settings
from django.contrib import admin
from django.urls import path
from django.views.decorators.csrf import csrf_exempt

from shazlo.api.internal.api import internal_api
from shazlo.api.ninja import api
from shazlo.api.schema import schema
from shazlo.api.views import GraphQLView
from shazlo.core.health import healthz, readyz

urlpatterns = [
    path(
        "graphql",
        csrf_exempt(
            GraphQLView.as_view(
                schema=schema,
                graphql_ide="graphiql" if settings.DEBUG else None,
                # A query in a URL can be cached or logged along the way, variables and all.
                # GraphiQL sends its operations by POST.
                allow_queries_via_get=False,
            )
        ),
    ),
    path("api/v1/", api.urls),
    path("internal/v1/", internal_api.urls),
    path(settings.ADMIN_URL, admin.site.urls),
    path("healthz", healthz),
    path("readyz", readyz),
]
