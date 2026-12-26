"""What both load tests need: a throwaway database, tokens Core accepts, and the real server.

Everything is local. A throwaway RSA key signs the Firebase tokens and a tiny server stands in for
Google's public-key endpoint. The database (shazlo_loadtest) and the Redis database numbers are
used by the load tests only, so development data is never touched.
"""

import json
import logging
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from collections import Counter
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import IO, Any

import httpx
import psycopg
import redis

logging.getLogger("httpx").setLevel(logging.WARNING)  # one line per request is noise

ROOT = Path(__file__).resolve().parent.parent
APP_DOCUMENTS = ROOT.parent / "app-expo/src/infrastructure/graphql/gql/persisted-documents.json"
DB_NAME = "shazlo_loadtest"
DB_ADMIN_URL = "postgresql://shazlo:shazlo@localhost:5433/postgres"
DB_URL = f"postgres://shazlo:shazlo@localhost:5433/{DB_NAME}"
REDIS_STATE = "redis://localhost:6379/5"  # db 5 is used only by the load tests
REDIS_CACHE = "redis://localhost:6380/5"


def document_ids() -> dict[str, str]:
    """The id of every query and mutation the app can send, by operation name."""
    ids = {}
    for key, text in json.loads(APP_DOCUMENTS.read_text("utf-8")).items():
        match = re.search(r"\b(?:query|mutation) (\w+)", text)
        if match is None:
            raise SystemExit(f"no operation in {key} of {APP_DOCUMENTS}")
        ids[match[1]] = key
    return ids


def request_body(document: str, variables: dict[str, Any] | None = None) -> dict[str, Any]:
    """The JSON the app sends for one operation: its id, never its text."""
    return {
        "variables": variables or {},
        "extensions": {"persistedQuery": {"version": 1, "sha256Hash": document}},
    }


def percentile(samples: Sequence[float], fraction: float) -> float:
    ordered = sorted(samples)
    return ordered[min(len(ordered) - 1, int(len(ordered) * fraction))] if ordered else 0.0


def start_key_server(certificates: dict[str, str]) -> tuple[ThreadingHTTPServer, int]:
    """A stand-in for Google's public-key endpoint."""
    body = json.dumps(certificates).encode()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "public, max-age=3600")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return  # keep the output readable

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, int(server.server_address[1])


def environment(key_port: int, project_id: str) -> dict[str, str]:
    long_secret = "loadtest-secret-" + "x" * 40
    return {
        "DJANGO_SETTINGS_MODULE": "config.django.production",
        "DJANGO_SECRET_KEY": "loadtest-django-secret-" + "x" * 60,
        "DJANGO_ALLOWED_HOSTS": "127.0.0.1,localhost",
        "DJANGO_SECURE_SSL_REDIRECT": "false",
        "DATABASE_URL": DB_URL,
        "REDIS_STATE_URL": REDIS_STATE,
        "REDIS_CACHE_URL": REDIS_CACHE,
        "CELERY_BROKER_URL": "redis://localhost:6379/6",
        "FIREBASE_PROJECT_ID": project_id,
        "FIREBASE_CERTS_URL": f"http://127.0.0.1:{key_port}/certs",
        "CLIENT_IP_HEADER": "REMOTE_ADDR",
        "RATE_LIMITS_ENABLED": "false",
        "INTERNAL_HMAC_SECRET_INBOUND": long_secret,
        "INTERNAL_HMAC_SECRET_OUTBOUND": long_secret + "-outbound",  # production needs two
        "VENDOR_PUBLISHING_KEYS": f"k1={long_secret}-publishing",
        "FIREBASE_PROJECT_NUMBER": "1",
        "OTEL_ENABLED": "false",
    }


def create_database() -> None:
    """An empty database every time: what an earlier run left would change the numbers."""
    with psycopg.connect(DB_ADMIN_URL, autocommit=True) as connection:
        connection.execute(f'drop database if exists "{DB_NAME}" with (force)')
        connection.execute(f'create database "{DB_NAME}"')


def flush_redis() -> None:
    for url in (REDIS_STATE, REDIS_CACHE, "redis://localhost:6379/6"):
        redis.Redis.from_url(url).flushdb()


def wait_until_ready(base: str, server: subprocess.Popen[bytes]) -> None:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if server.poll() is not None:
            raise SystemExit("the server stopped while starting; see the errors below")
        try:
            if httpx.get(f"{base}/healthz", timeout=2).status_code == 200:
                return
        except httpx.HTTPError:
            time.sleep(0.5)
    raise SystemExit("the server did not become ready within 60 seconds")


def print_errors(log: IO[bytes]) -> None:
    log.seek(0)
    bad = Counter(
        line.decode(errors="replace").partition(', "app_version"')[0][:300]
        for line in log
        if b'"level": "error"' in line or b"Error: " in line
    )
    for line, times in bad.most_common(10):
        print(f"SERVER ERROR  {times} x {line.strip()}")


def stop(server: subprocess.Popen[bytes]) -> None:
    server.terminate()
    try:
        server.wait(timeout=15)
    except subprocess.TimeoutExpired:
        server.kill()


@contextmanager
def running(env: dict[str, str], port: int, workers: int) -> Iterator[subprocess.Popen[bytes]]:
    """Core as production runs it: gunicorn, with production's own configuration file."""
    if os.name == "nt":  # gunicorn does not run on Windows
        command = ["uvicorn", "loadtest.server:application", "--port", str(port)]
        command += ["--workers", str(workers), "--log-level", "warning"]
    else:
        command = ["gunicorn", "loadtest.server:application", "-c", "deploy/gunicorn.conf.py"]
        command += ["--bind", f"127.0.0.1:{port}", "--workers", str(workers)]
    # One log line for each request, as in production; shown only if something goes wrong.
    with tempfile.TemporaryFile() as log:
        server = subprocess.Popen(  # noqa: S603  # our own Python and fixed arguments
            [sys.executable, "-m", *command],
            cwd=ROOT,
            env={**os.environ, **env},
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            wait_until_ready(f"http://127.0.0.1:{port}", server)
            yield server
        finally:
            stop(server)
            print_errors(log)
