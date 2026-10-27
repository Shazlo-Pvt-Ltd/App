"""GraphQL types for users. The queries and mutations that use them live in
auth/graphql.py and auth/account_graphql.py, because they need the permission classes and
shazlo.users may not import shazlo.auth."""

import uuid
from enum import Enum

import strawberry

from shazlo.users.models import Address as AddressModel
from shazlo.users.models import Device, User


@strawberry.enum
class Role(Enum):
    GUEST = "guest"
    CUSTOMER = "customer"


@strawberry.type
class Me:
    id: uuid.UUID
    role: Role
    email: str | None
    phone: str | None
    first_name: str

    @staticmethod
    def from_user(user: User) -> "Me":
        return Me(
            id=user.id,
            role=Role.GUEST if user.is_guest else Role.CUSTOMER,
            email=user.email or None,  # guests have an empty email
            phone=user.phone,
            first_name=user.first_name,
        )


@strawberry.enum
class DevicePlatform(Enum):
    ANDROID = Device.Platform.ANDROID.value
    IOS = Device.Platform.IOS.value
    WEB = Device.Platform.WEB.value


@strawberry.type
class Address:
    id: uuid.UUID
    recipient_name: str
    phone: str
    line1: str
    line2: str | None
    landmark: str | None
    city: str
    state: str
    pincode: str
    is_default: bool

    @staticmethod
    def from_model(address: AddressModel) -> "Address":
        return Address(
            id=address.id,
            recipient_name=address.recipient_name,
            phone=address.phone,
            line1=address.line1,
            line2=address.line2 or None,
            landmark=address.landmark or None,
            city=address.city,
            state=address.state,
            pincode=address.pincode,
            is_default=address.is_default,
        )


@strawberry.input
class AddressInput:
    recipient_name: str
    phone: str
    line1: str
    city: str
    state: str
    pincode: str
    id: uuid.UUID | None = None  # set to edit one of your own addresses
    line2: str | None = None
    landmark: str | None = None
    is_default: bool | None = None  # leave out to keep the current setting
