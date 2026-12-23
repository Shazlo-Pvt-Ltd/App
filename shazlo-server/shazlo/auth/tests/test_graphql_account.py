"""Addresses and devices through the real /graphql endpoint."""

import uuid
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit, new_uid
from shazlo.users.models import Address, Device, User
from shazlo.users.tests.factories import AddressFactory, UserFactory

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

ADDRESS_FIELDS = "id recipientName phone line1 line2 landmark city state pincode isDefault label"
ADDRESSES = "{ addresses { " + ADDRESS_FIELDS + " } }"
SAVE = "mutation ($input: AddressInput!) { addressSave(input: $input) { " + ADDRESS_FIELDS + " } }"
DELETE = "mutation ($id: UUID!) { addressDelete(id: $id) }"
REGISTER = (
    "mutation ($token: String!, $platform: DevicePlatform!, $version: String) "
    "{ deviceRegister(pushToken: $token, platform: $platform, appVersion: $version) }"
)
UNREGISTER = "mutation ($token: String!) { deviceUnregister(pushToken: $token) }"


@pytest.fixture
def customer(firebase: FirebaseKit) -> tuple[User, str]:
    uid = new_uid()
    user = UserFactory.create(external_auth_id=uid, is_guest=False, email="a@example.com")
    return user, firebase.phone_token(uid=uid)


def guest_token(firebase: FirebaseKit) -> tuple[User, str]:
    uid = new_uid()
    user = UserFactory.create(external_auth_id=uid, is_guest=True, email="")
    return user, firebase.token(uid=uid)


def address_input(**overrides: Any) -> dict[str, Any]:
    fields: dict[str, Any] = {
        "recipientName": "Asha Shah",
        "phone": "+919876543210",
        "line1": "12 Ashram Road",
        "city": "Ahmedabad",
        "state": "Gujarat",
        "pincode": "380009",
    }
    return {"input": {**fields, **overrides}}


def error_of(body: dict[str, Any]) -> dict[str, Any]:
    assert "errors" in body, body
    extensions: dict[str, Any] = body["errors"][0]["extensions"]
    return extensions


# --- who may call ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("query", "variables"),
    [
        (ADDRESSES, None),
        (SAVE, address_input()),
        (DELETE, {"id": str(uuid.uuid4())}),
    ],
)
def test_address_operations_need_a_signed_in_customer(
    graphql: GraphQL,
    firebase: FirebaseKit,
    query: str,
    variables: dict[str, Any] | None,
) -> None:
    assert error_of(graphql(query, variables))["extra"]["reason"] == "missing"
    _, token = guest_token(firebase)
    assert error_of(graphql(query, variables, token=token))["code"] == "signup_required"


def test_a_deleted_customer_cannot_use_a_still_valid_token(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    uid = new_uid()
    UserFactory.create(external_auth_id=uid, is_guest=False, is_active=False)
    body = graphql(ADDRESSES, token=firebase.phone_token(uid=uid))
    assert error_of(body)["extra"]["reason"] == "account_deleted"


# --- addresses ------------------------------------------------------------------------


def test_save_then_list_round_trip(graphql: GraphQL, customer: tuple[User, str]) -> None:
    _, token = customer
    saved = graphql(SAVE, address_input(line2="Flat 4", landmark="Near the park"), token=token)
    address = saved["data"]["addressSave"]
    assert address["isDefault"] is True  # the first one
    assert address["line2"] == "Flat 4"
    assert graphql(ADDRESSES, token=token)["data"]["addresses"] == [address]


def test_empty_optional_fields_come_back_as_null(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    address = graphql(SAVE, address_input(), token=token)["data"]["addressSave"]
    assert (address["line2"], address["landmark"]) == (None, None)


def test_editing_uses_the_id_in_the_input(graphql: GraphQL, customer: tuple[User, str]) -> None:
    _, token = customer
    created = graphql(SAVE, address_input(), token=token)["data"]["addressSave"]
    edited = graphql(SAVE, address_input(id=created["id"], line1="New line"), token=token)["data"][
        "addressSave"
    ]
    assert (edited["id"], edited["line1"]) == (created["id"], "New line")
    assert len(graphql(ADDRESSES, token=token)["data"]["addresses"]) == 1


def test_a_new_address_is_labelled_other_unless_one_is_chosen(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    plain = graphql(SAVE, address_input(), token=token)["data"]["addressSave"]
    home = graphql(SAVE, address_input(label="HOME"), token=token)["data"]["addressSave"]
    assert (plain["label"], home["label"]) == ("OTHER", "HOME")


def test_editing_changes_the_label_and_leaving_it_out_keeps_it(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    created = graphql(SAVE, address_input(label="HOME"), token=token)["data"]["addressSave"]
    work = graphql(SAVE, address_input(id=created["id"], label="WORK"), token=token)
    assert work["data"]["addressSave"]["label"] == "WORK"
    kept = graphql(SAVE, address_input(id=created["id"], line1="New line"), token=token)
    assert kept["data"]["addressSave"]["label"] == "WORK"
    assert Address.objects.get(id=created["id"]).label == Address.Label.WORK


def test_choosing_a_new_default_leaves_exactly_one(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    graphql(SAVE, address_input(), token=token)
    graphql(SAVE, address_input(line1="Second", isDefault=True), token=token)
    listed = graphql(ADDRESSES, token=token)["data"]["addresses"]
    assert [a["line1"] for a in listed if a["isDefault"]] == ["Second"]
    assert listed[0]["isDefault"] is True  # the default is listed first


def test_validation_errors_name_each_field(graphql: GraphQL, customer: tuple[User, str]) -> None:
    _, token = customer
    body = graphql(SAVE, address_input(pincode="123", phone="12345", city=" "), token=token)
    extensions = error_of(body)
    assert extensions["code"] == "validation_error"
    assert set(extensions["extra"]["fields"]) == {"pincode", "phone", "city"}


def test_delete_removes_the_address(graphql: GraphQL, customer: tuple[User, str]) -> None:
    _, token = customer
    created = graphql(SAVE, address_input(), token=token)["data"]["addressSave"]
    assert graphql(DELETE, {"id": created["id"]}, token=token)["data"]["addressDelete"] is True
    assert graphql(ADDRESSES, token=token)["data"]["addresses"] == []


def test_the_list_only_shows_my_addresses(graphql: GraphQL, customer: tuple[User, str]) -> None:
    user, token = customer
    AddressFactory.create(user=user, line1="Mine")
    AddressFactory.create(line1="Someone else's")
    listed = graphql(ADDRESSES, token=token)["data"]["addresses"]
    assert [a["line1"] for a in listed] == ["Mine"]


def test_someone_elses_address_is_not_found_to_edit_or_delete(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    theirs = AddressFactory.create(line1="Theirs")
    edit = graphql(SAVE, address_input(id=str(theirs.id), line1="Taken"), token=token)
    delete = graphql(DELETE, {"id": str(theirs.id)}, token=token)
    unknown = graphql(DELETE, {"id": str(uuid.uuid4())}, token=token)
    assert error_of(edit)["code"] == error_of(delete)["code"] == "not_found"
    assert delete["errors"][0]["message"] == unknown["errors"][0]["message"]
    theirs.refresh_from_db()
    assert theirs.line1 == "Theirs"


def test_the_owner_cannot_be_chosen_in_the_input(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    victim = UserFactory.create()
    body = graphql(SAVE, address_input(userId=str(victim.id)), token=token)
    assert "errors" in body  # the schema has no such field
    assert Address.objects.filter(user=victim).count() == 0


# --- devices --------------------------------------------------------------------------


def test_a_customer_registers_and_unregisters_a_device(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    user, token = customer
    variables = {"token": "fcm-token-1", "platform": "ANDROID", "version": "1.2.3"}
    assert graphql(REGISTER, variables, token=token)["data"]["deviceRegister"] is True
    device = Device.objects.get()
    assert (device.user_id, device.platform, device.app_version) == (user.id, "android", "1.2.3")
    assert graphql(UNREGISTER, {"token": "fcm-token-1"}, token=token)["data"] == {
        "deviceUnregister": True
    }
    assert Device.objects.count() == 0


def test_a_guest_may_register_a_device(graphql: GraphQL, firebase: FirebaseKit) -> None:
    guest, token = guest_token(firebase)
    body = graphql(REGISTER, {"token": "fcm-guest", "platform": "IOS"}, token=token)
    assert body["data"]["deviceRegister"] is True
    assert Device.objects.get().user_id == guest.id


def test_device_operations_need_a_token(graphql: GraphQL) -> None:
    body = graphql(REGISTER, {"token": "t", "platform": "ANDROID"})
    assert error_of(body)["extra"]["reason"] == "missing"
    assert error_of(graphql(UNREGISTER, {"token": "t"}))["extra"]["reason"] == "missing"


def test_an_unknown_platform_is_rejected_by_the_schema(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    body = graphql(REGISTER, {"token": "t", "platform": "WINDOWS_PHONE"}, token=token)
    assert "errors" in body
    assert Device.objects.count() == 0


def test_an_empty_push_token_is_a_validation_error(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    body = graphql(REGISTER, {"token": "  ", "platform": "ANDROID"}, token=token)
    assert error_of(body)["code"] == "validation_error"


def test_unregistering_someone_elses_device_does_nothing(
    graphql: GraphQL, customer: tuple[User, str]
) -> None:
    _, token = customer
    other = Device.objects.create(
        user=UserFactory.create(), platform="android", push_token="theirs"
    )
    graphql(UNREGISTER, {"token": "theirs"}, token=token)
    assert Device.objects.filter(pk=other.pk).exists()
