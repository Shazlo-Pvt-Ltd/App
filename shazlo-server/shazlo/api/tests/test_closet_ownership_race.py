"""The ownership sweep against people changing the same closet at the same moment."""

from functools import partial

import pytest

from shazlo.closets.models import Closet, ClosetMember
from shazlo.closets.services import (
    closet_create,
    closet_invite,
    closet_join,
    closet_leave,
    closets_settle_ownership,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.tests.parallel import in_parallel
from shazlo.users.services import user_anonymise
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db(transaction=True)


def live_owners(closet: Closet) -> int:
    return ClosetMember.objects.filter(
        closet=closet, role=ClosetMember.Role.OWNER, user__deleted_at__isnull=True
    ).count()


def test_two_sweeps_at_once_make_one_owner() -> None:
    owner = UserFactory.create(is_guest=False)
    closet = closet_create(owner, "Wedding")
    for _ in range(3):
        closet_join(UserFactory.create(is_guest=False), closet_invite(owner, closet.pk))
    user_anonymise(owner)
    results = in_parallel([closets_settle_ownership] * 4)
    assert sum(results) == 1, results  # the others found it done once they had the lock
    assert live_owners(closet) == 1


def test_the_heir_leaving_during_the_sweep_leaves_a_closet_someone_owns() -> None:
    for _ in range(5):
        owner, heir, other = (UserFactory.create(is_guest=False) for _ in range(3))
        closet = closet_create(owner, "Wedding")
        closet_join(heir, closet_invite(owner, closet.pk))
        closet_join(other, closet_invite(owner, closet.pk))
        user_anonymise(owner)
        results = in_parallel([closets_settle_ownership, partial(closet_leave, heir, closet.pk)])
        assert not any(isinstance(r, BaseException) for r in results), results
        closets_settle_ownership()
        assert live_owners(closet) == 1
        assert not ClosetMember.objects.filter(closet=closet, user=heir).exists()


def test_joining_with_the_owners_link_while_the_account_goes_is_all_or_nothing() -> None:
    for _ in range(5):
        owner, stranger = (UserFactory.create(is_guest=False) for _ in range(2))
        closet = closet_create(owner, "Wedding")
        token = closet_invite(owner, closet.pk)
        joined, _ = in_parallel(
            [partial(closet_join, stranger, token), partial(user_anonymise, owner)]
        )
        closets_settle_ownership()
        if isinstance(joined, ApplicationError):
            assert joined.extra["code"] == "not_found"
            assert not Closet.objects.filter(pk=closet.pk).exists()  # no one was in it
        else:
            assert joined == closet.pk
            assert live_owners(closet) == 1  # they joined first, and now own it
