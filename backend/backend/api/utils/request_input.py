"""Turn hostile or malformed request input into a 4xx before it reaches a view.

The views read ``request.data.get(...)`` and pass the values to Django and numpy. A body that
is not an object, text Postgres cannot store, or a malformed UUID used to end in a 500.
The parsers and the exception handler here are set in REST_FRAMEWORK.
"""

import json

from django.core.exceptions import ValidationError
from django.db import DataError
from rest_framework import status
from rest_framework.exceptions import NotAcceptable, ParseError
from rest_framework.negotiation import DefaultContentNegotiation
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

# The app's deepest body is an object holding lists of numbers or strings.
MAX_DEPTH = 20


def is_number(value, limit=1e9):
    """True for a JSON number no bigger than ``limit``. NaN, infinity and booleans are not."""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and -limit <= value <= limit


def is_vector(value, limit=1e6):
    """True for a non-empty list of numbers that ranking code can do arithmetic on."""
    return isinstance(value, list) and bool(value) and all(is_number(v, limit) for v in value)


def check_values(data):
    """Raise ParseError for values that cannot be stored or sent back.

    NUL and unpaired surrogates are valid in a JSON string but not in Postgres, and ``1e999``
    parses to infinity, which the JSON renderer refuses.
    """
    stack = [(data, 0)]
    while stack:
        value, depth = stack.pop()
        if depth > MAX_DEPTH:
            raise ParseError('The request body is nested too deeply.')
        if isinstance(value, str):
            if '\x00' in value or any('\ud800' <= c <= '\udfff' for c in value):
                raise ParseError('Text contains characters that cannot be stored.')
        elif isinstance(value, float):
            if value != value or value in (float('inf'), float('-inf')):
                raise ParseError('Numbers must be finite.')
        elif isinstance(value, dict):
            stack.extend((v, depth + 1) for pair in value.items() for v in pair)
        elif isinstance(value, list):
            stack.extend((v, depth + 1) for v in value)


class ObjectJSONParser(JSONParser):
    def parse(self, stream, media_type=None, parser_context=None):
        try:
            data = super().parse(stream, media_type, parser_context)
        except RecursionError:
            raise ParseError('The request body is nested too deeply.')
        if not isinstance(data, dict):
            raise ParseError('The request body must be a JSON object.')
        check_values(data)
        return data


class CheckedFormParser(FormParser):
    def parse(self, stream, media_type=None, parser_context=None):
        data = super().parse(stream, media_type, parser_context)
        check_values(dict(data.lists()))
        return data


class CheckedMultiPartParser(MultiPartParser):
    def parse(self, stream, media_type=None, parser_context=None):
        parsed = super().parse(stream, media_type, parser_context)
        # No route takes a file, and one in place of a text field ended in a 500.
        if parsed.files:
            raise ParseError('File uploads are not accepted.')
        check_values(dict(parsed.data.lists()))
        return parsed


def read_json_object(body):
    """``body`` as a dict, for the views that read it themselves. None if it is not one."""
    try:
        data = json.loads(body)
        if not isinstance(data, dict):
            return None
        check_values(data)
    except (ValueError, RecursionError, ParseError):
        return None
    return data


class AlwaysAnswer(DefaultContentNegotiation):
    """Answer with JSON when the client's Accept header names nothing we can render. DRF refuses
    such a request (406), and clients that send ``Accept: text/html`` or ``image/*`` have always
    been answered by one of these routes."""

    def select_renderer(self, request, renderers, format_suffix=None):
        try:
            return super().select_renderer(request, renderers, format_suffix)
        except NotAcceptable:
            return renderers[0], renderers[0].media_type


def exception_handler(exc, context):
    # A malformed UUID in a lookup, or a value too long for its column: the caller's mistake.
    if isinstance(exc, (ValidationError, DataError)):
        return Response({'error': 'Invalid value in the request.'}, status=status.HTTP_400_BAD_REQUEST)
    return drf_exception_handler(exc, context)
