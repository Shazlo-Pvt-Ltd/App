"""Reviews: writing, editing, moderation, the product's rating and what is shown (B23).

Who may review an item needs orders, which this app's tests may not import; the api tests cover
that (shazlo/api/tests/test_review_api.py). Here the order item is just an id.
"""

import uuid
from typing import Any

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from shazlo.catalog.models import CatalogItem, ProductRating
from shazlo.catalog.tests.factories import VendorCatalogItemFactory
from shazlo.core.exceptions import ApplicationError
from shazlo.reviews.models import Review
from shazlo.reviews.selectors import MAX_PAGE, my_review, product_reviews
from shazlo.reviews.services import review_decide, review_submit
from shazlo.users.models import User
from shazlo.users.services import user_anonymise
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


@pytest.fixture
def product() -> CatalogItem:
    return VendorCatalogItemFactory.create()


@pytest.fixture
def admin_user() -> User:
    return UserFactory.create(is_staff=True, is_guest=False)


def write(product: CatalogItem, rating: int = 4, body: str = "Lovely fabric", **kw: Any) -> Review:
    author = kw.pop("author", None) or UserFactory.create(is_guest=False, first_name="Asha")
    item = kw.pop("order_item_id", None) or uuid.uuid4()
    return review_submit(
        author, order_item_id=item, product_id=product.pk, rating=rating, body=body
    )


def rating_of(product: CatalogItem) -> tuple[int, int]:
    row = ProductRating.objects.filter(product=product).first()
    return (row.rating_sum, row.rating_count) if row else (0, 0)


# --- writing ------------------------------------------------------------------------------------


def test_a_new_review_waits_for_approval_and_is_not_counted(product: CatalogItem) -> None:
    review = write(product)
    assert review.status == Review.Status.PENDING
    assert rating_of(product) == (0, 0)
    assert product_reviews(product.pk) == []


def test_the_text_is_optional_and_trimmed(product: CatalogItem) -> None:
    assert write(product, body="").body == ""
    assert write(product, body="  Nice  ").body == "Nice"


@pytest.mark.parametrize(
    ("rating", "body", "field"),
    [(0, "", "rating"), (6, "", "rating"), (4, "x" * 1001, "body"), (4, "a\x00b", "body")],
)
def test_a_review_that_breaks_a_rule_is_refused(
    product: CatalogItem, rating: int, body: str, field: str
) -> None:
    with pytest.raises(ApplicationError) as refused:
        write(product, rating=rating, body=body)
    assert refused.value.extra["code"] == "validation_error"
    assert field in refused.value.extra["fields"]
    assert not Review.objects.exists()


def test_writing_again_for_the_same_item_edits_the_one_review(product: CatalogItem) -> None:
    first = write(product)
    edited = write(
        product, rating=2, body="Shrank", author=first.author, order_item_id=first.order_item_id
    )
    assert edited.pk == first.pk
    assert (edited.rating, edited.body) == (2, "Shrank")
    assert Review.objects.count() == 1


def test_an_edit_of_an_approved_review_waits_again_and_leaves_the_rating(
    product: CatalogItem, admin_user: User
) -> None:
    review = write(product, rating=5)
    review_decide(review.pk, approve=True, by=admin_user)
    assert rating_of(product) == (5, 1)
    edited = write(product, rating=1, author=review.author, order_item_id=review.order_item_id)
    assert (edited.status, edited.approved_at, edited.decided_by) == (
        Review.Status.PENDING,
        None,
        None,
    )
    assert rating_of(product) == (0, 0)
    review_decide(review.pk, approve=True, by=admin_user)
    assert rating_of(product) == (1, 1)


def test_sending_the_same_review_again_changes_nothing(
    product: CatalogItem, admin_user: User
) -> None:
    review = write(product, rating=5, body="Great")
    review_decide(review.pk, approve=True, by=admin_user)
    again = write(
        product, rating=5, body=" Great ", author=review.author, order_item_id=review.order_item_id
    )
    assert again.status == Review.Status.APPROVED
    assert rating_of(product) == (5, 1)


def test_someone_elses_review_of_an_item_looks_missing(product: CatalogItem) -> None:
    review = write(product)
    with pytest.raises(ApplicationError) as refused:
        write(product, order_item_id=review.order_item_id)
    assert refused.value.extra["code"] == "not_found"
    review.refresh_from_db()
    assert review.body == "Lovely fabric"


# --- moderation and the rating -----------------------------------------------------------------


def test_approving_shows_and_counts_a_review_once(product: CatalogItem, admin_user: User) -> None:
    review = write(product, rating=4)
    decided = review_decide(review.pk, approve=True, by=admin_user)
    assert decided.status == Review.Status.APPROVED
    assert decided.approved_at is not None and decided.decided_by == admin_user
    review_decide(review.pk, approve=True, by=admin_user)
    assert rating_of(product) == (4, 1)


def test_rejecting_an_approved_review_takes_it_out_of_the_rating(
    product: CatalogItem, admin_user: User
) -> None:
    review = write(product, rating=3)
    review_decide(review.pk, approve=True, by=admin_user)
    rejected = review_decide(review.pk, approve=False, by=admin_user)
    assert (rejected.status, rejected.approved_at) == (Review.Status.REJECTED, None)
    assert rating_of(product) == (0, 0)
    assert product_reviews(product.pk) == []


def test_rejecting_a_pending_review_leaves_the_rating_alone(
    product: CatalogItem, admin_user: User
) -> None:
    kept = write(product, rating=5)
    review_decide(kept.pk, approve=True, by=admin_user)
    review_decide(write(product, rating=1).pk, approve=False, by=admin_user)
    assert rating_of(product) == (5, 1)


def test_the_rating_adds_up_every_approved_review(product: CatalogItem, admin_user: User) -> None:
    for stars in (5, 4, 4, 2):
        review_decide(write(product, rating=stars).pk, approve=True, by=admin_user)
    write(product, rating=1)  # pending: not counted
    assert rating_of(product) == (15, 4)


# --- what is shown -----------------------------------------------------------------------------


def test_only_approved_reviews_are_shown_most_recently_approved_first(
    product: CatalogItem, admin_user: User
) -> None:
    first, second = write(product, body="first"), write(product, body="second")
    write(product, body="waiting")
    review_decide(first.pk, approve=True, by=admin_user)
    review_decide(second.pk, approve=True, by=admin_user)
    assert [shown.body for shown in product_reviews(product.pk)] == ["second", "first"]


def test_the_author_is_shown_by_first_name_only_and_not_at_all_once_deleted(
    product: CatalogItem, admin_user: User
) -> None:
    review = write(product)
    review_decide(review.pk, approve=True, by=admin_user)
    (shown,) = product_reviews(product.pk)
    assert shown.author_first_name == "Asha"
    user_anonymise(review.author)
    (shown,) = product_reviews(product.pk)
    assert shown.author_first_name is None
    assert (shown.rating, shown.body) == (review.rating, review.body)  # the words stay
    assert rating_of(product) == (review.rating, 1)


def test_pages_follow_on_without_gaps_or_repeats(product: CatalogItem, admin_user: User) -> None:
    reviews = [write(product, body=str(n)) for n in range(5)]
    when = timezone.now()
    for review in reviews:
        review_decide(review.pk, approve=True, by=admin_user)
    # Two approved at the very same moment: the id decides their order.
    Review.objects.filter(pk__in=[reviews[1].pk, reviews[2].pk]).update(approved_at=when)
    seen: list[str] = []
    cursor = None
    while page := product_reviews(product.pk, cursor=cursor, limit=2):
        seen += [shown.body for shown in page]
        cursor = page[-1].cursor
    assert sorted(seen) == ["0", "1", "2", "3", "4"]
    assert seen == [shown.body for shown in product_reviews(product.pk, limit=MAX_PAGE)]


@pytest.mark.parametrize("limit", [0, MAX_PAGE + 1])
def test_a_page_size_out_of_range_is_refused(product: CatalogItem, limit: int) -> None:
    with pytest.raises(ApplicationError) as refused:
        product_reviews(product.pk, limit=limit)
    assert refused.value.extra["fields"] == {"limit": f"Use 1 to {MAX_PAGE}"}


@pytest.mark.parametrize("cursor", ["nonsense", "bGlrZXwx", "cmV2aWV3fHh8eQ=="])
def test_a_cursor_that_was_not_given_out_is_refused(product: CatalogItem, cursor: str) -> None:
    with pytest.raises(ApplicationError) as refused:
        product_reviews(product.pk, cursor=cursor)
    assert refused.value.extra["fields"] == {"cursor": "Not a valid cursor"}


def test_a_person_sees_their_own_review_in_any_status(product: CatalogItem) -> None:
    review = write(product)
    assert my_review(review.author, review.order_item_id) == review
    assert my_review(UserFactory.create(), review.order_item_id) is None


# --- the database's own rules ------------------------------------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        {"rating": 6},
        {"rating": 0},
        {"status": "approved"},  # without approved_at
        {"status": "hidden"},
        {"approved_at": timezone.now()},  # while pending
    ],
)
def test_the_database_refuses_a_review_that_breaks_its_rules(
    product: CatalogItem, changes: dict[str, Any]
) -> None:
    review = write(product)
    with pytest.raises(IntegrityError), transaction.atomic():
        Review.objects.filter(pk=review.pk).update(**changes)


def test_the_database_refuses_a_second_review_of_the_same_item(product: CatalogItem) -> None:
    review = write(product)
    with pytest.raises(IntegrityError), transaction.atomic():
        Review.objects.create(
            author=review.author,
            order_item_id=review.order_item_id,
            product_id=product.pk,
            rating=3,
        )


@pytest.mark.parametrize(("total", "count"), [(6, 1), (11, 2), (1, 0), (0, 1)])
def test_the_database_refuses_a_rating_sum_that_cannot_add_up(
    product: CatalogItem, total: int, count: int
) -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        ProductRating.objects.create(product=product, rating_sum=total, rating_count=count)
