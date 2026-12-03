from functools import lru_cache
from logging import getLogger
from typing import Annotated, Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient

from .config import settings

logger = getLogger(__name__)

bearer = HTTPBearer(auto_error=False)


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or missing access token",
        headers={"WWW-Authenticate": "Bearer"},
    )


@lru_cache
def get_jwk_client() -> PyJWKClient:
    # PyJWKClient caches the fetched keys
    return PyJWKClient(
        settings.OIDC_JWKS_URL
        or f"{settings.OIDC_ISSUER}/protocol/openid-connect/certs"
    )


def verify_token(token: str, jwk_client: PyJWKClient) -> dict[str, Any]:
    """
    The claims of a Keycloak access token. Raises jwt.PyJWTError when it is
    not valid. For tokens that don't come in a header, like on a WebSocket.
    """
    signing_key = jwk_client.get_signing_key_from_jwt(token)
    return jwt.decode(
        token,
        signing_key.key,
        algorithms=["RS256"],
        issuer=settings.OIDC_ISSUER,
        audience=settings.OIDC_AUDIENCE,
        options={"require": ["exp", "iss", "aud", "sub"]},
    )


async def get_current_claims(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    jwk_client: Annotated[PyJWKClient, Depends(get_jwk_client)],
) -> dict[str, Any]:
    """Validate the Keycloak access token and return its claims."""
    if credentials is None:
        raise _unauthorized()

    try:
        return verify_token(credentials.credentials, jwk_client)
    except jwt.PyJWTError:
        logger.exception("Failed to verify token")
        raise _unauthorized()


Claims = Annotated[dict[str, Any], Depends(get_current_claims)]


async def get_current_user(claims: Claims) -> str:
    """The subject of the access token"""
    return claims["sub"]


CurrentUser = Annotated[str, Depends(get_current_user)]


async def get_current_username(claims: Claims) -> str | None:
    """The name the user signs in with, to show others"""
    return claims.get("preferred_username")


CurrentUsername = Annotated[str | None, Depends(get_current_username)]
