"""End-to-end run of Core as production runs it.

Starts gunicorn (deploy/gunicorn.conf.py) and a Celery worker with production settings
against a real Postgres and Redis, then plays whole customer journeys over HTTP using only the
documents in the app build's persisted-documents.json, plus the vendor service's signed commands.
Every operation the app can send must be run at least once.

Usage, from shazlo-server/, with DATABASE_URL naming an empty database that may be written to:

    DATABASE_URL=postgres://... REDIS_URL=redis://localhost:6379 uv run python -m e2e.run

README: "End-to-end run".
"""

import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import httpx

from e2e import journeys, services
from e2e.client import Documents, Vendor

ROOT = Path(__file__).resolve().parent.parent
APP_DOCUMENTS = ROOT.parent / "app-expo/src/infrastructure/graphql/gql/persisted-documents.json"
# The release step (app-expo/docs/architecture.md section 20), done here and undone afterwards.
RELEASE_COPY = ROOT / "shazlo/api/persisted_documents/zz-e2e-app.json"


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _environment(fake: str, vendor_secret: str, publishing_secret: str) -> dict[str, str]:
    redis = os.environ.get("REDIS_URL", "redis://localhost:6379").rstrip("/")
    return {
        **os.environ,
        "DJANGO_SETTINGS_MODULE": "e2e.settings",
        "DJANGO_SECRET_KEY": secrets.token_urlsafe(48),
        "DJANGO_ALLOWED_HOSTS": "127.0.0.1,localhost",
        "DJANGO_DEBUG": "false",
        "REDIS_STATE_URL": f"{redis}/5",
        "REDIS_CACHE_URL": f"{redis}/6",
        "CELERY_BROKER_URL": f"{redis}/7",
        "RATE_LIMIT_KEY_PREFIX": f"e2e-{secrets.token_hex(4)}",
        "FIREBASE_PROJECT_ID": services.PROJECT_ID,
        "FIREBASE_PROJECT_NUMBER": services.PROJECT_NUMBER,
        "FIREBASE_CERTS_URL": f"{fake}/certs",
        "FIREBASE_APP_CHECK_JWKS_URL": f"{fake}/jwks",
        "FIREBASE_SERVICE_ACCOUNT_FILE": "",
        "USE_MODAL": "true",
        "MODAL_EMBED_URL": f"{fake}/embed",
        "CLIENT_IP_HEADER": "CF-Connecting-IP",
        "INTERNAL_HMAC_SECRET_INBOUND": vendor_secret,
        "INTERNAL_HMAC_SECRET_OUTBOUND": secrets.token_urlsafe(48),
        "VENDOR_PUBLISHING_KEYS": f"k1={publishing_secret}",
        # The local proxy variables would send 127.0.0.1 calls somewhere else.
        "NO_PROXY": "127.0.0.1,localhost",
        "no_proxy": "127.0.0.1,localhost",
    }


def _manage(env: dict[str, str], *arguments: str) -> None:
    subprocess.run(  # noqa: S603 - fixed commands
        [sys.executable, "manage.py", *arguments],
        cwd=ROOT,
        env=env,
        check=True,
        stdout=subprocess.DEVNULL,
    )


def _wait_for(url: str, process: subprocess.Popen[bytes], log: Path) -> None:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if process.poll() is not None:
            break
        try:
            if httpx.get(url, headers={"X-Forwarded-Proto": "https"}, timeout=2).is_success:
                return
        except httpx.HTTPError:
            time.sleep(0.5)
    raise SystemExit(f"Core did not come up.\n{log.read_text()[-4000:]}")


@dataclass
class Core:
    """A running Core: its address, what signs calls to it, and where its logs are."""

    base: str
    identity: services.Identity
    documents: Path
    vendor_secret: str
    publishing_secret: str
    env: dict[str, str]
    logs: list[Path]
    fake: str  # where the stand-ins listen


@contextmanager
def running(extra: Callable[[str], dict[str, str]] = lambda base: {}) -> Iterator[Core]:
    """Core as production runs it, on an empty database, until the block ends. `extra` adds
    settings that need the address it listens on."""
    if not os.environ.get("DATABASE_URL"):
        raise SystemExit("Set DATABASE_URL to an empty database this run may write to.")
    documents_path = Path(os.environ.get("E2E_APP_DOCUMENTS", APP_DOCUMENTS))

    identity = services.Identity()
    fake = services.serve(identity)
    fake_url = f"http://127.0.0.1:{fake.server_address[1]}"
    vendor_secret = secrets.token_urlsafe(48)
    publishing_secret = secrets.token_hex(32)
    port = _free_port()
    base = f"http://127.0.0.1:{port}"
    env = _environment(fake_url, vendor_secret, publishing_secret) | extra(base)
    logs = Path(os.environ.get("E2E_LOG_DIR") or tempfile.mkdtemp(prefix="core-e2e-"))
    logs.mkdir(parents=True, exist_ok=True)

    processes: list[subprocess.Popen[bytes]] = []
    shutil.copyfile(documents_path, RELEASE_COPY)
    try:
        _manage(env, "migrate", "--noinput")
        _manage(env, "seed_demo_catalog", "--allow-non-debug", "--count", "60")
        _manage(env, "load_serviceable_pincodes")
        _manage(env, "collectstatic", "--noinput")

        web_log = logs / "web.log"
        worker_log = logs / "worker.log"
        commands = [
            (
                [
                    "gunicorn",
                    "-c",
                    "deploy/gunicorn.conf.py",
                    "--bind",
                    f"127.0.0.1:{port}",
                    "--workers",
                    "4",
                    "config.asgi:application",
                ],
                web_log,
            ),
            (
                [
                    "celery",
                    "-A",
                    "config",
                    "worker",
                    "--loglevel=INFO",
                    "--concurrency=2",
                    "-Q",
                    "default,notifications,embeddings",
                ],
                worker_log,
            ),
        ]
        for command, log in commands:
            with log.open("wb") as handle:
                processes.append(
                    subprocess.Popen(  # noqa: S603 - fixed commands
                        [sys.executable, "-m", *command],
                        cwd=ROOT,
                        env=env,
                        stdout=handle,
                        stderr=subprocess.STDOUT,
                        start_new_session=True,
                    )
                )
        _wait_for(f"{base}/healthz", processes[0], web_log)
        yield Core(
            base,
            identity,
            documents_path,
            vendor_secret,
            publishing_secret,
            env,
            [web_log, worker_log],
            fake_url,
        )
    finally:
        for process in processes:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
        for process in processes:
            try:
                process.wait(timeout=20)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
        RELEASE_COPY.unlink(missing_ok=True)
        fake.shutdown()


def main() -> int:
    with running() as core:
        report = journeys.Report()
        journeys.run_all(
            report,
            base=core.base,
            identity=core.identity,
            documents=Documents(core.documents),
            vendor=Vendor(core.base, core.vendor_secret, core.publishing_secret),
        )
        journeys.check_logs(report, core.logs)
        report.summary()
        print(f"Server logs: {core.logs[0].parent}")
        return 1 if report.failures else 0


if __name__ == "__main__":
    sys.exit(main())
