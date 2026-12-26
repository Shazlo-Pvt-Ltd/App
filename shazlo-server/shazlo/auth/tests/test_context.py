import asyncio
import gc
from typing import Any

import pytest

from shazlo.auth import context


def test_a_check_nobody_waits_for_any_more_is_not_an_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """A phone that hangs up cancels the field that asked; the check carries on and may fail."""

    async def fails_later(token: str, *, strict: bool = False) -> Any:
        await asyncio.sleep(0.01)
        raise RuntimeError("the request is gone")

    monkeypatch.setattr(context, "resolve_principal", fails_later)

    async def hang_up() -> list[str]:
        reported: list[str] = []
        loop = asyncio.get_running_loop()
        loop.set_exception_handler(lambda _, details: reported.append(details["message"]))
        asking = asyncio.ensure_future(context.AuthContext(token="t").principal())
        await asyncio.sleep(0)
        asking.cancel()
        await asyncio.sleep(0.05)
        del asking
        gc.collect()
        return reported

    assert asyncio.run(hang_up()) == []
