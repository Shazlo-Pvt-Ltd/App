"""GraphQL types for users. The queries and mutations that use them live in
auth/graphql.py and auth/account_graphql.py, because they need the permission classes and
shazlo.users may not import shazlo.auth."""

import uuid
from enum import Enum

import strawberry

from shazlo.users.models import Address as AddressModel
from shazlo.users.models import Device, Gender, User, UserProfile


@strawberry.enum
class Role(Enum):
    GUEST = "guest"
    CUSTOMER = "customer"


@strawberry.enum
class UserGender(Enum):
    WOMEN = Gender.WOMEN.value
    MEN = Gender.MEN.value
    OTHER = Gender.OTHER.value  # the app shows it as "Non-binary"
    UNSPECIFIED = Gender.UNSPECIFIED.value  # "Prefer not to say"


@strawberry.type
class Me:
    id: uuid.UUID
    role: Role
    email: str | None
    phone: str | None
    first_name: str
    # Sets which collection (Woman or Man) the app shows first.
    gender: UserGender

    @staticmethod
    def from_user(user: User) -> "Me":
        """Reads the profile, so call it where database access is allowed (sync code)."""
        profile = UserProfile.objects.filter(user=user).only("gender").first()
        return Me(
            id=user.id,
            role=Role.GUEST if user.is_guest else Role.CUSTOMER,
            email=user.email or None,  # guests have an empty email
            phone=user.phone,
            first_name=user.first_name,
            gender=UserGender(profile.gender if profile else Gender.UNSPECIFIED),
        )


@strawberry.enum
class DevicePlatform(Enum):
    ANDROID = Device.Platform.ANDROID.value
    IOS = Device.Platform.IOS.value
    WEB = Device.Platform.WEB.value


@strawberry.enum
class AddressLabel(Enum):
    HOME = AddressModel.Label.HOME.value
    WORK = AddressModel.Label.WORK.value
    OTHER = AddressModel.Label.OTHER.value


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
    label: AddressLabel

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
            label=AddressLabel(address.label),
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
    label: AddressLabel | None = None  # leave out to keep it (a new address is OTHER)
