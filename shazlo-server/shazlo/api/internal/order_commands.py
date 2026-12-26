"""Commands on orders, from the vendor-admin service (docs/05-api-design.md section 8.2).

Each route does four things and no more: say who is acting (`X-Actor`), check the body, call the
one service that owns the rule, and answer with the order's new state. Every rule about what may
happen to an order lives in `shazlo.orders`; nothing here decides anything.

Repeating a state change on an order already in that state answers 200 with the order (the
services are idempotent by state). Commands that are dangerous to repeat (payment collected, a
refund; bulk stock and resend in their own modules) also need an `Idempotency-Key`. A command
that does not use one accepts it all the same: it is signed with the request and ignored.
"""

import uuid
from typing import Any

from django.http import HttpRequest
from ninja import Router, Status

from shazlo.api.internal.actors import admin_only, command_actor, log_command, vendor_scope
from shazlo.api.internal.idempotency import Answer, idempotency_key, run_once
from shazlo.api.internal.schemas import (
    CancelIn,
    CloseReturnIn,
    ConfirmIn,
    DeliverIn,
    DeliveryIn,
    OrderState,
    PaymentCollectedIn,
    RefundIn,
    RefundState,
    ReturnDecisionIn,
    ShipIn,
    order_state,
    refund_state,
)
from shazlo.orders.payments import payment_collect
from shazlo.orders.refunds import order_close_returned, refund_issue, refund_process
from shazlo.orders.returns import return_decide
from shazlo.orders.states import Actor
from shazlo.orders.transitions import (
    order_cancel_by,
    order_confirm,
    order_deliver,
    order_set_delivery_details,
    order_ship,
)

router = Router(tags=["order commands"])


@router.post("/orders/{order_id}/confirm", response=OrderState)
def confirm(request: HttpRequest, order_id: uuid.UUID, body: ConfirmIn) -> OrderState:
    actor = command_actor(request)
    order = order_confirm(
        order_id,
        actor=actor.actor,
        actor_id=actor.user_id,
        vendor_id=vendor_scope(actor, body.vendor_id),
    )
    log_command("confirm", actor, order_id)
    return order_state(order)


@router.post("/orders/{order_id}/ship", response=OrderState)
def ship(request: HttpRequest, order_id: uuid.UUID, body: ShipIn) -> OrderState:
    actor = command_actor(request)
    order = order_ship(
        order_id,
        actor=actor.actor,
        actor_id=actor.user_id,
        vendor_id=vendor_scope(actor, body.vendor_id),
        courier=body.courier_name,
        tracking_ref=body.tracking_ref,
    )
    log_command("ship", actor, order_id)
    return order_state(order)


@router.post("/orders/{order_id}/cancel", response=OrderState)
def cancel(request: HttpRequest, order_id: uuid.UUID, body: CancelIn) -> OrderState:
    actor = command_actor(request)
    order = order_cancel_by(
        order_id,
        actor=actor.actor,
        reason=body.reason,
        actor_id=actor.user_id,
        vendor_id=vendor_scope(actor, body.vendor_id),
    )
    log_command("cancel", actor, order_id)
    return order_state(order)


@router.post("/orders/{order_id}/deliver", response=OrderState)
def deliver(request: HttpRequest, order_id: uuid.UUID, body: DeliverIn) -> OrderState:
    actor = admin_only(command_actor(request))
    order = order_deliver(order_id, actor_id=actor.user_id, note=body.note)
    log_command("deliver", actor, order_id)
    return order_state(order)


@router.post("/orders/{order_id}/delivery", response=OrderState)
def delivery(request: HttpRequest, order_id: uuid.UUID, body: DeliveryIn) -> OrderState:
    actor = admin_only(command_actor(request))
    order = order_set_delivery_details(order_id, body.courier_name, body.tracking_ref)
    log_command("delivery details", actor, order_id)
    return order_state(order)


@router.post("/orders/{order_id}/payment-collected", response=OrderState)
def payment_collected(
    request: HttpRequest, order_id: uuid.UUID, body: PaymentCollectedIn
) -> Status[dict[str, Any]]:
    actor = admin_only(command_actor(request))
    key = idempotency_key(request, required=True)

    def command() -> Answer:
        order = payment_collect(
            order_id,
            body.amount_paise,
            body.reference,
            actor=Actor.ADMIN,
            actor_id=actor.user_id,
        )
        log_command("payment collected", actor, order_id)
        return 200, order_state(order).model_dump(mode="json")

    status, answer = run_once(request, key, command)
    return Status(status, answer)


@router.post("/orders/{order_id}/refund", response={202: RefundState})
def refund(request: HttpRequest, order_id: uuid.UUID, body: RefundIn) -> Status[dict[str, Any]]:
    """Ask for money back. Cash and UPI are handed back by operations, so the refund is marked
    done in the same call. An online refund goes back through the payment provider and finishes
    when the provider confirms: the answer is 202 and its status is still `pending`."""
    actor = admin_only(command_actor(request))
    key = idempotency_key(request, required=True)

    def command() -> Answer:
        created = refund_issue(
            order_id, body.amount_paise, body.reason, actor=actor.actor, actor_id=actor.user_id
        )
        if not created.payment.provider:
            # Who handed the money back is not kept on a refund, so it goes in its reference.
            created = refund_process(
                created.pk,
                reference=f"admin_user:{actor.user_id}",
                actor=actor.actor,
                actor_id=actor.user_id,
            )
        log_command("refund", actor, order_id)
        return 202, refund_state(created).model_dump(mode="json")

    status, answer = run_once(request, key, command)
    return Status(status, answer)


@router.post("/orders/{order_id}/close-return", response=OrderState)
def close_return(request: HttpRequest, order_id: uuid.UUID, body: CloseReturnIn) -> OrderState:
    """A returned order with nothing to refund, which no refund can close."""
    actor = admin_only(command_actor(request))
    order = order_close_returned(
        order_id, actor=actor.actor, actor_id=actor.user_id, note=body.note
    )
    log_command("close return", actor, order_id)
    return order_state(order)


@router.post("/returns/{return_id}/decision", response=OrderState)
def return_decision(
    request: HttpRequest, return_id: uuid.UUID, body: ReturnDecisionIn
) -> OrderState:
    actor = command_actor(request)
    order = return_decide(
        return_id,
        approve=body.decision == "approve",
        actor=actor.actor,
        actor_id=actor.user_id,
        vendor_id=vendor_scope(actor, body.vendor_id),
        decline_reason=body.reason,
    )
    log_command(f"return {body.decision}", actor, return_id)
    return order_state(order)
