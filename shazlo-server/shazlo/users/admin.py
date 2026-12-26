from typing import Any

from django.contrib import admin
from django.contrib.admin.options import ActionLocation
from django.contrib.auth.admin import UserAdmin
from django.db.models import Model
from django.http import HttpRequest

from shazlo.users.models import ServiceablePincode, User

# What makes an account more than a customer's. With Django's own UserAdmin, anyone allowed to
# change users could give these to any account, their own included.
ACCESS_FIELDS = ("is_staff", "is_superuser", "groups", "user_permissions")


def _within_reach(request: HttpRequest, obj: Model | None) -> bool:
    """Whether this person may change this account: one with access to the admin only by a
    superuser, or a new password would hand that access over."""
    if request.user.is_superuser or obj is None:  # type: ignore[union-attr]
        return True
    return not (getattr(obj, "is_staff", False) or getattr(obj, "is_superuser", False))


@admin.register(User)
class ShazloUserAdmin(UserAdmin):  # type: ignore[type-arg]
    """Only a superuser gives out access to the admin, or changes an account that has it."""

    def get_readonly_fields(self, request: HttpRequest, obj: Any = None) -> Any:
        readonly = tuple(super().get_readonly_fields(request, obj))
        return readonly if request.user.is_superuser else readonly + ACCESS_FIELDS  # type: ignore[union-attr]

    def has_change_permission(self, request: HttpRequest, obj: Any = None) -> bool:
        return super().has_change_permission(request, obj) and _within_reach(request, obj)

    def has_delete_permission(self, request: HttpRequest, obj: Any = None) -> bool:
        return super().has_delete_permission(request, obj) and _within_reach(request, obj)

    def get_actions(
        self, request: HttpRequest, action_location: Any = ActionLocation.CHANGE_LIST
    ) -> Any:
        actions = super().get_actions(request, action_location)
        if not request.user.is_superuser:  # type: ignore[union-attr]
            actions.pop("delete_selected", None)  # it does not ask about each account
        return actions


@admin.register(ServiceablePincode)
class ServiceablePincodeAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("pincode", "area", "is_active")
    list_filter = ("is_active",)
    search_fields = ("pincode", "area")
