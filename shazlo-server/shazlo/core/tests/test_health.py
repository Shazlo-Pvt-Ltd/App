"""/healthz and /readyz: what the uptime check and the alerts believe."""

from collections.abc import Iterator

import psycopg
import pytest
from django.conf import settings
from django.db import connection
from django.test import Client

from shazlo.core import redis


@pytest.fixture
def lost_connection(transactional_db: None) -> Iterator[None]:
    """Postgres has gone away under a connection this process still holds."""
    connection.ensure_connection()
    params = connection.get_connection_params()
    pid = connection.connection.info.backend_pid
    names = ("host", "port", "user", "password", "dbname")
    login = {name: params[name] for name in names if params.get(name)}
    with psycopg.connect(**login, autocommit=True) as other:
        other.execute("SELECT pg_terminate_backend(%s, 5000)", [pid])
    yield
    connection.close()


@pytest.mark.django_db
def test_ready_when_postgres_and_redis_answer(client: Client) -> None:
    response = client.get("/readyz")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "postgres": "ok", "redis_state": "ok"}


def test_not_ready_when_postgres_is_gone(client: Client, lost_connection: None) -> None:
    """It answered "ok" for as long as an old connection was lying in the pool."""
    response = client.get("/readyz")
    assert response.status_code == 503
    assert response.json() == {
        "status": "degraded",
        "postgres": "unavailable",
        "redis_state": "ok",
    }


@pytest.mark.django_db
def test_not_ready_when_redis_is_gone(client: Client, monkeypatch: pytest.MonkeyPatch) -> None:
    def down() -> None:
        raise ConnectionError

    monkeypatch.setattr(redis, "state", down)
    response = client.get("/readyz")
    assert (response.status_code, response.json()["redis_state"]) == (503, "unavailable")


def test_alive_even_without_postgres(client: Client, lost_connection: None) -> None:
    """Restarting the process would not bring Postgres back."""
    assert client.get("/healthz").status_code == 200


def test_a_connection_is_tried_before_a_request_gets_it() -> None:
    """Otherwise requests after a Postgres restart fail until the pool has no old ones left."""
    assert settings.DATABASES["default"]["CONN_HEALTH_CHECKS"] is True
