"""swipe_record: history, counters, idempotency and how a swipe moves taste."""

import uuid
from typing import Any

import pytest
from django.conf import settings
from django.db import IntegrityError

from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory, ProductEmbeddingFactory, unit_vector
from shazlo.core.exceptions import ApplicationError
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.feed.selectors import taste_get
from shazlo.feed.services import SwipeData, SwipeResult, swipe_record, swipes_record
from shazlo.feed.tasks import forget_deleted_accounts
from shazlo.feed.taste import cosine
from shazlo.users.models import User
from shazlo.users.services import user_anonymise, user_create_guest

pytestmark = pytest.mark.django_db

LIKE, DISLIKE = SwipeEvent.Action.LIKE, SwipeEvent.Action.DISLIKE


def swipe(item: CatalogItem, action: SwipeEvent.Action = LIKE, **fields: Any) -> SwipeData:
    return SwipeData(
        product_id=item.pk,
        action=action,
        client_event_id=fields.pop("client_event_id", uuid.uuid4()),  # type: ignore[arg-type]
        **fields,  # type: ignore[arg-type]
    )


def with_embedding(position: int) -> CatalogItem:
    return ProductEmbeddingFactory.create(embedding=unit_vector(position)).product


@pytest.fixture
def user() -> User:
    return user_create_guest()


def test_a_swipe_is_recorded_with_where_it_was_shown(user: User) -> None:
    item = CatalogItemFactory.create()
    slate = uuid.uuid4()
    assert swipe_record(user, swipe(item, dwell_ms=1200, slate_id=slate, position=3)) == (
        SwipeResult.RECORDED
    )
    event = SwipeEvent.objects.get()
    assert (event.user_id, event.product_id, event.action) == (user.pk, item.pk, "like")
    assert (event.dwell_ms, event.slate_id, event.position) == (1200, slate, 3)


def test_counters_count_swipes_and_only_likes_count_as_likes(user: User) -> None:
    item = CatalogItemFactory.create()
    swipe_record(user, swipe(item, LIKE))
    swipe_record(user, swipe(item, DISLIKE))
    swipe_record(user, swipe(item, SwipeEvent.Action.SAVE))
    user.profile.refresh_from_db()
    assert (user.profile.total_swipes, user.profile.total_likes) == (3, 1)


def test_the_same_client_event_id_is_recorded_once(user: User) -> None:
    liked, other = with_embedding(0), with_embedding(1)
    event_id = uuid.uuid4()
    first = swipe_record(user, swipe(liked, client_event_id=event_id))
    again = swipe_record(user, swipe(other, DISLIKE, client_event_id=event_id))
    assert (first, again) == (SwipeResult.RECORDED, SwipeResult.DUPLICATE)
    assert SwipeEvent.objects.count() == 1
    user.profile.refresh_from_db()
    assert user.profile.total_swipes == 1
    taste = UserTasteCluster.objects.get()
    assert taste.updates_count == 1  # the repeat did not move taste again


def test_two_people_may_use_the_same_client_event_id() -> None:
    item = CatalogItemFactory.create()
    event_id = uuid.uuid4()
    for _ in range(2):
        result = swipe_record(user_create_guest(), swipe(item, client_event_id=event_id))
        assert result == SwipeResult.RECORDED
    assert SwipeEvent.objects.count() == 2


def test_a_hidden_or_unknown_product_is_ignored(user: User) -> None:
    hidden = CatalogItemFactory.create(status=CatalogItem.Status.HIDDEN)
    gone = SwipeData(uuid.uuid4(), LIKE, uuid.uuid4())
    assert swipe_record(user, swipe(hidden)) == SwipeResult.UNKNOWN_PRODUCT
    assert swipe_record(user, gone) == SwipeResult.UNKNOWN_PRODUCT
    assert SwipeEvent.objects.count() == 0
    user.profile.refresh_from_db()
    assert user.profile.total_swipes == 0


@pytest.mark.parametrize(
    ("field", "value"),
    [("dwell_ms", -1), ("dwell_ms", 3_600_001), ("position", -1), ("position", 1001)],
)
def test_silly_numbers_are_refused(user: User, field: str, value: int) -> None:
    item = CatalogItemFactory.create()
    with pytest.raises(ApplicationError) as error:
        extra: dict[str, Any] = {field: value}
        swipe_record(user, swipe(item, **extra))
    assert error.value.extra["code"] == "validation_error"
    assert SwipeEvent.objects.count() == 0


# --- taste ----------------------------------------------------------------------------


def test_a_first_like_gives_the_person_a_taste_pointing_at_that_product(user: User) -> None:
    liked = with_embedding(0)
    with_embedding(1)  # the catalog needs more than one item for "average" to mean anything
    swipe_record(user, swipe(liked))
    found = taste_get(user)
    assert found is not None
    taste, count = found
    assert count == 1
    # centred on the average of the two products, product 0 points to +x and -y
    assert taste[0] > 0 > taste[1]


def test_liking_something_moves_taste_towards_it_and_disliking_moves_away(user: User) -> None:
    a, b = with_embedding(0), with_embedding(1)
    with_embedding(2)  # with only two, the average makes them exact opposites
    swipe_record(user, swipe(a))
    before = taste_get(user)
    assert before is not None
    swipe_record(user, swipe(b))
    after_like_b = taste_get(user)
    assert after_like_b is not None
    assert after_like_b[0][1] > before[0][1]  # more of b's direction
    swipe_record(user, swipe(a, DISLIKE))
    after_dislike_a = taste_get(user)
    assert after_dislike_a is not None
    assert cosine(after_dislike_a[0], unit_vector(0)) < cosine(after_like_b[0], unit_vector(0))
    assert after_dislike_a[1] == 3


def test_a_first_dislike_does_not_invent_a_taste(user: User) -> None:
    a = with_embedding(0)
    with_embedding(1)
    swipe_record(user, swipe(a, DISLIKE))
    assert taste_get(user) is None
    assert SwipeEvent.objects.count() == 1


def test_a_product_without_an_embedding_is_recorded_but_teaches_nothing(user: User) -> None:
    with_embedding(0)
    plain = CatalogItemFactory.create()
    assert swipe_record(user, swipe(plain)) == SwipeResult.RECORDED
    assert taste_get(user) is None


def test_people_have_their_own_taste() -> None:
    a, b = with_embedding(0), with_embedding(1)
    first, second = user_create_guest(), user_create_guest()
    swipe_record(first, swipe(a))
    swipe_record(second, swipe(b))
    one, two = taste_get(first), taste_get(second)
    assert one is not None and two is not None
    assert one[0] != two[0]


# --- what counts as a duplicate --------------------------------------------------------


def test_a_failed_insert_that_is_not_this_swipe_again_is_an_error_not_a_duplicate(
    user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    """DUPLICATE tells the app Core already has this swipe, so it may forget it. A different
    database failure must surface as an error instead, or the swipe would be lost silently."""
    item = CatalogItemFactory.create()

    def refused(**fields: object) -> None:
        raise IntegrityError("some other constraint")

    monkeypatch.setattr(SwipeEvent.objects, "create", refused)
    with pytest.raises(IntegrityError):
        swipe_record(user, swipe(item))


def test_a_batch_says_what_happened_to_each_swipe_and_an_invalid_one_stops_nothing(
    user: User,
) -> None:
    item = CatalogItemFactory.create()
    first, bad, last = swipe(item), swipe(item, position=-1), swipe(item, DISLIKE)
    outcomes = swipes_record(user, [first, bad, last])
    assert [(o.client_event_id, o.result, o.field) for o in outcomes] == [
        (first.client_event_id, SwipeResult.RECORDED, None),
        (bad.client_event_id, SwipeResult.INVALID, "position"),
        (last.client_event_id, SwipeResult.RECORDED, None),
    ]
    assert SwipeEvent.objects.count() == 2


def test_a_deleted_accounts_swipes_and_taste_are_removed(user: User) -> None:
    other = user_create_guest()
    CatalogItemFactory.create()
    liked = with_embedding(0)
    swipe_record(user, swipe(liked))
    swipe_record(other, swipe(liked))
    user_anonymise(user)

    forget_deleted_accounts.delay()

    assert not SwipeEvent.objects.filter(user=user).exists()
    assert not UserTasteCluster.objects.filter(user=user).exists()
    assert SwipeEvent.objects.filter(user=other).count() == 1


def test_forgetting_deleted_accounts_is_on_the_beat_schedule() -> None:
    scheduled = {entry["task"] for entry in settings.CELERY_BEAT_SCHEDULE.values()}
    assert forget_deleted_accounts.name in scheduled
