"""orderPlace retried with the same key (regression test from the PR 67 audit)."""

import uuid

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from shazlo.api.checkout_graphql import OrderPlaceInput, _place
from shazlo.orders.order_graphql import PaymentMethodType
from shazlo.orders.services import cart_add
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.users.models import UserProfile
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db


def test_a_replayed_order_place_does_no_per_item_work() -> None:
    """A retry with the same key re-read every product, locked the profile and failed an INSERT
    for every item's swipe (88 queries for 10 lines). Recorded swipes are now found at once."""
    make_serviceable()
    counts: dict[int, int] = {}
    for lines in (1, 10):
        user, vendor = customer(), uuid.uuid4()
        UserProfile.objects.create(user=user)  # the order swipe needs it
        for _ in range(lines):
            _, variant_id = shop(vendor_id=vendor)
            cart_add(user, variant_id, 1)
        address = AddressFactory.create(user=user)
        data = OrderPlaceInput(address_id=address.pk, payment_method=PaymentMethodType.COD)
        _place(user, data, "same")
        with CaptureQueriesContext(connection) as ctx:
            _place(user, data, "same")
        counts[lines] = len(ctx.captured_queries)
    assert counts[10] - counts[1] <= 2, counts
