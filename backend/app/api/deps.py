import uuid
from dataclasses import dataclass
from typing import Annotated

import jwt
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import AppError, forbidden
from app.core.ratelimit import limiter
from app.core.security import API_KEY_PREFIX, decode_access_token, hash_api_key
from app.database.session import get_db
from app.models import ApiKey, Integration, User

DB = Annotated[AsyncSession, Depends(get_db)]
_bearer = HTTPBearer(auto_error=False)
Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]


async def user_from_token(db: AsyncSession, token: str) -> tuple[User, dict]:
    try:
        payload = decode_access_token(token)
    except jwt.ExpiredSignatureError:
        raise AppError(401, "token_expired", "Your session has expired. Please log in again.") from None
    except jwt.PyJWTError:
        raise AppError(401, "invalid_token", "Invalid authentication token") from None
    try:
        user = await db.get(User, uuid.UUID(payload["sub"]))
    except ValueError:
        user = None
    if user is None or not user.is_active:
        raise AppError(401, "invalid_token", "Invalid authentication token")
    return user, payload


async def get_current_user(request: Request, db: DB, creds: Credentials) -> User:
    if creds is None:
        raise AppError(401, "not_authenticated", "Authentication required")
    if creds.credentials.startswith(API_KEY_PREFIX):
        raise AppError(401, "invalid_token", "API keys cannot be used to call user endpoints")
    user, payload = await user_from_token(db, creds.credentials)
    request.state.token_payload = payload
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


async def require_admin(user: CurrentUser) -> User:
    if user.role != "admin":
        raise forbidden("Administrator access required")
    return user


AdminUser = Annotated[User, Depends(require_admin)]


@dataclass
class ApiClient:
    integration: Integration
    api_key: ApiKey


async def get_api_client(request: Request, db: DB, creds: Credentials) -> ApiClient:
    if creds is None:
        raise AppError(401, "missing_api_key", "Missing API key. Send `Authorization: Bearer wz_live_...`")
    token = creds.credentials
    if not token.startswith(API_KEY_PREFIX):
        raise AppError(401, "invalid_api_key", "Invalid API key")
    row = (
        await db.execute(
            select(ApiKey, Integration)
            .join(Integration, Integration.id == ApiKey.integration_id)
            .where(ApiKey.key_hash == hash_api_key(token))
        )
    ).first()
    if row is None:
        raise AppError(401, "invalid_api_key", "Invalid API key")
    key, integration = row
    request.state.integration_id = integration.id  # read by the request-log middleware
    request.state.api_key_id = key.id
    if key.revoked_at is not None:
        raise AppError(403, "api_key_revoked", "This API key has been revoked")
    if not integration.is_active:
        raise AppError(403, "integration_inactive", "This integration has been deactivated")
    limiter.check(f"api:{key.id}", settings.INTEGRATION_RATE_LIMIT_PER_MINUTE, 60)
    await db.execute(update(ApiKey).where(ApiKey.id == key.id).values(last_used_at=func.now()))
    await db.commit()
    return ApiClient(integration, key)


ApiClientDep = Annotated[ApiClient, Depends(get_api_client)]


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"
