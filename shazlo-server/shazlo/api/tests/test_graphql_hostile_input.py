"""/graphql with text no database can hold, and with selections that are empty or name nothing.

Both are well formed enough to reach our code, so each must get an ordinary refusal: never
"Unexpected error" (which is logged and alerted on as a bug), and never the text of a Python
exception.
"""

import json
from typing import Any

import pytest
from django.test import Client

from conftest import GraphQL
from shazlo.api.schema import MAX_QUERY_DEPTH
from shazlo.auth.tests.customers import make_customer
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.closets.models import Closet
from shazlo.users.models import Address

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

NUL = "must not contain the NUL character"
SURROGATE = "must be valid text (it holds a lone surrogate)"

CREATE = "mutation ($name: String!) { closetCreate(name: $name) { id } }"
SAVE_ADDRESS = "mutation ($input: AddressInput!) { addressSave(input: $input) { id } }"
FEED = "query ($input: FeedInput!) { feed(input: $input) { slateId } }"
ADDRESS = {
    "recipientName": "Asha",
    "phone": "+919876543210",
    "line1": "1 Ashram Road",
    "city": "Ahmedabad",
    "state": "Gujarat",
    "pincode": "380009",
}


@pytest.fixture
def token(firebase: FirebaseKit) -> str:
    return make_customer(firebase, "Asha")[1]


def error_of(body: dict[str, Any]) -> dict[str, Any]:
    (error,) = body["errors"]
    result: dict[str, Any] = error
    return result


# --- text that cannot be stored -----------------------------------------------------------------


@pytest.mark.parametrize(("text", "problem"), [("a\x00b", NUL), ("a\ud800b", SURROGATE)])
@pytest.mark.parametrize(
    ("query", "variables", "field"),
    [
        (CREATE, lambda text: {"name": text}, "name"),
        (SAVE_ADDRESS, lambda text: {"input": {**ADDRESS, "line2": text}}, "input.line2"),
        (FEED, lambda text: {"input": {"fabric": ["silk", text]}}, "input.fabric.1"),
    ],
    ids=["a string", "inside an input", "inside a list"],
)
def test_text_that_cannot_be_stored_is_a_validation_error_naming_the_field(
    graphql: GraphQL, token: str, query: str, variables: Any, field: str, text: str, problem: str
) -> None:
    error = error_of(graphql(query, variables(text), token=token))
    assert error["message"] == "Some of the text cannot be used"
    assert error["extensions"] == {
        "code": "validation_error",
        "extra": {"code": "validation_error", "fields": {field: problem}},
    }
    assert not Closet.objects.exists()
    assert not Address.objects.exists()


def test_a_nul_written_into_the_query_itself_is_refused_the_same_way(
    graphql: GraphQL, token: str
) -> None:
    error = error_of(graphql('mutation { closetCreate(name: "a\\u0000b") { id } }', token=token))
    assert error["extensions"]["code"] == "validation_error"
    assert not Closet.objects.exists()


def test_a_nul_in_a_variables_default_is_refused_too(graphql: GraphQL, token: str) -> None:
    query = 'mutation ($n: String! = "a\\u0000b") { closetCreate(name: $n) { id } }'
    assert error_of(graphql(query, token=token))["extensions"]["code"] == "validation_error"


def test_a_variable_the_operation_does_not_use_is_checked_too(graphql: GraphQL) -> None:
    body = graphql("{ serverVersion }", {"unused": "\x00"})
    assert error_of(body)["extensions"]["code"] == "validation_error"


@pytest.mark.parametrize("name", ["naïve ☕ नमस्ते 👗", "tab\tand\nnewline", "\u200d\ufeff", "<b>&"])
def test_ordinary_text_in_any_script_still_works(graphql: GraphQL, token: str, name: str) -> None:
    assert "errors" not in graphql(CREATE, {"name": name}, token=token)
    assert Closet.objects.get().name == name.strip()


def post(body: str) -> Any:
    return Client().post("/graphql", body, content_type="application/json")


@pytest.mark.parametrize("name", ["A\\ud800", "A\\u0000", "nope"])
def test_an_operation_name_that_names_nothing_is_a_400(name: str) -> None:
    response = post(
        '{"query": "query A { serverVersion }", "operationName": "NAME"}'.replace("NAME", name)
    )
    assert response.status_code == 400, response.content


@pytest.mark.parametrize("value", ["5", "[]", '"x"', "true"])
def test_variables_that_are_not_an_object_never_crash(value: str) -> None:
    response = post('{"query": "{ serverVersion }", "variables": VALUE}'.replace("VALUE", value))
    assert response.status_code in (200, 400)
    assert b"Unexpected error" not in response.content


def test_numbers_json_does_not_have_are_refused(graphql: GraphQL) -> None:
    response = post('{"query": "{ serverVersion }", "variables": {"x": NaN}}')
    assert response.status_code == 200
    assert response.json()["errors"][0]["extensions"]["code"] == "validation_error"


# --- selections -----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "query",
    [
        "{}",
        "query {}",
        "{ orders {} }",
        "{ orders { items {} } }",
        "{ orders { ... {} } }",
        "{ orders { ... on Order {} } }",
        "{ orders { ...F } } fragment F on Order {}",
        'mutation { closetCreate(name: "a") {} }',
        "{ __schema {} }",
    ],
)
def test_an_empty_selection_is_refused_in_plain_words(
    graphql: GraphQL, token: str, query: str
) -> None:
    messages = [error["message"] for error in graphql(query, token=token)["errors"]]
    assert "A selection must name at least one field" in messages
    assert not any("argument" in message for message in messages), messages  # no Python here
    assert not Closet.objects.exists()


def test_the_refusal_says_where(graphql: GraphQL) -> None:
    error = error_of(graphql("{\n  orders { items {} }\n}"))
    assert error["locations"] == [{"line": 2, "column": 18}]


def test_an_unknown_fragment_is_refused_by_name(graphql: GraphQL) -> None:
    assert (
        error_of(graphql("{ orders { ...Missing } }"))["message"] == "Unknown fragment 'Missing'."
    )


def test_fragments_that_use_each_other_are_refused_not_followed_for_ever(graphql: GraphQL) -> None:
    query = "{ orders { ...A } } fragment A on Order { ...B } fragment B on Order { ...A }"
    assert "Cannot spread fragment" in error_of(graphql(query))["message"]


def nested(levels: int) -> str:
    return "{ orders " + "{ items " * levels + "{ id } " + "} " * (levels + 1)


def test_the_depth_limit_still_holds(graphql: GraphQL) -> None:
    too_deep = f"'anonymous' exceeds maximum operation depth of {MAX_QUERY_DEPTH}"
    assert too_deep not in [e["message"] for e in graphql(nested(MAX_QUERY_DEPTH - 2))["errors"]]
    assert too_deep in [e["message"] for e in graphql(nested(MAX_QUERY_DEPTH + 1))["errors"]]


def test_an_empty_selection_does_not_hide_a_document_that_is_too_deep(graphql: GraphQL) -> None:
    """The depth is not counted then, but the document is still refused."""
    query = nested(MAX_QUERY_DEPTH + 1).replace("{ id }", "{}")
    assert "A selection must name at least one field" in [
        e["message"] for e in graphql(query)["errors"]
    ]


def test_variables_nested_absurdly_deep_are_refused(graphql: GraphQL) -> None:
    value: Any = "x"
    for _ in range(200):
        value = [value]
    error = error_of(graphql("{ serverVersion }", {"x": value}))
    assert "nested more than 20 levels deep" in str(error["extensions"]["extra"]["fields"])


def test_a_refused_document_runs_nothing(client: Client, token: str) -> None:
    """One good mutation beside one empty selection: neither runs."""
    body = {"query": 'mutation { closetCreate(name: "a") { id members {} } }'}
    client.post(
        "/graphql",
        json.dumps(body),
        content_type="application/json",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert not Closet.objects.exists()
