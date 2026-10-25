import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from django.db import connection

from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import Address, User
from shazlo.users.selectors import address_list
from shazlo.users.services import (
    MAX_ADDRESSES_PER_USER,
    AddressData,
    address_delete,
    address_save,
)
from shazlo.users.tests.factories import AddressFactory, UserFactory

pytestmark = pytest.mark.django_db


def data(**overrides: Any) -> AddressData:
    fields: dict[str, Any] = {
        "recipient_name": "Asha Shah",
        "phone": "+919876543210",
        "line1": "12 Ashram Road",
        "city": "Ahmedabad",
        "state": "Gujarat",
        "pincode": "380009",
    }
    return AddressData(**{**fields, **overrides})


def refused(*args: Any, **kwargs: Any) -> ApplicationError:
    with pytest.raises(ApplicationError) as error:
        address_save(*args, **kwargs)
    return error.value


def defaults_of(user: User) -> list[Address]:
    return list(Address.objects.filter(user=user, is_default=True))


# --- creating -------------------------------------------------------------------------


def test_the_first_address_becomes_the_default_on_its_own() -> None:
    user = UserFactory.create()
    assert address_save(user, data()).is_default is True


def test_later_addresses_are_not_the_default_unless_asked() -> None:
    user = UserFactory.create()
    first = address_save(user, data())
    second = address_save(user, data(line1="Another street"))
    assert (first.is_default, second.is_default) == (True, False)


def test_asking_for_the_default_moves_it_and_keeps_only_one() -> None:
    user = UserFactory.create()
    first = address_save(user, data())
    second = address_save(user, data(line1="Another street"), is_default=True)
    first.refresh_from_db()
    assert (first.is_default, second.is_default) == (False, True)
    assert len(defaults_of(user)) == 1


def test_the_fields_are_trimmed_and_the_phone_cleaned() -> None:
    saved = address_save(
        UserFactory.create(),
        data(
            recipient_name="  Asha  ", phone="+91 98765-43210", pincode=" 380009 ", line2=" Flat 4 "
        ),
    )
    assert (saved.recipient_name, saved.phone, saved.pincode, saved.line2) == (
        "Asha",
        "+919876543210",
        "380009",
        "Flat 4",
    )


def test_a_user_can_have_up_to_the_limit_and_no_more() -> None:
    user = UserFactory.create()
    for number in range(MAX_ADDRESSES_PER_USER):
        address_save(user, data(line1=f"Street {number}"))
    assert refused(user, data()).extra["code"] == "address_limit_reached"
    assert Address.objects.filter(user=user).count() == MAX_ADDRESSES_PER_USER


def test_another_users_addresses_do_not_count_toward_the_limit_or_the_default() -> None:
    AddressFactory.create(is_default=True)
    mine = address_save(UserFactory.create(), data())
    assert mine.is_default is True


# --- validation -----------------------------------------------------------------------


def test_every_problem_is_reported_at_once_by_field() -> None:
    error = refused(
        UserFactory.create(),
        data(recipient_name=" ", line1="", city="", state="x" * 81, pincode="12345", phone="98765"),
    )
    assert error.extra["code"] == "validation_error"
    assert set(error.extra["fields"]) == {
        "recipient_name",
        "line1",
        "city",
        "state",
        "pincode",
        "phone",
    }


@pytest.mark.parametrize("pincode", ["012345", "1234567", "12345a", "", "380 009"])
def test_a_bad_pincode_is_refused(pincode: str) -> None:
    error = refused(UserFactory.create(), data(pincode=pincode))
    assert "pincode" in error.extra["fields"]


@pytest.mark.parametrize("phone", ["9876543210", "+0123456789", "+91abc", "", "+12"])
def test_a_bad_phone_is_refused(phone: str) -> None:
    assert "phone" in refused(UserFactory.create(), data(phone=phone)).extra["fields"]


def test_a_refused_address_saves_nothing() -> None:
    user = UserFactory.create()
    refused(user, data(pincode="bad"))
    assert Address.objects.filter(user=user).count() == 0


# --- editing --------------------------------------------------------------------------


def test_editing_changes_only_that_address() -> None:
    user = UserFactory.create()
    one = address_save(user, data())
    two = address_save(user, data(line1="Another street"))
    address_save(user, data(line1="Edited"), address_id=one.id)
    one.refresh_from_db()
    two.refresh_from_db()
    assert (one.line1, two.line1) == ("Edited", "Another street")


def test_editing_without_is_default_keeps_the_current_default() -> None:
    user = UserFactory.create()
    one = address_save(user, data())
    address_save(user, data(line1="Edited"), address_id=one.id)
    one.refresh_from_db()
    assert one.is_default is True


def test_editing_can_clear_the_default() -> None:
    user = UserFactory.create()
    one = address_save(user, data())
    address_save(user, data(), address_id=one.id, is_default=False)
    one.refresh_from_db()
    assert one.is_default is False


def test_editing_someone_elses_address_is_not_found_and_changes_nothing() -> None:
    theirs = AddressFactory.create(line1="Theirs")
    error = refused(UserFactory.create(), data(line1="Mine now"), address_id=theirs.id)
    theirs.refresh_from_db()
    assert error.extra["code"] == "not_found"
    assert theirs.line1 == "Theirs"


def test_editing_an_unknown_id_gives_the_same_answer() -> None:
    mine = refused(UserFactory.create(), data(), address_id=uuid.uuid4())
    theirs = refused(UserFactory.create(), data(), address_id=AddressFactory.create().id)
    assert (mine.message, mine.extra) == (theirs.message, theirs.extra)


# --- deleting -------------------------------------------------------------------------


def test_deleting_removes_only_that_address() -> None:
    user = UserFactory.create()
    one = address_save(user, data())
    two = address_save(user, data(line1="Another street"))
    address_delete(user, two.id)
    assert list(Address.objects.filter(user=user)) == [one]


def test_deleting_the_default_promotes_the_newest_remaining_address() -> None:
    user = UserFactory.create()
    default = address_save(user, data())
    older = address_save(user, data(line1="Older"))
    newer = address_save(user, data(line1="Newer"))
    address_delete(user, default.id)
    older.refresh_from_db()
    newer.refresh_from_db()
    assert (older.is_default, newer.is_default) == (False, True)


def test_deleting_the_last_address_leaves_no_default_and_no_error() -> None:
    user = UserFactory.create()
    only = address_save(user, data())
    address_delete(user, only.id)
    assert Address.objects.filter(user=user).count() == 0


def test_deleting_a_non_default_keeps_the_default() -> None:
    user = UserFactory.create()
    default = address_save(user, data())
    other = address_save(user, data(line1="Other"))
    address_delete(user, other.id)
    default.refresh_from_db()
    assert default.is_default is True


def test_deleting_someone_elses_address_is_not_found_and_deletes_nothing() -> None:
    theirs = AddressFactory.create()
    with pytest.raises(ApplicationError) as error:
        address_delete(UserFactory.create(), theirs.id)
    assert error.value.extra["code"] == "not_found"
    assert Address.objects.filter(pk=theirs.pk).exists()


def test_deleting_twice_is_not_found_the_second_time() -> None:
    user = UserFactory.create()
    only = address_save(user, data())
    address_delete(user, only.id)
    with pytest.raises(ApplicationError):
        address_delete(user, only.id)


# --- listing --------------------------------------------------------------------------


def test_the_list_has_the_default_first_then_newest_first_and_only_mine() -> None:
    user = UserFactory.create()
    default = address_save(user, data(line1="Default"))
    older = address_save(user, data(line1="Older"))
    newer = address_save(user, data(line1="Newer"))
    AddressFactory.create()  # someone else's
    assert address_list(user) == [default, newer, older]


# --- concurrency ----------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_simultaneous_first_addresses_still_leave_exactly_one_default() -> None:
    user = UserFactory.create()

    def add(number: int) -> None:
        try:
            address_save(user, data(line1=f"Street {number}"))
        finally:
            connection.close()

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(add, range(2)))
    assert Address.objects.filter(user=user).count() == 2
    assert len(defaults_of(user)) == 1
