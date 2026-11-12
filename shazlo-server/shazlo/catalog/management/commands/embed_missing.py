"""Give embeddings to approved products that have none, or whose vector is a stand-in's.

Normally the sweep on the beat schedule does this every five minutes, a batch at a time. Run
this by hand to backfill after switching the real service on, or to see what is waiting:

    manage.py embed_missing --dry-run       how many products are waiting
    manage.py embed_missing                 queue them for the worker
    manage.py embed_missing --inline        embed them right here, one attempt each (no worker)

It leaves alone products touched in the last ten minutes and products the job gave up on within
the last day, exactly as the sweep does, so running it twice does no harm. Queueing also leaves
alone products whose job is already queued or retrying; --inline does not, since that job may be
stuck in a queue no worker is reading, and --dry-run counts those separately.
"""

import uuid
from typing import Any

from django.core.management.base import BaseCommand, CommandParser
from django.utils import timezone

from shazlo.catalog.selectors import EMBEDDING_JOB_WINDOW, embedding_candidates
from shazlo.catalog.services import (
    SWEEP_BATCH,
    embedding_failure_record,
    embedding_store,
    embeddings_requeue,
)
from shazlo.catalog.tasks import WORTH_RETRYING, embed_product
from shazlo.integrations.modal import (
    EmbeddingRejected,
    EmbeddingUnavailable,
    current_model_version,
)


class Command(BaseCommand):
    help = "Embed approved products that have no embedding (or a stand-in's)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--limit", type=int, default=SWEEP_BATCH, help="at most this many")
        parser.add_argument("--inline", action="store_true", help="embed here, not on the worker")
        parser.add_argument("--dry-run", action="store_true", help="count only, change nothing")

    def handle(self, *args: Any, **options: Any) -> None:
        limit = options["limit"]
        self.failed = 0
        self.stdout.write(f"embeddings are made as: {current_model_version()}")
        if options["dry_run"]:
            now = timezone.now()
            waiting = len(embedding_candidates(now, limit))
            everything = len(embedding_candidates(now, limit, include_queued=True))
            self.stdout.write(f"{waiting} product(s) waiting (showing at most {limit})")
            if everything > waiting:
                hours = EMBEDDING_JOB_WINDOW.total_seconds() / 3600
                self.stdout.write(
                    f"{everything - waiting} more with a job queued in the last {hours:g} h and "
                    "not finished (--inline embeds them here)"
                )
            return
        if options["inline"]:
            attempted = embeddings_requeue(self._embed_here, limit, queue_jobs=False)
            done = attempted - self.failed
            self.stdout.write(
                self.style.SUCCESS(f"{done} product(s) embedded, {self.failed} failed")
            )
        else:
            queued = embeddings_requeue(embed_product.delay, limit)
            self.stdout.write(self.style.SUCCESS(f"{queued} product(s) queued"))

    def _embed_here(self, product_id: str) -> None:
        """One attempt in this process. A failure is reported, not raised, so one bad product does
        not stop the rest. A failure that cannot pass is noted, as the worker would note it."""
        try:
            embedding_store(uuid.UUID(product_id))
        except EmbeddingRejected as error:
            embedding_failure_record(uuid.UUID(product_id))
            self.failed += 1
            self.stderr.write(f"{product_id}: rejected: {error}")
        except EmbeddingUnavailable as error:
            self.failed += 1
            self.stderr.write(f"{product_id}: service unavailable: {error}")
        except WORTH_RETRYING as error:  # the rest of them: a passing database error
            self.failed += 1
            self.stderr.write(f"{product_id}: try again later: {type(error).__name__}: {error}")
        except Exception as error:
            embedding_failure_record(uuid.UUID(product_id))
            self.failed += 1
            self.stderr.write(f"{product_id}: failed: {type(error).__name__}: {error}")
