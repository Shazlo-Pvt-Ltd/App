"""Admin: the outbox (events for the vendor-admin service), to see what did not arrive and send it
again."""

from typing import Any

from django.contrib import admin, messages
from django.db.models import QuerySet
from django.http import HttpRequest

from shazlo.orders.models import OutboxEvent
from shazlo.orders.publisher import outbox_retry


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
