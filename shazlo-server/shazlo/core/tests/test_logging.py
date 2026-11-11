"""Logging setup in a process whose sys.stdout has been replaced (a Celery worker)."""

import io
import logging
import sys

import pytest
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
