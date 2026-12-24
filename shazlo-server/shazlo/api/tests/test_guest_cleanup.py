"""Old guests are deleted (docs/auth-firebase-design.md section 6): 60 days old, and nothing swiped
in the last 60 days either, so someone who still uses the app keeps the taste they have built."""

import time
import uuid
from datetime import datetime, timedelta
from typing import Any

import pytest
from django.conf import settings
from django.db import connection, transaction
from django.db.models import QuerySet
from django.utils import timezone

from conftest import GraphQL
from shazlo.api import guests
from shazlo.api.guests import guests_purge
from shazlo.api.tasks import purge_old_guests
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import make_serviceable, place_order
from shazlo.users.models import User
from shazlo.users.services import user_create_guest
from shazlo.users.tests.factories import DeviceFactory, UserFactory

pytestmark = pytest.mark.django_db

OLD = 61


def aged(user: User, days: float) -> User:
    User.objects.filter(pk=user.pk).update(created_at=timezone.now() - timedelta(days=days))
    return user


def guest(days: float = OLD) -> User:
    return aged(user_create_guest(external_auth_id=f"uid-{uuid.uuid4().hex}"), days)


def swipe(user: User, days_ago: float) -> SwipeEvent:
    event = SwipeEvent.objects.create(
        user=user, product=CatalogItemFactory.create(), action=SwipeEvent.Action.LIKE
    )
    when = timezone.now() - timedelta(days=days_ago)
    SwipeEvent.objects.filter(pk=event.pk).update(created_at=when)
    return event


def left() -> set[uuid.UUID]:
    return set(User.objects.values_list("pk", flat=True))


def test_an_old_unused_guest_goes_with_everything_of_theirs() -> None:
    gone = guest()
    swipe(gone, 61)
    UserTasteCluster.objects.create(user=gone, centroid=[0.0] * 512)
    DeviceFactory.create(user=gone)

    assert guests_purge() == 1

    assert left() == set()
    assert not SwipeEvent.objects.exists()
    assert not UserTasteCluster.objects.exists()


def test_the_age_is_60_days_and_the_boundary_is_exact() -> None:
    now = timezone.now()
    young, old = guest(), guest()
    User.objects.filter(pk=young.pk).update(created_at=now - timedelta(days=60))
    User.objects.filter(pk=old.pk).update(created_at=now - timedelta(days=60, seconds=1))
    assert guests_purge(now=now) == 1
    assert left() == {young.pk}


def test_a_guest_who_still_swipes_is_kept() -> None:
    active, lapsed = guest(400), guest(400)
    swipe(active, 399)
    swipe(active, 59)
    swipe(lapsed, 61)
    assert guests_purge() == 1
    assert left() == {active.pk}


def test_customers_staff_and_deleted_accounts_are_never_touched() -> None:
    customer = aged(UserFactory.create(is_guest=False), 1000)
    staff = aged(user_create_guest(), 1000)  # is_guest ticked by mistake in the admin
    User.objects.filter(pk=staff.pk).update(is_staff=True)
    deleted = guest(1000)
    User.objects.filter(pk=deleted.pk).update(deleted_at=timezone.now(), is_active=False)
    assert guests_purge() == 0
    assert left() == {customer.pk, staff.pk, deleted.pk}


def test_a_guest_with_an_order_is_kept_and_does_not_stop_the_others() -> None:
    """It cannot happen through the app (ordering needs an account), but one such row must not
    make every later run fail: orders may not lose their customer."""
    make_serviceable()
    order, _ = place_order()
    buyer = aged(order.customer, OLD)
    User.objects.filter(pk=buyer.pk).update(is_guest=True)
    guest()
    assert guests_purge() == 1
    assert left() == {buyer.pk}


def test_batches_are_bounded_and_a_run_works_through_them(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(guests, "BATCH", 2)
    for _ in range(5):
        guest()
    assert guests_purge() == 5
    assert guests_purge() == 0


def test_a_run_stops_at_its_time_limit_and_the_next_one_goes_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(guests, "BATCH", 1)
    monkeypatch.setattr(guests, "RUN_SECONDS", -1)
    for _ in range(3):
        guest()
    assert [guests_purge() for _ in range(4)] == [1, 1, 1, 0]


def test_finding_them_uses_the_index() -> None:
    """Among many old customers: with a few rows PostgreSQL may pick any index it likes."""
    User.objects.bulk_create(
        User(username=f"customer-{number}", is_guest=False) for number in range(2000)
    )
    User.objects.update(created_at=timezone.now() - timedelta(days=OLD))
    for _ in range(3):
        guest()
    with connection.cursor() as cursor:
        cursor.execute("ANALYZE users_user")
        plan = guests.old_guests(timezone.now()).values("pk").explain()
    assert "user_guest_created_idx" in plan


def test_it_is_on_the_schedule_daily_and_runs() -> None:
    (entry,) = [
        e for e in settings.CELERY_BEAT_SCHEDULE.values() if e["task"] == purge_old_guests.name
    ]
    assert entry["schedule"] == 86400.0
    guest()
    purge_old_guests.delay()
    assert left() == set()


def test_someone_who_comes_back_simply_starts_again(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    """Their phone still holds a valid Firebase sign-in. The app starts a session, as it does on
    every launch, and gets a new guest."""
    start = "mutation { startSession { id role } }"
    token = firebase.token(uid="returning-uid")
    first = graphql(start, token=token)["data"]["startSession"]
    # A read, so that who this token belongs to is in the identity cache.
    assert graphql("{ me { id } }", token=token)["data"]["me"]["id"] == first["id"]
    aged(User.objects.get(pk=first["id"]), OLD)
    purge_old_guests.delay()

    body = graphql("{ me { id } }", token=token)
    assert body["errors"][0]["extensions"]["code"] == "unauthenticated"
    assert body["errors"][0]["extensions"]["extra"]["reason"] == "no_account"
    second = graphql(start, token=token)["data"]["startSession"]
    assert second["role"] == first["role"] and second["id"] != first["id"]


def test_a_swipe_stored_while_the_rows_were_being_locked_counts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    back, gone = guest(), guest()
    real, calls = guests.old_guests, []

    def old_guests(now: datetime) -> QuerySet[User]:
        calls.append(now)
        if len(calls) == 2:  # the rows are locked by now; this one got in just before
            swipe(back, 0)
        return real(now)

    monkeypatch.setattr(guests, "old_guests", old_guests)
    assert guests_purge() == 1
    assert left() == {back.pk}
    assert gone.pk not in left()


@pytest.mark.django_db(transaction=True)
def test_someone_signing_up_at_that_moment_is_not_deleted() -> None:
    """The sign-up holds the guest's row; the job skips a locked row, and looks again at every
    row it has locked itself."""
    signing_up, other = guest(), guest()

    def sign_up() -> None:
        with transaction.atomic():
            user = User.objects.select_for_update().get(pk=signing_up.pk)
            time.sleep(0.5)
            user.is_guest = False
            user.save(update_fields=["is_guest"])

    def purge() -> int:
        time.sleep(0.2)
        return guests_purge()

    results = in_parallel([sign_up, purge])
    assert results == [None, 1], results
    assert left() == {signing_up.pk}
    assert other.pk not in left()


@pytest.mark.django_db(transaction=True)
def test_a_swipe_arriving_at_that_moment_never_ends_half_way() -> None:
    product = CatalogItemFactory.create()
    for _ in range(5):
        user = guest()

        def swipe_now(user: User = user) -> Any:
            return SwipeEvent.objects.create(user=user, product=product, action="like")

        swiped, purged = in_parallel([swipe_now, guests_purge])
        kept = User.objects.filter(pk=user.pk).exists()
        assert purged == (0 if kept else 1)
        assert SwipeEvent.objects.filter(user_id=user.pk).exists() == kept
        assert isinstance(swiped, SwipeEvent) == kept
