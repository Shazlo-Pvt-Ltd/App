"""Admin: the outbox (events for the vendor-admin service), to see what did not arrive and send it
again; and refunds, to send a second payment's failed refund again."""

from typing import Any

from django.contrib import admin, messages
from django.db.models import QuerySet
from django.http import HttpRequest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import OutboxEvent, Refund
from shazlo.orders.publisher import outbox_retry
from shazlo.orders.refunds import refund_second_payment_again


class DeliveryFilter(admin.SimpleListFilter):
    title = "delivery"
    parameter_name = "delivery"

    def lookups(self, request: HttpRequest, model_admin: Any) -> list[tuple[str, str]]:
        return [("waiting", "Waiting"), ("failed", "Failed"), ("delivered", "Delivered")]

    def queryset(self, request: HttpRequest, queryset: QuerySet[OutboxEvent]) -> Any:
        if self.value() == "waiting":
            return queryset.filter(published_at__isnull=True, failed_at__isnull=True)
        if self.value() == "failed":
            return queryset.filter(published_at__isnull=True, failed_at__isnull=False)
        if self.value() == "delivered":
            return queryset.filter(published_at__isnull=False)
        return queryset


@admin.register(OutboxEvent)
class OutboxEventAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    # The payload holds the customer's name, phone and address, so it is not listed or searched.
    list_display = ("type", "aggregate_id", "version", "created_at", "attempts", "failed_at")
    list_filter = (DeliveryFilter, "type")
    search_fields = ("=aggregate_id", "=id")
    ordering = ("-created_at",)
    actions = ("send_again",)
    readonly_fields = [field.name for field in OutboxEvent._meta.fields]

    def has_add_permission(self, request: HttpRequest) -> bool:
        return False  # events are written by the change they describe, never by hand

    def has_change_permission(self, request: HttpRequest, obj: OutboxEvent | None = None) -> bool:
        return False

    def has_delete_permission(self, request: HttpRequest, obj: OutboxEvent | None = None) -> bool:
        return False  # a deleted event would let its order's later events overtake it

    def has_resend_permission(self, request: HttpRequest) -> bool:
        """The action's own permission: has_change_permission is False for everyone, and an action
        that names none is offered to anyone who may open the page."""
        return request.user.has_perm("orders.change_outboxevent")

    @admin.action(description="Send the selected failed events again", permissions=["resend"])
    def send_again(self, request: HttpRequest, queryset: QuerySet[OutboxEvent]) -> None:
        reset = outbox_retry(queryset.values_list("pk", flat=True))
        messages.success(request, f"{reset} failed events will be sent again.")


@admin.register(Refund)
class RefundAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("id", "order_id", "amount_paise", "status", "reason", "created_at")
    list_filter = ("status",)
    search_fields = ("=order__id", "=id", "=provider_refund_id")
    ordering = ("-created_at",)
    actions = ("send_second_payment_back_again",)
    readonly_fields = [field.name for field in Refund._meta.fields]

    def has_add_permission(self, request: HttpRequest) -> bool:
        return False  # money is asked back through the order commands, which check the amount

    def has_change_permission(self, request: HttpRequest, obj: Refund | None = None) -> bool:
        return False

    def has_delete_permission(self, request: HttpRequest, obj: Refund | None = None) -> bool:
        return False

    def has_resend_permission(self, request: HttpRequest) -> bool:
        return request.user.has_perm("orders.change_refund")

    @admin.action(description="Send a second payment's failed refund again", permissions=["resend"])
    def send_second_payment_back_again(
        self, request: HttpRequest, queryset: QuerySet[Refund]
    ) -> None:
        sent = skipped = 0
        for refund_id in queryset.values_list("pk", flat=True):
            try:
                refund_second_payment_again(refund_id)
                sent += 1
            except ApplicationError:
                skipped += 1
        messages.success(request, f"{sent} refunds will be sent again.")
        if skipped:
            messages.warning(
                request, f"{skipped} are not failed refunds of a second payment: left alone."
            )
