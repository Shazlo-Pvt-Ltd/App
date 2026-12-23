"""Renaming and deleting a closet through the real /graphql endpoint.

The owner and editors may rename; only the owner may delete, and deleting removes the closet for
every member. Deleting one that is gone, or that you are not in, does nothing, as leaving does.
"""

import uuid
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.closets import graphql as closet_graphql
from shazlo.closets.models import Closet, ClosetInvite, ClosetItem, ClosetMember
from shazlo.core.rate_limit import Rule
from shazlo.users.models import User

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

FIELDS = "id name members { firstName role }"
CREATE = "mutation ($name: String!) { closetCreate(name: $name) { id } }"
INVITE = (
    "mutation ($closet: UUID!, $role: ClosetInviteRole!) "
    "{ closetInvite(closetId: $closet, role: $role) }"
)
JOIN = "mutation ($token: String!) { closetJoin(token: $token) { id } }"
ADD = (
    "mutation ($ids: [UUID!]!, $product: UUID!) "
    "{ closetAddItem(closetIds: $ids, productId: $product) { id } }"
)
LIST = "{ closets { " + FIELDS + " } }"
PREVIEW = "query ($token: String!) { closetInvitePreview(token: $token) { closetName } }"
RENAME = (
    "mutation ($closet: UUID!, $name: String!) "
    "{ closetRename(closetId: $closet, name: $name) { " + FIELDS + " } }"
)
DELETE = "mutation ($closet: UUID!) { closetDelete(closetId: $closet) }"


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Asha")


@pytest.fixture
def bela(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Bela")


@pytest.fixture
def cara(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Cara")


def ok(body: dict[str, Any]) -> dict[str, Any]:
    assert "errors" not in body, body
    data: dict[str, Any] = body["data"]
    return data


def create(graphql: GraphQL, token: str, name: str = "Wedding") -> str:
    return str(ok(graphql(CREATE, {"name": name}, token=token))["closetCreate"]["id"])


def invite(graphql: GraphQL, token: str, closet_id: str, role: str = "EDITOR") -> str:
    body = graphql(INVITE, {"closet": closet_id, "role": role}, token=token)
    return str(ok(body)["closetInvite"])


def join(graphql: GraphQL, token: str, invite_token: str) -> None:
    ok(graphql(JOIN, {"token": invite_token}, token=token))


def shared(
    graphql: GraphQL, owner: tuple[User, str], editor: tuple[User, str], viewer: tuple[User, str]
) -> str:
    """A closet with an owner, an editor and a viewer."""
    closet = create(graphql, owner[1])
    join(graphql, editor[1], invite(graphql, owner[1], closet, "EDITOR"))
    join(graphql, viewer[1], invite(graphql, owner[1], closet, "VIEWER"))
    return closet


def names(graphql: GraphQL, token: str) -> list[str]:
    return [closet["name"] for closet in ok(graphql(LIST, token=token))["closets"]]


@pytest.mark.parametrize(
    ("query", "variables"),
    [(RENAME, {"closet": str(uuid.uuid4()), "name": "x"}), (DELETE, {"closet": str(uuid.uuid4())})],
)
def test_renaming_and_deleting_need_a_signed_in_person(
    graphql: GraphQL, query: str, variables: dict[str, Any]
) -> None:
    assert code_of(graphql(query, variables)) == "unauthenticated"


@pytest.mark.parametrize(
    ("query", "variables"),
    [(RENAME, {"closet": str(uuid.uuid4()), "name": "x"}), (DELETE, {"closet": str(uuid.uuid4())})],
)
def test_a_guest_is_asked_to_sign_up(
    graphql: GraphQL, firebase: FirebaseKit, query: str, variables: dict[str, Any]
) -> None:
    _, token = make_guest(firebase)
    assert code_of(graphql(query, variables, token=token)) == "signup_required"


# --- renaming --------------------------------------------------------------------------------


def test_the_owner_renames_a_closet_and_every_member_sees_the_new_name(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], cara: tuple[User, str]
) -> None:
    closet = shared(graphql, asha, bela, cara)

    renamed = ok(graphql(RENAME, {"closet": closet, "name": "  Diwali  "}, token=asha[1]))

    assert renamed["closetRename"]["id"] == closet
    assert renamed["closetRename"]["name"] == "Diwali"  # trimmed, as when it was made
    assert names(graphql, bela[1]) == names(graphql, cara[1]) == ["Diwali"]


def test_an_editor_may_rename(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], cara: tuple[User, str]
) -> None:
    closet = shared(graphql, asha, bela, cara)
    ok(graphql(RENAME, {"closet": closet, "name": "Diwali"}, token=bela[1]))
    assert Closet.objects.get(pk=closet).name == "Diwali"


def test_a_viewer_may_not_rename(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], cara: tuple[User, str]
) -> None:
    closet = shared(graphql, asha, bela, cara)
    body = graphql(RENAME, {"closet": closet, "name": "Diwali"}, token=cara[1])
    assert code_of(body) == "closet_read_only"
    assert Closet.objects.get(pk=closet).name == "Wedding"


def test_someone_elses_closet_and_a_missing_one_cannot_be_renamed_alike(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    for closet_id in (closet, str(uuid.uuid4())):
        body = graphql(RENAME, {"closet": closet_id, "name": "Mine now"}, token=bela[1])
        assert code_of(body) == "not_found"
    assert Closet.objects.get(pk=closet).name == "Wedding"


@pytest.mark.parametrize("name", ["", "   ", "x" * 81])
def test_a_blank_or_too_long_new_name_is_refused(
    graphql: GraphQL, asha: tuple[User, str], name: str
) -> None:
    closet = create(graphql, asha[1])
    assert code_of(graphql(RENAME, {"closet": closet, "name": name}, token=asha[1])) == (
        "validation_error"
    )
    assert Closet.objects.get(pk=closet).name == "Wedding"


def test_a_name_of_80_characters_is_accepted(graphql: GraphQL, asha: tuple[User, str]) -> None:
    closet = create(graphql, asha[1])
    ok(graphql(RENAME, {"closet": closet, "name": "x" * 80}, token=asha[1]))
    assert Closet.objects.get(pk=closet).name == "x" * 80


def test_renaming_to_the_same_name_is_harmless(graphql: GraphQL, asha: tuple[User, str]) -> None:
    closet = create(graphql, asha[1])
    for _ in range(2):
        assert (
            ok(graphql(RENAME, {"closet": closet, "name": "Diwali"}, token=asha[1]))[
                "closetRename"
            ]["name"]
            == "Diwali"
        )


# --- deleting --------------------------------------------------------------------------------


def test_the_owner_deletes_a_shared_closet_for_everyone(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], cara: tuple[User, str]
) -> None:
    closet = shared(graphql, asha, bela, cara)
    item = CatalogItemFactory.create()
    ok(graphql(ADD, {"ids": [closet], "product": str(item.pk)}, token=bela[1]))
    link = invite(graphql, asha[1], closet)

    assert ok(graphql(DELETE, {"closet": closet}, token=asha[1])) == {"closetDelete": True}

    for person in (asha, bela, cara):
        assert names(graphql, person[1]) == []
    assert not Closet.objects.exists()
    assert not ClosetMember.objects.exists()
    assert not ClosetItem.objects.exists() and not ClosetInvite.objects.exists()
    assert CatalogItem.objects.filter(pk=item.pk).exists()  # the product itself stays
    assert ok(graphql(PREVIEW, {"token": link})) == {"closetInvitePreview": None}


@pytest.mark.parametrize("who", ["editor", "viewer"])
def test_only_the_owner_may_delete(
    graphql: GraphQL,
    asha: tuple[User, str],
    bela: tuple[User, str],
    cara: tuple[User, str],
    who: str,
) -> None:
    closet = shared(graphql, asha, bela, cara)
    token = {"editor": bela, "viewer": cara}[who][1]
    assert code_of(graphql(DELETE, {"closet": closet}, token=token)) == "not_owner"
    assert ClosetMember.objects.filter(closet_id=closet).count() == 3


def test_deleting_a_closet_you_are_not_in_or_one_that_is_gone_does_nothing(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    for closet_id in (closet, str(uuid.uuid4())):
        assert ok(graphql(DELETE, {"closet": closet_id}, token=bela[1])) == {"closetDelete": True}
    assert Closet.objects.filter(pk=closet).exists()


def test_deleting_again_after_a_lost_answer_succeeds(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    for _ in range(2):
        assert ok(graphql(DELETE, {"closet": closet}, token=asha[1])) == {"closetDelete": True}
    assert not Closet.objects.exists()


def test_a_deleted_closet_frees_a_place_under_the_closet_limit(
    graphql: GraphQL, asha: tuple[User, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    from shazlo.closets import services

    monkeypatch.setattr(services, "MAX_CLOSETS_PER_USER", 1)
    closet = create(graphql, asha[1])
    assert code_of(graphql(CREATE, {"name": "Second"}, token=asha[1])) == "closet_limit"
    ok(graphql(DELETE, {"closet": closet}, token=asha[1]))
    create(graphql, asha[1], "Second")


# --- rate limit ------------------------------------------------------------------------------


@pytest.mark.usefixtures("rate_limits")
@pytest.mark.parametrize(
    ("query", "variables"),
    [(RENAME, {"name": "Diwali"}), (DELETE, {})],
    ids=["rename", "delete"],
)
def test_renaming_and_deleting_count_against_the_closet_write_limit(
    graphql: GraphQL,
    asha: tuple[User, str],
    monkeypatch: pytest.MonkeyPatch,
    query: str,
    variables: dict[str, Any],
) -> None:
    closet = create(graphql, asha[1])  # one write
    monkeypatch.setattr(closet_graphql, "CLOSET_WRITE_PER_USER", Rule("closet_write_user", 2, 60))
    ok(graphql(query, {"closet": closet, **variables}, token=asha[1]))  # the second
    body = graphql(query, {"closet": closet, **variables}, token=asha[1])
    assert code_of(body) == "rate_limited"
