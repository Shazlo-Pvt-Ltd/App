"""Load test for the authenticated request path (docs/auth-firebase-design.md, section 2).

It answers: how fast is a request that carries a Firebase token, and how much database work
does authentication cost? Everything is self-contained and local:

- a throwaway RSA key signs the tokens, and a tiny local server stands in for Google's
  public-key endpoint, so no real Firebase project or network is involved
- a separate database (shazlo_loadtest) and Redis database numbers are used, so development
  data is never touched
- the real ASGI server (uvicorn) runs with the production settings, rate limits off

Run from the shazlo-server folder with Postgres and both Redis instances up:

    uv run python loadtest/auth_load.py
    uv run python loadtest/auth_load.py --users 5000 --seconds 15 --levels 1,16,64

The numbers are for comparing changes on one machine, not a promise about production: the
database, Redis, the load generator and the server all share this computer.
"""

import argparse
import asyncio
import itertools
import json
import logging
import os
import subprocess
import sys
import threading
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import httpx
import psycopg
import redis
import redis.asyncio as aredis

logging.getLogger("httpx").setLevel(logging.WARNING)  # one line per request is noise

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

DB_NAME = "shazlo_loadtest"
DB_ADMIN_URL = "postgresql://shazlo:shazlo@localhost:5433/postgres"
DB_URL = f"postgres://shazlo:shazlo@localhost:5433/{DB_NAME}"
REDIS_STATE = "redis://localhost:6379/5"  # db 5 is used only by this script
REDIS_CACHE = "redis://localhost:6380/5"
ME_QUERY = "{ me { id role } }"
START_QUERY = "mutation { startSession { id } }"
PUBLIC_QUERY = "{ serverVersion }"
STATS_SETTLE_SECONDS = 11.0


# --- a stand-in for Google's public-key endpoint --------------------------------------


def start_key_server(certificates: dict[str, str]) -> tuple[ThreadingHTTPServer, int]:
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


# --- preparing the database and the tokens --------------------------------------------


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
        "OTEL_ENABLED": "false",
    }


def create_database() -> None:
    with psycopg.connect(DB_ADMIN_URL, autocommit=True) as connection:
        exists = connection.execute(
            "select 1 from pg_database where datname = %s", [DB_NAME]
        ).fetchone()
        if not exists:
            connection.execute(f'create database "{DB_NAME}"')  # type: ignore[call-overload]


def seed(user_count: int) -> list[tuple[str, str]]:
    """Fill the database with users, and return (token, firebase uid) for each."""
    import django

    django.setup()
    from django.core.management import call_command

    from shazlo.auth.tests import firebase_support as fb
    from shazlo.users.models import User

    call_command("migrate", verbosity=0)
    User.objects.all().delete()
    users: list[User] = []
    tokens: list[tuple[str, str]] = []
    for number in range(user_count):
        uid = f"load-uid-{number}"
        is_guest = number % 2 == 0
        users.append(
            User(
                id=uuid.uuid4(),
                username=f"load-{number}",
                external_auth_id=uid,
                is_guest=is_guest,
                email="" if is_guest else f"load{number}@example.com",
                phone=None if is_guest else f"+9190{number:08d}",
            )
        )
        tokens.append(
            (
                fb.mint(uid=uid, provider="anonymous")
                if is_guest
                else fb.mint(uid=uid, provider="phone", phone=f"+9190{number:08d}"),
                uid,
            )
        )
    User.objects.bulk_create(users, batch_size=500)
    return tokens


# --- authentication on its own --------------------------------------------------------


def percentile(samples: list[float], fraction: float) -> float:
    ordered = sorted(samples)
    return ordered[min(len(ordered) - 1, int(len(ordered) * fraction))] if ordered else 0.0


def measure_authentication(tokens: list[tuple[str, str]], calls: int, clients: int) -> str:
    """Time just the authentication step (verify the token, check the revocation floor, read
    the cached identity) with no HTTP, GraphQL or database row load around it. The server
    benchmark below cannot show this, because the web stack dominates its latency."""
    from shazlo.auth.session import resolve_principal

    pool = tokens[:50]

    async def timed(token: str) -> float:
        started = time.perf_counter()
        await resolve_principal(token)
        return (time.perf_counter() - started) * 1000

    async def run() -> tuple[list[float], float]:
        for token, _ in pool:
            await resolve_principal(token)  # the first call per person fills the cache
        samples: list[float] = []
        started = time.perf_counter()

        async def client(index: int) -> None:
            for call in range(calls // clients):
                samples.append(await timed(pool[(index + call) % len(pool)][0]))

        await asyncio.gather(*(client(i) for i in range(clients)))
        return samples, time.perf_counter() - started

    samples, seconds = asyncio.run(run())
    return (
        f"| {clients} | {len(samples)} | {len(samples) / seconds:.0f} "
        f"| {percentile(samples, 0.5):.2f} | {percentile(samples, 0.95):.2f} "
        f"| {percentile(samples, 0.99):.2f} |"
    )


# --- what this machine can do at all --------------------------------------------------

BARE_APP = """
import uvicorn


async def app(scope, receive, send):
    if scope["type"] != "http":
        return
    await send({"type": "http.response.start", "status": 200, "headers": []})
    await send({"type": "http.response.body", "body": b"ok"})


uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="error")
"""


def start_bare_server(port: int) -> subprocess.Popen[bytes]:
    """A server that answers every request with 'ok' and does nothing else: no Django, no
    database. Whatever it cannot do, this machine or the load generator cannot do."""
    return subprocess.Popen(  # noqa: S603  # our own Python and a fixed program
        [sys.executable, "-c", BARE_APP.replace("PORT", str(port))], cwd=ROOT
    )


# --- running the server ---------------------------------------------------------------


def start_server(env: dict[str, str], port: int, workers: int) -> subprocess.Popen[bytes]:
    return subprocess.Popen(  # noqa: S603  # fixed arguments only: our own Python and constants
        [
            sys.executable,
            "-m",
            "uvicorn",
            "config.asgi:application",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--workers",
            str(workers),
            "--log-level",
            "warning",
        ],
        cwd=ROOT,
        env={**os.environ, **env},
    )


def wait_until_ready(base: str, server: subprocess.Popen[bytes]) -> None:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if server.poll() is not None:
            raise SystemExit("the server stopped while starting; see its output above")
        try:
            if httpx.get(f"{base}/healthz", timeout=2).status_code == 200:
                return
        except httpx.HTTPError:
            time.sleep(0.5)
    raise SystemExit("the server did not become ready within 60 seconds")


# --- the load -------------------------------------------------------------------------


@dataclass
class Scenario:
    name: str
    query: str
    token: bool
    get_path: str | None = None  # a plain GET instead of a GraphQL POST
    before: Callable[[str], Awaitable[None]] | None = None  # runs outside the timed part


@dataclass
class Result:
    scenario: str
    concurrency: int
    requests: int
    errors: int
    seconds: float
    latencies_ms: list[float]
    transactions: int

    def percentile(self, fraction: float) -> float:
        ordered = sorted(self.latencies_ms)
        return ordered[min(len(ordered) - 1, int(len(ordered) * fraction))] if ordered else 0.0


def database_transactions() -> int:
    with psycopg.connect(DB_URL, autocommit=True) as connection:
        row = connection.execute(
            "select xact_commit + xact_rollback from pg_stat_database where datname = %s",
            [DB_NAME],
        ).fetchone()
    return int(row[0]) if row else 0


async def run(
    client: httpx.AsyncClient,
    base: str,
    scenario: Scenario,
    tokens: list[tuple[str, str]],
    concurrency: int,
    seconds: float,
) -> Result:
    counter = itertools.count()
    latencies: list[float] = []
    errors = 0
    deadline = time.perf_counter() + seconds

    async def worker() -> None:
        nonlocal errors
        while time.perf_counter() < deadline:
            token, uid = tokens[next(counter) % len(tokens)]
            if scenario.before is not None:
                await scenario.before(uid)
            headers = {"Authorization": f"Bearer {token}"} if scenario.token else {}
            started = time.perf_counter()
            try:
                if scenario.get_path is not None:
                    response = await client.get(f"{base}{scenario.get_path}")
                else:
                    response = await client.post(
                        f"{base}/graphql", json={"query": scenario.query}, headers=headers
                    )
            except httpx.HTTPError:
                errors += 1  # a dropped or refused connection is a result, not a crash
                continue
            elapsed = (time.perf_counter() - started) * 1000
            failed = response.status_code != 200 or (
                scenario.get_path is None and "errors" in response.json()
            )
            errors += failed
            latencies.append(elapsed)

    before = database_transactions()
    started_at = time.perf_counter()
    await asyncio.gather(*(worker() for _ in range(concurrency)))
    seconds_taken = time.perf_counter() - started_at
    # Postgres publishes the counters of an idle connection only after about 10 seconds, so
    # reading sooner would give bursty, meaningless numbers.
    await asyncio.sleep(STATS_SETTLE_SECONDS)
    return Result(
        scenario.name,
        concurrency,
        len(latencies) + errors,
        errors,
        seconds_taken,
        latencies,
        database_transactions() - before,
    )


async def sanity_check(client: httpx.AsyncClient, base: str, tokens: list[tuple[str, str]]) -> None:
    """Stop early, with a clear message, if the setup is wrong. Numbers measured while every
    request fails would look like a result and mean nothing."""
    for token, uid in tokens[:2]:  # the first two seeded users: one guest, one customer
        response = await client.post(
            f"{base}/graphql",
            json={"query": ME_QUERY},
            headers={"Authorization": f"Bearer {token}"},
        )
        body = response.json()
        if response.status_code != 200 or "errors" in body:
            raise SystemExit(f"sanity check failed for {uid}: {response.status_code} {body}")


async def warm_identity_cache(
    client: httpx.AsyncClient, base: str, tokens: list[tuple[str, str]]
) -> None:
    semaphore = asyncio.Semaphore(32)

    async def one(token: str) -> None:
        async with semaphore:
            await client.post(
                f"{base}/graphql",
                json={"query": ME_QUERY},
                headers={"Authorization": f"Bearer {token}"},
            )

    await asyncio.gather(*(one(token) for token, _ in tokens))


def report(results: list[Result]) -> str:
    lines = [
        "| Scenario | Concurrency | Requests | Errors | Req/s | p50 ms | p95 ms | p99 ms "
        "| DB transactions per request |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in results:
        per_request = r.transactions / r.requests if r.requests else 0
        lines.append(
            f"| {r.scenario} | {r.concurrency} | {r.requests} | {r.errors} "
            f"| {r.requests / r.seconds:.0f} | {r.percentile(0.5):.1f} "
            f"| {r.percentile(0.95):.1f} | {r.percentile(0.99):.1f} | {per_request:.2f} |"
        )
    return "\n".join(lines)


async def main_async(args: argparse.Namespace, tokens: list[tuple[str, str]], base: str) -> str:
    cache = aredis.from_url(REDIS_CACHE)

    async def forget(uid: str) -> None:
        await cache.delete(f"auth:id:{uid}")

    scenarios = [
        Scenario("GET /healthz (no GraphQL)", "", token=False, get_path="/healthz"),
        Scenario("public field (no token)", PUBLIC_QUERY, token=False),
        Scenario("me, identity cached", ME_QUERY, token=True),
        Scenario("me, cache empty (Postgres lookup)", ME_QUERY, token=True, before=forget),
        Scenario("startSession, existing user", START_QUERY, token=True),
    ]
    results: list[Result] = []
    limits = httpx.Limits(max_connections=max(args.levels) * 2)
    async with httpx.AsyncClient(limits=limits, timeout=30) as client:
        await sanity_check(client, base, tokens)
        await warm_identity_cache(client, base, tokens)
    await asyncio.sleep(STATS_SETTLE_SECONDS)  # so warm-up work is not counted in step one
    for scenario in scenarios:
        for level in args.levels:
            # a new client for every step: connections the server closed while we waited are
            # never reused, and one step cannot affect the next
            async with httpx.AsyncClient(
                limits=httpx.Limits(max_connections=level * 2), timeout=30
            ) as client:
                result = await run(client, base, scenario, tokens, level, args.seconds)
            results.append(result)
            print(
                f"  {scenario.name} x{level}: {result.requests / result.seconds:.0f} req/s, "
                f"p95 {result.percentile(0.95):.1f} ms, errors {result.errors}",
                flush=True,
            )
    await cache.aclose()
    return report(results)


async def measure_floor(args: argparse.Namespace) -> str:
    floor_port = args.port + 1
    server = start_bare_server(floor_port)
    base = f"http://127.0.0.1:{floor_port}"
    try:
        wait_until_ready(base, server)
        rows: list[Result] = []
        for level in args.levels:
            async with httpx.AsyncClient(
                limits=httpx.Limits(max_connections=level * 2), timeout=30
            ) as client:
                scenario = Scenario("machine floor: bare server, no Django", "", False, "/")
                rows.append(await run(client, base, scenario, [("", "")], level, args.seconds))
        return report(rows)
    finally:
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--users", type=int, default=2000, help="users and tokens to seed")
    parser.add_argument("--seconds", type=float, default=8, help="how long each step runs")
    parser.add_argument(
        "--levels",
        type=lambda text: [int(part) for part in text.split(",")],
        default=[1, 8, 32],
        help="concurrent clients, comma separated",
    )
    parser.add_argument("--workers", type=int, default=1, help="server worker processes")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    from shazlo.auth.tests import firebase_support as fb

    key_server, key_port = start_key_server({"kid-1": fb.certificate_pem()})
    env = environment(key_port, fb.PROJECT_ID)  # the audience the test tokens are minted for
    os.environ.update(env)
    server: subprocess.Popen[bytes] | None = None
    try:
        create_database()
        print(f"seeding {args.users} users...", flush=True)
        tokens = seed(args.users)
        redis.Redis.from_url(REDIS_STATE).flushdb()  # only db 5, which only this script uses
        redis.Redis.from_url(REDIS_CACHE).flushdb()
        auth_rows = [measure_authentication(tokens, 3000, clients) for clients in (1, 16)]
        redis.Redis.from_url(REDIS_CACHE).flushdb()  # leave the HTTP scenarios a clean start
        base = f"http://127.0.0.1:{args.port}"
        print(f"starting the server ({args.workers} worker)...", flush=True)
        server = start_server(env, args.port, args.workers)
        wait_until_ready(base, server)
        print("running...", flush=True)
        table = asyncio.run(main_async(args, tokens, base))
        floor = asyncio.run(measure_floor(args))
        print(
            "\nAuthentication alone, identity cached (in-process, milliseconds per call)\n"
            "| Concurrent callers | Calls | Calls/s | p50 ms | p95 ms | p99 ms |\n"
            "| --- | --- | --- | --- | --- | --- |\n" + "\n".join(auth_rows)
        )
        print("\nThrough the real server (one worker)\n" + table)
        print(
            "\nThe machine floor (what this computer and this load generator can do at all)\n"
            + floor
            + "\nLatency and requests per second above are bounded by this floor, so they "
            "say little about capacity. Database transactions per request and the in-process "
            "authentication timings do not depend on it."
        )
    finally:
        if server is not None:
            server.terminate()
            try:
                server.wait(timeout=15)
            except subprocess.TimeoutExpired:
                server.kill()
        key_server.shutdown()
        redis.Redis.from_url(REDIS_STATE).flushdb()
        redis.Redis.from_url(REDIS_CACHE).flushdb()


if __name__ == "__main__":
    main()
