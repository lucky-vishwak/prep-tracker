"""Tokens, Google sign-in and encryption of stored API keys."""
import asyncio
import base64
import hashlib
import uuid
from datetime import UTC, datetime, timedelta
from functools import lru_cache

import jwt
from cryptography.fernet import Fernet
from fastapi import HTTPException, status
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from .config import get_settings

_google_request = google_requests.Request()


async def verify_google_credential(credential: str) -> dict:
    """Verify a Google Identity Services ID token.

    google-auth is synchronous (it fetches Google's signing certs over HTTP),
    so it runs in a worker thread to keep the event loop free.
    """
    client_id = get_settings().google_client_id
    if not client_id:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "GOOGLE_CLIENT_ID is not configured")
    try:
        info = await asyncio.to_thread(id_token.verify_oauth2_token, credential, _google_request, client_id)
    except ValueError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid Google credential") from exc
    if not info.get("email_verified", False):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Google email is not verified")
    return info


def create_token(user_id: uuid.UUID) -> str:
    s = get_settings()
    exp = datetime.now(UTC) + timedelta(minutes=s.jwt_expire_minutes)
    return jwt.encode({"sub": str(user_id), "exp": exp}, s.jwt_secret, algorithm="HS256")


def read_token(token: str) -> uuid.UUID:
    payload = jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"])
    return uuid.UUID(payload["sub"])


@lru_cache
def _fernet() -> Fernet:
    s = get_settings()
    secret = s.encryption_key or s.jwt_secret  # any string; hashed into a Fernet key
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(secret.encode()).digest()))


def encrypt(secret: str) -> str:
    return _fernet().encrypt(secret.encode()).decode()


def decrypt(cipher: str) -> str:
    return _fernet().decrypt(cipher.encode()).decode()
