"""Reviews over GraphQL: who may review, what is shown, the product's rating, limits, moderation in
the admin and two writes at once (B23, docs/b23-reviews-plan.md)."""

from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import ProductRating
from shazlo.orders.models import Order, OrderItem
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import delivered_order, make_serviceable, place_order
from shazlo.reviews.models import Review
from shazlo.reviews.services import review_decide, review_submit
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.usefixtures("firebase")

SUBMIT = (
    "mutation ($item: UUID!, $rating: Int!, $body: String!) "
    "{ reviewSubmit(orderItemId: $item, rating: $rating, body: $body) "
    "{ id orderItemId productId rating body status } }"
)
MINE = "query ($item: UUID!) { myReview(orderItemId: $item) { rating body status } }"
SHOWN = (
    "query ($product: UUID!, $cursor: String) "
    "{ productReviews(productId: $product, cursor: $cursor) "
    "{ rating body authorFirstName cursor } }"
)
RATING = "query ($product: UUID!) { product(id: $product) { rating { average count } } }"


@pytest.fixture(autouse=True)
def serviceable(db: None) -> None:
    make_serviceable()


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Asha")


def item_of(order: Order) -> OrderItem:
    return order.items.get()


def submit(
    graphql: GraphQL, token: str, item: OrderItem, rating: int = 4, body: str = "Lovely"
) -> dict[str, Any]:
    return graphql(SUBMIT, {"item": str(item.pk), "rating": rating, "body": body}, token=token)


def approved_reviews(product_id: Any, stars: list[int]) -> None:
    admin = UserFactory.create(is_staff=True)
    for rating in stars:
        order, _ = delivered_order()
        review = review_submit(
            order.customer,
            order_item_id=item_of(order).pk,
            product_id=product_id,
            rating=rating,
            body="",
        )
        review_decide(review.pk, approve=True, by=admin)


# --- who may review ----------------------------------------------------------------------------


@pytest.mark.django_db
def test_a_customer_reviews_an_item_they_received(graphql: GraphQL, asha: tuple[User, str]) -> None:
    order, _ = delivered_order(asha[0])
    item = item_of(order)
    review = submit(graphql, asha[1], item, 5, "Fits well")["data"]["reviewSubmit"]
    assert (review["rating"], review["body"], review["status"]) == (5, "Fits well", "PENDING")
    assert review["productId"] == str(item.product_id)
    mine = graphql(MINE, {"item": str(item.pk)}, token=asha[1])["data"]["myReview"]
    assert mine == {"rating": 5, "body": "Fits well", "status": "PENDING"}


@pytest.mark.django_db
def test_an_item_not_yet_delivered_cannot_be_reviewed(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    order, _ = place_order(asha[0])
    assert code_of(submit(graphql, asha[1], item_of(order))) == "review_not_allowed"
    assert not Review.objects.exists()


@pytest.mark.parametrize("status", ["return_requested", "returned", "refunded"])
@pytest.mark.django_db
def test_an_item_returned_after_delivery_can_still_be_reviewed(
    graphql: GraphQL, asha: tuple[User, str], status: str
) -> None:
    """The person received and tried it (docs/b23-reviews-plan.md, decision 2)."""
    order, _ = delivered_order(asha[0])
    Order.objects.filter(pk=order.pk).update(status=status)
    assert submit(graphql, asha[1], item_of(order))["data"]["reviewSubmit"]["status"] == "PENDING"


@pytest.mark.django_db
def test_someone_elses_item_looks_missing(
    graphql: GraphQL, asha: tuple[User, str], firebase: FirebaseKit
) -> None:
    order, _ = delivered_order()
    assert code_of(submit(graphql, asha[1], item_of(order))) == "not_found"
    _, bela_token = make_customer(firebase, "Bela")
    mine = graphql(MINE, {"item": str(item_of(order).pk)}, token=bela_token)
    assert mine["data"]["myReview"] is None


@pytest.mark.django_db
def test_a_guest_must_sign_up_to_review(graphql: GraphQL, firebase: FirebaseKit) -> None:
    order, _ = delivered_order()
    _, token = make_guest(firebase)
    assert code_of(submit(graphql, token, item_of(order))) == "signup_required"


@pytest.mark.django_db
def test_a_review_that_breaks_a_rule_names_the_field(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    order, _ = delivered_order(asha[0])
    body = submit(graphql, asha[1], item_of(order), 9)
    assert code_of(body) == "validation_error"
    assert body["errors"][0]["extensions"]["extra"]["fields"] == {"rating": "Choose 1 to 5 stars"}


# --- what is shown -----------------------------------------------------------------------------


@pytest.mark.django_db
def test_reviews_are_shown_once_approved_and_guests_may_read_them(
    graphql: GraphQL, asha: tuple[User, str], firebase: FirebaseKit
) -> None:
    order, _ = delivered_order(asha[0])
    item = item_of(order)
    submit(graphql, asha[1], item, 5, "Fits well")
    _, guest = make_guest(firebase)
    variables = {"product": str(item.product_id)}
    assert graphql(SHOWN, variables, token=guest)["data"]["productReviews"] == []
    review_decide(Review.objects.get().pk, approve=True, by=UserFactory.create(is_staff=True))
    (shown,) = graphql(SHOWN, variables, token=guest)["data"]["productReviews"]
    assert (shown["rating"], shown["body"], shown["authorFirstName"]) == (5, "Fits well", "Asha")


@pytest.mark.django_db
def test_a_products_rating_appears_from_its_third_approved_review(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    order, _ = delivered_order(asha[0])
    product_id = item_of(order).product_id
    variables = {"product": str(product_id)}
    approved_reviews(product_id, [5, 4])
    assert graphql(RATING, variables, token=asha[1])["data"]["product"]["rating"] is None
    approved_reviews(product_id, [4])
    rating = graphql(RATING, variables, token=asha[1])["data"]["product"]["rating"]
    assert rating == {"average": 4.3, "count": 3}


@pytest.mark.django_db
def test_the_ratings_of_a_page_of_products_cost_one_query(
    graphql: GraphQL, asha: tuple[User, str], django_assert_max_num_queries: Any
) -> None:
    """Asked for one product or several, the ratings are read in a single query (a DataLoader)."""
    order, _ = delivered_order(asha[0])
    product_id = item_of(order).product_id
    approved_reviews(product_id, [5, 4, 3])
    query = (
        "query ($p: UUID!) { a: product(id: $p) { rating { count } } "
        "b: product(id: $p) { rating { count } } }"
    )
    with django_assert_max_num_queries(20) as counted:
        body = graphql(query, {"p": str(product_id)}, token=asha[1])
    assert body["data"]["a"]["rating"] == {"count": 3}
    rating_reads = [q for q in counted.captured_queries if "catalog_productrating" in q["sql"]]
    assert len(rating_reads) == 1


# --- limits ------------------------------------------------------------------------------------


@pytest.mark.django_db
@pytest.mark.usefixtures("rate_limits")
def test_writing_reviews_is_limited_per_person(graphql: GraphQL, asha: tuple[User, str]) -> None:
    order, _ = delivered_order(asha[0])
    item = item_of(order)
    for stars in [1, 2, 3, 4, 5, 1, 2, 3, 4, 5]:
        assert code_of(submit(graphql, asha[1], item, stars)) is None
    assert code_of(submit(graphql, asha[1], item, 3)) == "rate_limited"


@pytest.mark.django_db
@pytest.mark.usefixtures("rate_limits")
def test_reading_reviews_is_limited_per_address(graphql: GraphQL, asha: tuple[User, str]) -> None:
    order, _ = delivered_order(asha[0])
    variables = {"product": str(item_of(order).product_id)}
    for _ in range(120):
        assert code_of(graphql(SHOWN, variables, token=asha[1])) is None
    assert code_of(graphql(SHOWN, variables, token=asha[1])) == "rate_limited"


# --- the admin -----------------------------------------------------------------------------------


@pytest.fixture
def plain_static_files(settings: Any) -> None:
    """The admin pages link their CSS through the static files manifest, which only collectstatic
    builds (the image does; tests do not)."""
    settings.STORAGES = {
        **settings.STORAGES,
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }


@pytest.mark.django_db
def test_an_admin_approves_and_rejects_from_the_list(
    admin_client: Any, plain_static_files: None
) -> None:
    order, _ = delivered_order()
    item = item_of(order)
    review = review_submit(
        order.customer, order_item_id=item.pk, product_id=item.product_id, rating=4, body="Good"
    )
    listing = admin_client.get("/admin/reviews/review/?status__exact=pending")
    assert listing.status_code == 200 and "Good" in listing.content.decode()
    admin_client.post(
        "/admin/reviews/review/", {"action": "approve", "_selected_action": [str(review.pk)]}
    )
    assert ProductRating.objects.get(product_id=item.product_id).rating_count == 1
    admin_client.post(
        "/admin/reviews/review/", {"action": "reject", "_selected_action": [str(review.pk)]}
    )
    assert ProductRating.objects.get(product_id=item.product_id).rating_count == 0
    review.refresh_from_db()
    assert review.status == Review.Status.REJECTED


@pytest.mark.django_db
def test_reviews_cannot_be_added_edited_or_deleted_by_hand_in_the_admin(
    admin_client: Any, plain_static_files: None
) -> None:
    order, _ = delivered_order()
    item = item_of(order)
    review = review_submit(
        order.customer, order_item_id=item.pk, product_id=item.product_id, rating=4, body=""
    )
    assert admin_client.get("/admin/reviews/review/add/").status_code == 403
    assert admin_client.get(f"/admin/reviews/review/{review.pk}/delete/").status_code == 403
    assert (
        'name="_save"'
        not in admin_client.get(f"/admin/reviews/review/{review.pk}/change/").content.decode()
    )


# --- two writes at once --------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_submits_for_the_same_item_at_once_make_one_review() -> None:
    make_serviceable()
    order, _ = delivered_order()
    item = item_of(order)

    def send(rating: int) -> Any:
        return lambda: review_submit(
            order.customer,
            order_item_id=item.pk,
            product_id=item.product_id,
            rating=rating,
            body="",
        )

    results = in_parallel([send(4), send(5)])
    assert not [r for r in results if isinstance(r, Exception)]
    assert Review.objects.count() == 1


@pytest.mark.django_db(transaction=True)
def test_two_admins_approving_at_once_count_the_review_once() -> None:
    make_serviceable()
    order, _ = delivered_order()
    item = item_of(order)
    review = review_submit(
        order.customer, order_item_id=item.pk, product_id=item.product_id, rating=4, body=""
    )
    admins = [UserFactory.create(is_staff=True) for _ in range(2)]

    def approve_as(admin: User) -> Any:
        return lambda: review_decide(review.pk, approve=True, by=admin)

    in_parallel([approve_as(admin) for admin in admins])
    rating = ProductRating.objects.get(product_id=item.product_id)
    assert (rating.rating_sum, rating.rating_count) == (4, 1)
