import factory
from factory.django import DjangoModelFactory

from shazlo.users.models import Address, Device, User


class UserFactory(DjangoModelFactory[User]):
    class Meta:
        model = User
        skip_postgeneration_save = True

    username = factory.Sequence(lambda n: f"user{n}")
    email = factory.LazyAttribute(lambda o: f"{o.username}@example.test")

    @factory.post_generation
    def password(self, create: bool, extracted: str | None, **kwargs: object) -> None:
        self.set_password(extracted or "test-password-123")  # type: ignore[attr-defined]
        if create:
            self.save()  # type: ignore[attr-defined]


class AddressFactory(DjangoModelFactory[Address]):
    class Meta:
        model = Address

    user = factory.SubFactory(UserFactory)
    recipient_name = "Asha Shah"
    phone = "+919876543210"
    line1 = "12 Ashram Road"
    city = "Ahmedabad"
    state = "Gujarat"
    pincode = "380009"
    is_default = False


class DeviceFactory(DjangoModelFactory[Device]):
    class Meta:
        model = Device

    user = factory.SubFactory(UserFactory)
    platform = Device.Platform.ANDROID
    push_token = factory.Sequence(lambda n: f"push-token-{n}")
