"""feed_get: who sees what, never repeats, filters, and the 7 + 3 mix."""

import math
import random
import uuid
from collections import Counter

import pytest

from shazlo.catalog.models import EMBEDDING_DIMENSIONS, CatalogItem
from shazlo.catalog.selectors import ProductFilters
from shazlo.catalog.tests.factories import (
    CatalogItemFactory,
    ProductEmbeddingFactory,
    VendorCatalogItemFactory,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.feed.selectors import candidates_nearest
from shazlo.feed.services import SwipeData, feed_get, swipe_record
from shazlo.users.models import User
from shazlo.users.services import user_create_guest

pytestmark = pytest.mark.django_db

KURTAS = ("kurtas", "Kurtas")
SAREES = ("sarees", "Sarees")
SHIRTS = ("shirts", "Shirts")


def vector(axis: int, noise_axis: int) -> list[float]:
    """A unit vector mostly along `axis`, tilted a little towards `noise_axis`, so products of
    one category are alike but not identical."""
    values = [0.0] * EMBEDDING_DIMENSIONS
    values[axis], values[noise_axis] = 1.0, 0.1
    length = math.sqrt(sum(v * v for v in values))
    return [v / length for v in values]


def product(category: tuple[str, str], axis: int, noise_axis: int, **fields: object) -> CatalogItem:
    item = VendorCatalogItemFactory.create(
        in_stock=True,
        category_slug=category[0],
        category_name=category[1],
        **{"feed_eligible": True, **fields},
    )
    ProductEmbeddingFactory.create(product=item, embedding=vector(axis, noise_axis))
    return item


def shelf(category: tuple[str, str], axis: int, count: int) -> list[CatalogItem]:
    """`count` products of one category that all point the same way."""
    return [product(category, axis, 100 + axis + i) for i in range(count)]


def set_taste(user: User, axis: int) -> None:
    unit = [0.0] * EMBEDDING_DIMENSIONS
    unit[axis] = 1.0
    UserTasteCluster.objects.create(user=user, cluster_index=0, centroid=unit, updates_count=3)


def like(user: User, item: CatalogItem, action: str = "like") -> None:
    swipe_record(
        user,
        SwipeData(
            product_id=item.pk, action=SwipeEvent.Action(action), client_event_id=uuid.uuid4()
        ),
    )


def ids(slate_items: list[CatalogItem]) -> list[uuid.UUID]:
    return [item.pk for item in slate_items]


@pytest.fixture
def user() -> User:
    return user_create_guest()


@pytest.fixture
def catalog() -> dict[str, list[CatalogItem]]:
    return {
        "kurtas": shelf(KURTAS, 0, 12),
        "sarees": shelf(SAREES, 1, 6),
        "shirts": shelf(SHIRTS, 2, 6),
    }


# --- someone with no taste yet ------------------------------------------------------------


def test_a_new_person_gets_ten_products_from_several_categories(
    user: User, catalog: dict[str, list[CatalogItem]]
) -> None:
    slate = feed_get(user, rng=random.Random(1))  # noqa: S311
    assert len(slate.items) == 10
    assert len({item.category_slug for item in slate.items}) == 3
    assert slate.category is None
    assert slate.explanation
    assert isinstance(slate.slate_id, uuid.UUID)


def test_a_lopsided_catalog_still_shows_the_rare_categories(user: User) -> None:
    shelf(KURTAS, 0, 30)
    rare = [product(SAREES, 1, 200), product(SHIRTS, 2, 201)]
    slate = feed_get(user)
    assert len(slate.items) == 10
    assert {item.pk for item in rare} <= set(ids(slate.items))


def test_each_call_gets_its_own_slate_id(user: User, catalog: dict[str, list[CatalogItem]]) -> None:
    assert feed_get(user).slate_id != feed_get(user).slate_id


def test_a_small_catalog_gives_a_short_slate_without_repeats(user: User) -> None:
    shelf(KURTAS, 0, 3)
    slate = feed_get(user)
    assert len(slate.items) == 3
    assert len(set(ids(slate.items))) == 3


def test_an_empty_catalog_gives_an_empty_slate(user: User) -> None:
    slate = feed_get(user)
    assert slate.items == []
    assert slate.category is None


# --- never the same product twice ---------------------------------------------------------


def test_products_the_person_swiped_on_never_come_back(
    user: User, catalog: dict[str, list[CatalogItem]]
) -> None:
    seen = catalog["kurtas"][:4] + catalog["sarees"][:2]
    for item in seen:
        like(user, item, "dislike")
    for _ in range(5):
        shown = set(ids(feed_get(user).items))
        assert shown.isdisjoint(item.pk for item in seen)


def test_seen_products_stay_out_with_a_taste_too(
    user: User, catalog: dict[str, list[CatalogItem]]
) -> None:
    for item in catalog["kurtas"][:3]:
        like(user, item)
    shown = set(ids(feed_get(user).items))
    assert shown.isdisjoint(item.pk for item in catalog["kurtas"][:3])


def test_someone_elses_swipes_do_not_hide_products_from_you(
    user: User, catalog: dict[str, list[CatalogItem]]
) -> None:
    other = user_create_guest()
    for item in catalog["kurtas"]:
        like(other, item)
    assert any(i.category_slug == "kurtas" for i in feed_get(user).items)


def test_a_person_who_has_swiped_everything_is_told_so(user: User) -> None:
    for item in shelf(KURTAS, 0, 3):
        like(user, item)
    slate = feed_get(user)
    assert slate.items == []
    assert "seen everything" in slate.explanation


# --- what may be shown --------------------------------------------------------------------


def test_hidden_and_not_yet_embedded_products_are_never_shown(user: User) -> None:
    shown = product(KURTAS, 0, 100)
    hidden = product(KURTAS, 0, 101, status=CatalogItem.Status.HIDDEN, feed_eligible=False)
    no_embedding = CatalogItemFactory.create()
    slate_ids = set(ids(feed_get(user).items))
    assert slate_ids == {shown.pk}
    assert hidden.pk not in slate_ids and no_embedding.pk not in slate_ids


# --- with a taste: 7 from the strongest category, 3 from others ---------------------------


def test_a_taste_gives_seven_from_the_strongest_category_and_three_others(
    user: User, catalog: dict[str, list[CatalogItem]]
) -> None:
    set_taste(user, axis=0)
    slate = feed_get(user)
    counts = Counter(item.category_slug for item in slate.items)
    assert len(slate.items) == 10
    assert counts["kurtas"] == 7
    assert counts["sarees"] + counts["shirts"] == 3
    assert slate.items[0].category_slug == "kurtas"  # the main category leads
    assert slate.category == "Kurtas"
    assert "Kurtas" in slate.explanation


def test_the_others_still_appear_when_the_nearest_products_are_all_one_category(
    user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("shazlo.feed.services.POOL_SIZE", 8)  # a shortlist full of kurtas
    shelf(KURTAS, 0, 20)
    shelf(SAREES, 1, 6)
    set_taste(user, axis=0)
    counts = Counter(item.category_slug for item in feed_get(user).items)
    assert (counts["kurtas"], counts["sarees"]) == (7, 3)


def test_the_strongest_category_follows_the_taste(
    user: User, catalog: dict[str, list[CatalogItem]]
) -> None:
    set_taste(user, axis=1)
    slate = feed_get(user)
    assert slate.category == "Sarees"
    assert slate.items[0].category_slug == "sarees"


def test_the_shortlist_is_the_nearest_products_not_the_farthest(user: User) -> None:
    nearest = shelf(KURTAS, 0, 3)
    shelf(SAREES, 1, 5)
    taste = tuple(1.0 if i == 0 else 0.0 for i in range(EMBEDDING_DIMENSIONS))
    shortlist = candidates_nearest(user, ProductFilters(), taste, limit=3)
    assert {item.pk for item in shortlist} == {item.pk for item in nearest}


def test_the_best_match_inside_a_category_comes_first(user: User) -> None:
    near = product(KURTAS, 0, 100)
    far = VendorCatalogItemFactory.create(
        category_slug="kurtas", category_name="Kurtas", feed_eligible=True, in_stock=True
    )
    wide = [0.0] * EMBEDDING_DIMENSIONS
    wide[0], wide[1] = 0.6, 0.8  # leans well away from the taste
    ProductEmbeddingFactory.create(product=far, embedding=wide)
    product(SAREES, 1, 101)
    set_taste(user, axis=0)
    assert ids(feed_get(user).items)[:2] == [near.pk, far.pk]


def test_two_people_with_different_likes_get_different_slates(
    catalog: dict[str, list[CatalogItem]],
) -> None:
    kurta_fan, saree_fan = user_create_guest(), user_create_guest()
    like(kurta_fan, catalog["kurtas"][0])
    like(saree_fan, catalog["sarees"][0])
    first, second = feed_get(kurta_fan), feed_get(saree_fan)
    assert first.items[0].category_slug == "kurtas"
    assert second.items[0].category_slug == "sarees"
    assert ids(first.items) != ids(second.items)


def test_a_dislike_pushes_that_category_down(catalog: dict[str, list[CatalogItem]]) -> None:
    person = user_create_guest()
    like(person, catalog["kurtas"][0])
    like(person, catalog["sarees"][0], "dislike")
    like(person, catalog["shirts"][0], "dislike")
    slate = feed_get(person)
    assert slate.items[0].category_slug == "kurtas"
    assert Counter(i.category_slug for i in slate.items)["kurtas"] >= 7


# --- filters ------------------------------------------------------------------------------


def test_filters_narrow_the_slate(user: User) -> None:
    men = product(SHIRTS, 2, 100, gender=CatalogItem.Gender.MEN)
    product(KURTAS, 0, 101, gender=CatalogItem.Gender.WOMEN)
    set_taste(user, axis=0)  # the taste prefers kurtas, but the filter wins
    assert ids(feed_get(user, ProductFilters(gender="men")).items) == [men.pk]


def test_filters_apply_without_a_taste_too(user: User) -> None:
    cheap = product(KURTAS, 0, 100, min_price_paise=50000, max_price_paise=50000)
    product(KURTAS, 0, 101, min_price_paise=900000, max_price_paise=900000)
    slate = feed_get(user, ProductFilters(max_price_paise=60000))
    assert ids(slate.items) == [cheap.pk]


def test_a_vendor_filter_shows_only_that_vendors_products(user: User) -> None:
    mine = VendorCatalogItemFactory.create(feed_eligible=True, in_stock=True)
    ProductEmbeddingFactory.create(product=mine, embedding=vector(0, 100))
    product(KURTAS, 0, 101)
    slate = feed_get(user, ProductFilters(vendor_ids=[mine.vendor_id]))  # type: ignore[list-item]
    assert ids(slate.items) == [mine.pk]


@pytest.mark.parametrize(
    "filters",
    [
        ProductFilters(min_price_paise=500, max_price_paise=100),
        ProductFilters(min_price_paise=-1),
        ProductFilters(source="martian"),
    ],
)
def test_nonsense_filters_are_refused(user: User, filters: ProductFilters) -> None:
    with pytest.raises(ApplicationError) as error:
        feed_get(user, filters)
    assert error.value.extra["code"] == "validation_error"


def test_asking_for_a_feed_changes_nothing(
    user: User, catalog: dict[str, list[CatalogItem]]
) -> None:
    set_taste(user, axis=0)
    feed_get(user)
    assert SwipeEvent.objects.count() == 0
    assert UserTasteCluster.objects.get().updates_count == 3
