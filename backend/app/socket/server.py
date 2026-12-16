"""Socket.IO server, presence registry and emit helpers.

Event handlers live in app.socket.handlers; services import the emit helpers from here,
which keeps this module free of service imports (no circular imports).
"""

import uuid
from collections import defaultdict
from typing import Any

import socketio

from app.core.config import settings

sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=settings.origin_allowed,
    ping_interval=25,  # heartbeat; also keeps Render's proxy and free-tier instance awake while a tab is open
    ping_timeout=20,
    max_http_buffer_size=64 * 1024,
)


class Presence:
    """user_id -> set of connected socket ids, for this process only.

    shortcut: single-instance registry; with more than one backend instance use
    socketio.AsyncRedisManager for rooms and a shared store (Redis) for presence.
    """

    def __init__(self) -> None:
        self._sids: dict[uuid.UUID, set[str]] = defaultdict(set)

    def add(self, user_id: uuid.UUID, sid: str) -> bool:
        """Returns True when this is the user's first connection (they just came online)."""
        first = not self._sids[user_id]
        self._sids[user_id].add(sid)
        return first

    def remove(self, user_id: uuid.UUID, sid: str) -> bool:
        """Returns True when the user has no connections left (they just went offline)."""
        sids = self._sids.get(user_id)
        if not sids:
            return False
        sids.discard(sid)
        if not sids:
            del self._sids[user_id]
            return True
        return False

    def is_online(self, user_id: uuid.UUID) -> bool:
        return bool(self._sids.get(user_id))

    def online_user_ids(self) -> list[uuid.UUID]:
        return list(self._sids)

    def sids(self, user_id: uuid.UUID) -> set[str]:
        return set(self._sids.get(user_id, ()))


presence = Presence()


def user_room(user_id: uuid.UUID | str) -> str:
    return f"user:{user_id}"


async def emit_to_user(event: str, data: Any, user_id: uuid.UUID | str, skip_sid: str | None = None) -> None:
    await sio.emit(event, data, room=user_room(user_id), skip_sid=skip_sid)


async def disconnect_token(user_id: uuid.UUID, jti: str) -> None:
    """Drop the sockets that authenticated with a token that was just logged out."""
    for sid in presence.sids(user_id):
        session = await sio.get_session(sid)
        if session.get("jti") == jti:
            await sio.disconnect(sid)
