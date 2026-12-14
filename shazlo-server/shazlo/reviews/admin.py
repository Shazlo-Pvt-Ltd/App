"""Admin: moderating reviews. Approve or reject from the list; nothing else is edited by hand."""

from django.contrib import admin, messages
from django.db.models import QuerySet
from django.http import HttpRequest

from shazlo.reviews.models import Review
from shazlo.reviews.services import review_decide


@admin.register(Review)
class ReviewAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("rating", "body", "status", "product_id", "created_at", "decided_at")
    list_filter = ("status", "rating")
    search_fields = ("=product_id", "=order_item_id", "=id")
    ordering = ("created_at",)  # the oldest waiting review first
    actions = ("approve", "reject")
    readonly_fields = [field.name for field in Review._meta.fields]

    def has_add_permission(self, request: HttpRequest) -> bool:
        return False  # reviews are written by the customers who received the item

    def has_change_permission(self, request: HttpRequest, obj: Review | None = None) -> bool:
        return False  # a decision goes through the actions, which keep the product's rating right

    def has_delete_permission(self, request: HttpRequest, obj: Review | None = None) -> bool:
        return False  # deleting an approved review would leave it in the product's rating

    @admin.action(description="Approve the selected reviews (show them and count them)")
    def approve(self, request: HttpRequest, queryset: QuerySet[Review]) -> None:
        for review_id in queryset.values_list("pk", flat=True):
            review_decide(review_id, approve=True, by=request.user)  # type: ignore[arg-type]
        messages.success(request, "The selected reviews are approved.")

    @admin.action(description="Reject the selected reviews (hide them)")
    def reject(self, request: HttpRequest, queryset: QuerySet[Review]) -> None:
        for review_id in queryset.values_list("pk", flat=True):
            review_decide(review_id, approve=False, by=request.user)  # type: ignore[arg-type]
        messages.success(request, "The selected reviews are rejected.")
