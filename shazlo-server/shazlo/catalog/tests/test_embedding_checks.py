"""The server refuses to start where fake embeddings would be a mistake."""

import ast
from pathlib import Path
from typing import Any

import pytest
from django.core.checks import Error
from django.core.management import call_command
from django.core.management.base import SystemCheckError

from shazlo.catalog.checks import embeddings_are_configured


def test_local_development_may_use_stand_ins(settings: Any) -> None:
    settings.EMBEDDINGS_REQUIRE_REAL_MODEL = False
    settings.USE_MODAL = False
    assert embeddings_are_configured(None) == []


def test_an_environment_that_needs_the_real_model_refuses_stand_ins(settings: Any) -> None:
    settings.EMBEDDINGS_REQUIRE_REAL_MODEL = True
    settings.USE_MODAL = False
    (error,) = embeddings_are_configured(None)
    assert isinstance(error, Error)
    assert error.id == "catalog.E001"
    assert "USE_MODAL" in (error.hint or "")


def test_the_real_model_switched_on_needs_an_address(settings: Any) -> None:
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = ""
    (error,) = embeddings_are_configured(None)
    assert error.id == "catalog.E002"


def test_the_real_model_with_an_address_is_fine(settings: Any) -> None:
    settings.EMBEDDINGS_REQUIRE_REAL_MODEL = True
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = "https://modal.test/embed"
    assert embeddings_are_configured(None) == []


def test_the_real_model_must_be_reached_over_https(settings: Any) -> None:
    """Over plain http the bearer token can be read on the way, and an answer swapped."""
    settings.DEBUG = False
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = "http://modal.test/embed"
    (error,) = embeddings_are_configured(None)
    assert error.id == "catalog.E003"


@pytest.mark.parametrize(
    "url",
    [
        "https://modal.test:443x/embed",  # a typo in the port
        "https://modal.test/emb\x7fed",  # a control character
        "https://xn--/embed",  # a host that is not a name
        "modal.test/embed",  # no scheme, so no host
        "ftp://modal.test/embed",
    ],
)
def test_an_address_that_could_never_work_stops_the_server(settings: Any, url: str) -> None:
    """Every product would fail on it; better to fail the deploy's migrate."""
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = url
    assert [error.id for error in embeddings_are_configured(None)] == ["catalog.E004"]


@pytest.mark.parametrize("token", ["sk live", "sk-live\n", "sk-live-’quoted’", "\tsk"])
def test_a_token_a_request_header_cannot_carry_stops_the_server(settings: Any, token: str) -> None:
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = "https://modal.test/embed"
    settings.MODAL_TOKEN = token
    assert [error.id for error in embeddings_are_configured(None)] == ["catalog.E005"]


def test_a_normal_token_is_fine(settings: Any) -> None:
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = "https://modal.test/embed"
    settings.MODAL_TOKEN = "sk-live_0123456789.ABC~xyz"
    assert embeddings_are_configured(None) == []


def test_plain_http_is_allowed_while_debugging_against_a_local_service(settings: Any) -> None:
    settings.DEBUG = True
    settings.EMBEDDINGS_REQUIRE_REAL_MODEL = False
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = "http://127.0.0.1:8001/embed"
    assert embeddings_are_configured(None) == []


def test_the_server_refuses_to_start_with_stand_ins_where_they_are_not_allowed(
    settings: Any,
) -> None:
    settings.EMBEDDINGS_REQUIRE_REAL_MODEL = True
    settings.USE_MODAL = False
    with pytest.raises(SystemCheckError, match="catalog.E001"):
        call_command("check")


def test_production_settings_require_the_real_model() -> None:
    """Read the file's source: importing it needs production secrets. CI's `check --deploy`
    step, which runs with the production settings, is the end-to-end check of this."""
    source = (Path(__file__).parents[3] / "config" / "django" / "production.py").read_text(
        encoding="utf-8"
    )
    assignments = [
        node
        for node in ast.parse(source).body
        if isinstance(node, ast.Assign)
        and any(getattr(t, "id", "") == "EMBEDDINGS_REQUIRE_REAL_MODEL" for t in node.targets)
    ]
    assert len(assignments) == 1
    assert ast.literal_eval(assignments[0].value) is True
