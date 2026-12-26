"""The CLIP embedding service, deployed on Modal: one product photo in, 512 numbers out.

Core calls it from shazlo/integrations/modal.py, which documents the contract. This file is not
part of Core: it runs in its own image on Modal and is deployed by hand
(docs/production-runbook.md):

    uvx modal deploy embedder/service.py

Who may call it: only a holder of a Modal proxy token. `requires_proxy_auth` makes Modal refuse
everyone else before a container starts, so a stranger can neither use the service nor run up the
bill. Core sends the token as `Authorization: Bearer <token id>.<token secret>` (MODAL_TOKEN).

The model and its revision are fixed. Vectors from different models cannot be compared, so changing
either means a new MODEL_VERSION in Core and a new vector for every product.
"""

import io
from typing import Any

import modal

MODEL = "openai/clip-vit-base-patch32"
REVISION = "3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268"
MAX_PHOTO_BYTES = 20 * 1024 * 1024
MAX_PHOTO_PIXELS = 50_000_000  # a small file can unpack into gigabytes
MAX_SIDE_RATIO = 20  # the short side is scaled to 224, so a thin strip becomes gigabytes
FETCH_TIMEOUT_SECONDS = 15.0  # well inside Core's own 60 s, with a cold start to spare

_DOWNLOAD = (
    "from transformers import CLIPImageProcessor as P, CLIPModel as M; "
    f"[c.from_pretrained('{MODEL}', revision='{REVISION}') for c in (M, P)]"
)

# The weights are part of the image, so a cold start never depends on Hugging Face being up.
image = (
    modal.Image.debian_slim(python_version="3.13")
    .uv_pip_install(
        "torch==2.16.0", "torchvision==0.29.2", index_url="https://download.pytorch.org/whl/cpu"
    )
    .uv_pip_install(
        "transformers==5.27.1", "pillow==13.0.0", "httpx==0.29.0", "fastapi[standard]==0.168.4"
    )
    .env({"HF_HOME": "/models"})
    .run_commands(f'python -c "{_DOWNLOAD}"')
    .env({"HF_HUB_OFFLINE": "1"})
)

app = modal.App("shazlo-embedder", image=image)


class NotAPhoto(Exception):
    """This file will never be embedded. Core holds the product and does not retry."""


class PhotoUnavailable(Exception):
    """The photo could not be fetched just now. Core retries."""


def fetch_photo(url: str) -> bytes:
    import httpx

    if not url.startswith("https://"):
        raise NotAPhoto("the address must be https")
    body = bytearray()
    try:
        with httpx.stream(
            "GET", url, timeout=FETCH_TIMEOUT_SECONDS, follow_redirects=True
        ) as response:
            if response.status_code != 200:
                raise PhotoUnavailable(f"the photo host answered {response.status_code}")
            for chunk in response.iter_bytes():
                body += chunk
                if len(body) > MAX_PHOTO_BYTES:
                    raise NotAPhoto(f"the file is over {MAX_PHOTO_BYTES} bytes")
    except httpx.InvalidURL as error:
        raise NotAPhoto("the address is malformed") from error
    except httpx.HTTPError as error:
        raise PhotoUnavailable(f"could not fetch the photo: {type(error).__name__}") from error
    return bytes(body)


def open_photo(data: bytes) -> Any:
    from PIL import Image

    try:
        photo = Image.open(io.BytesIO(data))  # reads the header only
        if photo.width * photo.height > MAX_PHOTO_PIXELS:
            raise NotAPhoto(f"the photo is over {MAX_PHOTO_PIXELS} pixels")
        if max(photo.size) > MAX_SIDE_RATIO * min(photo.size):
            raise NotAPhoto("the photo is too long and thin")
        return photo.convert("RGB")
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as error:
        raise NotAPhoto("the file is not a readable image") from error


class Clip:
    """The loaded model."""

    def __init__(self) -> None:
        from transformers import CLIPImageProcessor, CLIPModel

        self.model = CLIPModel.from_pretrained(MODEL, revision=REVISION).eval()
        self.processor = CLIPImageProcessor.from_pretrained(MODEL, revision=REVISION)

    def embed(self, photo: Any) -> list[float]:
        import torch

        with torch.inference_mode():
            pixels = self.processor(images=photo, return_tensors="pt")
            features = self.model.get_image_features(**pixels).pooler_output[0]
            vector: list[float] = (features / features.norm()).tolist()
        return vector


def answer(clip: Clip, image_url: str) -> dict[str, list[float]]:
    """The vector, or the status Core sorts a failure by: 422 never works, 502 may work later."""
    from fastapi import HTTPException

    try:
        return {"embedding": clip.embed(open_photo(fetch_photo(image_url)))}
    except NotAPhoto as error:
        raise HTTPException(422, str(error)) from error
    except PhotoUnavailable as error:
        raise HTTPException(502, str(error)) from error


@app.cls(
    cpu=2.0,  # about 0.1 s a photo; a GPU would sit idle
    memory=2048,
    max_containers=3,  # caps the bill; Core's worker sends two photos at a time
    scaledown_window=120,  # stay warm between the photos of one publishing session
    timeout=60,
)
class Embedder:
    @modal.enter()
    def load(self) -> None:
        self.clip = Clip()

    @modal.fastapi_endpoint(method="POST", label="shazlo-embed", requires_proxy_auth=True)
    def embed(self, image_url: str) -> dict[str, list[float]]:
        return answer(self.clip, image_url)
