"""Refuse GraphQL schema changes that would break app builds already in people's hands.

Usage: python -m shazlo.api.schema_compat <old schema.graphql> <new schema.graphql>

Exits 1 and lists every breaking change (a removed field or type, a changed type, a new
required argument, ...). Dangerous changes, such as a new enum value an old app does not know,
are printed but allowed. Deprecate a field first; remove it once old app versions are gone
(README, GraphQL contract).
"""

import sys
from pathlib import Path

from graphql import (
    BreakingChange,
    DangerousChange,
    build_schema,
    find_breaking_changes,
    find_dangerous_changes,
)


def schema_changes(
    old_sdl: str, new_sdl: str
) -> tuple[list[BreakingChange], list[DangerousChange]]:
    old, new = build_schema(old_sdl), build_schema(new_sdl)
    return find_breaking_changes(old, new), find_dangerous_changes(old, new)


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    old_path, new_path = (Path(p) for p in argv)
    breaking, dangerous = schema_changes(
        old_path.read_text(encoding="utf-8"), new_path.read_text(encoding="utf-8")
    )
    for risky in dangerous:
        print(f"dangerous: {risky.type.name}: {risky.description}")
    for broken in breaking:
        print(f"BREAKING: {broken.type.name}: {broken.description}")
    if breaking:
        print(f"{len(breaking)} breaking change(s) against {old_path}", file=sys.stderr)
        return 1
    print(f"No breaking changes against {old_path} ({len(dangerous)} dangerous).")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
