"""An in-memory stand-in for R2, for tests: no network. `put` plays the app's upload."""

from shazlo.integrations.r2 import PhotoStoreUnavailable, Stored, Upload


class FakePhotoStore:
    def __init__(self) -> None:
        self.files: dict[str, Stored] = {}
        self.deleted: list[str] = []
        self.down = False  # True: every call to "R2" fails, as during an outage

    def put(self, key: str, size: int, content_type: str) -> None:
        self.files[key] = Stored(size=size, content_type=content_type)

    def upload_link(self, key: str, *, content_type: str, size: int, seconds: int) -> Upload:
        return Upload(
            url=f"https://r2.example.test/upload/{key}?expires={seconds}",
            headers={
                "Content-Type": content_type,
                "Content-Length": str(size),
                "If-None-Match": "*",
            },
        )

    def view_link(self, key: str, *, seconds: int) -> str:
        return f"https://r2.example.test/view/{key}?expires={seconds}"

    def stored(self, key: str) -> Stored | None:
        if self.down:
            raise PhotoStoreUnavailable("fake outage")
        return self.files.get(key)

    def delete(self, key: str) -> None:
        if self.down:
            raise PhotoStoreUnavailable("fake outage")
        self.files.pop(key, None)
        self.deleted.append(key)
