"""What a GraphQL resolver knows about the caller.

The context is built once per request from the Authorization header. Building it never
fails: public operations (guest start, refresh token, server version) must work even if
the app sends an expired or malformed token. A bad token is remembered and only raised
when a protected field is used (see permissions.py).
"""

from dataclasses import dataclass

from django.http import HttpRequest, HttpResponse

from shazlo.auth.jwt import AccessClaims, InvalidToken, decode_access_token


@dataclass(frozen=True)
class AuthContext:
    claims: AccessClaims | None  # None: nobody is signed in
    error: InvalidToken | None = None  # set when a token was sent but is not acceptable


@dataclass(frozen=True)
class GraphQLContext:
    # Same two fields as Strawberry's own Django context, plus who is calling.
    request: HttpRequest
    response: HttpResponse
    auth: AuthContext


def authenticate_header(authorization: str | None) -> AuthContext:
    """Turn an `Authorization: Bearer <token>` header into an AuthContext."""
    if not authorization:
        return AuthContext(claims=None)
    scheme, _, token = authorization.partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or not token:
        return AuthContext(claims=None, error=InvalidToken("invalid"))
    try:
        return AuthContext(claims=decode_access_token(token))
    except InvalidToken as error:
        return AuthContext(claims=None, error=error)
