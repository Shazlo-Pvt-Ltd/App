"""The Django admin, the only page of Core people open in a browser, in real browser engines.

Signs in and opens every section, its add form and its first record, under the production content
security policy. It fails on a console error, a script error or a page that does not load.
WebKit here is Safari's engine built for Linux, not Safari on a Mac or an iPhone.

    DATABASE_URL=... uv run --with playwright==1.63.0 playwright install --with-deps \\
        chromium firefox webkit
    DATABASE_URL=... uv run --with playwright==1.63.0 python -m e2e.browsers chromium firefox webkit
"""

import os
import secrets
import subprocess
import sys
from typing import Any

from e2e import run

USERNAME = "e2e-browser"
CHANGE_LINK = "#result_list tbody tr a"


def _walk(browser: Any, base: str, password: str, address: str) -> tuple[int, list[str]]:
    """Every admin page of one browser: how many were opened, and what went wrong."""
    # The proxy headers: production trusts them for https and for the caller's address.
    context = browser.new_context(
        extra_http_headers={"X-Forwarded-Proto": "https", "CF-Connecting-IP": address}
    )
    page = context.new_page()
    problems: list[str] = []
    where = ["/admin/login/"]

    def note(what: str) -> None:
        problems.append(f"{where[0]}: {what[:300]}")

    # Core has no favicon: an engine that asks for one and reports the 404 is not a finding.
    page.on(
        "console",
        lambda m: (
            note(m.text)
            if m.type == "error" and not m.location["url"].endswith("/favicon.ico")
            else None
        ),
    )
    page.on("pageerror", lambda error: note(str(error)))
    page.on("response", lambda r: note(f"HTTP {r.status} {r.url}") if r.status >= 400 else None)

    def visit(path: str) -> None:
        where[0] = path
        page.goto(base + path, wait_until="load")

    visit("/admin/login/")
    page.fill("#id_username", USERNAME)
    page.fill("#id_password", password)
    page.click("input[type=submit]")
    page.wait_for_selector("#content-main")
    links = dict.fromkeys(
        page.eval_on_selector_all("#content-main a", "a => a.map(x => x.getAttribute('href'))")
    )
    opened = 0
    for link in links:
        visit(link)
        opened += 1
        first = page.query_selector(CHANGE_LINK)
        href = first.get_attribute("href") if first else None
        if href and not link.endswith("/add/"):
            visit(href)
            opened += 1
    context.close()
    return opened, list(dict.fromkeys(problems))


def main(engines: list[str]) -> int:
    from playwright.sync_api import sync_playwright  # installed for this run only

    password = secrets.token_urlsafe(16)
    failed = False
    with run.running(
        lambda base: {"DJANGO_SETTINGS_MODULE": "e2e.browser_settings", "E2E_ORIGIN": base}
    ) as core:
        subprocess.run(  # noqa: S603 - fixed command
            [
                sys.executable,
                "manage.py",
                "createsuperuser",
                "--noinput",
                "--username",
                USERNAME,
                "--email",
                "e2e@example.com",
            ],
            cwd=run.ROOT,
            env=core.env | {"DJANGO_SUPERUSER_PASSWORD": password},
            check=True,
            stdout=subprocess.DEVNULL,
        )
        with sync_playwright() as playwright:
            for number, engine in enumerate(engines):
                browser = getattr(playwright, engine).launch()
                opened, problems = _walk(browser, core.base, password, f"198.51.100.{number + 1}")
                browser.close()
                failed = failed or bool(problems) or opened == 0
                print(f"{engine}: {opened} admin pages, {len(problems)} problems")
                for problem in problems:
                    print(f"  {problem}")
    return 1 if failed else 0


if __name__ == "__main__":
    os.environ.setdefault("NO_PROXY", "127.0.0.1,localhost")
    sys.exit(main(sys.argv[1:] or ["chromium", "firefox", "webkit"]))
