"""Staff who look after customer accounts must not be able to make themselves, or anyone, a
superuser, nor take over an account that can open the admin."""

from typing import Any

import pytest
from django.contrib.auth.models import Group, Permission
from django.test import Client

from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

USERS = "/admin/users/user/"


@pytest.fixture(autouse=True)
def plain_static_files(settings: Any) -> None:
    settings.STORAGES = {
        **settings.STORAGES,
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }


@pytest.fixture
def support(client: Client) -> User:
    """A staff member who may do everything with users, and is not a superuser."""
    staff = UserFactory.create(is_staff=True, is_guest=False)
    staff.user_permissions.set(Permission.objects.filter(content_type__app_label="users"))
    client.force_login(staff)
    return staff


def change(client: Client, account: User, **more: Any) -> int:
    body = {
        "username": account.username,
        "date_joined_0": "2026-01-01",
        "date_joined_1": "00:00:00",
        "is_active": "on",
        **more,
    }
    return client.post(f"{USERS}{account.pk}/change/", body).status_code


def test_access_cannot_be_given_by_someone_who_is_not_a_superuser(
    client: Client, support: User
) -> None:
    customer = UserFactory.create(is_guest=False, first_name="Old")
    group = Group.objects.create(name="everything")
    permission = Permission.objects.get(codename="change_user")

    change(
        client,
        customer,
        first_name="New",
        is_staff="on",
        is_superuser="on",
        groups=[str(group.pk)],
        user_permissions=[str(permission.pk)],
    )

    customer.refresh_from_db()
    assert customer.first_name == "New"  # the rest of the account can still be looked after
    assert not customer.is_staff
    assert not customer.is_superuser
    assert not customer.groups.exists()
    assert not customer.user_permissions.exists()


@pytest.mark.parametrize("powers", [{"is_superuser": True, "is_staff": True}, {"is_staff": True}])
def test_an_account_with_access_cannot_be_taken_over(
    client: Client, support: User, powers: dict[str, bool]
) -> None:
    boss = UserFactory.create(is_guest=False, **powers)
    password = boss.password

    new = {"password1": "another-password-9", "password2": "another-password-9"}
    assert (
        client.post(f"{USERS}{boss.pk}/password/", {**new, "usable_password": "true"}).status_code
        == 403
    )
    assert change(client, boss, first_name="Mine") == 403
    assert client.post(f"{USERS}{boss.pk}/delete/", {"post": "yes"}).status_code == 403
    client.post(
        USERS, {"action": "delete_selected", "_selected_action": [str(boss.pk)], "post": "yes"}
    )

    boss.refresh_from_db()
    assert boss.password == password


def test_own_access_cannot_be_raised(client: Client, support: User) -> None:
    assert change(client, support, is_staff="on", is_superuser="on") == 403

    support.refresh_from_db()
    assert not support.is_superuser


def test_a_superuser_still_does_all_of_it(client: Client) -> None:
    boss = UserFactory.create(is_staff=True, is_superuser=True, is_guest=False)
    client.force_login(boss)
    staff = UserFactory.create(is_guest=False)

    assert change(client, staff, is_staff="on", is_superuser="on") == 302

    staff.refresh_from_db()
    assert staff.is_staff and staff.is_superuser
