"""Logging setup in a process whose sys.stdout has been replaced (a Celery worker)."""

import io
import json
import logging
import sys
from collections.abc import Iterator
from unittest.mock import Mock

import pytest
import structlog
from django.conf import settings

from shazlo.core.observability import logging as obs_logging


class LoggingStdout(io.TextIOBase):
    """What Celery puts in sys.stdout in a worker: every write becomes a log record."""

    def __init__(self) -> None:
        self.writes = 0

    def write(self, text: str) -> int:
        self.writes += 1
        logging.getLogger("celery.redirected").warning(text)
        return len(text)


def test_log_lines_go_to_the_real_stdout_not_to_a_replaced_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A pool child set up logging after Celery had swapped sys.stdout for a proxy that logs what
    is written to it, so every log line became another log line, for ever: the child spun on its
    own logging and never finished a task (found by deploy/smoke-test.sh)."""
    proxy = LoggingStdout()
    root = logging.getLogger()
    saved = (root.handlers[:], root.level, obs_logging._listener, obs_logging._pid)
    monkeypatch.setattr(sys, "stdout", proxy)
    obs_logging._pid = None  # as in a freshly forked process
    try:
        obs_logging.setup_logging(settings.LOG_LEVEL)
        listener = obs_logging._listener
        assert listener is not None
        (handler,) = listener.handlers
        assert isinstance(handler, logging.StreamHandler)
        assert handler.stream is sys.__stdout__
        logging.getLogger("shazlo.test").warning("one line")
        listener.stop()  # flushes the queue
        assert proxy.writes == 0
    finally:
        root.handlers, root.level = saved[0], saved[1]
        obs_logging._listener, obs_logging._pid = saved[2], saved[3]


def test_celery_does_not_redirect_stdout() -> None:
    assert settings.CELERY_WORKER_REDIRECT_STDOUTS is False


@pytest.fixture
def production_log(monkeypatch: pytest.MonkeyPatch) -> Iterator[io.StringIO]:
    """Root logging rendered exactly as production renders it, into a buffer."""
    monkeypatch.setattr(obs_logging, "_pid", None)
    monkeypatch.setattr(obs_logging, "_listener", obs_logging._listener)  # restored afterwards
    monkeypatch.setattr(obs_logging.logging.handlers, "QueueListener", Mock())
    root = logging.getLogger()
    saved_handlers, saved_level = root.handlers[:], root.level
    saved_structlog = structlog.get_config()
    obs_logging.setup_logging("INFO")
    formatter = root.handlers[0].formatter
    root.handlers = saved_handlers
    root.setLevel(saved_level)
    structlog.configure(**saved_structlog)

    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    handler.setFormatter(formatter)
    root.addHandler(handler)
    try:
        yield buffer
    finally:
        root.removeHandler(handler)


def test_a_logged_exception_keeps_its_traceback_but_not_the_frames_local_variables(
    production_log: io.StringIO,
) -> None:
    """structlog's dict_tracebacks wrote every frame's locals: the embedding client's request
    headers put the bearer token in the logs (found by the security review after #68)."""

    def call_the_service() -> None:
        headers = {"Authorization": "Bearer sk-live-must-not-be-logged"}
        raise RuntimeError(f"service said no ({len(headers)} header)")

    try:
        call_the_service()
    except RuntimeError:
        logging.getLogger("shazlo.test").exception("call failed")
    (line,) = production_log.getvalue().splitlines()
    assert "sk-live-must-not-be-logged" not in line
    record = json.loads(line)
    (exception,) = record["exception"]
    assert exception["exc_type"] == "RuntimeError"
    assert exception["exc_value"] == "service said no (1 header)"
    assert any(frame["name"] == "call_the_service" for frame in exception["frames"])
