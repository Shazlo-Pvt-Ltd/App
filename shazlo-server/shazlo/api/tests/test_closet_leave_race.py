"""The owner leaving a closet while someone opens one of its edit links, with real threads.

With only viewers left nobody can revoke a link, so leaving revokes them all. A join that
arrives as the owner leaves must either come first, and then that person takes over, or find the
link gone. Never an editor in a closet with no owner. (Here, not in closets/tests, because the
thread helper lives in orders and closets may not import it.)
"""

from collections.abc import Callable
from typing import Any

import pytest

from shazlo.closets.models import ClosetMember
from shazlo.closets.services import closet_create, closet_invite, closet_join, closet_leave
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.tests.parallel import in_parallel
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db(transaction=True)

ROUNDS = 10  # each round is one more chance for the two requests to interleave


def owner_leaves_as_a_newcomer_joins() -> None:
    owner, viewer, newcomer = UserFactory.create_batch(3)
    closet = closet_create(owner, "Wedding")
    closet_join(viewer, closet_invite(owner, closet.pk, ClosetMember.Role.VIEWER))
    edit_link = closet_invite(owner, closet.pk, ClosetMember.Role.EDITOR)
    jobs: list[Callable[[], Any]] = [
        lambda: closet_leave(owner, closet.pk),
        lambda: closet_join(newcomer, edit_link),
    ]

    left, joined = in_parallel(jobs)

    assert left is None, left
    roles = dict(ClosetMember.objects.filter(closet=closet).values_list("user_id", "role"))
    if isinstance(joined, ApplicationError):
        assert joined.extra["code"] == "not_found"
        assert roles == {viewer.pk: ClosetMember.Role.VIEWER}
    else:
        assert roles == {
            viewer.pk: ClosetMember.Role.VIEWER,
            newcomer.pk: ClosetMember.Role.OWNER,
        }, joined


def test_the_owner_leaving_while_an_edit_link_is_opened_never_leaves_an_ownerless_editor() -> None:
    for _ in range(ROUNDS):
        owner_leaves_as_a_newcomer_joins()
