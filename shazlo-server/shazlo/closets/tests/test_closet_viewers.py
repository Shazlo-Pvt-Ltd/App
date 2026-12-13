"""Viewers, invite roles, who added what, and the invite preview in GraphQL.

A viewer joins through a view-only link: they see the closet and can buy from it (see
api/tests/test_closet_cart.py), but cannot change its items or invite anyone.
"""

from typing import Any

import pytest
from django.db import IntegrityError, connection
from django.test import Client
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.closets.graphql import CLOSET_PREVIEW_PER_IP
from shazlo.closets.models import ClosetInvite, ClosetItem, ClosetMember
from shazlo.closets.services import closet_invite
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

MEMBERS = "id name members { firstName role }"
CREATE = "mutation ($name: String!) { closetCreate(name: $name) { id } }"
INVITE = (
    "mutation ($closet: UUID!, $role: ClosetInviteRole!) "
    "{ closetInvite(closetId: $closet, role: $role) }"
)
INVITE_DEFAULT = "mutation ($closet: UUID!) { closetInvite(closetId: $closet) }"
JOIN = "mutation ($token: String!) { closetJoin(token: $token) { " + MEMBERS + " } }"
ONE = "query ($id: UUID!) { closet(id: $id) { " + MEMBERS + " } }"
ADD = (
    "mutation ($ids: [UUID!]!, $product: UUID!) "
    "{ closetAddItem(closetIds: $ids, productId: $product) { id } }"
)
REMOVE = (
    "mutation ($closet: UUID!, $product: UUID!) "
    "{ closetRemoveItem(closetId: $closet, productId: $product) { id } }"
)
LEAVE = "mutation ($closet: UUID!) { closetLeave(closetId: $closet) }"
ENTRIES = (
    "query ($id: UUID!) { closet(id: $id) "
    "{ entries { product { id } addedBy { id firstName } addedAt } } }"
)
PREVIEW = (
    "query ($token: String!) { closetInvitePreview(token: $token) "
    "{ closetName itemCount previews inviterFirstName memberCount role } }"
)


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Asha")


@pytest.fixture
def bela(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Bela")


def ok(body: dict[str, Any]) -> dict[str, Any]:
    assert "errors" not in body, body
    data: dict[str, Any] = body["data"]
    return data


def create(graphql: GraphQL, token: str, name: str = "Wedding") -> str:
    return str(ok(graphql(CREATE, {"name": name}, token=token))["closetCreate"]["id"])


def invite(graphql: GraphQL, token: str, closet_id: str, role: str) -> str:
    return str(
        ok(graphql(INVITE, {"closet": closet_id, "role": role}, token=token))["closetInvite"]
    )


def join(graphql: GraphQL, token: str, invite_token: str) -> dict[str, Any]:
    return ok(graphql(JOIN, {"token": invite_token}, token=token))["closetJoin"]


def roles(graphql: GraphQL, token: str, closet_id: str) -> dict[str, str]:
    closet = ok(graphql(ONE, {"id": closet_id}, token=token))["closet"]
    return {m["firstName"]: m["role"] for m in closet["members"]}


def closet_with_viewer(graphql: GraphQL, owner: tuple[User, str], viewer: tuple[User, str]) -> str:
    closet_id = create(graphql, owner[1])
    join(graphql, viewer[1], invite(graphql, owner[1], closet_id, "VIEWER"))
    return closet_id


# --- invite roles -----------------------------------------------------------------------


def test_a_view_link_makes_a_viewer_and_an_edit_link_an_editor(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], firebase: FirebaseKit
) -> None:
    closet_id = closet_with_viewer(graphql, asha, bela)
    cara = make_customer(firebase, "Cara")
    join(graphql, cara[1], invite(graphql, asha[1], closet_id, "EDITOR"))
    assert roles(graphql, asha[1], closet_id) == {
        "Asha": "OWNER",
        "Bela": "VIEWER",
        "Cara": "EDITOR",
    }


def test_an_invite_without_a_role_still_makes_an_editor(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = create(graphql, asha[1])
    token = ok(graphql(INVITE_DEFAULT, {"closet": closet_id}, token=asha[1]))["closetInvite"]
    join(graphql, bela[1], token)
    assert roles(graphql, asha[1], closet_id)["Bela"] == "EDITOR"


def test_an_editor_may_make_either_kind_of_link(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = create(graphql, asha[1])
    join(graphql, bela[1], invite(graphql, asha[1], closet_id, "EDITOR"))
    for role in ("EDITOR", "VIEWER"):
        assert invite(graphql, bela[1], closet_id, role)


def test_an_invite_can_never_make_an_owner(asha: tuple[User, str], graphql: GraphQL) -> None:
    closet_id = create(graphql, asha[1])
    with pytest.raises(ApplicationError) as refused:
        closet_invite(asha[0], closet_id, ClosetMember.Role.OWNER)  # type: ignore[arg-type]
    assert refused.value.extra["code"] == "validation_error"
    assert ClosetInvite.objects.count() == 0


def test_the_database_refuses_an_owner_invite(asha: tuple[User, str], graphql: GraphQL) -> None:
    closet_id = create(graphql, asha[1])
    with pytest.raises(IntegrityError):
        ClosetInvite.objects.create(
            closet_id=closet_id,
            token_hash="x" * 64,
            expires_at=timezone.now(),
            max_uses=1,
            role=ClosetMember.Role.OWNER,
        )


# --- what a viewer may not do -----------------------------------------------------------


def test_a_viewer_cannot_change_the_items_or_invite(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = closet_with_viewer(graphql, asha, bela)
    kept = CatalogItemFactory.create()
    ok(graphql(ADD, {"ids": [closet_id], "product": str(kept.pk)}, token=asha[1]))
    other = CatalogItemFactory.create()
    for query, variables in [
        (ADD, {"ids": [closet_id], "product": str(other.pk)}),
        (REMOVE, {"closet": closet_id, "product": str(kept.pk)}),
        (INVITE, {"closet": closet_id, "role": "VIEWER"}),
    ]:
        assert code_of(graphql(query, variables, token=bela[1])) == "closet_read_only"
    assert list(ClosetItem.objects.values_list("product_id", flat=True)) == [kept.pk]
    assert ClosetInvite.objects.count() == 1  # only the one that let Bela in


def test_adding_to_several_closets_fails_whole_if_one_is_view_only(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    viewing = closet_with_viewer(graphql, asha, bela)
    own = create(graphql, bela[1], "Mine")
    item = CatalogItemFactory.create()
    body = graphql(ADD, {"ids": [own, viewing], "product": str(item.pk)}, token=bela[1])
    assert code_of(body) == "closet_read_only"
    assert ClosetItem.objects.count() == 0  # not even into her own closet


def test_a_viewer_sees_the_closet_and_can_leave_it(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = closet_with_viewer(graphql, asha, bela)
    assert ok(graphql(ONE, {"id": closet_id}, token=bela[1]))["closet"]["id"] == closet_id
    assert ok(graphql(LEAVE, {"closet": closet_id}, token=bela[1])) == {"closetLeave": True}
    assert roles(graphql, asha[1], closet_id) == {"Asha": "OWNER"}


# --- joining again ----------------------------------------------------------------------


def test_a_viewer_who_opens_an_edit_link_becomes_an_editor(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = closet_with_viewer(graphql, asha, bela)
    edit_link = invite(graphql, asha[1], closet_id, "EDITOR")
    join(graphql, bela[1], edit_link)
    assert roles(graphql, asha[1], closet_id)["Bela"] == "EDITOR"
    assert ClosetInvite.objects.get(role=ClosetMember.Role.EDITOR).uses == 1


def test_an_editor_who_opens_a_view_link_stays_an_editor(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = create(graphql, asha[1])
    join(graphql, bela[1], invite(graphql, asha[1], closet_id, "EDITOR"))
    join(graphql, bela[1], invite(graphql, asha[1], closet_id, "VIEWER"))
    assert roles(graphql, asha[1], closet_id)["Bela"] == "EDITOR"
    assert ClosetInvite.objects.get(role=ClosetMember.Role.VIEWER).uses == 0


# --- when the owner leaves --------------------------------------------------------------


def test_a_viewer_never_becomes_the_owner(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], firebase: FirebaseKit
) -> None:
    closet_id = closet_with_viewer(graphql, asha, bela)  # Bela joined first, as a viewer
    cara = make_customer(firebase, "Cara")
    join(graphql, cara[1], invite(graphql, asha[1], closet_id, "EDITOR"))
    graphql(LEAVE, {"closet": closet_id}, token=asha[1])
    assert roles(graphql, bela[1], closet_id) == {"Bela": "VIEWER", "Cara": "OWNER"}


def test_with_only_viewers_left_the_closet_stays_and_has_no_owner(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = closet_with_viewer(graphql, asha, bela)
    graphql(LEAVE, {"closet": closet_id}, token=asha[1])
    assert roles(graphql, bela[1], closet_id) == {"Bela": "VIEWER"}


def test_with_only_viewers_left_no_earlier_link_can_make_an_editor(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], firebase: FirebaseKit
) -> None:
    closet_id = closet_with_viewer(graphql, asha, bela)
    edit_link = invite(graphql, asha[1], closet_id, "EDITOR")
    graphql(LEAVE, {"closet": closet_id}, token=asha[1])
    cara = make_customer(firebase, "Cara")
    for person in (bela, cara):
        assert code_of(graphql(JOIN, {"token": edit_link}, token=person[1])) == "not_found"
    assert roles(graphql, bela[1], closet_id) == {"Bela": "VIEWER"}


def test_when_an_editor_takes_over_the_links_keep_working(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], firebase: FirebaseKit
) -> None:
    closet_id = create(graphql, asha[1])
    join(graphql, bela[1], invite(graphql, asha[1], closet_id, "EDITOR"))
    view_link = invite(graphql, asha[1], closet_id, "VIEWER")
    graphql(LEAVE, {"closet": closet_id}, token=asha[1])
    cara = make_customer(firebase, "Cara")
    join(graphql, cara[1], view_link)
    assert roles(graphql, bela[1], closet_id) == {"Bela": "OWNER", "Cara": "VIEWER"}


# --- who added what ---------------------------------------------------------------------


def test_each_entry_says_who_added_it_and_when(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = create(graphql, asha[1])
    join(graphql, bela[1], invite(graphql, asha[1], closet_id, "EDITOR"))
    first, second = CatalogItemFactory.create(), CatalogItemFactory.create()
    ok(graphql(ADD, {"ids": [closet_id], "product": str(first.pk)}, token=asha[1]))
    ok(graphql(ADD, {"ids": [closet_id], "product": str(second.pk)}, token=bela[1]))
    entries = ok(graphql(ENTRIES, {"id": closet_id}, token=asha[1]))["closet"]["entries"]
    assert [(e["product"]["id"], e["addedBy"]["firstName"]) for e in entries] == [
        (str(second.pk), "Bela"),  # newest first, like items
        (str(first.pk), "Asha"),
    ]
    assert entries[0]["addedBy"]["id"] == str(bela[0].pk)
    assert all(e["addedAt"] for e in entries)


def test_entries_cost_the_same_queries_however_many_people_added_them(
    graphql: GraphQL, asha: tuple[User, str], firebase: FirebaseKit
) -> None:
    closet_id = create(graphql, asha[1])
    ok(
        graphql(
            ADD, {"ids": [closet_id], "product": str(CatalogItemFactory.create().pk)}, token=asha[1]
        )
    )
    ok(graphql(ENTRIES, {"id": closet_id}, token=asha[1]))  # warm the identity cache

    def queries() -> int:
        with CaptureQueriesContext(connection) as captured:
            ok(graphql(ENTRIES, {"id": closet_id}, token=asha[1]))
        return len(captured)

    one = queries()
    for name in ("Bela", "Cara", "Devi"):
        person = make_customer(firebase, name)
        join(graphql, person[1], invite(graphql, asha[1], closet_id, "EDITOR"))
        item = CatalogItemFactory.create()
        ok(graphql(ADD, {"ids": [closet_id], "product": str(item.pk)}, token=person[1]))
    assert queries() == one


def test_an_entry_added_by_someone_who_deleted_their_account_shows_no_one(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = create(graphql, asha[1])
    join(graphql, bela[1], invite(graphql, asha[1], closet_id, "EDITOR"))
    item = CatalogItemFactory.create()
    ok(graphql(ADD, {"ids": [closet_id], "product": str(item.pk)}, token=bela[1]))
    User.objects.filter(pk=bela[0].pk).update(deleted_at=timezone.now(), first_name="")
    entries = ok(graphql(ENTRIES, {"id": closet_id}, token=asha[1]))["closet"]["entries"]
    assert entries[0]["addedBy"] is None


def test_a_withdrawn_product_is_left_out_of_entries_too(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    closet_id = create(graphql, asha[1])
    item = CatalogItemFactory.create()
    ok(graphql(ADD, {"ids": [closet_id], "product": str(item.pk)}, token=asha[1]))
    CatalogItem.objects.filter(pk=item.pk).update(status=CatalogItem.Status.HIDDEN)
    assert ok(graphql(ENTRIES, {"id": closet_id}, token=asha[1]))["closet"]["entries"] == []


# --- the preview in GraphQL -------------------------------------------------------------


def test_the_preview_needs_no_sign_in_and_says_who_invited_and_as_what(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = closet_with_viewer(graphql, asha, bela)
    item = CatalogItemFactory.create(images=[{"url": "https://img.example.test/1.jpg"}])
    ok(graphql(ADD, {"ids": [closet_id], "product": str(item.pk)}, token=asha[1]))
    token = invite(graphql, asha[1], closet_id, "EDITOR")
    assert ok(graphql(PREVIEW, {"token": token}))["closetInvitePreview"] == {
        "closetName": "Wedding",
        "itemCount": 1,
        "previews": ["https://img.example.test/1.jpg"],
        "inviterFirstName": "Asha",
        "memberCount": 2,
        "role": "EDITOR",
    }


def test_the_preview_of_a_dead_or_unknown_token_is_null(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    token = invite(graphql, asha[1], create(graphql, asha[1]), "VIEWER")
    ClosetInvite.objects.update(revoked_at=timezone.now())
    for candidate in (token, "never-issued"):
        assert ok(graphql(PREVIEW, {"token": candidate})) == {"closetInvitePreview": None}


def test_the_preview_hides_an_inviter_who_deleted_their_account(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet_id = create(graphql, asha[1])
    join(graphql, bela[1], invite(graphql, asha[1], closet_id, "EDITOR"))
    token = invite(graphql, bela[1], closet_id, "VIEWER")
    User.objects.filter(pk=bela[0].pk).update(deleted_at=timezone.now(), first_name="")
    preview = ok(graphql(PREVIEW, {"token": token}))["closetInvitePreview"]
    assert (preview["inviterFirstName"], preview["memberCount"], preview["role"]) == (
        None,
        1,
        "VIEWER",
    )


@pytest.mark.usefixtures("rate_limits")
def test_the_preview_is_rate_limited_per_address_across_graphql_and_rest(
    graphql: GraphQL, client: Client
) -> None:
    for _ in range(CLOSET_PREVIEW_PER_IP.limit - 1):
        assert ok(graphql(PREVIEW, {"token": "guess"})) == {"closetInvitePreview": None}
    assert client.get("/api/v1/public/closet-invites/guess").status_code == 404  # the last one
    assert code_of(graphql(PREVIEW, {"token": "guess"})) == "rate_limited"
    refused = client.get("/api/v1/public/closet-invites/guess")
    assert refused.status_code == 429
    assert int(refused["Retry-After"]) >= 1
