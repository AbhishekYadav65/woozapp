import json
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal, get_args

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, HttpUrl, field_validator, model_validator

from app.core.config import settings
from app.core.phone import normalize_phone


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


def _clean_name(v: str) -> str:
    v = " ".join(v.split())
    if len(v) < 2:
        raise ValueError("Name must be at least 2 characters")
    return v


def _check_metadata(v: dict[str, Any] | None) -> dict[str, Any]:
    v = v or {}
    if len(json.dumps(v)) > 4096:
        raise ValueError("metadata must be at most 4 KB when serialized")
    return v


def _message_text(v: str) -> str:
    v = v.strip()
    if not v:
        raise ValueError("Message cannot be empty")
    if len(v) > settings.MESSAGE_MAX_LENGTH:
        raise ValueError(f"Message cannot exceed {settings.MESSAGE_MAX_LENGTH} characters")
    return v


Phone = Annotated[str, Field(max_length=32), AfterValidator(lambda v: normalize_phone(v))]
Name = Annotated[str, Field(min_length=2, max_length=80), AfterValidator(_clean_name)]
MessageText = Annotated[str, AfterValidator(_message_text)]
Metadata = Annotated[dict[str, Any] | None, AfterValidator(_check_metadata)]


# ---------- auth ----------


class RegisterIn(BaseModel):
    name: Name
    phone_number: Phone
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str

    @model_validator(mode="after")
    def _passwords_match(self) -> "RegisterIn":
        if self.password != self.confirm_password:
            raise ValueError("Passwords do not match")
        return self


class LoginIn(BaseModel):
    phone_number: Phone
    password: str = Field(min_length=1, max_length=128)


class DemoLoginIn(BaseModel):
    phone_number: Phone


class UserOut(ORM):
    id: uuid.UUID
    name: str
    phone_number: str
    profile_picture: str | None
    status_text: str
    role: str
    phone_number_verified: bool
    last_seen: datetime | None
    created_at: datetime


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class PublicConfigOut(BaseModel):
    demo_mode: bool
    demo_accounts: list[dict[str, str]]


# ---------- users ----------


class UserUpdateIn(BaseModel):
    name: Name | None = None
    status_text: str | None = Field(default=None, max_length=140)
    profile_picture: HttpUrl | None = None

    @field_validator("profile_picture")
    @classmethod
    def _https_only(cls, v: HttpUrl | None) -> HttpUrl | None:
        if v is not None and v.scheme != "https":
            raise ValueError("Profile picture must be an https URL")
        return v


class ContactOut(BaseModel):
    """Another user as seen by the caller. `phone_number` is masked unless the caller may see it."""

    id: uuid.UUID
    name: str
    phone_number: str
    profile_picture: str | None
    status_text: str
    is_online: bool = False
    last_seen: datetime | None = None
    blocked_by_me: bool = False


# ---------- conversations & messages ----------


class MessageOut(ORM):
    id: uuid.UUID
    conversation_id: uuid.UUID
    sender_user_id: uuid.UUID | None
    sender_integration_id: uuid.UUID | None
    recipient_user_id: uuid.UUID | None
    recipient_integration_id: uuid.UUID | None = None
    message_type: str
    content: str
    metadata: dict[str, Any] = Field(validation_alias="meta")
    status: str
    client_id: str | None = Field(default=None, validation_alias="idempotency_key")
    created_at: datetime
    delivered_at: datetime | None
    read_at: datetime | None


class IntegrationBrief(BaseModel):
    id: uuid.UUID
    name: str
    description: str
    icon: str
    accepts_replies: bool = False


class ConversationOut(BaseModel):
    id: uuid.UUID
    conversation_type: Literal["direct", "integration"]
    other_user: ContactOut | None = None
    integration: IntegrationBrief | None = None
    last_message: MessageOut | None = None
    unread_count: int = 0
    last_message_at: datetime | None
    created_at: datetime


class ConversationCreateIn(BaseModel):
    user_id: uuid.UUID


class MessageSendIn(BaseModel):
    content: MessageText
    client_id: str | None = Field(default=None, max_length=100)


class MessagePage(BaseModel):
    items: list[MessageOut]
    next_cursor: uuid.UUID | None


# ---------- integrations (external API) ----------


class NotificationIn(BaseModel):
    to: str = Field(max_length=32)  # normalized in the service so the error can name the recipient
    message: MessageText
    type: Literal["notification"] = "notification"
    metadata: Metadata = None


class BulkItemIn(BaseModel):
    to: str = Field(max_length=32)
    message: MessageText
    metadata: Metadata = None


class BulkNotificationIn(BaseModel):
    messages: list[BulkItemIn] = Field(min_length=1)

    @field_validator("messages")
    @classmethod
    def _max(cls, v: list[BulkItemIn]) -> list[BulkItemIn]:
        if len(v) > settings.BULK_MAX_RECIPIENTS:
            raise ValueError(f"At most {settings.BULK_MAX_RECIPIENTS} messages per bulk request")
        return v


# ---------- integrations (admin) ----------


class IntegrationCreateIn(BaseModel):
    name: Name
    description: str = Field(default="", max_length=500)
    icon: str = Field(default="", max_length=8)
    accepts_replies: bool = False


class IntegrationUpdateIn(BaseModel):
    name: Name | None = None
    description: str | None = Field(default=None, max_length=500)
    icon: str | None = Field(default=None, max_length=8)
    is_active: bool | None = None
    accepts_replies: bool | None = None


class ApiKeyCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class ApiKeyOut(ORM):
    id: uuid.UUID
    name: str
    key_prefix: str
    last_used_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime
    is_active: bool = False

    @model_validator(mode="after")
    def _active(self) -> "ApiKeyOut":
        self.is_active = self.revoked_at is None
        return self


class ApiKeyCreatedOut(ApiKeyOut):
    key: str  # plaintext, returned exactly once


class IntegrationOut(ORM):
    id: uuid.UUID
    name: str
    description: str
    icon: str
    is_active: bool
    accepts_replies: bool = False
    created_at: datetime
    updated_at: datetime
    active_key_count: int = 0
    messages_sent: int = 0
    last_used_at: datetime | None = None


class IntegrationDetailOut(IntegrationOut):
    api_keys: list[ApiKeyOut] = []
    requests_total: int = 0
    requests_failed: int = 0


# ---------- admin ----------


class ApiLogOut(BaseModel):
    id: int
    integration_id: uuid.UUID | None
    integration_name: str | None
    endpoint: str
    method: str
    response_status: int
    duration_ms: int
    error_code: str | None
    success: bool
    created_at: datetime


class MessageLogOut(BaseModel):
    message_id: uuid.UUID
    integration_id: uuid.UUID
    integration_name: str
    recipient: str
    status: str
    content_preview: str
    created_at: datetime
    delivered_at: datetime | None
    read_at: datetime | None


class Page[T](BaseModel):
    items: list[T]
    total: int
    page: int
    page_size: int


# ---------- webhooks ----------

WebhookEvent = Literal["message.sent", "message.delivered", "message.read", "message.failed", "message.received"]
ALL_WEBHOOK_EVENTS: list[str] = list(get_args(WebhookEvent))


class WebhookCreateIn(BaseModel):
    endpoint_url: HttpUrl
    events: list[WebhookEvent] = Field(default_factory=lambda: list(ALL_WEBHOOK_EVENTS), min_length=1)

    @field_validator("endpoint_url")
    @classmethod
    def _https_in_production(cls, v: HttpUrl) -> HttpUrl:
        if settings.is_production and v.scheme != "https":
            raise ValueError("Webhook URL must use https")
        if len(str(v)) > 500:
            raise ValueError("Webhook URL is too long")
        return v


class WebhookOut(ORM):
    id: uuid.UUID
    endpoint_url: str
    subscribed_events: list[str]
    is_active: bool
    created_at: datetime


class WebhookCreatedOut(WebhookOut):
    secret: str  # returned exactly once


class WebhookDeliveryOut(ORM):
    id: uuid.UUID
    event_type: str
    response_status: int | None
    attempt_count: int
    next_retry_at: datetime | None
    last_error: str | None
    delivered_at: datetime | None
    created_at: datetime
