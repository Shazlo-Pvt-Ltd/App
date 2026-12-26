"""The production ASGI app, plus the queries of the app in this checkout.

Production runs only the documents in shazlo/api/persisted_documents/ (ADR 0011), and a release's
documents arrive there with that release. The load tests must send what phones will send, so this
adds the app's own list. Only the load tests start Core through this file.
"""

from types import MappingProxyType

from config.asgi import application
from loadtest.harness import APP_DOCUMENTS
from shazlo.api import persisted

persisted.DOCUMENTS = MappingProxyType(
    {**persisted.DOCUMENTS, **persisted.load_documents(APP_DOCUMENTS.parent)}
)

__all__ = ["application"]
