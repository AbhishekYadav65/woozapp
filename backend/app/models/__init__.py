import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

MESSAGE_STATUSES = ("sent", "delivered", "read")


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)
    type_annotation_map = {dict[str, Any]: JSONB, datetime: DateTime(timezone=True)}
    # Fetch server-generated values (created_at, updated_at) with RETURNING, so attributes are
    # never lazily reloaded after a flush -- lazy loads are not allowed under asyncio.
    __mapper_args__ = {"eager_defaults": True}


def _uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(primary_key=True, default=uuid.uuid4)


def _created() -> Mapped[datetime]:
    return mapped_column(server_default=func.now(), nullable=False)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint("role IN ('user', 'admin')", name="role"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    name: Mapped[str] = mapped_column(String(80))
    phone_number: Mapped[str] = mapped_column(String(20), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    profile_picture: Mapped[str | None] = mapped_column(String(500))
    status_text: Mapped[str] = mapped_column(String(140), server_default="Hey there! I am using WoozApp.")
    role: Mapped[str] = mapped_column(String(16), server_default="user")
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    last_seen: Mapped[datetime | None]
    # Always false: registration has no OTP, so the number is an identifier, not proof of ownership.
    phone_number_verified: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class Integration(Base):
    __tablename__ = "integrations"

    id: Mapped[uuid.UUID] = _uuid_pk()
    name: Mapped[str] = mapped_column(String(80), unique=True)
    description: Mapped[str] = mapped_column(String(500), server_default="")
    icon: Mapped[str] = mapped_column(String(8), server_default="")
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    # Two-way application chat: users may write back, and their messages reach the app by webhook.
    accepts_replies: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class Conversation(Base):
    __tablename__ = "conversations"
    __table_args__ = (
        CheckConstraint("conversation_type IN ('direct', 'integration')", name="type"),
        CheckConstraint(
            "(conversation_type = 'integration') = (integration_id IS NOT NULL)", name="integration_matches_type"
        ),
        Index("ix_conversations_last_message_at", "last_message_at"),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    conversation_type: Mapped[str] = mapped_column(String(16))
    integration_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("integrations.id", ondelete="RESTRICT"))
    # "direct:<lower uuid>:<higher uuid>" or "integration:<integration id>:<user id>"; unique => no duplicates
    dedupe_key: Mapped[str] = mapped_column(String(120), unique=True)
    last_message_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class ConversationParticipant(Base):
    __tablename__ = "conversation_participants"
    __table_args__ = (UniqueConstraint("conversation_id", "user_id", name="uq_participant"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    joined_at: Mapped[datetime] = _created()


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (
        CheckConstraint("num_nonnulls(sender_user_id, sender_integration_id) = 1", name="exactly_one_sender"),
        CheckConstraint("num_nonnulls(recipient_user_id, recipient_integration_id) = 1", name="exactly_one_recipient"),
        CheckConstraint("status IN ('sent', 'delivered', 'read')", name="status"),
        CheckConstraint("message_type IN ('text', 'notification', 'voice')", name="message_type"),
        Index("ix_messages_conversation_created", "conversation_id", "created_at", "id"),
        Index(
            "ix_messages_recipient_unread",
            "recipient_user_id",
            "status",
            postgresql_where=text("status <> 'read'"),
        ),
        Index("ix_messages_integration_created", "sender_integration_id", "created_at"),
        Index(
            "uq_messages_sender_idempotency",
            "sender_user_id",
            "idempotency_key",
            unique=True,
            postgresql_where=text("sender_user_id IS NOT NULL AND idempotency_key IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"))
    sender_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    sender_integration_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("integrations.id"))
    # A user's message in a two-way application chat is addressed to the integration instead.
    recipient_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    recipient_integration_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("integrations.id"))
    message_type: Mapped[str] = mapped_column(String(16), server_default="text")
    content: Mapped[str] = mapped_column(Text)
    meta: Mapped[dict[str, Any]] = mapped_column("metadata", server_default=text("'{}'::jsonb"))
    status: Mapped[str] = mapped_column(String(16), server_default="sent")
    # For user messages: the client-generated id, so a retried send never creates a duplicate.
    idempotency_key: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
    delivered_at: Mapped[datetime | None]
    read_at: Mapped[datetime | None]


class Media(Base):
    """Audio of a voice note. Small clips (size-capped at upload), so they live in Postgres."""

    __tablename__ = "media"
    __table_args__ = (
        CheckConstraint("num_nonnulls(uploader_user_id, uploader_integration_id) = 1", name="exactly_one_uploader"),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    uploader_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    uploader_integration_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("integrations.id", ondelete="CASCADE"))
    mime_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(Integer)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    data: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    created_at: Mapped[datetime] = _created()


class ApiKey(Base):
    __tablename__ = "api_keys"

    id: Mapped[uuid.UUID] = _uuid_pk()
    integration_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("integrations.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    key_prefix: Mapped[str] = mapped_column(String(24))
    key_hash: Mapped[str] = mapped_column(String(64), unique=True)
    last_used_at: Mapped[datetime | None]
    revoked_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = _created()


class Block(Base):
    __tablename__ = "blocks"
    __table_args__ = (
        UniqueConstraint("blocker_user_id", "blocked_user_id", name="uq_block_pair"),
        CheckConstraint("blocker_user_id <> blocked_user_id", name="not_self"),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    blocker_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    blocked_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = _created()


class ApiRequestLog(Base):
    __tablename__ = "api_request_logs"
    __table_args__ = (Index("ix_api_request_logs_created_at", "created_at"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    integration_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("integrations.id", ondelete="SET NULL"), index=True
    )
    api_key_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("api_keys.id", ondelete="SET NULL"))
    endpoint: Mapped[str] = mapped_column(String(200))
    method: Mapped[str] = mapped_column(String(10))
    response_status: Mapped[int] = mapped_column(Integer)
    duration_ms: Mapped[int] = mapped_column(Integer)
    error_code: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = _created()


class IdempotencyRecord(Base):
    __tablename__ = "idempotency_records"
    __table_args__ = (UniqueConstraint("integration_id", "key", name="uq_idempotency_integration_key"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    integration_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("integrations.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(255))
    request_hash: Mapped[str] = mapped_column(String(64))
    response_status: Mapped[int] = mapped_column(Integer)
    response_body: Mapped[dict[str, Any]]
    created_at: Mapped[datetime] = _created()


class Webhook(Base):
    __tablename__ = "webhooks"

    id: Mapped[uuid.UUID] = _uuid_pk()
    integration_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("integrations.id", ondelete="CASCADE"), index=True)
    endpoint_url: Mapped[str] = mapped_column(String(500))
    # Kept retrievable because it signs every delivery (HMAC); never returned by the API after creation.
    secret: Mapped[str] = mapped_column(String(100))
    subscribed_events: Mapped[list[str]] = mapped_column(JSONB)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    created_at: Mapped[datetime] = _created()


class WebhookDelivery(Base):
    __tablename__ = "webhook_deliveries"
    __table_args__ = (
        # One row per business event per webhook: retries update this row, never add another.
        UniqueConstraint("webhook_id", "event_key", name="uq_webhook_delivery_event"),
        Index("ix_webhook_deliveries_due", "next_retry_at", postgresql_where=text("next_retry_at IS NOT NULL")),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()  # doubles as the event id sent to the receiver
    webhook_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("webhooks.id", ondelete="CASCADE"), index=True)
    event_type: Mapped[str] = mapped_column(String(40))
    event_key: Mapped[str] = mapped_column(String(120))
    payload: Mapped[dict[str, Any]]
    response_status: Mapped[int | None] = mapped_column(Integer)
    attempt_count: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    next_retry_at: Mapped[datetime | None] = mapped_column(server_default=func.now())  # NULL = finished
    last_error: Mapped[str | None] = mapped_column(String(300))
    delivered_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = _created()
