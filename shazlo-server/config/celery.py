import os
import time
from typing import Any

import structlog
from celery import Celery
from celery.signals import (
    beat_init,
    task_failure,
    task_prerun,
    task_retry,
    task_success,
    worker_process_init,
)

from shazlo.core.observability.metrics import meter

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.django.local")

app = Celery("shazlo")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()


# Prefork children don't inherit the parent's exporter/log-listener threads,
# so each child sets up observability itself.
@worker_process_init.connect
def _init_worker(**_: object) -> None:
    from shazlo.core.observability import setup

    setup("shazlo-worker")


@beat_init.connect
def _init_beat(**_: object) -> None:
    from shazlo.api import monitoring
    from shazlo.core.observability import setup

    setup("shazlo-beat")
    monitoring.register(meter)


TASK_RUNS = meter.create_counter(
    "tasks.runs",
    unit="{run}",
    description="Celery task runs by task and outcome (succeeded, retry, failed)",
)

# One log line per task run, whatever the task: name, id, outcome and how long it took.
_task_log = structlog.get_logger("shazlo.tasks")
_started: dict[str, float] = {}


@task_prerun.connect
def _task_started(task_id: str | None = None, **_: Any) -> None:
    if task_id:
        _started[task_id] = time.monotonic()


def _log_outcome(
    level: str, task_id: str | None, task_name: str, outcome: str, **fields: Any
) -> None:
    TASK_RUNS.add(1, {"task": task_name, "outcome": outcome})
    began = _started.pop(task_id, None) if task_id else None
    duration_ms = round((time.monotonic() - began) * 1000) if began is not None else None
    getattr(_task_log, level)(
        "task " + outcome,
        task=task_name,
        task_id=task_id,
        outcome=outcome,
        duration_ms=duration_ms,
        **fields,
    )


@task_success.connect
def _task_succeeded(sender: Any = None, **_: Any) -> None:
    request = getattr(sender, "request", None)
    _log_outcome("info", getattr(request, "id", None), getattr(sender, "name", "?"), "succeeded")


@task_retry.connect
def _task_retrying(sender: Any = None, request: Any = None, reason: Any = None, **_: Any) -> None:
    _log_outcome(
        "warning",
        getattr(request, "id", None),
        getattr(sender, "name", "?"),
        "retry",
        reason=str(reason),
    )


@task_failure.connect
def _task_failed(
    sender: Any = None, task_id: str | None = None, exception: Any = None, **_: Any
) -> None:
    _log_outcome(
        "error", task_id, getattr(sender, "name", "?"), "failed", error=type(exception).__name__
    )
