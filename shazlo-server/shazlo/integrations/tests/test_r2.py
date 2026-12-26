"""The R2 client: signed links are made locally; the two calls to R2 run against botocore's
Stubber, so nothing goes over the network. Not yet run against a real bucket."""

from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
from botocore.stub import Stubber

from shazlo.integrations import r2
from shazlo.integrations.r2 import PhotoStoreUnavailable, R2Store

BUCKET = "shazlo-test"


@pytest.fixture
def store() -> R2Store:
    return R2Store(
        endpoint_url="https://account.r2.cloudflarestorage.com",
        access_key_id="key-id",
        secret_access_key="secret",  # noqa: S106 - a fake key
        bucket=BUCKET,
    )


def query_of(url: str) -> dict[str, list[str]]:
    return parse_qs(urlsplit(url).query)


def test_an_upload_link_is_a_signed_put_for_that_key_type_and_size(store: R2Store) -> None:
    upload = store.upload_link("reviews/abc.jpg", content_type="image/jpeg", size=1234, seconds=600)
    parts = urlsplit(upload.url)
    assert parts.path.endswith(f"/{BUCKET}/reviews/abc.jpg")
    query = query_of(upload.url)
    assert query["X-Amz-Expires"] == ["600"]
    # The type and size are part of the signature, so an upload of anything else is refused.
    signed = set(query["X-Amz-SignedHeaders"][0].split(";"))
    # If-None-Match is signed too, so the header cannot be left out to overwrite the file.
    assert signed >= {"content-length", "content-type", "if-none-match"}
    assert upload.headers == {
        "Content-Type": "image/jpeg",
        "Content-Length": "1234",
        "If-None-Match": "*",
    }


def test_a_view_link_is_a_signed_get_that_expires(store: R2Store) -> None:
    url = store.view_link("reviews/abc.jpg", seconds=3600)
    assert urlsplit(url).path.endswith(f"/{BUCKET}/reviews/abc.jpg")
    assert query_of(url)["X-Amz-Expires"] == ["3600"]


def test_a_stored_file_reports_its_size_and_type(store: R2Store) -> None:
    with Stubber(store.client) as stub:
        stub.add_response(
            "head_object",
            {"ContentLength": 1234, "ContentType": "image/png"},
            {"Bucket": BUCKET, "Key": "reviews/abc.png"},
        )
        found = store.stored("reviews/abc.png")
    assert found is not None
    assert (found.size, found.content_type) == (1234, "image/png")


def test_a_missing_file_is_none(store: R2Store) -> None:
    with Stubber(store.client) as stub:
        stub.add_client_error("head_object", "404", http_status_code=404)
        assert store.stored("reviews/none.png") is None


@pytest.mark.parametrize("code", ["500", "403", "SlowDown"])
def test_any_other_failure_means_the_store_is_unavailable(store: R2Store, code: str) -> None:
    with Stubber(store.client) as stub:
        stub.add_client_error("head_object", code, http_status_code=500 if code == "500" else 403)
        with pytest.raises(PhotoStoreUnavailable):
            store.stored("reviews/abc.png")


def test_deleting_asks_r2_to_delete_the_key(store: R2Store) -> None:
    with Stubber(store.client) as stub:
        stub.add_response("delete_object", {}, {"Bucket": BUCKET, "Key": "reviews/abc.png"})
        store.delete("reviews/abc.png")
        stub.assert_no_pending_responses()


def test_a_failed_delete_means_the_store_is_unavailable(store: R2Store) -> None:
    with Stubber(store.client) as stub:
        stub.add_client_error("delete_object", "500", http_status_code=500)
        with pytest.raises(PhotoStoreUnavailable):
            store.delete("reviews/abc.png")


SETTINGS = {
    "USE_R2": True,
    "R2_ENDPOINT_URL": "https://account.r2.cloudflarestorage.com",
    "R2_ACCESS_KEY_ID": "key-id",
    "R2_SECRET_ACCESS_KEY": "secret",
    "R2_BUCKET": BUCKET,
}


def test_the_store_is_made_from_the_settings(settings: Any) -> None:
    for name, value in SETTINGS.items():
        setattr(settings, name, value)
    store = r2.photo_store()
    assert isinstance(store, R2Store)
    assert store.bucket == BUCKET


@pytest.mark.parametrize("missing", list(SETTINGS))
def test_without_the_switch_or_any_setting_there_is_no_store(settings: Any, missing: str) -> None:
    for name, value in SETTINGS.items():
        setattr(settings, name, value)
    setattr(settings, missing, False if missing == "USE_R2" else "")
    with pytest.raises(PhotoStoreUnavailable):
        r2.photo_store()
