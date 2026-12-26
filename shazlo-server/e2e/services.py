"""The outside services Core needs in the end-to-end run, faked on one local port.

- Google's public certificates, so Core verifies ID tokens signed with a key made for this run.
  Core's own checks (signature, issuer, audience, expiry, sign-in time, provider) stay in force.
- The embedding service (USE_MODAL).
- Firebase sign-in for the app run (e2e/app.py): a token for whoever it asks for.

Nothing here is imported by the server.
"""

import datetime as dt
import json
import math
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import jwt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

PROJECT_ID = "shazlo-e2e"
PROJECT_NUMBER = "123456789012"
KEY_ID = "e2e-key"


def _new_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


class Identity:
    """Signs Firebase-shaped ID tokens, and serves the certificate that verifies them."""

    def __init__(self) -> None:
        self.key = _new_key()
        self.stranger = _new_key()  # a key Core was never told about
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "shazlo-e2e")])
        now = dt.datetime.now(dt.UTC)
        certificate = (
            x509.CertificateBuilder()
            .subject_name(name)
            .issuer_name(name)
            .public_key(self.key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - dt.timedelta(days=1))
            .not_valid_after(now + dt.timedelta(days=1))
            .sign(self.key, hashes.SHA256())
        )
        self.certificate = certificate.public_bytes(serialization.Encoding.PEM).decode()

    def token(
        self,
        uid: str,
        provider: str = "anonymous",
        *,
        email: str | None = None,
        email_verified: bool = True,
        forged: bool = False,
        expired: bool = False,
        audience: str = PROJECT_ID,
        signed_in_ago: int = 0,
        algorithm: str = "RS256",
    ) -> str:
        now = int(time.time())
        claims: dict[str, object] = {
            "iss": f"https://securetoken.google.com/{PROJECT_ID}",
            "aud": audience,
            "sub": uid,
            "iat": now - (7200 if expired else 1),
            "exp": now - 3600 if expired else now + 3600,
            "auth_time": now - signed_in_ago - 1,
            "firebase": {"sign_in_provider": provider},
        }
        if email:
            claims["email"] = email
            claims["email_verified"] = email_verified
        if algorithm == "none":
            return jwt.encode(claims, "", algorithm="none", headers={"kid": KEY_ID})
        key = self.stranger if forged else self.key
        return jwt.encode(claims, key, algorithm="RS256", headers={"kid": KEY_ID})


def embedding_for(text: str) -> list[float]:
    """512 numbers of unit length, the same for the same photo every time."""
    seed = sum(ord(c) * (i + 1) for i, c in enumerate(text)) or 1
    raw = [math.sin(seed * (i + 1) * 0.001) for i in range(512)]
    length = math.sqrt(sum(v * v for v in raw)) or 1.0
    return [v / length for v in raw]


def serve(identity: Identity) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            pass

        def _send(self, body: object, headers: dict[str, str] | None = None) -> None:
            data = json.dumps(body).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            for name, value in (headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            if self.path == "/certs":
                self._send(
                    {KEY_ID: identity.certificate}, {"Cache-Control": "public, max-age=3600"}
                )
            elif self.path == "/jwks":
                self._send({"keys": []})
            else:
                self.send_error(404)

        def do_POST(self) -> None:
            if self.path == "/token":  # the app's stand-in for Firebase sign-in (e2e/app.py)
                asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                self._send({"token": identity.token(**asked)})
            elif self.path.startswith("/embed"):
                self._send({"embedding": embedding_for(self.path)})
            else:
                self.send_error(404)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server
