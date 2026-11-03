"""A real Celery worker running a real task, not the in-process shortcut the other tests use.

The other tests set CELERY_TASK_ALWAYS_EAGER, so a task runs inside the call that queues it and
nothing about the broker, message format, routing or worker start-up is ever exercised. Here
the message goes through an in-memory broker, waits there, and a worker thread picks it up.
"""

import time
from collections.abc import Iterator

import pytest
from celery.contrib.testing.worker import start_worker

from config.celery import app
from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.tasks import embed_product
from shazlo.catalog.tests.factories import CatalogItemFactory

# The worker thread has its own database connection, so the test's data must really be
# committed, not held back in the test's rolled-back transaction.
pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture
def real_broker() -> Iterator[None]:
    """Turn off the run-it-inside-the-call shortcut and use an in-memory broker, for this test.

    The prefixed names matter: the app reads its settings with the CELERY_ prefix, which takes
    precedence over a plain `app.conf.task_always_eager = False`, so that would change nothing.
    """
    keys = ("CELERY_TASK_ALWAYS_EAGER", "CELERY_BROKER_URL")
    before = {key: app.conf[key] for key in keys}
    app.conf["CELERY_TASK_ALWAYS_EAGER"] = False
    app.conf["CELERY_BROKER_URL"] = "memory://"
    try:
        yield
    finally:
        for key, value in before.items():
            app.conf[key] = value


def eligible(item: CatalogItem, wait: float) -> bool:
    deadline = time.monotonic() + wait
    while time.monotonic() < deadline:
        if CatalogItem.objects.get(pk=item.pk).feed_eligible:
            return True
        time.sleep(0.2)
    return False


@pytest.mark.usefixtures("real_broker")
def test_the_job_waits_in_the_broker_until_a_worker_runs_it() -> None:
    item = CatalogItemFactory.create(
        images=[{"url": "https://images.example.test/worker.jpg", "position": 0}]
    )
    embed_product.delay(str(item.pk))

    # Nothing ran it yet: this is what shows the task is not being run inside the call above.
    assert not eligible(item, wait=1.5)
    assert not ProductEmbedding.objects.filter(product=item).exists()

    # The message is routed to the embeddings queue, so a worker for that queue picks it up.
    with start_worker(app, pool="solo", queues=["embeddings"], perform_ping_check=False):
        assert eligible(item, wait=20)

    assert ProductEmbedding.objects.filter(product=item).exists()
