import asyncio

from shazlo.api.schema import build_schema

INTROSPECTION_QUERY = "{ __schema { queryType { name } } }"


def test_introspection_can_be_switched_off() -> None:
    # Run the way /graphql runs it: asynchronously (the App Check monitor's hook is async).
    allowed = asyncio.run(build_schema(introspection=True).execute(INTROSPECTION_QUERY))
    assert allowed.errors is None
    blocked = asyncio.run(build_schema(introspection=False).execute(INTROSPECTION_QUERY))
    assert blocked.errors
