# shazlo-server

Django 6 · Strawberry GraphQL (app) · Django Ninja REST (webhooks, public and internal routes) · Postgres with pgvector · Redis ×2 · Celery · OpenTelemetry.

## Run locally

```bash
cp .env.example .env
make up          # postgres (pgvector, port 5433), redis-state, redis-cache
make install     # uv sync + pre-commit
make migrate
make run         # http://localhost:8000/graphql (GraphiQL), /api/v1/docs, /admin/
make worker      # celery, separate terminal
```

`make test`, `make lint`, `make fmt`, `make typecheck`, `make schema`.

## Layout

```
config/            settings (django/{base,local,production,test}.py + settings/*.py), urls, asgi, celery
shazlo/core/       BaseModel, ApplicationError, redis clients, health, observability/
shazlo/api/        the edge: GraphQL schema, Ninja API, persisted queries. No business logic.
shazlo/<domain>/   users, auth, catalog, feed, orders (closets and the rest follow the build plan)
shazlo/integrations/  thin third-party clients (modal, r2, razorpay, whatsapp, google)
deploy/            Dockerfile, prod compose, gunicorn, Caddy, Redis confs, OTel collector
```

## Conventions

| File | Role | Rule |
|---|---|---|
| `graphql.py` / `apis.py` / `webhooks.py` | controller | parse input, call a service/selector. No ORM, no Redis. |
| `services.py` | writes + business logic | `<entity>_<action>` (`order_place`). May call other domains' **services**, never their selectors/stores. |
| `selectors.py` | reads | `<entity>_<action>` (`product_list_for_feed`). |
| `store.py` | Redis repository | only where data lives in Redis (feed, auth, orders). |
| `tasks.py` | Celery | thin: load data, call a service. Must be idempotent (acks_late). Trigger with `transaction.on_commit`. |
| `models.py` | schema | extend `core.models.BaseModel` (uuid pk, timestamps). Constraints in the DB. |

- Expected errors: raise `ApplicationError(message, extra)`. Anything else is a 500 and gets reported.
- Module boundaries are enforced by import-linter (`uv run lint-imports`, part of `make lint` and CI): layers only depend downward, and pure logic (`feed/taste.py`, `feed/mix.py`) imports no framework.
- Pre-commit lives at the monorepo root and runs ruff, mypy and import-linter for `shazlo-server/` only (`make install` sets it up).
- Integrations are off unless `USE_<X>=true`.
- The `auth` app's label is `shazlo_auth` (clashes with `django.contrib.auth` otherwise).

## Processes (one image)

| Role | Command |
|---|---|
| web | `gunicorn config.asgi:application -c deploy/gunicorn.conf.py` |
| worker | `celery -A config worker` |
| beat | `celery -A config beat` (exactly one) |
| consumer | `python manage.py consume_swipes` (compose profile `consumer`, off until implemented) |

## Observability

- Logs: structlog JSON on stdout through a `QueueHandler`, so the write happens on a listener thread. Every line carries `request_id`, `app_version`, `trace_id`/`span_id`. Sensitive keys are redacted.
- Traces/metrics: OTLP → `otel-collector` → backend. Set up **per process after fork** (gunicorn `post_fork`, celery `worker_process_init`/`beat_init`, command `handle()`), never at import time.
- Alerts, dashboard and a Grafana to try them in: `deploy/monitoring/`. What to do when one rings: [`docs/runbooks/monitoring.md`](../docs/runbooks/monitoring.md). A new gauge goes in `shazlo/api/monitoring.py`, with an alert.
- The app sends 100% of traces; the collector's tail sampling keeps all errors, everything >500 ms, and 10% of the rest.

## GraphQL contract (client repo)

- `schema.graphql` is committed; CI fails if it is stale (`make schema`).
- On PRs, CI checks `schema.graphql` for breaking changes against the base branch (`python -m shazlo.api.schema_compat <old> <new>`, built on graphql-core). Deprecate a field first, then remove it once old app versions are gone.
- Release order: server first, then the app build that uses it.

## Smoke test of the production image

Unit tests never build the image or start gunicorn, Celery or beat. CI (`image` job) does, and you can run the same thing locally with Docker:

```bash
docker build -f deploy/Dockerfile -t shazlo-server:smoke .
IMAGE=shazlo-server IMAGE_TAG=smoke deploy/smoke-test.sh
```

It deploys `deploy/docker-compose.prod.yml` with `deploy/deploy.sh`, plus a throwaway Postgres with the roles of `deploy/db-roles.sql`. It then checks that the app's own role cannot change the schema, that Caddy serves the API, lets only Cloudflare in and keeps `/internal` closed, that both workers run every beat task, that a deploy whose migrations fail leaves the running version serving, that one with a crashing worker fails, and that nothing restarts.

## End-to-end run

Core as production runs it: production settings, gunicorn with `deploy/gunicorn.conf.py`, a Celery worker, and a real Postgres (with pgvector) and Redis. It plays customer journeys over HTTP using only the documents in the app build's `persisted-documents.json`, plus the vendor side's published events and signed commands. Firebase and the embedding service are stand-ins started by the run.

```bash
# DATABASE_URL must name an empty database: the run migrates it and writes to it.
DATABASE_URL=postgres://... REDIS_URL=redis://localhost:6379 uv run python -m e2e.run
```

CI runs it on every change to `shazlo-server/` or to the app's documents (`core-ci`, job `e2e`), and then opens every page of the admin in Chromium, Firefox and WebKit (`python -m e2e.browsers`; WebKit on Linux is Safari's engine, not Safari itself). It fails when a journey fails, when an operation the app can send was never run, or when a server log has a traceback or an error. `E2E_APP_DOCUMENTS` points it at another build's documents; `E2E_LOG_DIR` keeps the logs. It does not cover Razorpay (online payment is off) or push notifications.

The same Core can also serve the app's own screens: `python -m e2e.app` starts it and runs the suite in `app-expo/e2e` (needs `npm ci` there). The suite's vendor side, publishing a shop and delivering an order, is a small server in `e2e/app.py` that signs as the vendor portal and service do. CI: `app-core-e2e`, on every change to either side.

## Deploy

`core-ci` on `main` → image `ghcr.io/<org>/shazlo-server:<sha>` → SSH to the VM → `/srv/shazlo/deploy.sh <sha>`, which runs the migrations and only then replaces the containers. Steps, rollback and the files the VM needs: [`docs/runbooks/deploy.md`](../docs/runbooks/deploy.md).
The VM's `/srv/shazlo` holds `deploy/*` plus a `.env` (with `IMAGE=ghcr.io/<org>/shazlo-server`) and `certs/` (Cloudflare origin cert, and the CA of the certificate Cloudflare presents to us). Postgres is managed, not in compose.
