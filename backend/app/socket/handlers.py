"""Socket.IO events. Every handler re-derives the user from the server-side session
(never from the payload) and checks conversation membership through the services."""

import logging
import time
import uuid
from typing import Annotated

from pydantic import BaseModel, Field, ValidationError
from socketio.exceptions import ConnectionRefusedError
from sqlalchemy import func, select, update

from app.api.deps import user_from_token
from app.core.errors import AppError
from app.core.ratelimit import limiter
from app.core.security import is_token_revoked
from app.database.session import SessionLocal
from app.models import ConversationParticipant, User
from app.schemas import MessageText
from app.services import messaging
from app.socket.server import emit_to_user, presence, sio, user_room

log = logging.getLogger("woozapp.socket")


class SendPayload(BaseModel):
    conversation_id: uuid.UUID
    content: MessageText
    client_id: Annotated[str, Field(max_length=100)] | None = None


class DeliveredPayload(BaseModel):
    message_ids: list[uuid.UUID] = Field(max_length=500)


class ConversationPayload(BaseModel):
    conversation_id: uuid.UUID


def _error(code: str, message: str) -> dict:
    return {"ok": False, "error": {"code": code, "message": message}}


def _validation_message(exc: ValidationError) -> str:
    return exc.errors()[0]["msg"].removeprefix("Value error, ")


async def _session_user(sid: str) -> uuid.UUID | None:
    """The authenticated user of this socket, or None (and the socket is dropped) if the token lapsed."""
    session = await sio.get_session(sid)
    if session["exp"] < time.time() or is_token_revoked(session["jti"]):
        await sio.emit("session:expired", {}, to=sid)
        await sio.disconnect(sid)
        return None
    return session["user_id"]


@sio.event
async def connect(sid, environ, auth):
    token = auth.get("token") if isinstance(auth, dict) else None
    if not token:
        raise ConnectionRefusedError("not_authenticated")
    async with SessionLocal() as db:
        try:
            user, payload = await user_from_token(db, token)
        except AppError as exc:
            raise ConnectionRefusedError(exc.code) from None
        contacts = await messaging.contact_ids(db, user.id)
    await sio.save_session(sid, {"user_id": user.id, "jti": payload["jti"], "exp": payload["exp"]})
    await sio.enter_room(sid, user_room(user.id))
    if presence.add(user.id, sid):
        for contact in contacts:
            await emit_to_user("user:online", {"user_id": str(user.id)}, contact)


@sio.event
async def disconnect(sid, *_reason):
    try:
        session = await sio.get_session(sid)
    except KeyError:  # connection was refused before a session existed
        return
    user_id = session["user_id"]
    if not presence.remove(user_id, sid):
        return  # other tabs are still connected: still online
    async with SessionLocal() as db:
        last_seen = await db.scalar(
            update(User).where(User.id == user_id).values(last_seen=func.now()).returning(User.last_seen)
        )
        await db.commit()
        contacts = await messaging.contact_ids(db, user_id)
    payload = {"user_id": str(user_id), "last_seen": last_seen.isoformat() if last_seen else None}
    for contact in contacts:
        await emit_to_user("user:offline", payload, contact)


@sio.on("message:send")
async def on_send(sid, data):
    user_id = await _session_user(sid)
    if user_id is None:
        return _error("session_expired", "Your session has expired")
    try:
        payload = SendPayload.model_validate(data)
    except ValidationError as exc:
        return _error("validation_error", _validation_message(exc))
    try:
        limiter.check(f"send:{user_id}", 30, 10)
        async with SessionLocal() as db:
            user = await db.get(User, user_id)
            if user is None or not user.is_active:
                return _error("not_authenticated", "Account unavailable")
            msg = await messaging.send_user_message(
                db, user, payload.conversation_id, payload.content, payload.client_id
            )
    except AppError as exc:
        return _error(exc.code, exc.message)
    except Exception:
        log.exception("message:send failed")
        return _error("internal_error", "Message could not be sent")
    return {"ok": True, "message": messaging.message_out(msg)}


@sio.on("message:delivered")
async def on_delivered(sid, data):
    user_id = await _session_user(sid)
    if user_id is None:
        return _error("session_expired", "Your session has expired")
    try:
        payload = DeliveredPayload.model_validate(data)
    except ValidationError as exc:
        return _error("validation_error", _validation_message(exc))
    async with SessionLocal() as db:  # only rows addressed to this user can change (enforced in SQL)
        updated = await messaging.mark_delivered(db, user_id, payload.message_ids)
    return {"ok": True, "updated": updated}


@sio.on("message:read")
async def on_read(sid, data):
    user_id = await _session_user(sid)
    if user_id is None:
        return _error("session_expired", "Your session has expired")
    try:
        payload = ConversationPayload.model_validate(data)
        async with SessionLocal() as db:
            updated = await messaging.mark_read(db, user_id, payload.conversation_id)
    except ValidationError as exc:
        return _error("validation_error", _validation_message(exc))
    except AppError as exc:
        return _error(exc.code, exc.message)
    return {"ok": True, "updated": updated}


async def _typing(sid, data, event: str):
    user_id = await _session_user(sid)
    if user_id is None:
        return _error("session_expired", "Your session has expired")
    try:
        payload = ConversationPayload.model_validate(data)
        limiter.check(f"typing:{user_id}", 30, 10)
        async with SessionLocal() as db:
            conv = await messaging.require_participant(db, payload.conversation_id, user_id)
            if conv.conversation_type != "direct":
                return _error("read_only", "Notification channels have no typing indicator")
            other = await db.scalar(
                select(ConversationParticipant.user_id).where(
                    ConversationParticipant.conversation_id == conv.id, ConversationParticipant.user_id != user_id
                )
            )
            if other is None or await messaging.is_blocked_between(db, user_id, other):
                return _error("blocked", "Not allowed")
    except ValidationError as exc:
        return _error("validation_error", _validation_message(exc))
    except AppError as exc:
        return _error(exc.code, exc.message)
    await emit_to_user(event, {"conversation_id": str(conv.id), "user_id": str(user_id)}, other)
    return {"ok": True}


@sio.on("typing:start")
async def on_typing_start(sid, data):
    return await _typing(sid, data, "typing:start")


@sio.on("typing:stop")
async def on_typing_stop(sid, data):
    return await _typing(sid, data, "typing:stop")
