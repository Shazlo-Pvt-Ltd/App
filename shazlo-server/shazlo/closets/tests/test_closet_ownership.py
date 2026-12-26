"""A closet whose owner's account is gone.

Deleting an account cannot touch closets (users sits below closets), and deleting a user in the
admin takes their membership with it, so a sweep passes the closet on: to the longest-standing
editor, or to no one if only viewers are left, or it deletes a closet with no one in it. The
owner's invite links stop working at once, without waiting for the sweep.
"""

from datetime import timedelta
from typing import Any

import pytest
from django.conf import settings
from django.test import Client
from django.utils import timezone

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of
from shazlo.closets import services
from shazlo.closets.models import Closet, ClosetInvite, ClosetItem, ClosetMember
from shazlo.closets.selectors import closet_preview
from shazlo.closets.services import (
    closet_create,
    closet_delete,
    closet_invite,
    closet_join,
    closets_settle_ownership,
)
from shazlo.closets.tasks import settle_closet_ownership
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User
from shazlo.users.services import user_anonymise
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

OWNER, EDITOR, VIEWER = ClosetMember.Role.OWNER, ClosetMember.Role.EDITOR, ClosetMember.Role.VIEWER


def person(name: str) -> User:
    return UserFactory.create(first_name=name, is_guest=False)


@pytest.fixture
def asha() -> User:
    return person("Asha")


def shared(owner: User, *members: tuple[User, ClosetMember.Role]) -> Closet:
    """A closet of `owner`, joined by these people in this order."""
    closet = closet_create(owner, "Wedding")
    for user, role in members:
        closet_join(user, closet_invite(owner, closet.pk, role))
    return closet


def roles(closet: Closet) -> dict[str, str]:
    """Who is in the closet, by first name, as the app would show it."""
    rows = ClosetMember.objects.filter(closet=closet, user__deleted_at__isnull=True)
    return {row.user.first_name: row.role for row in rows.select_related("user")}


def remove(user: User, how: str) -> None:
    """The two ways an account goes: the person deletes it, or staff delete the row in admin."""
    if how == "account deleted":
        user_anonymise(user)
    else:
        user.delete()


BOTH_WAYS = pytest.mark.parametrize("how", ["account deleted", "deleted in admin"])


# --- passing the closet on ----------------------------------------------------------------------


@BOTH_WAYS
def test_the_longest_standing_editor_becomes_the_owner_and_can_manage_it(
    asha: User, how: str
) -> None:
    viewer, first, second = person("Vik"), person("Bela"), person("Cara")
    closet = shared(asha, (viewer, VIEWER), (first, EDITOR), (second, EDITOR))
    remove(asha, how)

    assert closets_settle_ownership() == 1

    assert roles(closet) == {"Vik": VIEWER, "Bela": OWNER, "Cara": EDITOR}
    assert ClosetMember.objects.filter(closet=closet, role=OWNER).count() == 1  # never two
    closet_delete(first, closet.pk)  # the owner's own right, which nobody had before
    assert not Closet.objects.filter(pk=closet.pk).exists()


@BOTH_WAYS
def test_with_only_viewers_left_it_has_no_owner_and_every_link_is_revoked(
    asha: User, how: str
) -> None:
    viewer, editor = person("Vik"), person("Bela")
    closet = shared(asha, (viewer, VIEWER), (editor, EDITOR))
    left_behind = closet_invite(editor, closet.pk)
    services.closet_leave(editor, closet.pk)
    remove(asha, how)

    assert closets_settle_ownership() == 1

    assert roles(closet) == {"Vik": VIEWER}
    assert not ClosetInvite.objects.filter(closet=closet, revoked_at__isnull=True).exists()
    assert closet_preview(left_behind) is None


@BOTH_WAYS
def test_with_no_one_left_it_is_deleted_with_what_it_holds(asha: User, how: str) -> None:
    from shazlo.catalog.tests.factories import CatalogItemFactory

    closet = shared(asha)
    services.closet_add_item(asha, [closet.pk], CatalogItemFactory.create().pk)
    closet_invite(asha, closet.pk)
    remove(asha, how)

    assert closets_settle_ownership() == 1

    assert not Closet.objects.exists()
    assert not ClosetItem.objects.exists()
    assert not ClosetInvite.objects.exists()


def test_when_everyone_has_deleted_their_account_it_is_deleted(asha: User) -> None:
    editor = person("Bela")
    shared(asha, (editor, EDITOR))
    user_anonymise(asha)
    user_anonymise(editor)
    assert closets_settle_ownership() == 1
    assert not Closet.objects.exists()


def test_a_deleted_editor_is_never_chosen(asha: User) -> None:
    gone, here = person("Bela"), person("Cara")
    closet = shared(asha, (gone, EDITOR), (here, EDITOR))
    user_anonymise(gone)
    user_anonymise(asha)
    closets_settle_ownership()
    assert roles(closet) == {"Cara": OWNER}


# --- what it leaves alone -----------------------------------------------------------------------


def test_a_closet_with_its_owner_is_left_alone(asha: User) -> None:
    editor = person("Bela")
    closet = shared(asha, (editor, EDITOR))
    token = closet_invite(editor, closet.pk)
    user_anonymise(person("Someone else"))

    assert closets_settle_ownership() == 0

    assert roles(closet) == {"Asha": OWNER, "Bela": EDITOR}
    assert closet_preview(token) is not None


def test_a_deleted_editor_changes_nothing_for_the_owner(asha: User) -> None:
    editor = person("Bela")
    closet = shared(asha, (editor, EDITOR))
    user_anonymise(editor)
    assert closets_settle_ownership() == 0
    assert roles(closet) == {"Asha": OWNER}


def test_running_again_finds_nothing_even_with_only_viewers_left(asha: User) -> None:
    closet = shared(asha, (person("Vik"), VIEWER))
    with_editor = shared(asha, (person("Bela"), EDITOR))
    user_anonymise(asha)
    assert closets_settle_ownership() == 2
    assert closets_settle_ownership() == 0  # an ownerless closet is not visited for ever
    assert roles(closet) == {"Vik": VIEWER}
    assert roles(with_editor) == {"Bela": OWNER}


def test_a_backlog_is_worked_off_over_several_runs(
    asha: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "OWNERSHIP_BATCH", 2)
    for _ in range(3):
        shared(asha)
    user_anonymise(asha)
    assert [closets_settle_ownership() for _ in range(3)] == [2, 1, 0]


def test_the_sweep_is_on_the_schedule_and_runs() -> None:
    scheduled = {entry["task"] for entry in settings.CELERY_BEAT_SCHEDULE.values()}
    assert settle_closet_ownership.name in scheduled
    owner = person("Asha")
    shared(owner)
    user_anonymise(owner)
    settle_closet_ownership.delay()
    assert not Closet.objects.exists()


# --- the owner's links --------------------------------------------------------------------------


def refused(user: User, token: str) -> str:
    with pytest.raises(ApplicationError) as error:
        closet_join(user, token)
    return str(error.value.extra["code"])


@BOTH_WAYS
def test_the_owners_links_stop_working_at_once_and_for_good(asha: User, how: str) -> None:
    editor = person("Bela")
    closet = shared(asha, (editor, EDITOR))
    token = closet_invite(asha, closet.pk)
    assert closet_preview(token) is not None
    remove(asha, how)

    for _ in range(2):  # before the sweep, and after it has found a new owner
        assert closet_preview(token) is None
        assert refused(person("Stranger"), token) == "not_found"
        closets_settle_ownership()
    assert "Stranger" not in roles(closet)


def test_an_editors_link_outlives_the_owner(asha: User) -> None:
    """The editor is still there, and is about to be the owner who can revoke it."""
    editor = person("Bela")
    closet = shared(asha, (editor, EDITOR))
    token = closet_invite(editor, closet.pk, VIEWER)
    user_anonymise(asha)
    closets_settle_ownership()
    preview = closet_preview(token)
    assert preview is not None and preview.inviter_first_name == "Bela"
    closet_join(person("Dev"), token)
    assert roles(closet) == {"Bela": OWNER, "Dev": VIEWER}


def test_the_link_of_an_editor_who_deleted_their_account_still_works(asha: User) -> None:
    """Unlike the owner's: the closet still has an owner who can revoke it."""
    editor = person("Bela")
    closet = shared(asha, (editor, EDITOR))
    token = closet_invite(editor, closet.pk)
    user_anonymise(editor)
    closets_settle_ownership()
    closet_join(person("Dev"), token)
    assert roles(closet) == {"Asha": OWNER, "Dev": EDITOR}


def test_the_website_shows_nothing_for_a_deleted_owners_link(asha: User, client: Client) -> None:
    closet = shared(asha)
    url = f"/api/v1/public/closet-invites/{closet_invite(asha, closet.pk)}"
    assert client.get(url).status_code == 200
    user_anonymise(asha)
    assert client.get(url).status_code == 404


def test_expired_links_do_not_keep_a_viewers_closet_on_the_list(asha: User) -> None:
    closet = shared(asha, (person("Vik"), VIEWER))
    ClosetInvite.objects.update(expires_at=timezone.now() - timedelta(days=1))
    user_anonymise(asha)
    closets_settle_ownership()
    assert closets_settle_ownership() == 0
    assert roles(closet) == {"Vik": VIEWER}


# --- through the real account deletion ----------------------------------------------------------

DELETE_ACCOUNT = "mutation { accountDelete }"
CREATE = 'mutation { closetCreate(name: "Wedding") { id } }'
INVITE = "mutation ($id: UUID!) { closetInvite(closetId: $id, role: EDITOR) }"
JOIN = "mutation ($token: String!) { closetJoin(token: $token) { id } }"
CLOSETS = "{ closets { id members { firstName role } } }"
DELETE_CLOSET = "mutation ($id: UUID!) { closetDelete(closetId: $id) }"


def test_end_to_end_the_owner_deletes_their_account(graphql: GraphQL, firebase: Any) -> None:
    from shazlo.auth.tests.customers import make_customer

    _, owner = make_customer(firebase, "Asha")
    _, editor = make_customer(firebase, "Bela")
    _, stranger = make_customer(firebase, "Cara")
    closet = graphql(CREATE, token=owner)["data"]["closetCreate"]["id"]
    link = graphql(INVITE, {"id": closet}, token=owner)["data"]["closetInvite"]
    assert "errors" not in graphql(JOIN, {"token": link}, token=editor)

    assert code_of(graphql(DELETE_CLOSET, {"id": closet}, token=editor)) == "not_owner"
    assert graphql(DELETE_ACCOUNT, token=owner)["data"] == {"accountDelete": True}
    assert code_of(graphql(JOIN, {"token": link}, token=stranger)) == "not_found"
    settle_closet_ownership.delay()

    (seen,) = graphql(CLOSETS, token=editor)["data"]["closets"]
    assert seen["members"] == [{"firstName": "Bela", "role": "OWNER"}]
    assert graphql(DELETE_CLOSET, {"id": closet}, token=editor)["data"] == {"closetDelete": True}


def test_a_closet_that_cannot_be_settled_does_not_stop_the_others(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    owners = [person(f"Owner {n}") for n in range(3)]
    closets = sorted(
        (shared(owner, (person("Ed"), EDITOR)) for owner in owners), key=lambda c: c.pk
    )
    for owner in owners:
        remove(owner, "account deleted")
    real = services._pass_on

    def fails_for_the_first(closet: Closet) -> None:
        if closet.pk == closets[0].pk:
            raise RuntimeError("cannot be settled")
        real(closet)

    monkeypatch.setattr(services, "_pass_on", fails_for_the_first)
    assert closets_settle_ownership() == 2
    assert str(closets[0].pk) in caplog.text
    monkeypatch.undo()
    assert closets_settle_ownership() == 1  # nothing of the failed one was half done
