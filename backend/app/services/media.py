"""Voice-note audio: validation, storage and access checks.

Audio bytes live in the `media` table. A user may fetch audio from conversations they take part in;
an integration may fetch audio from its own application chats. Both get the same 404 for
"doesn't exist" and "not yours", so ids cannot be probed.
"""

import uuid

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.core.config import settings
from app.core.errors import AppError
from app.models import Conversation, ConversationParticipant, Media

# What browsers record (webm/ogg Opus, mp4/AAC on Safari) and what servers usually send (mp3, wav).
AUDIO_TYPES = frozenset(
    {
        "audio/webm",
        "audio/ogg",
        "audio/mp4",
        "audio/x-m4a",
        "audio/aac",
        "audio/mpeg",
        "audio/wav",
        "audio/x-wav",
        "audio/wave",
    }
)


def audio_mime(content_type: str | None) -> str:
    """Validated Content-Type for stored audio; codec parameters are kept (e.g. `audio/webm;codecs=opus`)."""
    raw = (content_type or "").strip()
    base = raw.split(";", 1)[0].strip().lower()
    if base not in AUDIO_TYPES:
        raise AppError(
            415,
            "unsupported_media_type",
            "Send the audio as the raw request body with an audio Content-Type "
            "(audio/webm, audio/ogg, audio/mp4, audio/mpeg or audio/wav)",
        )
    params = raw[len(raw.split(";", 1)[0]) :].replace(" ", "")
    return (base + params)[:100]


def check_duration(duration_ms: int | None) -> int | None:
    if duration_ms is None:
        return None
    if duration_ms < 0:
        raise AppError(422, "validation_error", "duration_ms cannot be negative")
    if duration_ms > settings.VOICE_MAX_SECONDS * 1000:
        raise AppError(422, "audio_too_long", f"Voice notes can be at most {settings.VOICE_MAX_SECONDS} seconds")
    return duration_ms


async def read_audio_body(request: Request) -> bytes:
    """The request body, refusing anything above VOICE_MAX_BYTES without reading it all."""
    limit = settings.VOICE_MAX_BYTES
    too_large = AppError(413, "audio_too_large", f"Voice notes can be at most {limit // 1_000_000} MB")
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise too_large
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise too_large
        chunks.append(chunk)
    data = b"".join(chunks)
    if not data:
        raise AppError(400, "empty_audio", "The audio is empty")
    return data


def new_media(
    conversation_id: uuid.UUID,
    data: bytes,
    mime_type: str,
    duration_ms: int | None,
    *,
    user_id: uuid.UUID | None = None,
    integration_id: uuid.UUID | None = None,
) -> Media:
    return Media(
        id=uuid.uuid4(),
        conversation_id=conversation_id,
        uploader_user_id=user_id,
        uploader_integration_id=integration_id,
        mime_type=mime_type,
        size_bytes=len(data),
        duration_ms=duration_ms,
        data=data,
    )


def voice_meta(media: Media) -> dict:
    return {
        "media_id": str(media.id),
        "mime_type": media.mime_type,
        "size_bytes": media.size_bytes,
        "duration_ms": media.duration_ms,
    }


_NOT_FOUND = AppError(404, "media_not_found", "Audio not found")


async def for_user(db: AsyncSession, media_id: uuid.UUID, user_id: uuid.UUID) -> Media:
    media = await db.scalar(
        select(Media)
        .options(undefer(Media.data))
        .join(ConversationParticipant, ConversationParticipant.conversation_id == Media.conversation_id)
        .where(Media.id == media_id, ConversationParticipant.user_id == user_id)
    )
    if media is None:
        raise _NOT_FOUND
    return media


async def for_integration(db: AsyncSession, media_id: uuid.UUID, integration_id: uuid.UUID) -> Media:
    media = await db.scalar(
        select(Media)
        .options(undefer(Media.data))
        .join(Conversation, Conversation.id == Media.conversation_id)
        .where(Media.id == media_id, Conversation.integration_id == integration_id)
    )
    if media is None:
        raise _NOT_FOUND
    return media
