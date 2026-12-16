import hashlib
import hmac
import secrets
import time
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import settings

_hasher = PasswordHasher()  # Argon2id with library defaults

API_KEY_PREFIX = "wz_live_"


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


# Hash of a random password, verified against on unknown-user logins so response timing
# does not reveal whether a phone number is registered.
DUMMY_PASSWORD_HASH = _hasher.hash(secrets.token_urlsafe(16))


def create_access_token(user_id: uuid.UUID) -> tuple[str, int]:
    expires_in = settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "type": "access",
        "jti": uuid.uuid4().hex,
        "iat": now,
        "exp": now + timedelta(seconds=expires_in),
        "iss": "woozapp",
    }
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM), expires_in


def decode_access_token(token: str) -> dict:
    """Raises jwt.PyJWTError on any problem (bad signature, expired, wrong type, revoked)."""
    payload = jwt.decode(
        token,
        settings.JWT_SECRET,
        algorithms=[settings.JWT_ALGORITHM],
        issuer="woozapp",
        options={"require": ["sub", "exp", "jti", "type"]},
    )
    if payload.get("type") != "access":
        raise jwt.InvalidTokenError("wrong token type")
    if is_token_revoked(payload["jti"]):
        raise jwt.InvalidTokenError("token revoked")
    return payload


# shortcut: in-memory logout denylist, lost on restart (tokens still expire within
# ACCESS_TOKEN_EXPIRE_MINUTES); move to Postgres/Redis when running multiple instances.
_revoked: dict[str, float] = {}


def revoke_token(jti: str, exp: float) -> None:
    now = time.time()
    for k in [k for k, v in _revoked.items() if v < now]:
        del _revoked[k]
    _revoked[jti] = exp


def is_token_revoked(jti: str) -> bool:
    return jti in _revoked


def generate_api_key() -> str:
    return API_KEY_PREFIX + secrets.token_urlsafe(32)


def hash_api_key(key: str) -> str:
    return hmac.new(settings.API_KEY_PEPPER.encode(), key.encode(), hashlib.sha256).hexdigest()


def api_key_display_prefix(key: str) -> str:
    return key[: len(API_KEY_PREFIX) + 6]
