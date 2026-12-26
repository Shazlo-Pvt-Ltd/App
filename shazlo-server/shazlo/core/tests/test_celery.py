"""The Celery set-up: queues, routing, the beat schedule and the per-task log line."""

import logging

import pytest
from celery import Celery, shared_task

from config import celery as celery_config
from config.celery import app


def registered_tasks() -> set[str]:
    app.loader.import_default_modules()
    return set(app.tasks)


def test_there_are_three_queues() -> None:
    assert {q.name for q in app.conf.task_queues} == {"default", "notifications", "embeddings"}
    assert app.conf.task_default_queue == "default"


def test_embedding_jobs_go_to_their_own_queue_and_everything_else_to_default() -> None:
    route = app.amqp.router.route
    assert route({}, "shazlo.catalog.tasks.embed_product")["queue"].name == "embeddings"
    assert route({}, "shazlo.auth.tasks.sweep_firebase_deletions")["queue"].name == "default"


def test_push_messages_have_their_own_queue_so_a_backlog_elsewhere_cannot_delay_them() -> None:
    route = app.amqp.router.route
    assert route({}, "shazlo.orders.tasks.notify_order")["queue"].name == "notifications"
    assert route({}, "shazlo.orders.tasks.send_push")["queue"].name == "notifications"


def test_every_route_and_schedule_entry_names_a_task_that_exists() -> None:
    tasks = registered_tasks()
    for name in app.conf.task_routes:
        assert name in tasks, f"route for a task that does not exist: {name}"
    for entry in app.conf.beat_schedule.values():
        assert entry["task"] in tasks, f"scheduled task that does not exist: {entry['task']}"


def test_the_firebase_deletion_sweep_runs_every_ten_minutes() -> None:
    entry = app.conf.beat_schedule["finish-pending-firebase-deletions"]
    assert entry["schedule"] == 600.0


@shared_task
def _ok() -> str:
    return "fine"


@shared_task
def _broken() -> None:
    raise ValueError("boom")


def messages(caplog: pytest.LogCaptureFixture, logger: str = "shazlo.tasks") -> list[dict]:
    return [r.msg for r in caplog.records if r.name == logger and isinstance(r.msg, dict)]


def test_a_task_that_succeeds_logs_its_name_outcome_and_duration(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.INFO):
        _ok.apply()
    (line,) = [m for m in messages(caplog) if m.get("task", "").endswith("_ok")]
    assert line["outcome"] == "succeeded"
    assert isinstance(line["duration_ms"], int)
    assert line["task_id"]


def test_a_task_that_fails_logs_the_error_type(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO):
        _broken.apply()
    (line,) = [m for m in messages(caplog) if m.get("task", "").endswith("_broken")]
    assert line["outcome"] == "failed"
    assert line["error"] == "ValueError"


def test_every_run_is_counted_by_task_and_outcome(monkeypatch: pytest.MonkeyPatch) -> None:
    counted: list[dict[str, str]] = []

    class Counter:
        def add(self, amount: int, attributes: dict[str, str]) -> None:
            assert amount == 1
            counted.append(attributes)

    monkeypatch.setattr(celery_config, "TASK_RUNS", Counter())
    _ok.apply()
    _broken.apply()
    assert [(c["task"].rsplit(".", 1)[1], c["outcome"]) for c in counted] == [
        ("_ok", "succeeded"),
        ("_broken", "failed"),
    ]


def test_the_celery_app_in_use_is_the_projects_one() -> None:
    assert isinstance(app, Celery)
    assert app.main == "shazlo"
