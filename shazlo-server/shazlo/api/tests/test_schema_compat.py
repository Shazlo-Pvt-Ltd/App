"""The breaking-change check CI runs on schema.graphql against the base branch."""

from pathlib import Path

import pytest

from shazlo.api.schema_compat import main, schema_changes

OLD = """
type Query { order(id: ID!): Order  orders(limit: Int): [Order!]! }
type Order { id: ID!  status: OrderStatus!  totalPaise: Int! }
enum OrderStatus { PLACED CONFIRMED }
"""


def test_adding_types_fields_and_optional_arguments_is_allowed() -> None:
    new = (
        OLD.replace("orders(limit: Int)", "orders(limit: Int, cursor: String)").replace(
            "totalPaise: Int!", "totalPaise: Int!  eta: String"
        )
        + "type Extra { x: Int }"
    )
    breaking, dangerous = schema_changes(OLD, new)
    assert breaking == []
    assert len(dangerous) == 1  # the optional argument: harmless, but reported


@pytest.mark.parametrize(
    "new",
    [
        OLD.replace("  totalPaise: Int!", ""),  # a field removed
        OLD.replace("totalPaise: Int!", "totalPaise: String!"),  # a field's type changed
        OLD.replace("status: OrderStatus!", "status: OrderStatus"),  # output made nullable
        OLD.replace("orders(limit: Int)", "orders(limit: Int, cursor: String!)"),  # required arg
        OLD.replace("PLACED CONFIRMED", "PLACED"),  # an enum value removed
    ],
    ids=["field-removed", "type-changed", "made-nullable", "required-arg", "enum-value-removed"],
)
def test_changes_that_break_old_apps_are_refused(new: str) -> None:
    breaking, _ = schema_changes(OLD, new)
    assert breaking


def test_command_exit_codes(tmp_path: Path) -> None:
    old, same, broken = tmp_path / "old.graphql", tmp_path / "same.graphql", tmp_path / "b.graphql"
    old.write_text(OLD, encoding="utf-8")
    same.write_text(OLD, encoding="utf-8")
    broken.write_text(OLD.replace("  totalPaise: Int!", ""), encoding="utf-8")
    assert main([str(old), str(same)]) == 0
    assert main([str(old), str(broken)]) == 1
    assert main([str(old)]) == 2


def test_committed_schema_parses_and_matches_itself() -> None:
    sdl = (Path(__file__).resolve().parents[3] / "schema.graphql").read_text(encoding="utf-8")
    assert schema_changes(sdl, sdl) == ([], [])
