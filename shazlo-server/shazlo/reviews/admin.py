"""Admin: moderating reviews. Approve or reject from the list; nothing else is edited by hand."""

from django.contrib import admin, messages
from django.db.models import QuerySet
from django.http import HttpRequest
from django.utils.html import format_html, format_html_join
from django.utils.safestring import SafeString

from shazlo.reviews.models import Review
from shazlo.reviews.photos import photo_links
from shazlo.reviews.selectors import PHOTOS_IN_ORDER
from shazlo.reviews.services import review_decide


@admin.register(Review)
class ReviewAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("rating", "body", "status", "product_id", "created_at", "decided_at")
    list_filter = ("status", "rating")
    search_fields = ("=product_id", "=order_item_id", "=id")
    ordering = ("created_at",)  # the oldest waiting review first
    actions = ("approve", "reject")
    readonly_fields = [*(field.name for field in Review._meta.fields), "photos"]

    @admin.display(description="photos")
    def photos(self, review: Review) -> SafeString:
        """The photos, so a moderator sees them before approving (signed links, an hour)."""
        keys = list(PHOTOS_IN_ORDER.filter(review=review).values_list("key", flat=True))
        if not keys:
            return format_html("{}", "none")
        links = photo_links(keys)
        if not links:
            return format_html("{} photos; R2 is switched off, so they cannot be shown", len(keys))
        return format_html_join(
            " ",
            '<a href="{0}"><img src="{0}" alt="review photo" height="120"></a>',
            ((u,) for u in links),
        )

    def has_add_permission(self, request: HttpRequest) -> bool:
        return False  # reviews are written by the customers who received the item

    def has_change_permission(self, request: HttpRequest, obj: Review | None = None) -> bool:
        return False  # a decision goes through the actions, which keep the product's rating right

    def has_delete_permission(self, request: HttpRequest, obj: Review | None = None) -> bool:
        return False  # deleting an approved review would leave it in the product's rating

    def has_moderate_permission(self, request: HttpRequest) -> bool:
        """The actions' own permission: has_change_permission is False for everyone, and an action
        that names none is offered to anyone who may open the page."""
        return request.user.has_perm("reviews.change_review")

    @admin.action(
        description="Approve the selected reviews (show them and count them)",
        permissions=["moderate"],
    )
    def approve(self, request: HttpRequest, queryset: QuerySet[Review]) -> None:
        for review_id in queryset.values_list("pk", flat=True):
            review_decide(review_id, approve=True, by=request.user)  # type: ignore[arg-type]
        messages.success(request, "The selected reviews are approved.")

    @admin.action(description="Reject the selected reviews (hide them)", permissions=["moderate"])
    def reject(self, request: HttpRequest, queryset: QuerySet[Review]) -> None:
        for review_id in queryset.values_list("pk", flat=True):
            review_decide(review_id, approve=False, by=request.user)  # type: ignore[arg-type]
        messages.success(request, "The selected reviews are rejected.")
