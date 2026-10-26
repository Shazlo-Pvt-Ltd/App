"""Which pincodes we deliver to: the loader, the lookup, the command and the public query."""

import csv
from pathlib import Path
from typing import Any

import pytest
from django.core.management import call_command
from django.db import IntegrityError, transaction

from conftest import GraphQL
from shazlo.core.exceptions import ApplicationError
from shazlo.users.management.commands.load_serviceable_pincodes import DEFAULT_FILE
from shazlo.users.models import ServiceablePincode
from shazlo.users.selectors import pincode_is_serviceable
from shazlo.users.services import serviceable_pincodes_load

pytestmark = pytest.mark.django_db

ASK = "query ($pincode: String!) { serviceability(pincode: $pincode) }"


def test_nothing_is_serviceable_until_the_list_is_loaded() -> None:
    assert pincode_is_serviceable("380015") is False


def test_a_loaded_pincode_is_serviceable_and_a_stranger_is_not() -> None:
    serviceable_pincodes_load([("380015", "Satellite")])
    assert pincode_is_serviceable("380015") is True
    assert pincode_is_serviceable("110001") is False


def test_a_closed_pincode_is_not_serviceable() -> None:
    serviceable_pincodes_load([("380015", "Satellite")])
    ServiceablePincode.objects.filter(pincode="380015").update(is_active=False)
    assert pincode_is_serviceable("380015") is False


@pytest.mark.parametrize("bad", ["", "38001", "3800150", "abcdef", "012345", "380 015", "38001a"])
def test_anything_that_is_not_a_pincode_is_simply_not_serviceable(bad: str) -> None:
    serviceable_pincodes_load([("380015", "Satellite")])
    assert pincode_is_serviceable(bad) is False


def test_garbage_is_answered_without_touching_the_database(django_assert_num_queries: Any) -> None:
    with django_assert_num_queries(0):
        assert pincode_is_serviceable("not a pincode" * 50) is False


def test_surrounding_spaces_are_ignored() -> None:
    serviceable_pincodes_load([("380015", "Satellite")])
    assert pincode_is_serviceable(" 380015 ") is True


def test_loading_twice_changes_nothing_the_second_time() -> None:
    assert serviceable_pincodes_load([("380015", "Satellite"), ("380001", "GPO")]) == (2, 0)
    assert serviceable_pincodes_load([("380015", "Satellite"), ("380001", "GPO")]) == (0, 0)
    assert ServiceablePincode.objects.count() == 2


def test_loading_reopens_a_closed_pincode_but_never_closes_or_deletes_one() -> None:
    serviceable_pincodes_load([("380015", "Satellite"), ("380001", "GPO")])
    ServiceablePincode.objects.filter(pincode="380015").update(is_active=False)
    assert serviceable_pincodes_load([("380015", "Satellite")]) == (0, 1)
    assert pincode_is_serviceable("380015") is True
    # 380001 was not in the second load: untouched.
    assert pincode_is_serviceable("380001") is True


def test_one_bad_pincode_stops_the_whole_load_before_anything_is_written() -> None:
    with pytest.raises(ApplicationError):
        serviceable_pincodes_load([("380015", "Satellite"), ("12", "bad")])
    assert ServiceablePincode.objects.count() == 0


def test_the_database_refuses_a_malformed_pincode_and_a_duplicate() -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        ServiceablePincode.objects.create(pincode="12345")
    ServiceablePincode.objects.create(pincode="380015")
    with pytest.raises(IntegrityError), transaction.atomic():
        ServiceablePincode.objects.create(pincode="380015")


def test_the_command_loads_the_launch_list_and_the_list_is_what_we_expect() -> None:
    call_command("load_serviceable_pincodes")
    with DEFAULT_FILE.open(encoding="utf-8", newline="") as handle:
        in_file = {row["pincode"] for row in csv.DictReader(handle)}
    assert len(in_file) == 81
    assert set(ServiceablePincode.objects.values_list("pincode", flat=True)) == in_file
    assert pincode_is_serviceable("380015") is True  # Satellite, in the city
    assert pincode_is_serviceable("382330") is True  # Naroda, a 382 code inside the city
    assert pincode_is_serviceable("382010") is False  # Gandhinagar, a different district


def test_the_command_reads_a_file_you_give_it(tmp_path: Path) -> None:
    custom = tmp_path / "extra.csv"
    custom.write_text("pincode,area\n560001,Bengaluru\n", encoding="utf-8")
    call_command("load_serviceable_pincodes", file=custom)
    assert pincode_is_serviceable("560001") is True


def test_serviceability_is_public_and_answers_yes_or_no(graphql: GraphQL) -> None:
    serviceable_pincodes_load([("380015", "Satellite")])
    assert graphql(ASK, {"pincode": "380015"})["data"]["serviceability"] is True
    assert graphql(ASK, {"pincode": "110001"})["data"]["serviceability"] is False
    assert graphql(ASK, {"pincode": "not a pincode"})["data"]["serviceability"] is False
