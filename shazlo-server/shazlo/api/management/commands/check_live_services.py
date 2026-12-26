"""Try the real outside services with this environment's settings, and say what works.

    manage.py check_live_services
    manage.py check_live_services --photo https://res.cloudinary.com/<cloud>/image/upload/<file>

The tests use fakes for the embedding service and R2, so they cannot notice a wrong key, a public
bucket or a stopped service. Run this once after setting an environment up, and after changing any
of its keys. It never prints a key or a signed link. The one file it puts in R2 is deleted again.
The exit status is 1 if anything failed, or if nothing was switched on to check.
"""

import logging
import math
import time
import uuid
from typing import Any

import httpx
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser

from shazlo.integrations import modal, r2

SAMPLE_PHOTO = "https://res.cloudinary.com/demo/image/upload/sample.jpg"  # Cloudinary's own
FILE = b"shazlo live check"  # R2 keeps whatever bytes it is given; the type is only a label
LINK_SECONDS = 60
REFUSED = frozenset({401, 403})


def web_client() -> httpx.Client:
    return httpx.Client(timeout=modal.TIMEOUT_SECONDS)


class Command(BaseCommand):
    help = "Check the real embedding service and the real R2 bucket with the current settings."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--photo", default=SAMPLE_PHOTO, help="the https photo to embed")

    def handle(self, *args: Any, **options: Any) -> None:
        httpx_log = logging.getLogger("httpx")
        level = httpx_log.level
        httpx_log.setLevel(logging.WARNING)  # at INFO it logs every address, signed links included
        try:
            self._check(options["photo"])
        finally:
            httpx_log.setLevel(level)

    def _check(self, photo: str) -> None:
        self.passed = self.failed = 0
        with web_client() as http:
            if settings.USE_MODAL:
                self._embeddings(http, photo)
            else:
                self.stdout.write("OFF   embeddings (USE_MODAL is false)")
            if settings.USE_R2:
                self._r2(http)
            else:
                self.stdout.write("OFF   R2 (USE_R2 is false)")
        if self.failed:
            raise CommandError(f"{self.failed} check(s) failed")
        if not self.passed:
            raise CommandError("nothing is switched on, so nothing was checked")
        self.stdout.write(self.style.SUCCESS(f"all {self.passed} checks passed"))

    def _report(self, ok: bool, what: str) -> None:
        if ok:
            self.passed += 1
        else:
            self.failed += 1
        self.stdout.write(f"{'PASS ' if ok else 'FAIL '} {what}")

    def _embeddings(self, http: httpx.Client, photo: str) -> None:
        started = time.monotonic()
        try:
            first = modal.embed_image(photo)
            again = modal.embed_image(photo)
        except (modal.EmbeddingUnavailable, modal.EmbeddingRejected) as error:
            self._report(False, f"embeddings: the photo was not embedded: {error}")
        else:
            seconds = time.monotonic() - started
            self._report(True, f"embeddings: {len(first)} numbers, two calls in {seconds:.1f} s")
            same = math.isclose(_dot(first, again), 1.0, abs_tol=1e-4)
            self._report(same, "embeddings: the same photo gives the same numbers")
        try:
            answer = http.post(settings.MODAL_EMBED_URL, params={"image_url": photo})
        except httpx.HTTPError as error:
            self._report(False, f"embeddings: a call without the key: {type(error).__name__}")
        else:
            self._report(
                answer.status_code in REFUSED,
                f"embeddings: a call without the key is refused (answered {answer.status_code})",
            )

    def _r2(self, http: httpx.Client) -> None:
        key = f"live-check/{uuid.uuid4()}.jpg"
        try:
            store = r2.photo_store()
            self._r2_file(http, store, key)
            store.delete(key)
            self._report(store.stored(key) is None, "R2: the file can be deleted")
        except r2.PhotoStoreUnavailable as error:
            self._report(False, f"R2: {error}")
        except httpx.HTTPError as error:  # its message can quote the signed link, so only the type
            self._report(False, f"R2: {type(error).__name__}")

    def _r2_file(self, http: httpx.Client, store: r2.PhotoStore, key: str) -> None:
        def link() -> r2.Upload:
            return store.upload_link(
                key, content_type="image/jpeg", size=len(FILE), seconds=LINK_SECONDS
            )

        # Everything the link signs except the length, so that only the size can be refused.
        upload = link()
        headers = {k: v for k, v in upload.headers.items() if k != "Content-Length"}
        wrong = http.put(upload.url, content=FILE + b"!", headers=headers)
        self._report(
            wrong.status_code in REFUSED,
            f"R2: an upload of another size is refused (answered {wrong.status_code})",
        )
        if wrong.is_success:  # a link writes once: clear the way for the next check
            store.delete(key)
        upload = link()
        sent = http.put(upload.url, content=FILE, headers=upload.headers)
        self._report(sent.status_code == 200, f"R2: an upload works (answered {sent.status_code})")
        found = store.stored(key)
        self._report(found == r2.Stored(len(FILE), "image/jpeg"), "R2: size and type are right")
        view = store.view_link(key, seconds=LINK_SECONDS)
        self._report(http.get(view).content == FILE, "R2: a view link shows the file")
        unsigned = http.get(view.split("?")[0])
        self._report(
            unsigned.content != FILE and unsigned.status_code >= 400,
            f"R2: without a signed link it is private (answered {unsigned.status_code})",
        )


def _dot(a: list[float], b: list[float]) -> float:
    """Both are unit length (shazlo.integrations.modal sees to it)."""
    return math.fsum(x * y for x, y in zip(a, b, strict=True))
