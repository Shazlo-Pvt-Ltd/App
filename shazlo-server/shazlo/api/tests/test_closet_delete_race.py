"""A closet deleted while someone opens one of its links, with real threads.

closetJoin finds the invite before it locks the closet, so the closet can be deleted in between:
by its owner (closetDelete) or by the last member leaving. The join must then answer not_found,
never crash. (Here, not in closets/tests, because the thread helper lives in orders and closets
may not import it.)
"""

from collections.abc import Callable
from typing import Any

import pytest

from shazlo.closets import services
from shazlo.closets.models import Closet, ClosetMember
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.tests.parallel import in_parallel
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db(transaction=True)

ROUNDS = 10  # each round is one more chance for the two requests to interleave


def owner_removes_the_closet_as_a_newcomer_joins(removal: str) -> None:
    owner, newcomer = UserFactory.create_batch(2)
    closet = services.closet_create(owner, "Wedding")
    link = services.closet_invite(owner, closet.pk, ClosetMember.Role.EDITOR)
    remove = getattr(services, removal)
    jobs: list[Callable[[], Any]] = [
        lambda: remove(owner, closet.pk),
        lambda: services.closet_join(newcomer, link),
    ]

    removed, joined = in_parallel(jobs)

    assert removed is None, removed
    if isinstance(joined, ApplicationError):
        assert joined.extra["code"] == "not_found"
    else:
        assert joined == closet.pk, repr(joined)  # joined first, then the closet went
    if removal == "closet_delete":
        assert not Closet.objects.filter(pk=closet.pk).exists()


@pytest.mark.parametrize("removal", ["closet_delete", "closet_leave"])
def test_a_link_opened_as_the_closet_goes_is_not_found_never_a_crash(removal: str) -> None:
    for _ in range(ROUNDS):
        owner_removes_the_closet_as_a_newcomer_joins(removal)
