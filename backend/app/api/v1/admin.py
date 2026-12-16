import uuid
from typing import Literal

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from app.api.deps import DB, AdminUser
from app.models import ApiKey, ApiRequestLog, Integration, Message, User
from app.schemas import ApiLogOut, MessageLogOut, Page

router = APIRouter(prefix="/admin", tags=["admin"])


def _log_out(log: ApiRequestLog, name: str | None) -> ApiLogOut:
    return ApiLogOut(
        id=log.id,
        integration_id=log.integration_id,
        integration_name=name,
        endpoint=log.endpoint,
        method=log.method,
        response_status=log.response_status,
        duration_ms=log.duration_ms,
        error_code=log.error_code,
        success=log.response_status < 400,
        created_at=log.created_at,
    )


@router.get("/overview")
async def overview(_: AdminUser, db: DB) -> dict:
    integrations, active_integrations = (
        await db.execute(
            select(func.count(), func.count().filter(Integration.is_active.is_(True))).select_from(Integration)
        )
    ).one()
    active_keys = await db.scalar(select(func.count()).select_from(ApiKey).where(ApiKey.revoked_at.is_(None)))
    requests, failed = (
        await db.execute(
            select(func.count(), func.count().filter(ApiRequestLog.response_status >= 400)).select_from(ApiRequestLog)
        )
    ).one()
    sent, delivered, read = (
        await db.execute(
            select(
                func.count(),
                func.count().filter(Message.status.in_(("delivered", "read"))),
                func.count().filter(Message.status == "read"),
            ).where(Message.sender_integration_id.is_not(None))
        )
    ).one()
    users = await db.scalar(select(func.count()).select_from(User))
    recent = (
        await db.execute(
            select(ApiRequestLog, Integration.name)
            .outerjoin(Integration, Integration.id == ApiRequestLog.integration_id)
            .order_by(ApiRequestLog.created_at.desc())
            .limit(10)
        )
    ).all()
    return {
        "integrations": integrations,
        "active_integrations": active_integrations,
        "active_api_keys": active_keys,
        "api_requests": requests,
        "successful_requests": requests - failed,
        "failed_requests": failed,
        "notifications_sent": sent,
        "notifications_delivered": delivered,
        "notifications_read": read,
        "registered_users": users,
        "recent_activity": [_log_out(log, name).model_dump(mode="json") for log, name in recent],
    }


@router.get("/api-logs", response_model=Page[ApiLogOut])
async def api_logs(
    _: AdminUser,
    db: DB,
    integration_id: uuid.UUID | None = None,
    outcome: Literal["success", "failure"] | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
) -> Page[ApiLogOut]:
    filters = []
    if integration_id:
        filters.append(ApiRequestLog.integration_id == integration_id)
    if outcome == "success":
        filters.append(ApiRequestLog.response_status < 400)
    elif outcome == "failure":
        filters.append(ApiRequestLog.response_status >= 400)
    total = await db.scalar(select(func.count()).select_from(ApiRequestLog).where(*filters))
    rows = (
        await db.execute(
            select(ApiRequestLog, Integration.name)
            .outerjoin(Integration, Integration.id == ApiRequestLog.integration_id)
            .where(*filters)
            .order_by(ApiRequestLog.created_at.desc(), ApiRequestLog.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    return Page(items=[_log_out(log, name) for log, name in rows], total=total, page=page, page_size=page_size)


@router.get("/message-logs", response_model=Page[MessageLogOut])
async def message_logs(
    _: AdminUser,
    db: DB,
    integration_id: uuid.UUID | None = None,
    status: Literal["sent", "delivered", "read"] | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
) -> Page[MessageLogOut]:
    filters = [Message.sender_integration_id.is_not(None)]
    if integration_id:
        filters.append(Message.sender_integration_id == integration_id)
    if status:
        filters.append(Message.status == status)
    total = await db.scalar(select(func.count()).select_from(Message).where(*filters))
    rows = (
        await db.execute(
            select(Message, Integration.name, User.phone_number)
            .join(Integration, Integration.id == Message.sender_integration_id)
            .join(User, User.id == Message.recipient_user_id)
            .where(*filters)
            .order_by(Message.created_at.desc(), Message.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    items = [
        MessageLogOut(
            message_id=m.id,
            integration_id=m.sender_integration_id,
            integration_name=name,
            recipient=phone,
            status=m.status,
            content_preview=m.content[:120],
            created_at=m.created_at,
            delivered_at=m.delivered_at,
            read_at=m.read_at,
        )
        for m, name, phone in rows
    ]
    return Page(items=items, total=total, page=page, page_size=page_size)
