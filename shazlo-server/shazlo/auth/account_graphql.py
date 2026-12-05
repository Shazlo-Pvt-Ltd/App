"""Queries and mutations on the signed-in user's own data (addresses and devices), and the
public serviceability check.

They sit here, not in users/graphql.py, because they need the permission classes and
shazlo.users may not import shazlo.auth. Everything is scoped to the signed-in user:
someone else's id behaves exactly like an id that does not exist.
"""

import uuid

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsAuthenticated, IsCustomer
from shazlo.auth.rate_limits import enforce_per_ip, enforce_per_uid
from shazlo.core.rate_limit import Rule
from shazlo.users.graphql import Address, AddressInput, DevicePlatform
from shazlo.users.models import Address as AddressModel
from shazlo.users.models import Device
from shazlo.users.selectors import address_list, pincode_is_serviceable
from shazlo.users.services import (
    AddressData,
    address_delete,
    address_save,
    device_register,
    device_unregister,
)

# Each write is a few rows; these stop a loop, not a person editing their addresses.
ADDRESS_WRITE_PER_USER = Rule("address_write_user", limit=30, window_seconds=60)
DEVICE_WRITE_PER_USER = Rule("device_write_user", limit=30, window_seconds=60)
# Public, so counted by network. Generous: the app may ask as someone types a pincode, and many
# phones on a mobile network share one IPv4 address.
SERVICEABILITY_PER_IP = Rule("serviceability_ip", limit=300, window_seconds=60)


@strawberry.type
class AccountQuery:
    @strawberry.field
    async def serviceability(self, info: Info, pincode: str) -> bool:
        """Do we deliver to this pincode? Public: the app asks while someone types an address,
        before they have signed up. Not a secret, and one indexed lookup."""
        await enforce_per_ip(info, SERVICEABILITY_PER_IP)
        return await sync_to_async(pincode_is_serviceable)(pincode)

    @strawberry.field(permission_classes=[IsCustomer])
    async def addresses(self, info: Info) -> list[Address]:
        user = await current_user(info)
        return [Address.from_model(a) for a in await sync_to_async(address_list)(user)]


@strawberry.type
class AccountMutation:
    @strawberry.mutation(permission_classes=[IsCustomer])
    async def address_save(self, info: Info, input: AddressInput) -> Address:  # noqa: A002
        user = await current_user(info)
        await enforce_per_uid(ADDRESS_WRITE_PER_USER, str(user.pk))
        saved = await sync_to_async(address_save)(
            user,
            AddressData(
                recipient_name=input.recipient_name,
                phone=input.phone,
                line1=input.line1,
                line2=input.line2 or "",
                landmark=input.landmark or "",
                city=input.city,
                state=input.state,
                pincode=input.pincode,
            ),
            address_id=input.id,
            is_default=input.is_default,
            label=AddressModel.Label(input.label.value) if input.label else None,
        )
        return Address.from_model(saved)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def address_delete(self, info: Info, id: uuid.UUID) -> bool:  # noqa: A002
        user = await current_user(info)
        await enforce_per_uid(ADDRESS_WRITE_PER_USER, str(user.pk))
        await sync_to_async(address_delete)(user, id)
        return True

    # Guests may register too, so pushes work from the first launch; the device stays with
    # the same user row when the guest signs up.
    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def device_register(
        self,
        info: Info,
        push_token: str,
        platform: DevicePlatform,
        app_version: str | None = None,
    ) -> bool:
        user = await current_user(info)
        await enforce_per_uid(DEVICE_WRITE_PER_USER, str(user.pk))
        await sync_to_async(device_register)(
            user,
            push_token=push_token,
            platform=Device.Platform(platform.value),
            app_version=app_version or "",
        )
        return True

    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def device_unregister(self, info: Info, push_token: str) -> bool:
        user = await current_user(info)
        await enforce_per_uid(DEVICE_WRITE_PER_USER, str(user.pk))
        await sync_to_async(device_unregister)(user, push_token)
        return True
