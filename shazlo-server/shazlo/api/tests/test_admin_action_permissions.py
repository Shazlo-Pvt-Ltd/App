"""Admin actions that change something need the permission to change it. Both pages are read only
(has_change_permission is False for everyone), and Django offers an action to whoever may open the
page unless the action says otherwise, so a colleague given only "can view" could publish reviews
and resend events."""

import uuid
from typing import Any

import pytest
from django.contrib.auth.models import Permission
from django.test import Client
from django.utils import timezone

from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.orders.models import OutboxEvent
from shazlo.orders.tests.factories import OutboxEventFactory
from shazlo.reviews.models import Review
from shazlo.reviews.services import review_submit
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def plain_static_files(settings: Any) -> None:
    settings.STORAGES = {
        **settings.STORAGES,
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }


def waiting_review() -> Review:
    return review_submit(
        UserFactory.create(is_guest=False),
        order_item_id=uuid.uuid4(),
        product_id=CatalogItemFactory.create().pk,
        rating=5,
        body="Lovely",
    )


def signed_in(client: Client, *permissions: str) -> Client:
    staff = User.objects.create_user("staff", "staff@example.test", "x", is_staff=True)
    staff.user_permissions.set(Permission.objects.filter(codename__in=permissions))
    assert staff.user_permissions.count() == len(permissions)
    client.force_login(staff)
    return client


def run(client: Client, path: str, action: str, pk: Any) -> str:
    body = {"action": action, "_selected_action": [str(pk)]}
    return client.post(path, body, follow=True).content.decode()


REVIEWS, OUTBOX = "/admin/reviews/review/", "/admin/orders/outboxevent/"


@pytest.mark.parametrize("action", ["approve", "reject"])
def test_moderating_needs_the_permission_to_change_reviews(client: Client, action: str) -> None:
    review = waiting_review()
    viewer = signed_in(client, "view_review")
    page = viewer.get(REVIEWS).content.decode()
    assert "Approve the selected" not in page and "Reject the selected" not in page

    run(viewer, REVIEWS, action, review.pk)  # sent by hand, past the missing menu

    review.refresh_from_db()
    assert review.status == Review.Status.PENDING


def test_a_moderator_who_is_not_a_superuser_can_moderate(client: Client) -> None:
    review = waiting_review()
    moderator = signed_in(client, "view_review", "change_review")
    assert "The selected reviews are approved" in run(moderator, REVIEWS, "approve", review.pk)
    review.refresh_from_db()
    assert review.status == Review.Status.APPROVED


def test_resending_events_needs_the_permission_to_change_them(client: Client) -> None:
    event = OutboxEventFactory.create(failed_at=timezone.now())
    viewer = signed_in(client, "view_outboxevent")
    assert "Send the selected failed events again" not in viewer.get(OUTBOX).content.decode()
    run(viewer, OUTBOX, "send_again", event.pk)
    assert OutboxEvent.objects.get().failed_at is not None


def test_staff_who_may_change_events_can_resend_them(client: Client) -> None:
    event = OutboxEventFactory.create(failed_at=timezone.now())
    operator = signed_in(client, "view_outboxevent", "change_outboxevent")
    assert "1 failed events will be sent again" in run(operator, OUTBOX, "send_again", event.pk)
    assert OutboxEvent.objects.get().failed_at is None
