"""The web process gunicorn starts: uvicorn's own, but more patient when it stops."""

from typing import TYPE_CHECKING, Any

from uvicorn_worker import UvicornWorker

if TYPE_CHECKING:
    from uvicorn.protocols.http.h11_impl import H11Protocol as HTTPProtocol
else:
    from uvicorn.protocols.http.auto import AutoHTTPProtocol as HTTPProtocol


PATIENCE_SECONDS = 1.0


class PatientProtocol(HTTPProtocol):
    """A process that stops takes no new connections and closes the ones with nothing to do. For
    uvicorn that includes a connection opened a moment ago whose request is still on its way, and
    the customer gets a 502. Caddy opens one for each request, so a request does follow: give it a
    second."""

    def shutdown(self) -> None:
        if self.cycle is None:  # no request yet
            self.loop.call_later(PATIENCE_SECONDS, super().shutdown)
        else:
            super().shutdown()


class WebWorker(UvicornWorker):
    CONFIG_KWARGS: dict[str, Any] = {**UvicornWorker.CONFIG_KWARGS, "http": PatientProtocol}
