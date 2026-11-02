"""The demo catalog is only worth loading if the feed behaves sensibly on it."""

import uuid
from io import StringIO

import pytest
from django.core.management import call_command

from shazlo.catalog.management.commands.seed_demo_catalog import demo_id
from shazlo.catalog.models import CatalogItem
from shazlo.feed.models import SwipeEvent
from shazlo.feed.services import SwipeData, feed_get, swipe_record
from shazlo.users.services import user_create_guest

pytestmark = pytest.mark.django_db


def test_liking_a_kurta_brings_kurtas_first_on_the_demo_catalog() -> None:
    call_command("seed_demo_catalog", "--allow-non-debug", "--count", "60", stdout=StringIO())
    user = user_create_guest(external_auth_id=uuid.uuid4().hex)
    cold = feed_get(user)
    assert len(cold.items) == 10

    for key in ("single", "sized"):
        swipe_record(
            user,
            SwipeData(
                product_id=demo_id(key),
                action=SwipeEvent.Action.LIKE,
                client_event_id=uuid.uuid4(),
            ),
        )
    warm = feed_get(user)
    kurtas = [i for i in warm.items if i.category_slug == "kurtas"]
    assert len(kurtas) >= 6  # the 7 from the strongest category, if that many are left
    assert warm.items[0].category_slug == "kurtas"
    assert not {demo_id("single"), demo_id("sized")} & {i.pk for i in warm.items}
    assert CatalogItem.objects.filter(attributes__demo=True).count() == 60
