from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from shazlo.users.models import ServiceablePincode, User

admin.site.register(User, UserAdmin)


@admin.register(ServiceablePincode)
class ServiceablePincodeAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("pincode", "area", "is_active")
    list_filter = ("is_active",)
    search_fields = ("pincode", "area")
