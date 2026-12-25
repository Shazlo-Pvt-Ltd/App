"""manage.py check_live_services: it must fail when a real service is misconfigured. The services
here are fakes that can be broken one way at a time."""

import logging
from collections.abc import Callable
from io import StringIO
from typing import Any

import httpx
import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from shazlo.api.management.commands import check_live_services
from shazlo.integrations import modal, r2
from shazlo.integrations.r2 import Stored, Upload

KEY = "wk-1.ws-top-secret"
BUCKET_URL = "https://r2.test/bucket/"


class Bucket:
    """R2 as the command meets it: signed links over HTTP, plus the two calls to its API."""

    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        self.signed: dict[str, dict[str, str]] = {}  # the headers each upload link was signed with
        self.checks_size = True
        self.private = True
        self.accepts_uploads = True
        self.deletes = True

    def upload_link(self, key: str, *, content_type: str, size: int, seconds: int) -> Upload:
        # The headers are the real store's own (signing needs no network), so a new one cannot
        # be missed here.
        real = r2.R2Store(
            endpoint_url="https://r2.test", access_key_id="a", secret_access_key="b", bucket="b"
        ).upload_link(key, content_type=content_type, size=size, seconds=seconds)
        self.signed[key] = {k: v for k, v in real.headers.items() if k != "Content-Length"}
        url = f"{BUCKET_URL}{key}?signature=s3cr3t&size={size}"
        return Upload(url=url, headers=real.headers)

    def view_link(self, key: str, *, seconds: int) -> str:
        return f"{BUCKET_URL}{key}?signature=s3cr3t"

    def stored(self, key: str) -> Stored | None:
        body = self.files.get(key)
        return None if body is None else Stored(len(body), "image/jpeg")

    def delete(self, key: str) -> None:
        if self.deletes:
            self.files.pop(key, None)

    def answer(self, request: httpx.Request) -> httpx.Response:
        key = request.url.path.removeprefix("/bucket/")
        if request.method == "PUT":
            if any(request.headers.get(k) != v for k, v in self.signed[key].items()):
                return httpx.Response(403)  # a signed header is missing or changed
            if key in self.files:
                return httpx.Response(412)  # write once
            wrong_size = str(len(request.content)) != request.url.params["size"]
            if not self.accepts_uploads or (wrong_size and self.checks_size):
                return httpx.Response(403)
            self.files[key] = request.content
            return httpx.Response(200)
        if self.private and "signature" not in request.url.params:
            return httpx.Response(400)
        return httpx.Response(200, content=self.files.get(key, b""))


@pytest.fixture
def bucket(monkeypatch: pytest.MonkeyPatch, settings: Any) -> Bucket:
    """Both services on and healthy; a test then breaks one thing."""
    settings.USE_MODAL = settings.USE_R2 = True
    settings.MODAL_EMBED_URL = "https://modal.test/"
    settings.MODAL_TOKEN = KEY
    fake = Bucket()
    monkeypatch.setattr(r2, "photo_store", lambda: fake)
    monkeypatch.setattr(modal, "embed_image", lambda url: [1.0, 0.0])
    keyless(monkeypatch, fake, 401)
    return fake


def keyless(monkeypatch: pytest.MonkeyPatch, bucket: Bucket, status: int) -> None:
    """What the embedding service answers to a call without the key."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "modal.test":
            assert "authorization" not in request.headers
            return httpx.Response(status)
        return bucket.answer(request)

    monkeypatch.setattr(
        check_live_services,
        "web_client",
        lambda: httpx.Client(transport=httpx.MockTransport(handler)),
    )


def run() -> tuple[str, str | None]:
    """What it printed, and the error it ended with (None: everything passed)."""
    out = StringIO()
    try:
        call_command("check_live_services", stdout=out)
    except CommandError as error:
        return out.getvalue(), str(error)
    return out.getvalue(), None


def test_healthy_services_pass_every_check_and_nothing_is_left_behind(bucket: Bucket) -> None:
    printed, error = run()
    assert error is None
    assert "FAIL" not in printed
    assert "all 9 checks passed" in printed
    assert bucket.files == {}


def test_no_key_and_no_signed_link_is_ever_printed_or_logged(
    bucket: Bucket, caplog: pytest.LogCaptureFixture
) -> None:
    """httpx logs the full address of every request at INFO, and a signed link is an address."""
    caplog.set_level(logging.INFO)
    printed, error = run()
    seen = printed + str(error) + caplog.text
    assert "ws-top-secret" not in seen
    assert "s3cr3t" not in seen


def unchecked_size(bucket: Bucket) -> None:
    bucket.checks_size = False


def public_bucket(bucket: Bucket) -> None:
    bucket.private = False


def refuses_uploads(bucket: Bucket) -> None:
    bucket.accepts_uploads = False


def keeps_deleted_files(bucket: Bucket) -> None:
    bucket.deletes = False


@pytest.mark.parametrize(
    ("break_it", "complaint"),
    [
        (unchecked_size, "FAIL  R2: an upload of another size is refused"),
        (public_bucket, "FAIL  R2: without a signed link it is private"),
        (refuses_uploads, "FAIL  R2: an upload works"),
        (keeps_deleted_files, "FAIL  R2: the file can be deleted"),
    ],
)
def test_a_misconfigured_bucket_fails(
    bucket: Bucket, break_it: Callable[[Bucket], None], complaint: str
) -> None:
    break_it(bucket)
    printed, error = run()
    assert complaint in printed
    assert error is not None


@pytest.mark.parametrize("status", [200, 404, 500])
def test_an_embedding_service_that_does_not_ask_for_the_key_fails(
    bucket: Bucket, monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    keyless(monkeypatch, bucket, status)
    printed, error = run()
    assert f"FAIL  embeddings: a call without the key is refused (answered {status})" in printed
    assert error == "1 check(s) failed"


@pytest.mark.parametrize("problem", [modal.EmbeddingUnavailable, modal.EmbeddingRejected])
def test_an_embedding_service_that_does_not_answer_fails(
    bucket: Bucket, monkeypatch: pytest.MonkeyPatch, problem: type[Exception]
) -> None:
    def broken(url: str) -> list[float]:
        raise problem("it answered 401")

    monkeypatch.setattr(modal, "embed_image", broken)
    printed, error = run()
    assert "FAIL  embeddings: the photo was not embedded: it answered 401" in printed
    assert error == "1 check(s) failed"


def test_an_embedding_service_that_changes_its_mind_fails(
    bucket: Bucket, monkeypatch: pytest.MonkeyPatch
) -> None:
    answers = iter([[1.0, 0.0], [0.0, 1.0]])
    monkeypatch.setattr(modal, "embed_image", lambda url: next(answers))
    printed, error = run()
    assert "FAIL  embeddings: the same photo gives the same numbers" in printed
    assert error == "1 check(s) failed"


def test_a_bucket_that_is_not_set_up_fails(bucket: Bucket, monkeypatch: pytest.MonkeyPatch) -> None:
    def missing() -> Bucket:
        raise r2.PhotoStoreUnavailable("R2 is switched off or not configured")

    monkeypatch.setattr(r2, "photo_store", missing)
    printed, error = run()
    assert "FAIL  R2: R2 is switched off or not configured" in printed
    assert error == "1 check(s) failed"


def test_with_everything_switched_off_it_does_not_claim_success(settings: Any) -> None:
    settings.USE_MODAL = settings.USE_R2 = False
    printed, error = run()
    assert "OFF   embeddings" in printed and "OFF   R2" in printed
    assert error == "nothing is switched on, so nothing was checked"
