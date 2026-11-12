"""The embedding step and the Modal client."""

import math
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import httpx
import pytest

from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.services import embedding_store
from shazlo.catalog.tasks import embed_product
from shazlo.catalog.tests.factories import CatalogItemFactory, unit_vector
from shazlo.integrations import modal
from shazlo.integrations.modal import EmbeddingRejected, EmbeddingUnavailable, embed_image

pytestmark = pytest.mark.django_db


def item_with_images(*images: tuple[str, int], **fields: Any) -> CatalogItem:
    return CatalogItemFactory.create(
        images=[{"url": url, "position": position} for url, position in images], **fields
    )


@pytest.fixture
def embedded_urls(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Replace the embedding service; records which photos were sent to it."""
    urls: list[str] = []

    def fake(url: str) -> list[float]:
        urls.append(url)
        return unit_vector(5)

    monkeypatch.setattr("shazlo.catalog.services.embed_image", fake)
    return urls


# --- embedding_store ----------------------------------------------------------------------


def test_it_embeds_the_first_photo_and_lets_the_product_into_the_feed(
    embedded_urls: list[str],
) -> None:
    item = item_with_images(("https://img.test/b.jpg", 1), ("https://img.test/a.jpg", 0))
    assert embedding_store(item.pk) is True
    assert embedded_urls == ["https://img.test/a.jpg"]
    stored = ProductEmbedding.objects.get(product=item)
    # The service is off in tests, so the vector is a stand-in and says so.
    assert (stored.source_image_url, stored.model_version) == (
        "https://img.test/a.jpg",
        "stand-in",
    )
    item.refresh_from_db()
    assert item.feed_eligible is True


def test_running_it_again_replaces_the_embedding_instead_of_adding_one(
    embedded_urls: list[str],
) -> None:
    item = item_with_images(("https://img.test/a.jpg", 0))
    embedding_store(item.pk)
    embedding_store(item.pk)
    assert ProductEmbedding.objects.count() == 1


@pytest.mark.parametrize("images", [[], [{"url": ""}], ["junk"], [{"position": 0}]])
def test_a_product_with_no_usable_photo_is_skipped(
    embedded_urls: list[str], images: list[Any]
) -> None:
    item = CatalogItemFactory.create(images=images)
    assert embedding_store(item.pk) is False
    assert embedded_urls == []


def test_a_hidden_or_missing_product_is_skipped(embedded_urls: list[str]) -> None:
    hidden = item_with_images(("https://img.test/a.jpg", 0), status=CatalogItem.Status.HIDDEN)
    assert embedding_store(hidden.pk) is False
    assert embedding_store(uuid.uuid4()) is False
    assert embedded_urls == []


def test_a_product_hidden_while_we_waited_does_not_reach_the_feed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = item_with_images(("https://img.test/a.jpg", 0))

    def slow_service(url: str) -> list[float]:
        CatalogItem.objects.filter(pk=item.pk).update(status=CatalogItem.Status.HIDDEN)
        return unit_vector(5)

    monkeypatch.setattr("shazlo.catalog.services.embed_image", slow_service)
    assert embedding_store(item.pk) is False
    item.refresh_from_db()
    assert item.feed_eligible is False
    assert ProductEmbedding.objects.count() == 0


def test_a_result_for_a_photo_that_was_replaced_meanwhile_is_thrown_away(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = item_with_images(("https://img.test/old.jpg", 0))

    def slow_service(url: str) -> list[float]:
        CatalogItem.objects.filter(pk=item.pk).update(
            images=[{"url": "https://img.test/new.jpg", "position": 0}]
        )
        return unit_vector(5)

    monkeypatch.setattr("shazlo.catalog.services.embed_image", slow_service)
    assert embedding_store(item.pk) is False
    assert ProductEmbedding.objects.count() == 0


def test_service_trouble_propagates_so_the_task_can_retry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = item_with_images(("https://img.test/a.jpg", 0))

    def down(url: str) -> list[float]:
        raise EmbeddingUnavailable("503")

    monkeypatch.setattr("shazlo.catalog.services.embed_image", down)
    with pytest.raises(EmbeddingUnavailable):
        embedding_store(item.pk)
    item.refresh_from_db()
    assert item.feed_eligible is False


# --- the Celery task ----------------------------------------------------------------------


def test_the_task_retries_when_the_service_is_unavailable_and_with_backoff() -> None:
    assert EmbeddingUnavailable in embed_product.autoretry_for  # type: ignore[attr-defined]
    assert embed_product.max_retries == 8  # type: ignore[attr-defined]
    assert embed_product.retry_backoff  # type: ignore[attr-defined]


def test_the_task_gives_up_quietly_on_an_image_that_can_never_be_embedded(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    item = item_with_images(("https://img.test/a.jpg", 0))

    def rejects(url: str) -> list[float]:
        raise EmbeddingRejected("not an image")

    monkeypatch.setattr("shazlo.catalog.services.embed_image", rejects)
    result = embed_product.apply(args=(str(item.pk),))
    assert result.successful()  # no retry storm
    assert "embedding rejected" in caplog.text
    item.refresh_from_db()
    assert item.feed_eligible is False


def test_the_task_embeds_a_product(embedded_urls: list[str]) -> None:
    item = item_with_images(("https://img.test/a.jpg", 0))
    assert embed_product.apply(args=(str(item.pk),)).successful()
    item.refresh_from_db()
    assert item.feed_eligible is True


# --- the Modal client ---------------------------------------------------------------------


def test_the_stand_in_gives_a_repeatable_unit_vector_per_photo(settings: Any) -> None:
    settings.USE_MODAL = False
    first = embed_image("https://img.test/a.jpg")
    assert len(first) == 512
    assert math.isclose(math.sqrt(sum(x * x for x in first)), 1.0)
    assert embed_image("https://img.test/a.jpg") == first
    assert embed_image("https://img.test/b.jpg") != first


class TestRealClient:
    @pytest.fixture(autouse=True)
    def live(self, settings: Any) -> None:
        settings.USE_MODAL = True
        settings.MODAL_EMBED_URL = "https://modal.test/embed"
        settings.MODAL_TOKEN = "secret-token"

    @staticmethod
    def answer(
        monkeypatch: pytest.MonkeyPatch, response: httpx.Response | Exception
    ) -> dict[str, Any]:
        """Make the service's answer `response`; returns what the client sent."""
        seen: dict[str, Any] = {}

        @contextmanager
        def stream(method: str, url: str, **kwargs: Any) -> Iterator[httpx.Response]:
            seen.update(method=method, url=url, **kwargs)
            if isinstance(response, Exception):
                raise response
            yield response

        monkeypatch.setattr(modal.httpx, "stream", stream)
        return seen

    def test_a_good_answer_is_returned_and_the_photo_goes_in_the_query_string(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        good = httpx.Response(200, json={"embedding": unit_vector(3)})
        seen = self.answer(monkeypatch, good)
        assert embed_image("https://img.test/a.jpg") == unit_vector(3)
        assert (seen["method"], seen["url"]) == ("POST", "https://modal.test/embed")
        assert seen["params"] == {"image_url": "https://img.test/a.jpg"}
        assert "json" not in seen and "data" not in seen  # the live service reads no body
        assert seen["timeout"] == modal.TIMEOUT_SECONDS

    def test_the_token_is_sent_as_a_bearer_token_when_there_is_one(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        seen = self.answer(monkeypatch, httpx.Response(200, json={"embedding": unit_vector(3)}))
        embed_image("https://img.test/a.jpg")
        assert seen["headers"] == {
            "Accept-Encoding": "identity",
            "Authorization": "Bearer secret-token",
        }

    def test_no_authorization_header_is_sent_when_there_is_no_token(
        self, monkeypatch: pytest.MonkeyPatch, settings: Any
    ) -> None:
        settings.MODAL_TOKEN = ""
        seen = self.answer(monkeypatch, httpx.Response(200, json={"embedding": unit_vector(3)}))
        embed_image("https://img.test/a.jpg")
        assert seen["headers"] == {"Accept-Encoding": "identity"}

    def test_the_timeout_leaves_room_for_a_cold_start(self) -> None:
        assert modal.TIMEOUT_SECONDS >= 30  # a cold start took 10 s on the live service

    @pytest.mark.parametrize("status", [429, 500, 503])
    def test_overload_and_server_errors_are_worth_retrying(
        self, monkeypatch: pytest.MonkeyPatch, status: int
    ) -> None:
        self.answer(monkeypatch, httpx.Response(status))
        with pytest.raises(EmbeddingUnavailable):
            embed_image("https://img.test/a.jpg")

    def test_a_timeout_is_worth_retrying(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.answer(monkeypatch, httpx.ReadTimeout("slow"))
        with pytest.raises(EmbeddingUnavailable):
            embed_image("https://img.test/a.jpg")

    @pytest.mark.parametrize("status", [401, 403, 404, 405, 408, 410])
    def test_a_status_about_the_service_and_not_the_photo_is_worth_retrying(
        self, monkeypatch: pytest.MonkeyPatch, status: int
    ) -> None:
        """No key, a wrong MODAL_EMBED_URL, a stopped app, a timeout: none is the photo's fault."""
        self.answer(monkeypatch, httpx.Response(status))
        with pytest.raises(EmbeddingUnavailable):
            embed_image("https://img.test/a.jpg")

    @pytest.mark.parametrize("status", [400, 414, 422])  # 414: the photo's URL is too long
    def test_a_request_the_service_refuses_is_rejected(
        self, monkeypatch: pytest.MonkeyPatch, status: int
    ) -> None:
        self.answer(monkeypatch, httpx.Response(status))
        with pytest.raises(EmbeddingRejected):
            embed_image("https://img.test/a.jpg")

    @pytest.mark.parametrize(
        "response",
        [
            httpx.Response(200, json={"embedding": [0.1, 0.2]}),  # wrong length
            httpx.Response(200, json={"nope": 1}),
            httpx.Response(200, json={"embedding": ["a"] * 512}),
            httpx.Response(200, content=b"not json"),
            httpx.Response(302, headers={"location": "https://modal.test/embed/"}),
        ],
    )
    def test_an_answer_that_breaks_the_contract_is_the_service_s_fault_not_the_photo_s(
        self, monkeypatch: pytest.MonkeyPatch, response: httpx.Response
    ) -> None:
        """A wrong URL, a proxy's error page or a bad model deploy: retried, the photo not held."""
        self.answer(monkeypatch, response)
        with pytest.raises(EmbeddingUnavailable):
            embed_image("https://img.test/a.jpg")

    # The live service reports failures as HTTP 200 and a list: [{"error": "..."}, code].
    # These bodies were recorded from it on 2026-11-10.

    def test_a_file_that_is_not_an_image_is_rejected_even_though_the_status_is_200(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        body = [{"error": "cannot identify image file <_io.BytesIO object at 0x2b08>"}, 500]
        self.answer(monkeypatch, httpx.Response(200, json=body))
        with pytest.raises(EmbeddingRejected, match="not an image"):
            embed_image("https://img.test/a.jpg")

    @pytest.mark.parametrize(
        "body",
        [
            [{"error": "None: Max retries exceeded with url: /x.jpg (NameResolutionError)"}, 500],
            [{"error": "HTTPSConnectionPool: Read timed out."}, 500],
            {"error": "something else went wrong"},
        ],
    )
    def test_any_other_reported_failure_is_worth_retrying(
        self, monkeypatch: pytest.MonkeyPatch, body: Any
    ) -> None:
        self.answer(monkeypatch, httpx.Response(200, json=body))
        with pytest.raises(EmbeddingUnavailable, match="reported"):
            embed_image("https://img.test/a.jpg")


# --- which model made a vector --------------------------------------------------------------


def test_the_stand_in_and_the_real_model_have_different_labels(settings: Any) -> None:
    settings.USE_MODAL = False
    assert modal.current_model_version() == "stand-in"
    settings.USE_MODAL = True
    assert modal.current_model_version() == "clip-v1"
