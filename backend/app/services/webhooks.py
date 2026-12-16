"""Outbound webhooks: at-least-once, HMAC-signed, retried with exponential backoff.

Each business event becomes one webhook_deliveries row per subscribed webhook (unique on
webhook_id + event_key), so retries resend the same event id instead of creating new events.
The dispatcher leases due rows (next_retry_at pushed forward) before calling out, so no DB
transaction is held open during HTTP calls and a crashed attempt is retried after the lease.
"""

import asyncio
import hashlib
import hmac
import json
import logging
import time
import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select, text, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.database.session import SessionLocal
from app.models import Message, Webhook, WebhookDelivery
from app.socket.server import emit_to_user

log = logging.getLogger("woozapp.webhooks")

EVENTS = ("message.sent", "message.delivered", "message.read", "message.failed", "message.received")
LEASE_SECONDS = 60
BATCH = 20


def sign(secret: str, timestamp: int, body: bytes) -> str:
    return hmac.new(secret.encode(), f"{timestamp}.".encode() + body, hashlib.sha256).hexdigest()


Event = tuple[uuid.UUID, str, str, dict]  # (integration_id, event type, event ref, data)


async def enqueue(db: AsyncSession, events: list[Event]) -> None:
    """Record events for every active, subscribed webhook of their integrations. Caller commits.

    `event ref` identifies the business event (a message id, or a unique id for a failure);
    together with the type it makes the delivery row unique, so the same event is never queued twice.
    """
    if not events:
        return
    by_integration: dict[uuid.UUID, list[Webhook]] = defaultdict(list)
    for hook in await db.scalars(
        select(Webhook).where(Webhook.integration_id.in_({e[0] for e in events}), Webhook.is_active.is_(True))
    ):
        by_integration[hook.integration_id].append(hook)
    now = datetime.now(UTC).isoformat()
    rows = []
    for integration_id, event, ref, data in events:
        for hook in by_integration[integration_id]:
            if event in hook.subscribed_events:
                event_id = uuid.uuid4()
                payload = {"id": str(event_id), "type": event, "created_at": now, "data": data}
                rows.append(
                    {
                        "id": event_id,
                        "webhook_id": hook.id,
                        "event_type": event,
                        "event_key": f"{event}:{ref}",
                        "payload": payload,
                    }
                )
    if rows:
        await db.execute(
            pg_insert(WebhookDelivery).values(rows).on_conflict_do_nothing(constraint="uq_webhook_delivery_event")
        )


def _backoff(attempt: int) -> timedelta:
    return timedelta(seconds=min(10 * 2 ** (attempt - 1), 3600))  # 10s, 20s, 40s ... capped at 1h


async def dispatch_due(client: httpx.AsyncClient) -> int:
    async with SessionLocal() as db:
        due = (
            select(WebhookDelivery.id)
            .where(WebhookDelivery.next_retry_at <= text("now()"))
            .order_by(WebhookDelivery.next_retry_at)
            .limit(BATCH)
            .with_for_update(skip_locked=True)
        )
        leased = (
            await db.execute(
                update(WebhookDelivery)
                .where(WebhookDelivery.id.in_(due.scalar_subquery()))
                .values(
                    next_retry_at=text(f"now() + interval '{LEASE_SECONDS} seconds'"),
                    attempt_count=WebhookDelivery.attempt_count + 1,
                )
                .returning(
                    WebhookDelivery.id,
                    WebhookDelivery.webhook_id,
                    WebhookDelivery.event_type,
                    WebhookDelivery.payload,
                    WebhookDelivery.attempt_count,
                )
                .execution_options(synchronize_session=False)
            )
        ).all()
        await db.commit()
        if not leased:
            return 0
        hooks = {
            h.id: h for h in await db.scalars(select(Webhook).where(Webhook.id.in_({r.webhook_id for r in leased})))
        }

    results = await asyncio.gather(*(_send(client, hooks.get(r.webhook_id), r.payload) for r in leased))

    received: list[uuid.UUID] = []  # user replies the application has now accepted
    async with SessionLocal() as db:
        for row, (status, error) in zip(leased, results, strict=True):
            ok = status is not None and 200 <= status < 300
            if ok and row.event_type == "message.received":
                received.append(uuid.UUID(row.payload["data"]["message_id"]))
            values: dict = {"response_status": status, "last_error": None if ok else error}
            if ok:
                values |= {"next_retry_at": None, "delivered_at": datetime.now(UTC)}
            elif row.attempt_count >= settings.WEBHOOK_MAX_ATTEMPTS or row.webhook_id not in hooks:
                values["next_retry_at"] = None  # give up; recorded in last_error
            else:
                values["next_retry_at"] = datetime.now(UTC) + _backoff(row.attempt_count)
            await db.execute(update(WebhookDelivery).where(WebhookDelivery.id == row.id).values(**values))
        await db.commit()
    if received:
        await _mark_reply_delivered(received)
    return len(leased)


async def _mark_reply_delivered(message_ids: list[uuid.UUID]) -> None:
    """A user's message to an application counts as delivered once the app's webhook answered 2xx."""
    async with SessionLocal() as db:
        rows = (
            await db.execute(
                update(Message)
                .where(Message.id.in_(message_ids), Message.status == "sent")
                .values(status="delivered", delivered_at=text("now()"))
                .returning(Message.id, Message.conversation_id, Message.sender_user_id, Message.delivered_at)
                .execution_options(synchronize_session=False)
            )
        ).all()
        await db.commit()
    for r in rows:
        if r.sender_user_id:
            payload = {
                "conversation_id": str(r.conversation_id),
                "message_ids": [str(r.id)],
                "delivered_at": r.delivered_at.isoformat(),
            }
            await emit_to_user("message:delivered", payload, r.sender_user_id)


async def _send(client: httpx.AsyncClient, hook: Webhook | None, payload: dict) -> tuple[int | None, str | None]:
    if hook is None or not hook.is_active:
        return None, "webhook disabled"
    body = json.dumps(payload, separators=(",", ":")).encode()
    ts = int(time.time())
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "WoozApp-Webhooks/1.0",
        "X-WoozApp-Event": payload["type"],
        "X-WoozApp-Event-Id": payload["id"],
        "X-WoozApp-Signature": f"t={ts},v1={sign(hook.secret, ts, body)}",
    }
    try:
        resp = await client.post(hook.endpoint_url, content=body, headers=headers)
        return resp.status_code, None if resp.is_success else f"HTTP {resp.status_code}"
    except httpx.HTTPError as exc:
        return None, f"{type(exc).__name__}: {exc}"[:300]


async def run_dispatcher(stop: asyncio.Event, interval: float = 3.0) -> None:
    async with httpx.AsyncClient(timeout=settings.WEBHOOK_TIMEOUT_SECONDS, follow_redirects=False) as client:
        while not stop.is_set():
            try:
                while await dispatch_due(client) == BATCH:
                    pass
            except Exception:  # keep the loop alive; the failure is logged, rows stay due
                log.exception("webhook dispatch failed")
            try:
                await asyncio.wait_for(stop.wait(), timeout=interval)
            except TimeoutError:
                pass
