"""Webhooks from the payment provider: POST /api/v1/webhooks/razorpay.

Nothing is trusted until the signature matches (Razorpay signs the raw body with the webhook
secret). While online payments are switched off the endpoint answers 200 and does nothing, so
a stray call changes no data and the provider does not keep retrying. A handled event is stored
by its id first, so a replay is recognised and changes nothing. If handling fails the answer is
500 and nothing is kept, so the provider's retry gets another go.
"""

import json
import logging

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse
from ninja import Router

from shazlo.integrations.razorpay import verify_webhook_signature
from shazlo.orders.online import webhook_handle

logger = logging.getLogger(__name__)

router = Router(tags=["webhooks"])


def _reply(body: dict[str, str], status: int = 200) -> JsonResponse:
    return JsonResponse(body, status=status)


@router.post("/razorpay", auth=None)
def razorpay_webhook(request: HttpRequest) -> HttpResponse:
    if not settings.ONLINE_PAYMENTS_ENABLED:
        return _reply({"status": "ignored"})

    body = request.body
    signature = request.headers.get("X-Razorpay-Signature", "")
    if not verify_webhook_signature(body, signature, settings.RAZORPAY_WEBHOOK_SECRET):
        logger.warning("razorpay webhook with a bad signature")
        return _reply({"detail": "invalid_signature"}, status=400)

    event_id = request.headers.get("X-Razorpay-Event-Id", "").strip()
    if not event_id or len(event_id) > 80:
        return _reply({"detail": "missing_event_id"}, status=400)
    try:
        payload = json.loads(body)
    except ValueError:
        return _reply({"detail": "invalid_json"}, status=400)
    if not isinstance(payload, dict):
        return _reply({"detail": "invalid_json"}, status=400)

    return _reply({"status": webhook_handle(event_id, payload)})
