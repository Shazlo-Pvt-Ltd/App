"""Review photos: upload links, attaching them, who sees them, and the sweep that deletes the ones
no review needs (B23 checkpoint 2). R2 is an in-memory fake (the photo_store fixture); `put`
plays the app's upload."""

import uuid
from datetime import timedelta
from typing import Any

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import VendorCatalogItemFactory
from shazlo.core.exceptions import ApplicationError
from shazlo.integrations.tests.fake_r2 import FakePhotoStore
from shazlo.reviews.models import Review, ReviewPhoto
from shazlo.reviews.photos import (
    MAX_PHOTO_BYTES,
    REJECTED_KEPT_FOR,
    UNUSED_KEPT_FOR,
    photo_upload_start,
    review_photos_sweep,
)
from shazlo.reviews.selectors import my_review, photo_keys, product_reviews
from shazlo.reviews.services import review_decide, review_submit
from shazlo.users.models import User
from shazlo.users.services import user_anonymise
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


@pytest.fixture
def product() -> CatalogItem:
    return VendorCatalogItemFactory.create()


@pytest.fixture
def author() -> User:
    return UserFactory.create(is_guest=False, first_name="Asha")


@pytest.fixture
def admin_user() -> User:
    return UserFactory.create(is_staff=True, is_guest=False)


def uploaded(
    store: FakePhotoStore, user: User, content_type: str = "image/jpeg", size: int = 900
) -> str:
    key, _ = photo_upload_start(user, content_type=content_type, size_bytes=size)
    store.put(key, size, content_type)
    return key


def submit(
    author: User,
    product: CatalogItem,
    keys: list[str] | None,
    item: uuid.UUID | None = None,
    **kw: Any,
) -> Review:
    return review_submit(
        author,
        order_item_id=item or uuid.uuid4(),
        product_id=product.pk,
        rating=kw.pop("rating", 4),
        body=kw.pop("body", "Good"),
        photo_keys=keys,
    )


def code(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


# --- upload links ------------------------------------------------------------------------------


def test_an_upload_link_is_for_one_key_of_this_persons_fixed_type_and_size(
    photo_store: FakePhotoStore, author: User
) -> None:
    key, upload = photo_upload_start(author, content_type="image/webp", size_bytes=2048)
    assert key.startswith("reviews/") and key.endswith(".webp")
    assert upload.headers == {
        "Content-Type": "image/webp",
        "Content-Length": "2048",
        "If-None-Match": "*",
    }
    assert upload.url.endswith("?expires=600")  # ten minutes to upload
    photo = ReviewPhoto.objects.get(key=key)
    assert (photo.uploader, photo.size_bytes, photo.review) == (author, 2048, None)
    assert str(author.pk) not in key  # the key says nothing about who uploaded it


@pytest.mark.parametrize(
    ("content_type", "size", "field"),
    [
        ("image/gif", 900, "contentType"),
        ("application/pdf", 900, "contentType"),
        ("image/jpeg", 0, "sizeBytes"),
        ("image/jpeg", MAX_PHOTO_BYTES + 1, "sizeBytes"),
    ],
)
def test_a_photo_of_another_type_or_too_large_is_refused(
    photo_store: FakePhotoStore, author: User, content_type: str, size: int, field: str
) -> None:
    with pytest.raises(ApplicationError) as refused:
        photo_upload_start(author, content_type=content_type, size_bytes=size)
    assert field in refused.value.extra["fields"]
    assert not ReviewPhoto.objects.exists()


def test_with_r2_switched_off_no_upload_link_is_given(author: User) -> None:
    with pytest.raises(ApplicationError) as refused:
        photo_upload_start(author, content_type="image/jpeg", size_bytes=900)
    assert code(refused) == "photo_upload_unavailable"


# --- attaching ---------------------------------------------------------------------------------


def test_uploaded_photos_are_attached_in_the_order_sent(
    photo_store: FakePhotoStore, author: User, product: CatalogItem
) -> None:
    first, second = uploaded(photo_store, author), uploaded(photo_store, author)
    review = submit(author, product, [second, first])
    assert photo_keys(my_review(author, review.order_item_id)) == [second, first]  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "problem", ["never uploaded", "another person's", "wrong size", "wrong type"]
)
def test_a_photo_that_is_not_there_as_signed_or_not_yours_is_refused(
    photo_store: FakePhotoStore, author: User, product: CatalogItem, problem: str
) -> None:
    owner = UserFactory.create() if problem == "another person's" else author
    key, _ = photo_upload_start(owner, content_type="image/jpeg", size_bytes=900)
    if problem != "never uploaded":
        size = 901 if problem == "wrong size" else 900
        photo_store.put(key, size, "image/png" if problem == "wrong type" else "image/jpeg")
    with pytest.raises(ApplicationError) as refused:
        submit(author, product, [key])
    assert code(refused) == "photo_not_found"
    assert not Review.objects.exists()


def test_more_than_five_photos_or_one_twice_is_refused(
    photo_store: FakePhotoStore, author: User, product: CatalogItem
) -> None:
    keys = [uploaded(photo_store, author) for _ in range(6)]
    for sent in (keys, [keys[0], keys[0]]):
        with pytest.raises(ApplicationError) as refused:
            submit(author, product, sent)
        assert "photoKeys" in refused.value.extra["fields"]


def test_a_photo_already_in_another_review_cannot_be_reused(
    photo_store: FakePhotoStore, author: User, product: CatalogItem
) -> None:
    key = uploaded(photo_store, author)
    submit(author, product, [key])
    with pytest.raises(ApplicationError) as refused:
        submit(author, product, [key])
    assert code(refused) == "photo_not_found"


def test_leaving_the_photos_out_keeps_them_and_an_empty_list_removes_them(
    photo_store: FakePhotoStore, author: User, product: CatalogItem
) -> None:
    key = uploaded(photo_store, author)
    review = submit(author, product, [key])
    submit(author, product, None, review.order_item_id, body="Changed")
    assert photo_keys(my_review(author, review.order_item_id)) == [key]  # type: ignore[arg-type]
    submit(author, product, [], review.order_item_id, body="Changed")
    assert photo_keys(my_review(author, review.order_item_id)) == []  # type: ignore[arg-type]
    assert ReviewPhoto.objects.get(key=key).review is None  # the sweep deletes it later


def test_changing_the_photos_is_an_edit_and_the_same_photos_again_is_not(
    photo_store: FakePhotoStore, author: User, product: CatalogItem, admin_user: User
) -> None:
    first, second = uploaded(photo_store, author), uploaded(photo_store, author)
    review = submit(author, product, [first, second])
    review_decide(review.pk, approve=True, by=admin_user)
    same = submit(author, product, [first, second], review.order_item_id)
    assert same.status == Review.Status.APPROVED
    reordered = submit(author, product, [second, first], review.order_item_id)
    assert reordered.status == Review.Status.PENDING


def test_while_r2_does_not_answer_photos_cannot_be_checked_and_nothing_changes(
    photo_store: FakePhotoStore, author: User, product: CatalogItem
) -> None:
    key = uploaded(photo_store, author)
    photo_store.down = True
    with pytest.raises(ApplicationError) as refused:
        submit(author, product, [key])
    assert code(refused) == "photo_upload_unavailable"
    assert not Review.objects.exists()


def test_a_review_without_photos_works_with_r2_switched_off(
    author: User, product: CatalogItem
) -> None:
    assert submit(author, product, None).status == Review.Status.PENDING
    assert submit(author, product, []).status == Review.Status.PENDING


# --- who sees them -------------------------------------------------------------------------------


def test_approved_reviews_show_signed_links_valid_for_an_hour(
    photo_store: FakePhotoStore, author: User, product: CatalogItem, admin_user: User
) -> None:
    key = uploaded(photo_store, author)
    review = submit(author, product, [key])
    review_decide(review.pk, approve=True, by=admin_user)
    (shown,) = product_reviews(product.pk)
    assert shown.photo_keys == [key]


def test_the_photos_of_a_page_of_reviews_cost_one_query(
    photo_store: FakePhotoStore,
    product: CatalogItem,
    admin_user: User,
    django_assert_num_queries: Any,
) -> None:
    for _ in range(3):
        author = UserFactory.create(is_guest=False)
        review = submit(
            author, product, [uploaded(photo_store, author), uploaded(photo_store, author)]
        )
        review_decide(review.pk, approve=True, by=admin_user)
    with django_assert_num_queries(2):  # the reviews with their authors, then all their photos
        page = product_reviews(product.pk)
    assert [len(shown.photo_keys) for shown in page] == [2, 2, 2]


# --- the sweep -----------------------------------------------------------------------------------


def aged(key: str, by: timedelta) -> None:
    ReviewPhoto.objects.filter(key=key).update(created_at=timezone.now() - by)


def test_an_upload_no_review_holds_is_deleted_after_a_day(
    photo_store: FakePhotoStore, author: User
) -> None:
    old, new = uploaded(photo_store, author), uploaded(photo_store, author)
    aged(old, UNUSED_KEPT_FOR + timedelta(minutes=1))
    assert review_photos_sweep() == 1
    assert photo_store.deleted == [old]
    assert list(ReviewPhoto.objects.values_list("key", flat=True)) == [new]
    assert new in photo_store.files


def test_a_photo_removed_in_an_edit_is_deleted_like_an_unused_upload(
    photo_store: FakePhotoStore, author: User, product: CatalogItem
) -> None:
    key = uploaded(photo_store, author)
    review = submit(author, product, [key])
    submit(author, product, [], review.order_item_id, body="No photos")
    aged(key, UNUSED_KEPT_FOR + timedelta(minutes=1))
    review_photos_sweep()
    assert photo_store.deleted == [key]


def test_the_photos_of_a_rejected_review_are_deleted_30_days_after_the_decision(
    photo_store: FakePhotoStore, author: User, product: CatalogItem, admin_user: User
) -> None:
    key = uploaded(photo_store, author)
    review = submit(author, product, [key])
    review_decide(review.pk, approve=False, by=admin_user)
    Review.objects.filter(pk=review.pk).update(
        decided_at=timezone.now() - REJECTED_KEPT_FOR + timedelta(hours=1)
    )
    assert review_photos_sweep() == 0
    Review.objects.filter(pk=review.pk).update(
        decided_at=timezone.now() - REJECTED_KEPT_FOR - timedelta(hours=1)
    )
    assert review_photos_sweep() == 1
    review.refresh_from_db()
    assert review.body == "Good"  # the review itself stays


def test_an_approved_review_keeps_its_photos(
    photo_store: FakePhotoStore, author: User, product: CatalogItem, admin_user: User
) -> None:
    key = uploaded(photo_store, author)
    review = submit(author, product, [key])
    review_decide(review.pk, approve=True, by=admin_user)
    aged(key, timedelta(days=400))
    Review.objects.filter(pk=review.pk).update(decided_at=timezone.now() - timedelta(days=400))
    assert review_photos_sweep() == 0
    assert key in photo_store.files


def test_every_photo_of_an_author_who_deleted_their_account_is_deleted(
    photo_store: FakePhotoStore, author: User, product: CatalogItem, admin_user: User
) -> None:
    key = uploaded(photo_store, author)
    review = submit(author, product, [key])
    review_decide(review.pk, approve=True, by=admin_user)
    user_anonymise(author)
    assert review_photos_sweep() == 1
    assert photo_store.deleted == [key]
    review.refresh_from_db()
    assert (review.status, review.rating) == (Review.Status.APPROVED, 4)  # text and stars stay


def test_a_delete_r2_refuses_is_tried_again_by_the_next_run(
    photo_store: FakePhotoStore, author: User
) -> None:
    key = uploaded(photo_store, author)
    aged(key, UNUSED_KEPT_FOR + timedelta(minutes=1))
    photo_store.down = True
    assert review_photos_sweep() == 0
    assert ReviewPhoto.objects.get(key=key).discarded_at is not None
    photo_store.down = False
    assert review_photos_sweep() == 1
    assert not ReviewPhoto.objects.exists()


def test_a_photo_marked_for_deletion_can_no_longer_be_attached(
    photo_store: FakePhotoStore, author: User, product: CatalogItem
) -> None:
    key = uploaded(photo_store, author)
    ReviewPhoto.objects.filter(key=key).update(discarded_at=timezone.now())
    with pytest.raises(ApplicationError) as refused:
        submit(author, product, [key])
    assert code(refused) == "photo_not_found"


def test_with_r2_switched_off_the_sweep_does_nothing(author: User) -> None:
    ReviewPhoto.objects.create(
        key="reviews/x.jpg", uploader=author, content_type="image/jpeg", size_bytes=1
    )
    assert review_photos_sweep() == 0
    assert ReviewPhoto.objects.exists()


# --- the database's own rules ------------------------------------------------------------------


def test_the_database_keeps_a_photo_in_one_place_of_one_review_or_none(
    photo_store: FakePhotoStore, author: User, product: CatalogItem
) -> None:
    first, second = uploaded(photo_store, author), uploaded(photo_store, author)
    review = submit(author, product, [first, second])
    for changes in (
        {"position": None},  # attached without a place
        {"position": 7},  # beyond five photos
        {"review": None},  # a place without a review
        {"discarded_at": timezone.now()},  # marked for deletion while still attached
    ):
        with pytest.raises(IntegrityError), transaction.atomic():
            ReviewPhoto.objects.filter(key=first).update(**changes)
    with pytest.raises(IntegrityError), transaction.atomic():
        ReviewPhoto.objects.filter(key=second).update(position=0)  # first's place
    assert review.photos.count() == 2
