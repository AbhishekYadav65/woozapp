import re
import uuid

from fastapi import APIRouter, Query, Response
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.api.deps import DB, CurrentUser
from app.core.errors import AppError, not_found
from app.core.phone import normalize_phone
from app.core.ratelimit import limiter
from app.models import Block, Conversation, User
from app.schemas import ContactOut, UserOut, UserUpdateIn
from app.services.messaging import contact_out, direct_key

router = APIRouter(prefix="/users", tags=["users"])

_PHONE_LIKE = re.compile(r"^\+?[\d\s().-]{6,}$")


async def _visibility(db, me: User, ids: list[uuid.UUID]) -> tuple[set[uuid.UUID], set[uuid.UUID]]:
    """(ids I share a conversation with, ids I have blocked)."""
    keys = {direct_key(me.id, i): i for i in ids}
    shared = {
        keys[k] for k in await db.scalars(select(Conversation.dedupe_key).where(Conversation.dedupe_key.in_(keys)))
    }
    blocked = set(
        await db.scalars(
            select(Block.blocked_user_id).where(Block.blocker_user_id == me.id, Block.blocked_user_id.in_(ids))
        )
    )
    return shared, blocked


@router.get("/me", response_model=UserOut)
async def get_me(user: CurrentUser) -> User:
    return user


@router.patch("/me", response_model=UserOut)
async def update_me(body: UserUpdateIn, user: CurrentUser, db: DB) -> User:
    data = body.model_dump(exclude_unset=True)
    if "profile_picture" in data and data["profile_picture"] is not None:
        data["profile_picture"] = str(data["profile_picture"])
    for field, value in data.items():
        if field == "status_text":
            value = (value or "").strip()
        setattr(user, field, value)
    db.add(user)
    await db.commit()
    return user


@router.get("/search", response_model=list[ContactOut])
async def search(user: CurrentUser, db: DB, q: str = Query(min_length=1, max_length=80)) -> list[ContactOut]:
    limiter.check(f"search:{user.id}", 30, 60)
    q = q.strip()
    base = select(User).where(User.is_active.is_(True), User.id != user.id)
    if _PHONE_LIKE.match(q):
        try:
            phone = normalize_phone(q)
        except ValueError:
            return []
        found = list(await db.scalars(base.where(User.phone_number == phone)))
        by_phone = True
    else:
        # Name search is deliberately narrow (min 3 chars, 10 results, rate limited, phones masked)
        # so the directory cannot be scraped wholesale.
        if len(q) < 3:
            raise AppError(422, "query_too_short", "Type at least 3 characters to search by name")
        pattern = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        found = list(await db.scalars(base.where(User.name.ilike(pattern, escape="\\")).order_by(User.name).limit(10)))
        by_phone = False
    shared, blocked = await _visibility(db, user, [u.id for u in found])
    return [contact_out(u, phone_visible=by_phone or u.id in shared, blocked_by_me=u.id in blocked) for u in found]


@router.get("/{user_id}", response_model=ContactOut)
async def get_user(user_id: uuid.UUID, user: CurrentUser, db: DB) -> ContactOut:
    other = await db.get(User, user_id)
    if other is None or not other.is_active:
        raise not_found("User")
    if other.id == user.id:
        return contact_out(other, phone_visible=True)
    shared, blocked = await _visibility(db, user, [other.id])
    return contact_out(other, phone_visible=other.id in shared, blocked_by_me=other.id in blocked)


@router.post("/{user_id}/block", status_code=204)
async def block(user_id: uuid.UUID, user: CurrentUser, db: DB) -> Response:
    if user_id == user.id:
        raise AppError(400, "invalid_request", "You cannot block yourself")
    if await db.get(User, user_id) is None:
        raise not_found("User")
    await db.execute(
        pg_insert(Block)
        .values(id=uuid.uuid4(), blocker_user_id=user.id, blocked_user_id=user_id)
        .on_conflict_do_nothing()
    )
    await db.commit()
    return Response(status_code=204)


@router.delete("/{user_id}/block", status_code=204)
async def unblock(user_id: uuid.UUID, user: CurrentUser, db: DB) -> Response:
    await db.execute(delete(Block).where(Block.blocker_user_id == user.id, Block.blocked_user_id == user_id))
    await db.commit()
    return Response(status_code=204)
