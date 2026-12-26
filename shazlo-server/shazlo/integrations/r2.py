"""Cloudflare R2 (the S3 API, through boto3): where review photos are stored (B23).

The bucket is private. The app uploads a photo straight to R2 with a signed PUT link that fixes
the key, the type and the size, and people see a photo through a signed GET link that expires.
Signed links are computed here, with no call to R2; only `stored` and `delete` call it.

Off unless USE_R2 is on and every R2 setting is set. Not yet run against a real bucket.
"""

from dataclasses import dataclass
from typing import Any, Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings

# A HEAD or DELETE is a small request; R2 answers in well under a second when it is healthy.
TIMEOUT_SECONDS = 5


class PhotoStoreUnavailable(Exception):
    """R2 is switched off, not configured, or did not answer."""


@dataclass(frozen=True)
class Upload:
    """A signed upload: send a PUT to `url` with exactly these headers and the file as the body."""

    url: str
    headers: dict[str, str]


@dataclass(frozen=True)
class Stored:
    size: int
    content_type: str


class PhotoStore(Protocol):
    def upload_link(self, key: str, *, content_type: str, size: int, seconds: int) -> Upload: ...
    def view_link(self, key: str, *, seconds: int) -> str: ...
    def stored(self, key: str) -> Stored | None: ...
    def delete(self, key: str) -> None: ...


class R2Store:
    def __init__(
        self, *, endpoint_url: str, access_key_id: str, secret_access_key: str, bucket: str
    ) -> None:
        self.bucket = bucket
        self.client: Any = boto3.client(
            "s3",
            endpoint_url=endpoint_url,
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            region_name="auto",  # R2 has no regions; this is the value it asks for
            config=Config(
                signature_version="s3v4",
                connect_timeout=TIMEOUT_SECONDS,
                read_timeout=TIMEOUT_SECONDS,
                retries={"max_attempts": 2},
            ),
        )

    def upload_link(self, key: str, *, content_type: str, size: int, seconds: int) -> Upload:
        url = self.client.generate_presigned_url(
            "put_object",
            Params={
                "Bucket": self.bucket,
                "Key": key,
                "ContentType": content_type,
                "ContentLength": size,
                # Write once: otherwise the link stays good for its whole life, and the photo a
                # moderator checked could be swapped for another of the same size. A repeat of an
                # upload that did arrive is answered 412.
                "IfNoneMatch": "*",
            },
            ExpiresIn=seconds,
        )
        headers = {"Content-Type": content_type, "Content-Length": str(size), "If-None-Match": "*"}
        return Upload(url=url, headers=headers)

    def view_link(self, key: str, *, seconds: int) -> str:
        url: str = self.client.generate_presigned_url(
            "get_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=seconds
        )
        return url

    def stored(self, key: str) -> Stored | None:
        """The size and type of the file at this key, or None if there is none."""
        try:
            head = self.client.head_object(Bucket=self.bucket, Key=key)
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
                return None
            raise PhotoStoreUnavailable(f"R2 HEAD failed: {error}") from error
        except BotoCoreError as error:  # no connection, a timeout
            raise PhotoStoreUnavailable(f"R2 HEAD failed: {error}") from error
        return Stored(
            size=int(head["ContentLength"]), content_type=str(head.get("ContentType", ""))
        )

    def delete(self, key: str) -> None:
        """Remove the file. Deleting a key that holds nothing succeeds too."""
        try:
            self.client.delete_object(Bucket=self.bucket, Key=key)
        except (ClientError, BotoCoreError) as error:
            raise PhotoStoreUnavailable(f"R2 DELETE failed: {error}") from error


def photo_store() -> PhotoStore:
    """The configured store, or PhotoStoreUnavailable. Tests replace this with a fake."""
    values = (
        settings.R2_ENDPOINT_URL,
        settings.R2_ACCESS_KEY_ID,
        settings.R2_SECRET_ACCESS_KEY,
        settings.R2_BUCKET,
    )
    if not settings.USE_R2 or not all(values):
        raise PhotoStoreUnavailable("R2 is switched off or not configured")
    return R2Store(
        endpoint_url=settings.R2_ENDPOINT_URL,
        access_key_id=settings.R2_ACCESS_KEY_ID,
        secret_access_key=settings.R2_SECRET_ACCESS_KEY,
        bucket=settings.R2_BUCKET,
    )
