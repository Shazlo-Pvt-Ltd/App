"""What a view answers when something inside it fails."""

import logging

from django.core.exceptions import ValidationError
from django.db import DataError
from django.http import Http404
from rest_framework.exceptions import APIException
from rest_framework.response import Response

logger = logging.getLogger(__name__)

UNEXPECTED = 'Something went wrong. Please try again.'


def error_answer(exc, status):
    """``{"error": ...}`` for an exception a view caught, with the status it has always used.

    The caller's own mistakes say what they are. Anything else is logged with its traceback, and
    its text stays in the log: it can hold SQL, host names and file paths.
    """
    if isinstance(exc, APIException):  # the request body could not be read; the text is ours or DRF's
        return Response({'error': str(exc.detail)}, status=exc.status_code)
    if isinstance(exc, Http404):
        return Response({'error': 'Not found'}, status=status)
    if isinstance(exc, (ValidationError, DataError)):  # not a UUID, or too long for its column
        return Response({'error': 'Invalid value in the request.'}, status=status)
    logger.error('Unexpected error answered with %s', status, exc_info=exc)
    return Response({'error': UNEXPECTED}, status=status)
