# One image, four process roles: web, worker, beat, consumer (see docker-compose.prod.yml).
FROM python:3.13.18-slim@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.1 /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev
COPY . .

FROM python:3.13.18-slim@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f
# /var/lib/shazlo is the one place the app user may write (beat keeps its schedule there; /app
# belongs to root). A named volume mounted on it keeps the image's ownership.
RUN useradd --create-home --uid 1000 app \
    && mkdir -p /var/lib/shazlo && chown app:app /var/lib/shazlo
WORKDIR /app
COPY --from=build --chown=app:app /app /app
ARG GIT_SHA=dev
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    DJANGO_SETTINGS_MODULE=config.django.production \
    APP_VERSION=$GIT_SHA
# Dummy values: collectstatic only needs the settings to import, and the production settings
# refuse to import without these (config/django/production.py). They exist only for this one
# command; none of them is kept in the image's environment. The two HMAC secrets must differ:
# production refuses to start when they are equal.
RUN DJANGO_SECRET_KEY=build DATABASE_URL=postgres://x@localhost/x \
    REDIS_STATE_URL=redis://localhost REDIS_CACHE_URL=redis://localhost CELERY_BROKER_URL=redis://localhost \
    FIREBASE_PROJECT_ID=build FIREBASE_PROJECT_NUMBER=0 CLIENT_IP_HEADER=REMOTE_ADDR \
    INTERNAL_HMAC_SECRET_INBOUND=build-only-not-a-secret-0000000000000000 \
    INTERNAL_HMAC_SECRET_OUTBOUND=build-only-not-a-secret-1111111111111111 \
    VENDOR_PUBLISHING_KEYS=build=build-only-not-a-secret-2222222222222222 \
    python manage.py collectstatic --noinput
USER app
EXPOSE 8000
CMD ["gunicorn", "config.asgi:application", "-c", "deploy/gunicorn.conf.py"]
