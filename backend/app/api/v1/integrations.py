import hashlib
import secrets
import uuid
from typing import Annotated

from fastapi import APIRouter, Header, Query, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from app.api.deps import DB, AdminUser, ApiClientDep
from app.api.v1.conversations import audio_response
from app.core.errors import AppError, not_found
from app.core.security import api_key_display_prefix, generate_api_key, hash_api_key
from app.models import ApiKey, Integration, Webhook, WebhookDelivery
from app.schemas import (
    ApiKeyCreatedOut,
    ApiKeyCreateIn,
    BulkNotificationIn,
    IntegrationCreateIn,
    IntegrationDetailOut,
    IntegrationOut,
    IntegrationUpdateIn,
    NotificationIn,
    Page,
    WebhookCreatedOut,
    WebhookCreateIn,
    WebhookDeliveryOut,
    WebhookOut,
)
from app.services import integrations as svc
from app.services import media as media_svc
from app.services.messaging import broadcast_new_message

router = APIRouter(prefix="/integrations", tags=["integrations"])

IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key")]


# ---------- external API (API key auth). Declared before /{integration_id} routes. ----------


async def _respond(status: int, body: dict, messages, replayed: bool) -> JSONResponse:
    for msg in messages:  # after commit: persisted first, then real-time delivery
        await broadcast_new_message(msg)
    return JSONResponse(body, status_code=status, headers={"Idempotent-Replayed": "true"} if replayed else None)


@router.post("/messages", status_code=201, summary="Send a notification to one WoozApp user")
async def send_notification(body: NotificationIn, client: ApiClientDep, db: DB, idempotency_key: IdempotencyKey = None):
    result = await svc.run_idempotent(
        db,
        client.integration.id,
        idempotency_key,
        {"endpoint": "messages", "body": body.model_dump(mode="json")},
        lambda: svc.send_one(db, client.integration, body),
    )
    return await _respond(*result)


@router.post("/messages/bulk", summary="Send notifications to several WoozApp users")
async def send_bulk(body: BulkNotificationIn, client: ApiClientDep, db: DB, idempotency_key: IdempotencyKey = None):
    result = await svc.run_idempotent(
        db,
        client.integration.id,
        idempotency_key,
        {"endpoint": "messages/bulk", "body": body.model_dump(mode="json")},
        lambda: svc.send_bulk(db, client.integration, body.messages),
    )
    return await _respond(*result)


@router.post("/messages/voice", status_code=201, summary="Send a voice note to one WoozApp user")
async def send_voice(
    request: Request,
    client: ApiClientDep,
    db: DB,
    to: str = Query(max_length=32),
    caption: str = Query(default="", max_length=1000),
    duration_ms: int | None = Query(default=None),
    content_type: str | None = Header(default=None),
    idempotency_key: IdempotencyKey = None,
):
    """The raw audio is the request body; Content-Type names its format (e.g. audio/mpeg)."""
    mime = media_svc.audio_mime(content_type)
    duration = media_svc.check_duration(duration_ms)
    data = await media_svc.read_audio_body(request)
    fingerprint = {
        "endpoint": "messages/voice",
        "to": to,
        "caption": caption,
        "mime": mime,
        "audio_sha256": hashlib.sha256(data).hexdigest(),
    }
    result = await svc.run_idempotent(
        db,
        client.integration.id,
        idempotency_key,
        fingerprint,
        lambda: svc.send_voice_one(db, client.integration, to, data, mime, duration, caption.strip()),
    )
    return await _respond(*result)


@router.get("/media/{media_id}", response_class=Response, summary="Download the audio of a voice note")
async def get_media(media_id: uuid.UUID, client: ApiClientDep, db: DB) -> Response:
    """Audio from this integration's own chats (voice notes users sent it, or it sent)."""
    return audio_response(await media_svc.for_integration(db, media_id, client.integration.id))


@router.get("/messages/{message_id}", summary="Get the delivery status of a message sent by this integration")
async def message_status(message_id: uuid.UUID, client: ApiClientDep, db: DB):
    return {"success": True, "data": await svc.message_status(db, client.integration, message_id)}


# ---------- administration (admin JWT) ----------


async def _get_integration(db, integration_id: uuid.UUID) -> Integration:
    integration = await db.get(Integration, integration_id)
    if integration is None:
        raise not_found("Integration")
    return integration


@router.post("", response_model=IntegrationDetailOut, status_code=201)
async def create_integration(body: IntegrationCreateIn, _: AdminUser, db: DB) -> IntegrationDetailOut:
    icon = body.icon.strip() or body.name[0].upper()
    integration = Integration(
        name=body.name, description=body.description.strip(), icon=icon, accepts_replies=body.accepts_replies
    )
    db.add(integration)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise AppError(409, "name_taken", "An integration with this name already exists") from None
    return await svc.integration_detail(db, integration.id)


@router.get("", response_model=list[IntegrationOut])
async def list_integrations(_: AdminUser, db: DB) -> list[IntegrationOut]:
    return await svc.list_integrations(db)


@router.get("/{integration_id}", response_model=IntegrationDetailOut)
async def get_integration(integration_id: uuid.UUID, _: AdminUser, db: DB) -> IntegrationDetailOut:
    return await svc.integration_detail(db, integration_id)


@router.patch("/{integration_id}", response_model=IntegrationDetailOut)
async def update_integration(
    integration_id: uuid.UUID, body: IntegrationUpdateIn, _: AdminUser, db: DB
) -> IntegrationDetailOut:
    integration = await _get_integration(db, integration_id)
    for field, value in body.model_dump(exclude_unset=True, exclude_none=True).items():
        setattr(integration, field, value.strip() if isinstance(value, str) else value)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise AppError(409, "name_taken", "An integration with this name already exists") from None
    return await svc.integration_detail(db, integration_id)


@router.post("/{integration_id}/api-keys", response_model=ApiKeyCreatedOut, status_code=201)
async def create_api_key(integration_id: uuid.UUID, body: ApiKeyCreateIn, _: AdminUser, db: DB) -> ApiKeyCreatedOut:
    await _get_integration(db, integration_id)
    raw = generate_api_key()
    key = ApiKey(
        integration_id=integration_id,
        name=body.name.strip(),
        key_prefix=api_key_display_prefix(raw),
        key_hash=hash_api_key(raw),
    )
    db.add(key)
    await db.commit()
    # The only time the plaintext key leaves the server; only its HMAC is stored.
    return ApiKeyCreatedOut(
        **{c: getattr(key, c) for c in ("id", "name", "key_prefix", "last_used_at", "revoked_at", "created_at")},
        key=raw,
    )


@router.delete("/{integration_id}/api-keys/{key_id}", status_code=204)
async def revoke_api_key(integration_id: uuid.UUID, key_id: uuid.UUID, _: AdminUser, db: DB) -> Response:
    result = await db.execute(
        update(ApiKey)
        .where(ApiKey.id == key_id, ApiKey.integration_id == integration_id, ApiKey.revoked_at.is_(None))
        .values(revoked_at=func.now())
    )
    if (
        result.rowcount == 0
        and await db.scalar(select(ApiKey.id).where(ApiKey.id == key_id, ApiKey.integration_id == integration_id))
        is None
    ):
        raise not_found("API key")
    await db.commit()
    return Response(status_code=204)


@router.post("/{integration_id}/webhooks", response_model=WebhookCreatedOut, status_code=201)
async def create_webhook(integration_id: uuid.UUID, body: WebhookCreateIn, _: AdminUser, db: DB) -> Webhook:
    await _get_integration(db, integration_id)
    hook = Webhook(
        integration_id=integration_id,
        endpoint_url=str(body.endpoint_url),
        secret="whsec_" + secrets.token_urlsafe(24),
        subscribed_events=sorted(set(body.events)),
    )
    db.add(hook)
    await db.commit()
    return hook


@router.get("/{integration_id}/webhooks", response_model=list[WebhookOut])
async def list_webhooks(integration_id: uuid.UUID, _: AdminUser, db: DB) -> list[Webhook]:
    return list(
        await db.scalars(select(Webhook).where(Webhook.integration_id == integration_id).order_by(Webhook.created_at))
    )


@router.delete("/{integration_id}/webhooks/{webhook_id}", status_code=204)
async def delete_webhook(integration_id: uuid.UUID, webhook_id: uuid.UUID, _: AdminUser, db: DB) -> Response:
    hook = await db.get(Webhook, webhook_id)
    if hook is None or hook.integration_id != integration_id:
        raise not_found("Webhook")
    await db.delete(hook)
    await db.commit()
    return Response(status_code=204)


@router.get("/{integration_id}/webhook-deliveries", response_model=Page[WebhookDeliveryOut])
async def webhook_deliveries(
    integration_id: uuid.UUID,
    _: AdminUser,
    db: DB,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
) -> Page[WebhookDeliveryOut]:
    base = (
        select(WebhookDelivery)
        .join(Webhook, Webhook.id == WebhookDelivery.webhook_id)
        .where(Webhook.integration_id == integration_id)
    )
    total = await db.scalar(select(func.count()).select_from(base.subquery()))
    rows = await db.scalars(
        base.order_by(WebhookDelivery.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    )
    return Page(items=[WebhookDeliveryOut.model_validate(r) for r in rows], total=total, page=page, page_size=page_size)
