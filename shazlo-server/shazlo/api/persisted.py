"""Persisted queries (B8): in production /graphql runs only GraphQL documents on this list.

The app's build (GraphQL codegen's client preset) writes every operation it can send into
persisted-documents.json, keyed by the sha256 of its text, and sends only that id
(Apollo's PersistedQueryLink). Each app release's file is copied into persisted_documents/ in a
Core change that is deployed before the release is published, so every document a live app can
send is reviewed in git and checked against the schema by CI (test_persisted_documents.py). The
list only grows: a file is removed only once no supported app version can send its documents.

core.json holds Core's own documents (the deployment smoke test's). forced-update.json holds the
question every app version asks at launch, "am I too old?"; it is never removed or changed, so an
old install can always learn that it must update.
"""

import json
import re
from collections.abc import Mapping
from hashlib import sha256
from pathlib import Path
from types import MappingProxyType
from typing import Any

from django.core.exceptions import ImproperlyConfigured

from shazlo.core.exceptions import ApplicationError

DOCUMENTS_DIR = Path(__file__).with_name("persisted_documents")
DOCUMENT_ID = re.compile(r"sha256:[0-9a-f]{64}")
PERSISTED_QUERY_VERSION = 1  # the version of Apollo's persisted-query extension


def document_id(text: str) -> str:
    """The id codegen gives a document: the sha256 of its exact text."""
    return "sha256:" + sha256(text.encode("utf-8")).hexdigest()


def load_documents(folder: Path) -> dict[str, str]:
    """Every document in the folder's .json files, by id. A file that is not a JSON object of
    id to text, or an id that is not the hash of its text, stops Core (the URLconf imports this,
    so checks, tests and every request fail): an edited document must never run under the id of
    the one an app was built with."""
    files = sorted(folder.glob("*.json")) if folder.is_dir() else []
    if not files:
        raise ImproperlyConfigured(f"no .json files of persisted queries in {folder}")
    documents: dict[str, str] = {}
    for path in files:
        try:
            content = json.loads(path.read_text("utf-8"))
        except ValueError as error:
            raise ImproperlyConfigured(f"{path.name} is not valid JSON: {error}") from None
        if not isinstance(content, dict) or not all(
            isinstance(text, str) for text in content.values()
        ):
            raise ImproperlyConfigured(f"{path.name} must be a JSON object of id to query text")
        for key, text in content.items():
            if key != document_id(text):
                raise ImproperlyConfigured(f"{path.name}: {key} is not the sha256 of its text")
        documents.update(content)
    return documents


DOCUMENTS: Mapping[str, str] = MappingProxyType(load_documents(DOCUMENTS_DIR))


def query_to_run(
    query: str | None, extensions: dict[str, Any] | None, *, persisted_only: bool
) -> str | None:
    """The text to run for a request, or ApplicationError if it may not run.

    Query text sent together with an id is refused in every mode: Apollo sends both only to
    retry after a miss, and Core never asks for that retry."""
    persisted = (extensions or {}).get("persistedQuery")
    if persisted is None:
        if persisted_only:
            raise ApplicationError("Persisted query required", {"code": "persisted_query_required"})
        return query
    if query is not None:
        raise ApplicationError("Persisted query required", {"code": "persisted_query_required"})
    # Anything but {"version": 1, "sha256Hash": "<a listed id>"} is not found. Checking that the
    # id is a string first also rules out a `persistedQuery` that is not an object, and keeps an
    # unhashable id (a list) away from the lookup.
    document = persisted.get("sha256Hash") if isinstance(persisted, dict) else None
    if (
        not isinstance(document, str)
        or document not in DOCUMENTS
        or persisted.get("version") != PERSISTED_QUERY_VERSION
    ):
        raise ApplicationError("Persisted query not found", {"code": "persisted_query_not_found"})
    return DOCUMENTS[document]
