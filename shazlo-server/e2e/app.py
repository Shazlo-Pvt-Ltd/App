"""The app's own screens and data layer against a running Core.

Starts Core as e2e/run.py does, then runs app-expo's end-to-end suite (app-expo/e2e) against it.
The app is the production variant: it sends only the ids of its registered queries. Native
modules (Firebase, storage, SQLite) are stood in for by the suite; everything between a tap and
the database is real.

    DATABASE_URL=... uv run python -m e2e.app     (after `npm ci` in app-expo)
"""

import json
import os
import subprocess
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from e2e import journeys, run
from e2e.client import App, Documents, Vendor

STAMP = "2026-10-23T10:15:00Z"


def _vendor_desk(core: run.Core) -> ThreadingHTTPServer:
    """What the suite cannot do from the app: the vendor portal publishing a shop, and the
    vendor service moving an order along. Signed exactly as they sign."""
    vendor = Vendor(core.base, core.vendor_secret, core.publishing_secret)

    def publish_shop(brand: str) -> dict[str, str]:
        store, product, variant = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
        profile, published = journeys.a_store(store, product, variant, brand, STAMP)
        answers = [
            vendor.publish("brand_profile.published", "brand_profile", store, profile, version=5),
            # Nothing of a vendor's can be bought until Core knows the commission.
            vendor.publish(
                "vendor.commission_changed",
                "vendor",
                store,
                {"vendor_id": store, "commission_bps": 1500, "effective_from": STAMP},
            ),
            vendor.publish("product.published", "product", product, published),
            vendor.send(
                "PUT", f"/internal/v1/inventory/{variant}", {"on_hand": 3, "expected_version": 0}
            ),
        ]
        for answer in answers:
            answer.raise_for_status()
        _wait_until_listed(brand)
        return {"store": store, "product": product, "variant": variant}

    def _wait_until_listed(brand: str) -> None:
        """A shop is listed once the worker has made its photo's embedding."""
        # A uid of its own: Core remembers identities in Redis, which outlives the database.
        token = core.identity.token(f"e2e-desk-{uuid.uuid4().hex[:12]}")
        phone = App(core.base, Documents(core.documents), token)
        phone.run("StartSession")
        for _ in range(60):
            found = phone.run("Stores", gender=None, search=brand)
            if (found.data or {}).get("stores"):
                return
            time.sleep(0.5)
        raise TimeoutError(f"{brand} never showed under Stores: {found}")

    def deliver(order: str) -> dict[str, str]:
        for step, body in (("confirm", {}), ("ship", {}), ("deliver", {})):
            vendor.send("POST", f"/internal/v1/orders/{order}/{step}", body).raise_for_status()
        return {"order": order}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            pass

        def do_POST(self) -> None:
            asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            try:
                if self.path == "/shop":
                    status, answer = 200, publish_shop(asked["brand"])
                else:
                    status, answer = 200, deliver(asked["order"])
            except Exception as error:  # noqa: BLE001 - the suite shows what went wrong
                status, answer = 500, {"error": repr(error)}
            data = json.dumps(answer).encode()
            self.send_response(status)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def main(arguments: list[str]) -> int:
    with run.running() as core:
        desk = _vendor_desk(core)
        suite = subprocess.run(  # noqa: S603 - fixed command
            ["npm", "run", "e2e:core", "--", *arguments],  # noqa: S607 - npm from the PATH
            cwd=run.ROOT.parent / "app-expo",
            env={
                **os.environ,
                "E2E_CORE_URL": core.base,
                "E2E_IDENTITY_URL": core.fake,
                "E2E_VENDOR_URL": f"http://127.0.0.1:{desk.server_address[1]}",
            },
            check=False,
        )
        desk.shutdown()
        report = journeys.Report()
        journeys.check_logs(report, core.logs)
        report.summary()
        print(f"Server logs: {core.logs[0].parent}")
        return 1 if suite.returncode or report.failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
