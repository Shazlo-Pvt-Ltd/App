"""The runbooks are read when something is already wrong, so what they name must exist."""

import re
from pathlib import Path

import pytest
from django.conf import settings

SERVER = Path(settings.BASE_DIR)
RUNBOOKS = SERVER.parent / "docs/runbooks"
PAGES = sorted(RUNBOOKS.glob("*.md"))


def test_every_secret_has_a_row_on_how_to_replace_it() -> None:
    names = re.findall(r"^#? ?([A-Z][A-Z0-9_]+)=", (SERVER / ".env.example").read_text(), re.M)
    secret = re.compile(r"SECRET|TOKEN|AUTH$|KEYS?$|KEY_ID$|SERVICE_ACCOUNT|^DATABASE_URL$")
    secrets = {name for name in names if secret.search(name)}
    assert len(secrets) > 10  # the pattern still finds them
    rows = "\n".join(re.findall(r"^\| .*$", (RUNBOOKS / "keys.md").read_text("utf-8"), re.M))
    assert {name for name in secrets if f"`{name}`" not in rows} == set()


@pytest.mark.parametrize("page", PAGES, ids=lambda page: page.name)
def test_links_and_scripts_exist(page: Path) -> None:
    text = page.read_text("utf-8")
    links = [link for link in re.findall(r"\]\(([^)#]+)", text) if "://" not in link]
    assert [link for link in links if not (page.parent / link).exists()] == []
    scripts = set(re.findall(r"\./([\w-]+\.sh)", text))
    assert {name for name in scripts if not (SERVER / "deploy" / name).exists()} == set()
