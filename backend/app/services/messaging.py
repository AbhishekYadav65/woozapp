"""Conversations and messages. PostgreSQL is the source of truth: every function here
commits before it emits anything over Socket.IO."""

import uuid
from collections import defaultdict

from sqlalchemy import and_, func, or_, select, true, tuple_, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.errors import AppError, forbidden, not_found
from app.core.phone import mask_phone
from app.models import Block, Conversation, ConversationParticipant, Integration, Message, User
from app.schemas import ContactOut, ConversationOut, IntegrationBrief, MessageOut, MessagePage
from app.services import webhooks
from app.services.media import new_media, voice_meta
from app.socket.server import emit_to_user, presence

CP = ConversationParticipant


def message_out(msg: Message) -> dict:
    return MessageOut.model_validate(msg).model_dump(mode="json")


def contact_out(user: User, *, phone_visible: bool, blocked_by_me: bool = False) -> ContactOut:
    return ContactOut(
        id=user.id,
        name=user.name,
        phone_number=user.phone_number if phone_visible else mask_phone(user.phone_number),
        profile_picture=user.profile_picture,
        status_text=user.status_text,
        is_online=presence.is_online(user.id),
        last_seen=user.last_seen,
        blocked_by_me=blocked_by_me,
    )


async def contact_ids(db: AsyncSession, user_id: uuid.UUID) -> list[uuid.UUID]:
    """Users who share a direct conversation with `user_id` (the audience for their presence)."""
    mine = (
        select(CP.conversation_id)
        .join(Conversation, Conversation.id == CP.conversation_id)
        .where(CP.user_id == user_id, Conversation.conversation_type == "direct")
    )
    rows = await db.scalars(select(CP.user_id).where(CP.conversation_id.in_(mine), CP.user_id != user_id).distinct())
    return list(rows)


async def is_blocked_between(db: AsyncSession, a: uuid.UUID, b: uuid.UUID) -> bool:
    stmt = select(Block.id).where(
        or_(
            and_(Block.blocker_user_id == a, Block.blocked_user_id == b),
            and_(Block.blocker_user_id == b, Block.blocked_user_id == a),
        )
    )
    return (await db.scalar(stmt.limit(1))) is not None


def direct_key(a: uuid.UUID, b: uuid.UUID) -> str:
    lo, hi = sorted([str(a), str(b)])
    return f"direct:{lo}:{hi}"


async def _get_or_create_conversation(
    db: AsyncSession, key: str, conversation_type: str, user_ids: list[uuid.UUID], integration_id: uuid.UUID | None
) -> uuid.UUID:
    # ON CONFLICT DO NOTHING makes concurrent creators converge on one row: the loser's insert
    # waits for the winner's transaction, then returns nothing and we read the winner's row.
    conv_id = await db.scalar(
        pg_insert(Conversation)
        .values(id=uuid.uuid4(), conversation_type=conversation_type, integration_id=integration_id, dedupe_key=key)
        .on_conflict_do_nothing(index_elements=[Conversation.dedupe_key])
        .returning(Conversation.id)
    )
    if conv_id is None:
        return await db.scalar(select(Conversation.id).where(Conversation.dedupe_key == key))
    db.add_all([CP(conversation_id=conv_id, user_id=uid) for uid in user_ids])
    await db.flush()
    return conv_id


async def get_or_create_direct(db: AsyncSession, me: User, other_id: uuid.UUID) -> uuid.UUID:
    if other_id == me.id:
        raise AppError(400, "invalid_recipient", "You cannot start a conversation with yourself")
    other = await db.get(User, other_id)
    if other is None or not other.is_active:
        raise not_found("User")
    if await is_blocked_between(db, me.id, other_id):
        raise forbidden("You can't message this user", "blocked")
    conv_id = await _get_or_create_conversation(db, direct_key(me.id, other_id), "direct", [me.id, other_id], None)
    await db.commit()
    return conv_id


async def get_or_create_integration_conversation(
    db: AsyncSession, integration_id: uuid.UUID, user_id: uuid.UUID
) -> uuid.UUID:
    """Does not commit; the caller commits together with the message."""
    key = f"integration:{integration_id}:{user_id}"
    return await _get_or_create_conversation(db, key, "integration", [user_id], integration_id)


async def require_participant(db: AsyncSession, conversation_id: uuid.UUID, user_id: uuid.UUID) -> Conversation:
    conv = await db.scalar(
        select(Conversation)
        .join(CP, CP.conversation_id == Conversation.id)
        .where(Conversation.id == conversation_id, CP.user_id == user_id)
    )
    if conv is None:  # same answer for "doesn't exist" and "not yours": no existence oracle
        raise not_found("Conversation")
    return conv


async def _reply_target(db: AsyncSession, sender: User, conv: Conversation) -> tuple[User | None, Integration | None]:
    """Who a user's message in `conv` goes to: the other person, or the application (two-way chats only)."""
    if conv.conversation_type == "integration":
        integration = await db.get(Integration, conv.integration_id)
        if integration is None or not integration.is_active or not integration.accepts_replies:
            raise forbidden("This is an application notification channel; replies are not supported", "read_only")
        return None, integration
    recipient = await db.scalar(
        select(User).join(CP, CP.user_id == User.id).where(CP.conversation_id == conv.id, User.id != sender.id)
    )
    if recipient is None or not recipient.is_active:
        raise forbidden("This user is no longer available", "recipient_unavailable")
    if await is_blocked_between(db, sender.id, recipient.id):
        raise forbidden("You can't message this user", "blocked")
    return recipient, None


def received_event(integration: Integration, msg: Message, sender: User) -> webhooks.Event:
    """`message.received`: a user wrote in an application's chat. Audio is fetched with the API key."""
    voice = msg.meta if msg.message_type == "voice" else None
    data = {
        "message_id": str(msg.id),
        "conversation_id": str(msg.conversation_id),
        "from": sender.phone_number,
        "from_name": sender.name,
        "type": msg.message_type,
        "text": msg.content if msg.message_type == "text" else None,
        "caption": msg.content or None if voice else None,
        "voice": voice,
        "created_at": msg.created_at.isoformat(),
    }
    return (integration.id, "message.received", str(msg.id), data)


async def send_user_message(
    db: AsyncSession,
    sender: User,
    conversation_id: uuid.UUID,
    content: str,
    client_id: str | None,
    *,
    audio: tuple[bytes, str, int | None] | None = None,
) -> Message:
    """Text, or a voice note when `audio` = (bytes, mime type, duration ms) is given (content is then a caption)."""
    conv = await require_participant(db, conversation_id, sender.id)
    recipient, integration = await _reply_target(db, sender, conv)

    if client_id:
        existing = await _find_by_client_id(db, sender.id, client_id)
        if existing:
            return existing  # a retried send: return the stored message, don't duplicate it

    meta: dict = {}
    if audio is not None:
        data, mime, duration_ms = audio
        media = new_media(conv.id, data, mime, duration_ms, user_id=sender.id)
        db.add(media)
        meta = voice_meta(media)
    msg = Message(
        conversation_id=conv.id,
        sender_user_id=sender.id,
        recipient_user_id=recipient.id if recipient else None,
        recipient_integration_id=integration.id if integration else None,
        message_type="voice" if audio is not None else "text",
        content=content,
        meta=meta,
        status="sent",
        idempotency_key=client_id,
    )
    db.add(msg)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        existing = await _find_by_client_id(db, sender.id, client_id) if client_id else None
        if existing:
            return existing
        raise
    conv.last_message_at = msg.created_at
    if integration is not None:
        await webhooks.enqueue(db, [received_event(integration, msg, sender)])
    await db.commit()
    await broadcast_new_message(msg)
    return msg


async def _find_by_client_id(db: AsyncSession, sender_id: uuid.UUID, client_id: str) -> Message | None:
    return await db.scalar(
        select(Message).where(Message.sender_user_id == sender_id, Message.idempotency_key == client_id)
    )


async def broadcast_new_message(msg: Message) -> None:
    data = message_out(msg)
    if msg.recipient_user_id:
        await emit_to_user("message:new", data, msg.recipient_user_id)
    if msg.sender_user_id:  # the sender's other tabs; the sending tab de-duplicates by id / client_id
        await emit_to_user("message:new", data, msg.sender_user_id)


async def mark_delivered(db: AsyncSession, user_id: uuid.UUID, message_ids: list[uuid.UUID]) -> int:
    if not message_ids:
        return 0
    rows = (
        await db.execute(
            update(Message)
            .where(Message.id.in_(message_ids), Message.recipient_user_id == user_id, Message.status == "sent")
            .values(status="delivered", delivered_at=func.now())
            .returning(
                Message.id,
                Message.conversation_id,
                Message.sender_user_id,
                Message.sender_integration_id,
                Message.delivered_at,
            )
            .execution_options(synchronize_session=False)
        )
    ).all()
    await webhooks.enqueue(db, _status_events(rows, "message.delivered", "delivered", "delivered_at"))
    await db.commit()
    await _notify_senders(rows, "message:delivered", "delivered_at")
    return len(rows)


async def mark_read(db: AsyncSession, user_id: uuid.UUID, conversation_id: uuid.UUID) -> int:
    await require_participant(db, conversation_id, user_id)
    rows = (
        await db.execute(
            update(Message)
            .where(
                Message.conversation_id == conversation_id,
                Message.recipient_user_id == user_id,
                Message.status != "read",
            )
            .values(status="read", read_at=func.now(), delivered_at=func.coalesce(Message.delivered_at, func.now()))
            .returning(
                Message.id,
                Message.conversation_id,
                Message.sender_user_id,
                Message.sender_integration_id,
                Message.read_at,
            )
            .execution_options(synchronize_session=False)
        )
    ).all()
    await webhooks.enqueue(db, _status_events(rows, "message.read", "read", "read_at"))
    await db.commit()
    await _notify_senders(rows, "message:read", "read_at")
    if rows:  # reader's other tabs reset their unread badge
        await emit_to_user("conversation:updated", {"conversation_id": str(conversation_id)}, user_id)
    return len(rows)


def _status_events(rows, event: str, status: str, ts_field: str) -> list[webhooks.Event]:
    return [
        (
            r.sender_integration_id,
            event,
            str(r.id),
            {"message_id": str(r.id), "status": status, ts_field: getattr(r, ts_field).isoformat()},
        )
        for r in rows
        if r.sender_integration_id
    ]


async def _notify_senders(rows, event: str, ts_field: str) -> None:
    groups: dict[tuple, list[str]] = defaultdict(list)
    stamps = {}
    for r in rows:
        if r.sender_user_id:
            key = (r.sender_user_id, r.conversation_id)
            groups[key].append(str(r.id))
            stamps[key] = getattr(r, ts_field)
    for (sender_id, conv_id), ids in groups.items():
        payload = {
            "conversation_id": str(conv_id),
            "message_ids": ids,
            ts_field: stamps[(sender_id, conv_id)].isoformat(),
        }
        await emit_to_user(event, payload, sender_id)


async def message_page(
    db: AsyncSession, me: User, conversation_id: uuid.UUID, before: uuid.UUID | None, limit: int
) -> MessagePage:
    await require_participant(db, conversation_id, me.id)
    stmt = select(Message).where(Message.conversation_id == conversation_id)
    if before:
        cursor = await db.get(Message, before)
        if cursor is None or cursor.conversation_id != conversation_id:
            raise AppError(400, "invalid_cursor", "Invalid pagination cursor")
        stmt = stmt.where(tuple_(Message.created_at, Message.id) < tuple_(cursor.created_at, cursor.id))
    rows = list(await db.scalars(stmt.order_by(Message.created_at.desc(), Message.id.desc()).limit(limit + 1)))
    has_more = len(rows) > limit
    rows = rows[:limit]
    return MessagePage(
        items=[MessageOut.model_validate(m) for m in reversed(rows)],
        next_cursor=rows[-1].id if has_more else None,
    )


async def pending_messages(db: AsyncSession, me: User, after: uuid.UUID | None, limit: int) -> MessagePage:
    """Messages addressed to `me` that no client of theirs has acknowledged yet (status = sent)."""
    stmt = select(Message).where(Message.recipient_user_id == me.id, Message.status == "sent")
    if after:
        cursor = await db.get(Message, after)
        if cursor is None or cursor.recipient_user_id != me.id:
            raise AppError(400, "invalid_cursor", "Invalid sync cursor")
        stmt = stmt.where(tuple_(Message.created_at, Message.id) > tuple_(cursor.created_at, cursor.id))
    rows = list(await db.scalars(stmt.order_by(Message.created_at, Message.id).limit(limit + 1)))
    has_more = len(rows) > limit
    rows = rows[:limit]
    return MessagePage(
        items=[MessageOut.model_validate(m) for m in rows], next_cursor=rows[-1].id if has_more else None
    )


async def list_conversations(
    db: AsyncSession, me: User, conversation_id: uuid.UUID | None = None, limit: int = 100
) -> list[ConversationOut]:
    latest = (
        select(Message)
        .where(Message.conversation_id == Conversation.id)
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(1)
        .lateral("latest")
    )
    last = aliased(Message, latest)
    unread = (
        select(func.count())
        .select_from(Message)
        .where(Message.conversation_id == Conversation.id, Message.recipient_user_id == me.id, Message.status != "read")
        .correlate(Conversation)
        .scalar_subquery()
    )
    stmt = (
        select(Conversation, last, unread)
        .join(CP, and_(CP.conversation_id == Conversation.id, CP.user_id == me.id))
        .outerjoin(last, true())
    )
    if conversation_id:
        stmt = stmt.where(Conversation.id == conversation_id)
    else:  # an opened-but-empty chat shows up in lists once the first message exists
        stmt = stmt.where(Conversation.last_message_at.is_not(None))
    stmt = stmt.order_by(func.coalesce(Conversation.last_message_at, Conversation.created_at).desc()).limit(limit)
    rows = (await db.execute(stmt)).all()
    if not rows:
        return []

    conv_ids = [c.id for c, _, _ in rows]
    others = {
        cid: user
        for cid, user in (
            await db.execute(
                select(CP.conversation_id, User)
                .join(User, User.id == CP.user_id)
                .where(CP.conversation_id.in_(conv_ids), CP.user_id != me.id)
            )
        ).all()
    }
    blocked = set(await db.scalars(select(Block.blocked_user_id).where(Block.blocker_user_id == me.id)))
    integration_ids = {c.integration_id for c, _, _ in rows if c.integration_id}
    integrations = (
        {i.id: i for i in await db.scalars(select(Integration).where(Integration.id.in_(integration_ids)))}
        if integration_ids
        else {}
    )

    out = []
    for conv, last_msg, unread_count in rows:
        item = ConversationOut(
            id=conv.id,
            conversation_type=conv.conversation_type,
            last_message=MessageOut.model_validate(last_msg) if last_msg else None,
            unread_count=unread_count,
            last_message_at=conv.last_message_at,
            created_at=conv.created_at,
        )
        if conv.conversation_type == "direct" and conv.id in others:
            other = others[conv.id]
            item.other_user = contact_out(other, phone_visible=True, blocked_by_me=other.id in blocked)
        elif conv.integration_id in integrations:
            i = integrations[conv.integration_id]
            item.integration = IntegrationBrief(
                id=i.id, name=i.name, description=i.description, icon=i.icon, accepts_replies=i.accepts_replies
            )
        out.append(item)
    return out
