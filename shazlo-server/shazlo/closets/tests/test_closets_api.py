"""Closets through the real /graphql endpoint, and the public invite preview.

Tests marked "parity" keep what the old backend did (closets/create, add-item, delete,
add-collab) so the app's behaviour carries over; the others cover what the old backend got
wrong (anyone could touch any closet, join by bare id, train the model once per collaborator).
"""

import uuid
from datetime import timedelta
from typing import Any

import pytest
from django.test import Client
from django.utils import timezone

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.closets import services
from shazlo.closets.models import Closet, ClosetInvite, ClosetItem, ClosetMember
from shazlo.users.models import User

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

FIELDS = "id name itemCount members { id firstName role } items { id title }"
LIST = "{ closets { " + FIELDS + " } }"
ONE = "query ($id: UUID!) { closet(id: $id) { " + FIELDS + " } }"
CREATE = "mutation ($name: String!) { closetCreate(name: $name) { " + FIELDS + " } }"
ADD = (
    "mutation ($ids: [UUID!]!, $product: UUID!) "
    "{ closetAddItem(closetIds: $ids, productId: $product) { " + FIELDS + " } }"
)
REMOVE = (
    "mutation ($closet: UUID!, $product: UUID!) "
    "{ closetRemoveItem(closetId: $closet, productId: $product) { " + FIELDS + " } }"
)
INVITE = "mutation ($closet: UUID!) { closetInvite(closetId: $closet) }"
REVOKE = "mutation ($closet: UUID!) { closetInviteRevoke(closetId: $closet) }"
JOIN = "mutation ($token: String!) { closetJoin(token: $token) { " + FIELDS + " } }"
LEAVE = "mutation ($closet: UUID!) { closetLeave(closetId: $closet) }"


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Asha")


@pytest.fixture
def bela(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Bela")


def create(graphql: GraphQL, token: str, name: str = "Wedding") -> dict[str, Any]:
    body = graphql(CREATE, {"name": name}, token=token)
    assert "errors" not in body, body
    closet: dict[str, Any] = body["data"]["closetCreate"]
    return closet


def invite(graphql: GraphQL, token: str, closet_id: str) -> str:
    body = graphql(INVITE, {"closet": closet_id}, token=token)
    assert "errors" not in body, body
    return str(body["data"]["closetInvite"])


# --- who may call ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("query", "variables"),
    [(LIST, None), (CREATE, {"name": "x"}), (JOIN, {"token": "x"})],
)
def test_closets_need_a_signed_in_person(
    graphql: GraphQL, query: str, variables: dict[str, Any] | None
) -> None:
    assert code_of(graphql(query, variables)) == "unauthenticated"


def test_a_guest_is_asked_to_sign_up(graphql: GraphQL, firebase: FirebaseKit) -> None:
    _, token = make_guest(firebase)
    assert code_of(graphql(LIST, token=token)) == "signup_required"
    assert code_of(graphql(CREATE, {"name": "x"}, token=token)) == "signup_required"
    assert Closet.objects.count() == 0


# --- create and list (parity: closets/create, closets/<user_id>/) ---------------------


def test_creating_a_closet_makes_you_its_owner_and_only_member(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    user, token = asha
    closet = create(graphql, token, "  Wedding  ")
    assert closet["name"] == "Wedding"  # trimmed
    assert closet["items"] == [] and closet["itemCount"] == 0
    assert closet["members"] == [{"id": str(user.pk), "firstName": "Asha", "role": "OWNER"}]


@pytest.mark.parametrize("name", ["", "   ", "x" * 81])
def test_a_blank_or_too_long_name_is_refused(
    graphql: GraphQL, asha: tuple[User, str], name: str
) -> None:
    body = graphql(CREATE, {"name": name}, token=asha[1])
    assert code_of(body) == "validation_error"
    assert "name" in body["errors"][0]["extensions"]["extra"]["fields"]
    assert Closet.objects.count() == 0


def test_you_see_only_your_own_closets(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    mine = create(graphql, asha[1], "Mine")
    create(graphql, bela[1], "Hers")
    listed = graphql(LIST, token=asha[1])["data"]["closets"]
    assert [c["id"] for c in listed] == [mine["id"]]


def test_the_member_list_does_not_expose_email_or_phone(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    create(graphql, asha[1])
    for field in ("email", "phone"):
        body = graphql("{ closets { members { " + field + " } } }", token=asha[1])
        assert "errors" in body  # the field is not in the schema


# --- strangers --------------------------------------------------------------------------


def test_someone_elses_closet_looks_like_one_that_does_not_exist(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    item = CatalogItemFactory.create()
    token = bela[1]
    assert graphql(ONE, {"id": closet["id"]}, token=token)["data"] == {"closet": None}
    assert graphql(ONE, {"id": str(uuid.uuid4())}, token=token)["data"] == {"closet": None}
    for query, variables in [
        (ADD, {"ids": [closet["id"]], "product": str(item.pk)}),
        (INVITE, {"closet": closet["id"]}),
        (REVOKE, {"closet": closet["id"]}),
    ]:
        assert code_of(graphql(query, variables, token=token)) == "not_found"
    assert (
        code_of(graphql(REMOVE, {"closet": closet["id"], "product": str(item.pk)}, token=token))
        == "not_found"
    )
    assert ClosetItem.objects.count() == 0 and ClosetInvite.objects.count() == 0


# --- items (parity: closets/add-item/, closets/delete-item) -----------------------------


def test_a_product_goes_into_several_closets_and_adding_it_again_is_harmless(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    first, second = create(graphql, asha[1], "A"), create(graphql, asha[1], "B")
    item = CatalogItemFactory.create(title="Red kurta")
    variables = {"ids": [first["id"], second["id"]], "product": str(item.pk)}
    for _ in range(2):
        closets = graphql(ADD, variables, token=asha[1])["data"]["closetAddItem"]
        assert [c["id"] for c in closets] == [first["id"], second["id"]]
        assert all(c["itemCount"] == 1 for c in closets)
    assert ClosetItem.objects.count() == 2
    assert closets[0]["items"] == [{"id": str(item.pk), "title": "Red kurta"}]


def test_adding_to_several_closets_is_all_or_nothing(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    mine, hers = create(graphql, asha[1]), create(graphql, bela[1])
    item = CatalogItemFactory.create()
    body = graphql(ADD, {"ids": [mine["id"], hers["id"]], "product": str(item.pk)}, token=asha[1])
    assert code_of(body) == "not_found"
    assert ClosetItem.objects.count() == 0  # not even into the closet that was hers


def test_a_hidden_or_unknown_product_cannot_be_added(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    hidden = CatalogItemFactory.create(status=CatalogItem.Status.HIDDEN)
    for product in (hidden.pk, uuid.uuid4()):
        body = graphql(ADD, {"ids": [closet["id"]], "product": str(product)}, token=asha[1])
        assert code_of(body) == "not_found"


def test_removing_an_item_works_and_removing_it_again_is_fine(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    item = CatalogItemFactory.create()
    graphql(ADD, {"ids": [closet["id"]], "product": str(item.pk)}, token=asha[1])
    variables = {"closet": closet["id"], "product": str(item.pk)}
    for _ in range(2):
        body = graphql(REMOVE, variables, token=asha[1])
        assert body["data"]["closetRemoveItem"]["itemCount"] == 0
    assert ClosetItem.objects.count() == 0


def test_a_product_withdrawn_from_the_catalog_disappears_from_the_closet(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    keep, gone = CatalogItemFactory.create(), CatalogItemFactory.create()
    for item in (keep, gone):
        graphql(ADD, {"ids": [closet["id"]], "product": str(item.pk)}, token=asha[1])
    CatalogItem.objects.filter(pk=gone.pk).update(status=CatalogItem.Status.HIDDEN)
    shown = graphql(ONE, {"id": closet["id"]}, token=asha[1])["data"]["closet"]
    assert shown["itemCount"] == 1
    assert [i["id"] for i in shown["items"]] == [str(keep.pk)]


def test_a_closet_has_a_size_limit(
    graphql: GraphQL, asha: tuple[User, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "MAX_ITEMS_PER_CLOSET", 1)
    closet = create(graphql, asha[1])
    first, second = CatalogItemFactory.create(), CatalogItemFactory.create()
    graphql(ADD, {"ids": [closet["id"]], "product": str(first.pk)}, token=asha[1])
    body = graphql(ADD, {"ids": [closet["id"]], "product": str(second.pk)}, token=asha[1])
    assert code_of(body) == "closet_full"
    # the one already in is fine to add again
    assert "errors" not in graphql(
        ADD, {"ids": [closet["id"]], "product": str(first.pk)}, token=asha[1]
    )


def test_a_person_has_a_closet_limit(
    graphql: GraphQL, asha: tuple[User, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "MAX_CLOSETS_PER_USER", 1)
    create(graphql, asha[1], "One")
    assert code_of(graphql(CREATE, {"name": "Two"}, token=asha[1])) == "closet_limit"


# --- invites and joining (new: replaces joining by bare closet id) ----------------------


def test_an_invite_lets_someone_join_and_both_see_each_other(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    item = CatalogItemFactory.create()
    graphql(ADD, {"ids": [closet["id"]], "product": str(item.pk)}, token=asha[1])
    token = invite(graphql, asha[1], closet["id"])

    joined = graphql(JOIN, {"token": token}, token=bela[1])["data"]["closetJoin"]
    assert joined["id"] == closet["id"] and joined["itemCount"] == 1
    assert {(m["firstName"], m["role"]) for m in joined["members"]} == {
        ("Asha", "OWNER"),
        ("Bela", "EDITOR"),
    }
    assert len(graphql(LIST, token=asha[1])["data"]["closets"][0]["members"]) == 2


def test_the_token_is_stored_only_as_a_hash(graphql: GraphQL, asha: tuple[User, str]) -> None:
    closet = create(graphql, asha[1])
    token = invite(graphql, asha[1], closet["id"])
    stored = ClosetInvite.objects.get()
    assert stored.token_hash != token and len(stored.token_hash) == 64


def test_joining_twice_does_not_use_up_another_place(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    token = invite(graphql, asha[1], closet["id"])
    for _ in range(2):
        assert "errors" not in graphql(JOIN, {"token": token}, token=bela[1])
    assert ClosetInvite.objects.get().uses == 1
    assert ClosetMember.objects.filter(closet_id=closet["id"]).count() == 2


def test_a_made_up_token_is_not_found(graphql: GraphQL, bela: tuple[User, str]) -> None:
    assert code_of(graphql(JOIN, {"token": "nope"}, token=bela[1])) == "not_found"


def test_a_closet_id_is_not_a_way_in(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    assert code_of(graphql(JOIN, {"token": closet["id"]}, token=bela[1])) == "not_found"
    assert ClosetMember.objects.filter(closet_id=closet["id"]).count() == 1


@pytest.mark.parametrize(
    "change",
    [
        {"revoked_at": timezone.now()},
        {"expires_at": timezone.now() - timedelta(seconds=1)},
        {"uses": 5, "max_uses": 5},
    ],
    ids=["revoked", "expired", "used up"],
)
def test_a_dead_invite_gives_the_same_answer_as_an_unknown_one(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], change: dict[str, Any]
) -> None:
    closet = create(graphql, asha[1])
    token = invite(graphql, asha[1], closet["id"])
    ClosetInvite.objects.update(**change)
    assert code_of(graphql(JOIN, {"token": token}, token=bela[1])) == "not_found"
    assert ClosetMember.objects.filter(closet_id=closet["id"]).count() == 1


def test_the_owner_can_revoke_and_an_editor_cannot(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], firebase: FirebaseKit
) -> None:
    closet = create(graphql, asha[1])
    token = invite(graphql, asha[1], closet["id"])
    graphql(JOIN, {"token": token}, token=bela[1])

    assert code_of(graphql(REVOKE, {"closet": closet["id"]}, token=bela[1])) == "not_owner"
    assert ClosetInvite.objects.get().revoked_at is None

    assert graphql(REVOKE, {"closet": closet["id"]}, token=asha[1])["data"] == {
        "closetInviteRevoke": True
    }
    _, cara_token = make_customer(firebase, "Cara")
    assert code_of(graphql(JOIN, {"token": token}, token=cara_token)) == "not_found"


def test_a_withdrawn_piece_nobody_can_see_does_not_fill_the_closet(
    graphql: GraphQL, asha: tuple[User, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "MAX_ITEMS_PER_CLOSET", 1)
    closet = create(graphql, asha[1])
    gone, first, second = (CatalogItemFactory.create() for _ in range(3))
    graphql(ADD, {"ids": [closet["id"]], "product": str(gone.pk)}, token=asha[1])
    CatalogItem.objects.filter(pk=gone.pk).update(status=CatalogItem.Status.HIDDEN)
    body = graphql(ADD, {"ids": [closet["id"]], "product": str(first.pk)}, token=asha[1])
    assert "errors" not in body
    body = graphql(ADD, {"ids": [closet["id"]], "product": str(second.pk)}, token=asha[1])
    assert code_of(body) == "closet_full"


def test_a_closet_has_a_member_limit(
    graphql: GraphQL,
    asha: tuple[User, str],
    bela: tuple[User, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(services, "MAX_MEMBERS", 1)
    closet = create(graphql, asha[1])
    token = invite(graphql, asha[1], closet["id"])
    assert code_of(graphql(JOIN, {"token": token}, token=bela[1])) == "closet_full"
    assert ClosetInvite.objects.get().uses == 0


def test_a_closet_cannot_pile_up_live_invites(
    graphql: GraphQL, asha: tuple[User, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "MAX_ACTIVE_INVITES", 2)
    closet = create(graphql, asha[1])
    invite(graphql, asha[1], closet["id"])
    invite(graphql, asha[1], closet["id"])
    body = graphql(INVITE, {"closet": closet["id"]}, token=asha[1])
    assert code_of(body) == "too_many_invites"


def test_a_member_who_deleted_their_account_is_not_listed(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    graphql(JOIN, {"token": invite(graphql, asha[1], closet["id"])}, token=bela[1])
    User.objects.filter(pk=bela[0].pk).update(deleted_at=timezone.now(), first_name="")
    members = graphql(LIST, token=asha[1])["data"]["closets"][0]["members"]
    assert [m["firstName"] for m in members] == ["Asha"]


@pytest.mark.usefixtures("rate_limits")
def test_joining_is_rate_limited_per_person(graphql: GraphQL, bela: tuple[User, str]) -> None:
    from shazlo.closets.graphql import CLOSET_JOIN_PER_USER

    for _ in range(CLOSET_JOIN_PER_USER.limit):
        assert code_of(graphql(JOIN, {"token": "guess"}, token=bela[1])) == "not_found"
    assert code_of(graphql(JOIN, {"token": "guess"}, token=bela[1])) == "rate_limited"


# --- leaving (parity: closets/delete) ---------------------------------------------------


def test_leaving_keeps_the_closet_for_the_others(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    graphql(JOIN, {"token": invite(graphql, asha[1], closet["id"])}, token=bela[1])
    assert graphql(LEAVE, {"closet": closet["id"]}, token=bela[1])["data"] == {"closetLeave": True}
    assert graphql(LIST, token=bela[1])["data"]["closets"] == []
    assert len(graphql(LIST, token=asha[1])["data"]["closets"]) == 1


def test_the_last_person_out_deletes_the_closet_and_its_items(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    item = CatalogItemFactory.create()
    graphql(ADD, {"ids": [closet["id"]], "product": str(item.pk)}, token=asha[1])
    graphql(INVITE, {"closet": closet["id"]}, token=asha[1])
    graphql(LEAVE, {"closet": closet["id"]}, token=asha[1])
    assert Closet.objects.count() == 0
    assert ClosetItem.objects.count() == 0 and ClosetInvite.objects.count() == 0
    assert CatalogItem.objects.filter(pk=item.pk).exists()  # the product itself stays


def test_when_the_owner_leaves_the_longest_standing_member_takes_over(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str], firebase: FirebaseKit
) -> None:
    closet = create(graphql, asha[1])
    token = invite(graphql, asha[1], closet["id"])
    _, cara_token = make_customer(firebase, "Cara")
    graphql(JOIN, {"token": token}, token=bela[1])
    graphql(JOIN, {"token": token}, token=cara_token)
    graphql(LEAVE, {"closet": closet["id"]}, token=asha[1])
    roles = {
        m["firstName"]: m["role"]
        for m in graphql(LIST, token=bela[1])["data"]["closets"][0]["members"]
    }
    assert roles == {"Bela": "OWNER", "Cara": "EDITOR"}


def test_leaving_a_closet_you_are_not_in_does_nothing(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    closet = create(graphql, asha[1])
    for closet_id in (closet["id"], str(uuid.uuid4())):
        assert graphql(LEAVE, {"closet": closet_id}, token=bela[1])["data"] == {"closetLeave": True}
    assert ClosetMember.objects.filter(closet_id=closet["id"]).count() == 1


# --- the public preview -----------------------------------------------------------------


def preview(client: Client, token: str) -> Any:
    return client.get(f"/api/v1/public/closet-invites/{token}")


def test_the_preview_shows_name_count_and_up_to_four_images(
    graphql: GraphQL, asha: tuple[User, str], client: Client
) -> None:
    closet = create(graphql, asha[1], "Diwali")
    for n in range(5):
        item = CatalogItemFactory.create(images=[{"url": f"https://img.example.test/{n}.jpg"}])
        graphql(ADD, {"ids": [closet["id"]], "product": str(item.pk)}, token=asha[1])
    token = invite(graphql, asha[1], closet["id"])
    response = preview(client, token)
    assert response.status_code == 200
    body = response.json()
    assert body["closet_name"] == "Diwali" and body["item_count"] == 5
    assert len(body["previews"]) == 4


def test_the_preview_needs_no_login_and_reveals_nothing_about_members(
    graphql: GraphQL, asha: tuple[User, str], client: Client
) -> None:
    closet = create(graphql, asha[1])
    body = preview(client, invite(graphql, asha[1], closet["id"])).json()
    assert set(body) == {"closet_name", "item_count", "previews"}


@pytest.mark.parametrize(
    "change",
    [
        {"revoked_at": timezone.now()},
        {"expires_at": timezone.now() - timedelta(seconds=1)},
        {"uses": 5, "max_uses": 5},
    ],
    ids=["revoked", "expired", "used up"],
)
def test_a_dead_or_unknown_token_is_a_404(
    graphql: GraphQL, asha: tuple[User, str], client: Client, change: dict[str, Any]
) -> None:
    token = invite(graphql, asha[1], create(graphql, asha[1])["id"])
    ClosetInvite.objects.update(**change)
    assert preview(client, token).status_code == 404
    assert preview(client, "never-issued").status_code == 404


def test_a_closet_id_does_not_work_as_a_preview_link(
    graphql: GraphQL, asha: tuple[User, str], client: Client
) -> None:
    closet = create(graphql, asha[1])
    assert preview(client, closet["id"]).status_code == 404


def test_a_closet_named_many_times_is_answered_once(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    # One 64 KB request used to build the same closet about 1,800 times, past a gigabyte of memory.
    first, second = create(graphql, asha[1], "A"), create(graphql, asha[1], "B")
    item = CatalogItemFactory.create()
    ids = [second["id"], first["id"], second["id"]] * 100
    body = graphql(ADD, {"ids": ids, "product": str(item.pk)}, token=asha[1])
    assert [c["id"] for c in body["data"]["closetAddItem"]] == [second["id"], first["id"]]
