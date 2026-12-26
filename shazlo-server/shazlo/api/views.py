import dataclasses
from typing import Any

import structlog
from django.conf import settings
from django.core.exceptions import RequestDataTooBig
from django.http import HttpRequest, HttpResponse, HttpResponseBase, JsonResponse
from graphql import GraphQLError
from strawberry.django.views import AsyncGraphQLView, HTTPException, TemporalHttpResponse
from strawberry.http import GraphQLRequestData
from strawberry.types import ExecutionResult

from shazlo.api.persisted import DOCUMENT_ID, query_to_run
from shazlo.api.validation import unusable_text
from shazlo.auth.context import GraphQLContext, authenticate_header
from shazlo.core.exceptions import ApplicationError
from shazlo.core.observability.metrics import meter
from shazlo.core.storable import NotStorable, check_json_shape, text_problem

# structlog, not logging: production's JSON formatter drops stdlib `extra=` fields.
logger = structlog.get_logger(__name__)

MAX_LOGGED_OPERATION_NAME = 100  # characters; the client chooses the name
MAX_VARIABLES_DEPTH = 20  # the deepest input type of the schema is far shallower
_VARIABLES = "variables"

REFUSED = meter.create_counter(
    "graphql.refused",
    unit="{request}",
    description="GraphQL requests refused before they ran, by error code",
)


class GraphQLView(AsyncGraphQLView):
    """The /graphql endpoint, with the caller's identity in the context. Bodies over
    GRAPHQL_MAX_BODY_BYTES are refused, and with GRAPHQL_PERSISTED_QUERIES_ONLY (production)
    only documents on the persisted-query list run (shazlo/api/persisted.py)."""

    async def dispatch(  # type: ignore[override]  # Django types dispatch as synchronous
        self, request: HttpRequest, *args: Any, **kwargs: Any
    ) -> HttpResponseBase:
        # Before anything else reads the body: parsing it, the IDE check or authentication.
        if _too_large(request):
            REFUSED.add(1, {"code": "payload_too_large"})
            logger.warning("graphql request refused", code="payload_too_large")
            error = ApplicationError("Request body too large", {"code": "payload_too_large"})
            return JsonResponse(_graphql_body(error), status=413)
        response: HttpResponseBase = await super().dispatch(request, *args, **kwargs)
        return response

    def decode_json(self, data: str | bytes) -> object:
        """Strawberry answers JSON it cannot read with a 400 but would crash on three bodies: JSON
        nested too deeply for Python's parser (RecursionError), a whole number of more digits than
        Python reads (ValueError), and a scalar where an operation (an object) or a batch (a list)
        belongs. All get the same 400 instead of a 500."""
        try:
            decoded = super().decode_json(data)
        except (RecursionError, ValueError):
            raise HTTPException(400, "Unable to parse request body as JSON") from None
        if not isinstance(decoded, dict | list):
            raise HTTPException(400, "The request body must be a JSON object")
        return decoded

    async def get_context(  # type: ignore[override]  # we return our own context type
        self, request: HttpRequest, response: HttpResponse
    ) -> GraphQLContext:
        return GraphQLContext(
            request=request,
            response=response,
            auth=authenticate_header(request.headers.get("Authorization")),
        )

    async def execute_single(
        self,
        request: HttpRequest,
        request_adapter: Any,
        sub_response: TemporalHttpResponse,
        context: Any,
        root_value: Any,
        request_data: GraphQLRequestData,
    ) -> ExecutionResult:
        """Swap the request's query for the text it may run, before the schema sees it. Every
        HTTP operation passes here (POST, GET, each item of a batch); only a streamed response
        would not, and none is switched on. A refusal is answered as a GraphQL error without
        going through the schema, so the text is never parsed and nothing is logged as a
        failure. Text no database can hold is refused here too, before anything reads it."""
        try:
            _check_text(request_data)
            text = query_to_run(
                request_data.query,
                request_data.extensions,
                persisted_only=settings.GRAPHQL_PERSISTED_QUERIES_ONLY,
            )
        except ApplicationError as error:
            _record_refusal(error, request_data)
            return ExecutionResult(
                data=None, errors=[GraphQLError(error.message, original_error=error)]
            )
        return await super().execute_single(
            request=request,
            request_adapter=request_adapter,
            sub_response=sub_response,
            context=context,
            root_value=root_value,
            request_data=dataclasses.replace(request_data, query=text),
        )


def _check_text(request_data: GraphQLRequestData) -> None:
    """Refuse text that cannot be stored or encoded (core/storable.py), wherever it was sent. Left
    alone it is an unexpected error in whichever resolver writes it, or searches for it."""
    name = request_data.operation_name
    if isinstance(name, str) and text_problem(name) is not None:
        # What Strawberry answers for a name the document does not have, as this cannot be one:
        # but it would put the name in the answer, which cannot be encoded.
        raise HTTPException(400, "Unknown operation named in operationName")
    try:
        check_json_shape(
            request_data.variables or {}, max_depth=MAX_VARIABLES_DEPTH, name=_VARIABLES
        )
    except NotStorable as error:
        field = error.where.removeprefix(f"{_VARIABLES}.")
        raise unusable_text({field: error.problem}) from None


def _too_large(request: HttpRequest) -> bool:
    """Django raises instead of reading more than DATA_UPLOAD_MAX_MEMORY_SIZE; that is too large
    too, and left alone it would be a 400 with no GraphQL body."""
    try:
        return len(request.body) > settings.GRAPHQL_MAX_BODY_BYTES
    except RequestDataTooBig:
        return True


def _graphql_body(error: ApplicationError) -> dict[str, Any]:
    """The body of a GraphQL response that ran nothing, in the shape of every other error."""
    return {"data": None, "errors": [GraphQLError(error.message, original_error=error).formatted]}


def _record_refusal(error: ApplicationError, request_data: GraphQLRequestData) -> None:
    """The code, the operation name and the id, as far as they are well formed. Never the query
    text or the variables, which can hold personal data."""
    code = error.extra["code"]
    REFUSED.add(1, {"code": code})
    persisted = (request_data.extensions or {}).get("persistedQuery")
    document = persisted.get("sha256Hash") if isinstance(persisted, dict) else None
    well_formed = isinstance(document, str) and DOCUMENT_ID.fullmatch(document)
    operation = request_data.operation_name
    logger.info(
        "graphql request refused",
        code=code,
        operation=operation[:MAX_LOGGED_OPERATION_NAME] if isinstance(operation, str) else None,
        document_id=document if well_formed else None,
    )
