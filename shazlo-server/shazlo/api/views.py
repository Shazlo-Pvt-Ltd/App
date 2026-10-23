from django.http import HttpRequest, HttpResponse
from strawberry.django.views import AsyncGraphQLView

from shazlo.auth.context import GraphQLContext, authenticate_header


class GraphQLView(AsyncGraphQLView):
    """The /graphql endpoint, with the caller's identity in the context."""

    async def get_context(  # type: ignore[override]  # we return our own context type
        self, request: HttpRequest, response: HttpResponse
    ) -> GraphQLContext:
        return GraphQLContext(
            request=request,
            response=response,
            auth=authenticate_header(request.headers.get("Authorization")),
        )
