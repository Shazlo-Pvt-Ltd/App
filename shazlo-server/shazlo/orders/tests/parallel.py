"""Run jobs in separate threads, released together, each with its own database connection."""

import threading
from collections.abc import Callable
from typing import Any

from django.db import connection


def in_parallel(jobs: list[Callable[[], Any]]) -> list[Any]:
    """Run every job in its own thread, released together. A job's result, or the exception it
    raised, ends up at the same position in the returned list."""
    barrier = threading.Barrier(len(jobs))
    results: list[Any] = [None] * len(jobs)

    def run(index: int, job: Callable[[], Any]) -> None:
        try:
            barrier.wait(timeout=20)
            results[index] = job()
        except BaseException as error:  # noqa: BLE001 - the test inspects what happened
            results[index] = error
        finally:
            connection.close()

    threads = [threading.Thread(target=run, args=(i, job)) for i, job in enumerate(jobs)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    assert not any(thread.is_alive() for thread in threads), "a thread is stuck (deadlock?)"
    return results
