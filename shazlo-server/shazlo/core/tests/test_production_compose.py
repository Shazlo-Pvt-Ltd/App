"""Rules the production compose file keeps. What it does when run is deploy/smoke-test.sh's job."""

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

DEPLOY = Path(__file__).resolve().parents[3] / "deploy"
COMPOSE: dict[str, Any] = yaml.safe_load((DEPLOY / "docker-compose.prod.yml").read_text("utf-8"))
SERVICES: dict[str, dict[str, Any]] = COMPOSE["services"]
# The processes that run our code against the database.
APP = ["web", "worker", "worker-embeddings", "beat", "consumer"]

every_service = pytest.mark.parametrize("name", sorted(SERVICES))


def megabytes(size: str) -> float:
    """`768m`, or the default inside `${WEB_MEMORY:-768m}`."""
    match = re.fullmatch(r"(?:\$\{\w+:-)?(\d+)([mg])\}?", size)
    assert match, f"not a memory size: {size}"
    return int(match[1]) * (1024 if match[2] == "g" else 1)


@every_service
def test_images_are_pinned(name: str) -> None:
    image = SERVICES[name]["image"]
    if name in [*APP, "migrate"]:
        # Ours: the tag must be given. "latest" would deploy whatever was pushed last.
        assert re.fullmatch(r"\$\{IMAGE:\?[^}]+\}:\$\{IMAGE_TAG:\?[^}]+\}", image)
    else:
        version = r"\d+\.\d+\.\d+(-pg17)?"  # pgvector also names its Postgres
        assert re.fullmatch(rf"[\w./-]+:{version}@sha256:[0-9a-f]{{64}}", image), image


def test_the_base_images_are_pinned() -> None:
    lines = (DEPLOY / "Dockerfile").read_text("utf-8").splitlines()
    images = [line.split()[1] for line in lines if line.startswith("FROM")]
    assert len(images) == 2 and len(set(images)) == 1
    assert re.fullmatch(r"python:3\.13\.\d+-slim@sha256:[0-9a-f]{64}", images[0])


@every_service
def test_every_service_has_limits(name: str) -> None:
    """One container that leaks must not take the whole VM down with it."""
    service = SERVICES[name]
    assert megabytes(service["mem_limit"]) > 0
    assert service["pids_limit"] > 0
    assert service["logging"]["options"]["max-size"]


@pytest.mark.parametrize("role", ["state", "cache"])
def test_redis_refuses_or_evicts_before_its_container_is_killed(role: str) -> None:
    """Above its memory limit a container is killed, and with it queued tasks. Redis has to stop
    growing first; the AOF rewrite of redis-state needs room for a copy as well."""
    conf = (DEPLOY / f"redis-{role}.conf").read_text("utf-8")
    match = re.search(r"^maxmemory (\d+)mb$", conf, re.M)
    assert match, "no maxmemory"
    room = 2 if "appendonly yes" in conf else 1.25
    assert int(match[1]) * room <= megabytes(SERVICES[f"redis-{role}"]["mem_limit"])


@pytest.mark.parametrize("name", APP)
def test_nothing_runs_our_code_before_the_migrations_are_in(name: str) -> None:
    wanted = {"condition": "service_completed_successfully"}
    assert SERVICES[name]["depends_on"]["migrate"] == wanted


def test_migrations_run_once_and_as_the_owner_of_the_schema() -> None:
    migrate = SERVICES["migrate"]
    assert migrate["restart"] == "no"
    assert "migrate" not in migrate["depends_on"]
    # Only this container may see the owner's password (deploy/db-roles.sql).
    assert {"path": ".env.migrate", "required": False} in migrate["env_file"]
    others = {name: s.get("env_file") for name, s in SERVICES.items() if name != "migrate"}
    assert ".env.migrate" not in str(others)


@pytest.mark.parametrize("name", [*APP, "migrate"])
def test_our_processes_cannot_gain_privileges(name: str) -> None:
    assert SERVICES[name]["cap_drop"] == ["ALL"]
    assert SERVICES[name]["security_opt"] == ["no-new-privileges:true"]


@pytest.mark.parametrize("name", ["web", "worker", "worker-embeddings"])
def test_a_deploy_lets_running_work_finish(name: str) -> None:
    """Docker kills a stopping container after 10 seconds; gunicorn alone takes up to 30."""
    assert int(SERVICES[name]["stop_grace_period"].removesuffix("s")) > 30


def test_the_number_of_processes_does_not_depend_on_the_machine() -> None:
    """The default is one per CPU, which a fixed memory limit would not fit on a larger VM."""
    assert "WEB_CONCURRENCY" in SERVICES["web"]["environment"]
    for name in ("worker", "worker-embeddings"):
        assert any(str(part).startswith("--concurrency=") for part in SERVICES[name]["command"])


def test_customers_do_not_wait_for_a_database_that_is_away_but_background_work_does() -> None:
    """A page that hangs is worse than one that says so; a failed task may not be tried again."""
    timeouts = {
        name: service["environment"]["DB_POOL_TIMEOUT"]
        for name, service in SERVICES.items()
        if "DB_POOL_TIMEOUT" in service.get("environment", {})
    }
    assert timeouts.pop("web") == 5
    assert timeouts == dict.fromkeys([*(set(APP) - {"web"}), "migrate"], 30)
