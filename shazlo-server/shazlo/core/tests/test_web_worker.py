"""A web process that stops (a deploy, or its regular restart) must answer what it accepted."""

import asyncio
import socket
import threading
import time
from collections.abc import Iterator
from typing import Any

import pytest
import uvicorn

from shazlo.core.web_worker import PatientProtocol, WebWorker

REQUEST = b"POST /graphql HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"


async def application(scope: Any, receive: Any, send: Any) -> None:
    await send({"type": "http.response.start", "status": 200, "headers": []})
    await send({"type": "http.response.body", "body": b"done"})


@pytest.fixture
def server() -> Iterator[uvicorn.Server]:
    config = uvicorn.Config(
        application, port=0, http=PatientProtocol, lifespan="off", log_config=None
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(target=lambda: asyncio.run(server.serve()), daemon=True)
    thread.start()
    deadline = time.monotonic() + 5
    while not server.started and time.monotonic() < deadline:
        time.sleep(0.01)
    yield server
    server.should_exit = True
    thread.join(5)
    assert not thread.is_alive(), "the server did not stop"


def connect(server: uvicorn.Server) -> socket.socket:
    address = server.servers[0].sockets[0].getsockname()
    connection = socket.create_connection(address, timeout=5)
    deadline = time.monotonic() + 5
    while not server.server_state.connections and time.monotonic() < deadline:
        time.sleep(0.01)
    return connection


def test_a_request_on_a_connection_accepted_just_before_stopping_is_answered(
    server: uvicorn.Server,
) -> None:
    with connect(server) as connection:
        server.should_exit = True
        time.sleep(0.4)  # it is stopping by now
        connection.sendall(REQUEST)
        assert connection.recv(1000).startswith(b"HTTP/1.1 200")


def test_a_connection_that_never_sends_anything_does_not_hold_it_up(
    server: uvicorn.Server,
) -> None:
    with connect(server) as connection:
        server.should_exit = True
        started = time.monotonic()
        assert connection.recv(1000) == b""  # closed by the server
        assert time.monotonic() - started < 3


def test_gunicorn_uses_it() -> None:
    assert WebWorker.CONFIG_KWARGS["http"] is PatientProtocol
    settings: dict[str, Any] = {}
    with open("deploy/gunicorn.conf.py", encoding="utf-8") as file:
        exec(file.read(), settings)  # noqa: S102  # our own configuration file
    assert settings["worker_class"] == "shazlo.core.web_worker.WebWorker"
