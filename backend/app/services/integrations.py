import hashlib
import json
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.phone import normalize_phone
from app.models import ApiKey, ApiRequestLog, Conversation, IdempotencyRecord, Integration, Message, User
from app.schemas import ApiKeyOut, BulkItemIn, IntegrationDetailOut, IntegrationOut, NotificationIn
from app.services import messaging, webhooks
from app.services.media import new_media, voice_meta

Produced = tuple[int, dict[str, Any], list[Message]]


# ---------- sending ----------


async def _create_notification(
    db: AsyncSession,
    integration: Integration,
    user: User,
    content: str,
    metadata: dict,
    audio: tuple[bytes, str, int | None] | None = None,
) -> Message:
    conv_id = await messaging.get_or_create_integration_conversation(db, integration.id, user.id)
    if audio is not None:
        media = new_media(conv_id, *audio, integration_id=integration.id)
        db.add(media)
        metadata = {**metadata, **voice_meta(media)}
    msg = Message(
        conversation_id=conv_id,
        sender_integration_id=integration.id,
        recipient_user_id=user.id,
        message_type="voice" if audio is not None else "notification",
        content=content,
        meta=metadata,
        status="sent",
    )
    db.add(msg)
    await db.flush()
    await db.execute(update(Conversation).where(Conversation.id == conv_id).values(last_message_at=msg.created_at))
    return msg


def _accepted(msg: Message, integration: Integration, phone: str) -> dict:
    return {
        "message_id": str(msg.id),
        "integration": integration.name,
        "recipient": phone,
        "status": msg.status,
        "created_at": msg.created_at.isoformat(),
    }


def _sent_event(integration: Integration, msg: Message, phone: str) -> webhooks.Event:
    return (
        integration.id,
        "message.sent",
        str(msg.id),
        {"message_id": str(msg.id), "recipient": phone, "status": "sent", "created_at": msg.created_at.isoformat()},
    )


async def _active_users_by_phone(db: AsyncSession, phones: list[str]) -> dict[str, User]:
    if not phones:
        return {}
    users = await db.scalars(select(User).where(User.phone_number.in_(phones), User.is_active.is_(True)))
    return {u.phone_number: u for u in users}


async def _recipient(db: AsyncSession, to: str) -> tuple[str, User]:
    try:
        phone = normalize_phone(to)
    except ValueError:
        raise AppError(422, "invalid_phone", "`to` is not a valid phone number") from None
    user = (await _active_users_by_phone(db, [phone])).get(phone)
    if user is None:
        raise AppError(404, "recipient_not_found", "No WoozApp account is registered with this phone number")
    return phone, user


async def send_voice_one(
    db: AsyncSession,
    integration: Integration,
    to: str,
    data: bytes,
    mime: str,
    duration_ms: int | None,
    caption: str,
) -> Produced:
    phone, user = await _recipient(db, to)
    msg = await _create_notification(db, integration, user, caption, {}, audio=(data, mime, duration_ms))
    await webhooks.enqueue(db, [_sent_event(integration, msg, phone)])
    response = {
        "success": True,
        "message": "Voice note accepted successfully",
        "data": {**_accepted(msg, integration, phone), "media_id": msg.meta["media_id"]},
    }
    return 201, response, [msg]


async def send_one(db: AsyncSession, integration: Integration, body: NotificationIn) -> Produced:
    phone, user = await _recipient(db, body.to)
    msg = await _create_notification(db, integration, user, body.message, body.metadata or {})
    await webhooks.enqueue(db, [_sent_event(integration, msg, phone)])
    response = {
        "success": True,
        "message": "Notification accepted successfully",
        "data": _accepted(msg, integration, phone),
    }
    return 201, response, [msg]


async def send_bulk(db: AsyncSession, integration: Integration, items: list[BulkItemIn]) -> Produced:
    normalized: list[str | None] = []
    for item in items:
        try:
            normalized.append(normalize_phone(item.to))
        except ValueError:
            normalized.append(None)
    users = await _active_users_by_phone(db, [p for p in normalized if p])

    results, messages, events, seen = [], [], [], set()
    for index, (item, phone) in enumerate(zip(items, normalized, strict=True)):
        error = None
        if phone is None:
            error = ("invalid_phone", "Not a valid phone number")
        elif phone in seen:
            error = ("duplicate_recipient", "Recipient appears more than once in this batch")
        elif phone not in users:
            error = ("recipient_not_found", "No WoozApp account is registered with this phone number")
        if error:
            results.append(
                {"index": index, "to": item.to, "status": "failed", "error": {"code": error[0], "message": error[1]}}
            )
            events.append(
                (integration.id, "message.failed", uuid.uuid4().hex, {"to": item.to, "error": error[0], "index": index})
            )
            continue
        seen.add(phone)
        msg = await _create_notification(db, integration, users[phone], item.message, item.metadata or {})
        messages.append(msg)
        events.append(_sent_event(integration, msg, phone))
        results.append({"index": index, **_accepted(msg, integration, phone), "status": "accepted"})

    await webhooks.enqueue(db, events)
    accepted = len(messages)
    response = {
        "success": accepted > 0,
        "message": f"{accepted} of {len(items)} notifications accepted",
        "data": {"total": len(items), "accepted": accepted, "failed": len(items) - accepted, "results": results},
    }
    return 200, response, messages


async def run_idempotent(
    db: AsyncSession,
    integration_id: uuid.UUID,
    key: str | None,
    fingerprint: Any,
    produce: Callable[[], Awaitable[Produced]],
) -> tuple[int, dict[str, Any], list[Message], bool]:
    """Run `produce` once per (integration, Idempotency-Key). Returns (status, body, new messages, replayed).

    The record row is inserted first, in the same transaction as the messages: a concurrent
    duplicate blocks on the unique index, then sees the committed record and replays it.
    Only successful results are stored; on an error nothing is committed, so a retry runs again.
    """
    if key is None:
        status, body, msgs = await produce()
        await db.commit()
        return status, body, msgs, False
    if not 1 <= len(key) <= 255:
        raise AppError(400, "invalid_idempotency_key", "Idempotency-Key must be 1-255 characters")
    request_hash = hashlib.sha256(json.dumps(fingerprint, sort_keys=True, default=str).encode()).hexdigest()

    async def find() -> IdempotencyRecord | None:
        return await db.scalar(
            select(IdempotencyRecord).where(
                IdempotencyRecord.integration_id == integration_id, IdempotencyRecord.key == key
            )
        )

    def replay(record: IdempotencyRecord):
        if record.request_hash != request_hash:
            raise AppError(
                409, "idempotency_conflict", "This Idempotency-Key was already used with a different request"
            )
        return record.response_status, record.response_body, [], True

    if existing := await find():
        return replay(existing)
    record = IdempotencyRecord(
        integration_id=integration_id, key=key, request_hash=request_hash, response_status=0, response_body={}
    )
    db.add(record)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        existing = await find()
        if existing is None:
            raise
        return replay(existing)
    status, body, msgs = await produce()
    record.response_status, record.response_body = status, body
    await db.commit()
    return status, body, msgs, False


async def message_status(db: AsyncSession, integration: Integration, message_id: uuid.UUID) -> dict:
    row = (
        await db.execute(
            select(Message, User.phone_number)
            .join(User, User.id == Message.recipient_user_id)
            .where(Message.id == message_id, Message.sender_integration_id == integration.id)
        )
    ).first()
    if row is None:  # also for other integrations' messages: no cross-integration existence oracle
        raise AppError(404, "message_not_found", "Message not found")
    msg, phone = row
    return {
        "message_id": str(msg.id),
        "integration": integration.name,
        "recipient": phone,
        "status": msg.status,
        "created_at": msg.created_at.isoformat(),
        "delivered_at": msg.delivered_at.isoformat() if msg.delivered_at else None,
        "read_at": msg.read_at.isoformat() if msg.read_at else None,
    }


# ---------- admin ----------


def _stats_columns():
    keys = (
        select(func.count())
        .select_from(ApiKey)
        .where(ApiKey.integration_id == Integration.id, ApiKey.revoked_at.is_(None))
        .correlate(Integration)
        .scalar_subquery()
    )
    sent = (
        select(func.count())
        .select_from(Message)
        .where(Message.sender_integration_id == Integration.id)
        .correlate(Integration)
        .scalar_subquery()
    )
    last_used = (
        select(func.max(ApiKey.last_used_at))
        .where(ApiKey.integration_id == Integration.id)
        .correlate(Integration)
        .scalar_subquery()
    )
    return keys, sent, last_used


async def list_integrations(db: AsyncSession) -> list[IntegrationOut]:
    keys, sent, last_used = _stats_columns()
    rows = (await db.execute(select(Integration, keys, sent, last_used).order_by(Integration.created_at.desc()))).all()
    return [
        IntegrationOut.model_validate(i).model_copy(
            update={"active_key_count": k, "messages_sent": s, "last_used_at": lu}
        )
        for i, k, s, lu in rows
    ]


async def integration_detail(db: AsyncSession, integration_id: uuid.UUID) -> IntegrationDetailOut:
    keys, sent, last_used = _stats_columns()
    row = (await db.execute(select(Integration, keys, sent, last_used).where(Integration.id == integration_id))).first()
    if row is None:
        raise AppError(404, "not_found", "Integration not found")
    integration, k, s, lu = row
    api_keys = list(
        await db.scalars(
            select(ApiKey).where(ApiKey.integration_id == integration_id).order_by(ApiKey.created_at.desc())
        )
    )
    total, failed = (
        await db.execute(
            select(func.count(), func.count().filter(ApiRequestLog.response_status >= 400)).where(
                ApiRequestLog.integration_id == integration_id
            )
        )
    ).one()
    return IntegrationDetailOut.model_validate(integration).model_copy(
        update={
            "active_key_count": k,
            "messages_sent": s,
            "last_used_at": lu,
            "api_keys": [ApiKeyOut.model_validate(k) for k in api_keys],
            "requests_total": total,
            "requests_failed": failed,
        }
    )
