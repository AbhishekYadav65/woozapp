import uuid

from fastapi import APIRouter, Header, Query, Request, Response
from pydantic import BaseModel, Field

from app.api.deps import DB, CurrentUser
from app.core.errors import not_found
from app.core.ratelimit import limiter
from app.schemas import ConversationCreateIn, ConversationOut, MessageOut, MessagePage, MessageSendIn
from app.services import media as media_svc
from app.services import messaging

router = APIRouter(tags=["conversations"])


class DeliveredIn(BaseModel):
    message_ids: list[uuid.UUID] = Field(max_length=500)


class CountOut(BaseModel):
    updated: int


@router.get("/conversations", response_model=list[ConversationOut])
async def list_conversations(user: CurrentUser, db: DB) -> list[ConversationOut]:
    return await messaging.list_conversations(db, user)


@router.post("/conversations", response_model=ConversationOut)
async def start_conversation(body: ConversationCreateIn, user: CurrentUser, db: DB) -> ConversationOut:
    """Returns the existing direct conversation with that user, or creates it."""
    conv_id = await messaging.get_or_create_direct(db, user, body.user_id)
    return (await messaging.list_conversations(db, user, conversation_id=conv_id))[0]


@router.get("/conversations/{conversation_id}", response_model=ConversationOut)
async def get_conversation(conversation_id: uuid.UUID, user: CurrentUser, db: DB) -> ConversationOut:
    found = await messaging.list_conversations(db, user, conversation_id=conversation_id)
    if not found:
        raise not_found("Conversation")
    return found[0]


@router.get("/conversations/{conversation_id}/messages", response_model=MessagePage)
async def get_messages(
    conversation_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    before: uuid.UUID | None = None,
    limit: int = Query(default=50, ge=1, le=100),
) -> MessagePage:
    return await messaging.message_page(db, user, conversation_id, before, limit)


@router.post("/conversations/{conversation_id}/messages", response_model=MessageOut, status_code=201)
async def send_message(conversation_id: uuid.UUID, body: MessageSendIn, user: CurrentUser, db: DB) -> MessageOut:
    """HTTP fallback for sending; the web client uses the `message:send` socket event when connected."""
    limiter.check(f"send:{user.id}", 30, 10)
    msg = await messaging.send_user_message(db, user, conversation_id, body.content, body.client_id)
    return MessageOut.model_validate(msg)


@router.post("/conversations/{conversation_id}/voice", response_model=MessageOut, status_code=201)
async def send_voice(
    conversation_id: uuid.UUID,
    request: Request,
    user: CurrentUser,
    db: DB,
    content_type: str | None = Header(default=None),
    client_id: str | None = Query(default=None, max_length=100),
    duration_ms: int | None = Query(default=None),
    caption: str = Query(default="", max_length=1000),
) -> MessageOut:
    """Send a voice note: the raw audio is the request body, its Content-Type an audio type."""
    limiter.check(f"send:{user.id}", 30, 10)
    mime = media_svc.audio_mime(content_type)
    duration = media_svc.check_duration(duration_ms)
    data = await media_svc.read_audio_body(request)
    msg = await messaging.send_user_message(
        db, user, conversation_id, caption.strip(), client_id, audio=(data, mime, duration)
    )
    return MessageOut.model_validate(msg)


@router.get("/media/{media_id}", response_class=Response, responses={200: {"content": {"audio/*": {}}}})
async def get_media(media_id: uuid.UUID, user: CurrentUser, db: DB) -> Response:
    """Audio of a voice note in one of the caller's conversations."""
    m = await media_svc.for_user(db, media_id, user.id)
    return audio_response(m)


def audio_response(m) -> Response:
    return Response(
        m.data,
        media_type=m.mime_type,
        headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"},
    )


@router.post("/conversations/{conversation_id}/read", response_model=CountOut)
async def mark_read(conversation_id: uuid.UUID, user: CurrentUser, db: DB) -> CountOut:
    return CountOut(updated=await messaging.mark_read(db, user.id, conversation_id))


@router.get("/messages/pending", response_model=MessagePage)
async def pending(
    user: CurrentUser, db: DB, after: uuid.UUID | None = None, limit: int = Query(default=200, ge=1, le=500)
) -> MessagePage:
    """Messages to the caller not yet acknowledged by any of their clients (offline sync)."""
    return await messaging.pending_messages(db, user, after, limit)


@router.post("/messages/delivered", response_model=CountOut)
async def delivered(body: DeliveredIn, user: CurrentUser, db: DB) -> CountOut:
    """HTTP fallback for the `message:delivered` socket acknowledgement."""
    return CountOut(updated=await messaging.mark_delivered(db, user.id, body.message_ids))
