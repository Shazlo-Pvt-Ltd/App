from datetime import timedelta

import pytest
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import Device
from shazlo.users.services import MAX_DEVICES_PER_USER, device_register, device_unregister
from shazlo.users.tests.factories import DeviceFactory, UserFactory

pytestmark = pytest.mark.django_db

ANDROID = Device.Platform.ANDROID
IOS = Device.Platform.IOS


def test_registering_saves_the_device_for_the_user() -> None:
    user = UserFactory.create()
    device = device_register(user, push_token="token-1", platform=ANDROID, app_version="1.2.3")
    assert (device.user_id, device.push_token, device.platform, device.app_version) == (
        user.id,
        "token-1",
        ANDROID,
        "1.2.3",
    )


def test_registering_the_same_token_again_updates_instead_of_duplicating() -> None:
    user = UserFactory.create()
    device_register(user, push_token="token-1", platform=ANDROID, app_version="1.0")
    device_register(user, push_token="token-1", platform=ANDROID, app_version="2.0")
    assert Device.objects.count() == 1
    assert Device.objects.get().app_version == "2.0"


def test_a_token_moves_to_the_new_user_when_the_phone_changes_hands() -> None:
    previous, current = UserFactory.create(), UserFactory.create()
    device_register(previous, push_token="shared-phone", platform=ANDROID)
    device_register(current, push_token="shared-phone", platform=ANDROID)
    assert Device.objects.get(push_token="shared-phone").user_id == current.id
    assert Device.objects.filter(user=previous).count() == 0


def test_the_token_is_trimmed_and_the_version_is_cut_to_fit() -> None:
    device = device_register(
        UserFactory.create(), push_token="  tok  ", platform=IOS, app_version="v" * 100
    )
    assert device.push_token == "tok"
    assert len(device.app_version) == 32


@pytest.mark.parametrize("token", ["", "   ", "x" * 513])
def test_an_empty_or_oversized_token_is_refused(token: str) -> None:
    with pytest.raises(ApplicationError) as error:
        device_register(UserFactory.create(), push_token=token, platform=ANDROID)
    assert error.value.extra["code"] == "validation_error"
    assert Device.objects.count() == 0


def test_a_user_keeps_only_their_most_recent_devices() -> None:
    user = UserFactory.create()
    for number in range(MAX_DEVICES_PER_USER):
        DeviceFactory.create(
            user=user,
            push_token=f"old-{number}",
            last_seen_at=timezone.now() - timedelta(days=number + 1),
        )
    device_register(user, push_token="newest", platform=ANDROID)
    tokens = set(Device.objects.filter(user=user).values_list("push_token", flat=True))
    assert len(tokens) == MAX_DEVICES_PER_USER
    assert "newest" in tokens
    assert f"old-{MAX_DEVICES_PER_USER - 1}" not in tokens  # the stalest one went


def test_trimming_never_touches_another_users_devices() -> None:
    other = DeviceFactory.create()
    user = UserFactory.create()
    for number in range(MAX_DEVICES_PER_USER + 3):
        device_register(user, push_token=f"t-{number}", platform=ANDROID)
    assert Device.objects.filter(pk=other.pk).exists()


def test_unregistering_removes_the_users_own_device() -> None:
    user = UserFactory.create()
    device_register(user, push_token="token-1", platform=ANDROID)
    device_unregister(user, "token-1")
    assert Device.objects.count() == 0


def test_unregistering_someone_elses_token_does_nothing() -> None:
    theirs = DeviceFactory.create(push_token="theirs")
    device_unregister(UserFactory.create(), "theirs")
    assert Device.objects.filter(pk=theirs.pk).exists()


def test_unregistering_an_unknown_token_is_fine() -> None:
    device_unregister(UserFactory.create(), "never-registered")
