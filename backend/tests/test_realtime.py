import asyncio
import uuid

import pytest
import socketio


async def _conversation(http, a, b) -> str:
    return (await http.post("/api/v1/conversations", json={"user_id": b.id}, headers=a.headers)).json()["id"]


async def test_socket_requires_valid_token(connect):
    for token in (None, "", "not-a-jwt"):
        with pytest.raises(socketio.exceptions.ConnectionError):
            await connect(token=token or "")


async def test_message_flow_sent_delivered_read(http, make_user, connect, db):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    sa, sb = await connect(a), await connect(b)

    ack = await sa.call("message:send", {"conversation_id": conv_id, "content": "Hello Rahul", "client_id": "tmp-1"})
    assert ack["ok"] and ack["message"]["status"] == "sent" and ack["message"]["client_id"] == "tmp-1"
    msg_id = ack["message"]["id"]
    # persisted before anyone was told about it
    assert await db.fetchval("SELECT status FROM messages WHERE id = $1", uuid.UUID(msg_id)) == "sent"

    incoming = await sb.next("message:new")
    assert incoming["id"] == msg_id and incoming["content"] == "Hello Rahul"

    # DELIVERED only after the recipient's client acknowledges
    assert (await sa.next("message:new"))["id"] == msg_id  # echo for the sender's other tabs
    assert await sa.none("message:delivered", 0.3)
    assert (await sb.call("message:delivered", {"message_ids": [msg_id]}))["updated"] == 1
    delivered = await sa.next("message:delivered")
    assert delivered["message_ids"] == [msg_id] and delivered["conversation_id"] == conv_id
    assert await db.fetchval("SELECT status FROM messages WHERE id = $1", uuid.UUID(msg_id)) == "delivered"

    assert (await sb.call("message:read", {"conversation_id": conv_id}))["updated"] == 1
    read = await sa.next("message:read")
    assert read["message_ids"] == [msg_id] and read["read_at"]
    assert await db.fetchval("SELECT status FROM messages WHERE id = $1", uuid.UUID(msg_id)) == "read"


async def test_multiple_tabs_and_presence(http, make_user, connect):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    sa = await connect(a)
    b1 = await connect(b)
    assert (await sa.next("user:online"))["user_id"] == b.id
    b2 = await connect(b)
    assert await sa.none("user:online", 0.3)  # second tab: already online

    await sa.call("message:send", {"conversation_id": conv_id, "content": "both tabs"})
    assert (await b1.next("message:new"))["content"] == "both tabs"
    assert (await b2.next("message:new"))["content"] == "both tabs"

    await b1.close()
    assert await sa.none("user:offline", 0.5)  # one tab left: still online
    await b2.close()
    offline = await sa.next("user:offline")
    assert offline["user_id"] == b.id and offline["last_seen"]
    me = (await http.get(f"/api/v1/users/{b.id}", headers=a.headers)).json()
    assert me["is_online"] is False and me["last_seen"]

    await connect(b)
    assert (await sa.next("user:online"))["user_id"] == b.id


async def test_offline_recipient_syncs_on_reconnect(http, make_user, connect, db):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    sa = await connect(a)
    ids = []
    for text in ("while you were away", "second"):
        ack = await sa.call("message:send", {"conversation_id": conv_id, "content": text})
        ids.append(ack["message"]["id"])
    assert await db.fetchval("SELECT count(*) FROM messages WHERE status = 'sent'") == 2

    # Rahul comes back: connects, then pulls what he missed from the database
    sb = await connect(b)
    pending = (await http.get("/api/v1/messages/pending", headers=b.headers)).json()
    assert [m["id"] for m in pending["items"]] == ids
    assert (await sb.call("message:delivered", {"message_ids": ids}))["updated"] == 2
    assert set((await sa.next("message:delivered"))["message_ids"]) == set(ids)
    assert (await http.get("/api/v1/messages/pending", headers=b.headers)).json()["items"] == []


async def test_pending_sync_is_paginated(http, make_user, connect):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    for i in range(5):
        await http.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": f"m{i}"}, headers=a.headers)
    p1 = (await http.get("/api/v1/messages/pending", params={"limit": 3}, headers=b.headers)).json()
    p2 = (
        await http.get("/api/v1/messages/pending", params={"limit": 3, "after": p1["next_cursor"]}, headers=b.headers)
    ).json()
    assert [m["content"] for m in p1["items"] + p2["items"]] == [f"m{i}" for i in range(5)]
    assert p2["next_cursor"] is None


async def test_typing_indicator(http, make_user, connect):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    sa, sb = await connect(a), await connect(b)
    assert (await sa.call("typing:start", {"conversation_id": conv_id}))["ok"]
    assert (await sb.next("typing:start")) == {"conversation_id": conv_id, "user_id": a.id}
    await sa.call("typing:stop", {"conversation_id": conv_id})
    assert (await sb.next("typing:stop"))["user_id"] == a.id


async def test_unauthorized_socket_events_are_rejected(http, make_user, connect, db):
    a, b, c = await make_user(), await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    sa, sc = await connect(a), await connect(c)
    ack = await sa.call("message:send", {"conversation_id": conv_id, "content": "secret"})
    msg_id = ack["message"]["id"]

    intrude = await sc.call("message:send", {"conversation_id": conv_id, "content": "let me in"})
    assert intrude == {"ok": False, "error": {"code": "not_found", "message": "Conversation not found"}}
    assert not (await sc.call("typing:start", {"conversation_id": conv_id}))["ok"]
    assert (await sc.call("message:delivered", {"message_ids": [msg_id]}))["updated"] == 0
    assert not (await sc.call("message:read", {"conversation_id": conv_id}))["ok"]
    assert not (await sa.call("message:send", {"conversation_id": "not-a-uuid", "content": "x"}))["ok"]
    assert not (await sa.call("message:send", {"conversation_id": conv_id, "content": "   "}))["ok"]
    assert await sc.none("message:new", 0.3) and await sc.none("typing:start", 0.1)
    assert await db.fetchval("SELECT status FROM messages WHERE id = $1", uuid.UUID(msg_id)) == "sent"
    # client-supplied identities are ignored: the sender is always the socket's own user
    forged = await sa.call(
        "message:send",
        {
            "conversation_id": conv_id,
            "content": "x",
            "sender_user_id": b.id,
            "recipient_user_id": c.id,
            "status": "read",
        },
    )
    assert forged["ok"]
    row = await db.fetchrow("SELECT * FROM messages WHERE id = $1", uuid.UUID(forged["message"]["id"]))
    assert (str(row["sender_user_id"]), str(row["recipient_user_id"]), row["status"]) == (a.id, b.id, "sent")
    assert await db.fetchval("SELECT count(*) FROM messages") == 2


async def test_logout_disconnects_that_sessions_socket(http, make_user, connect):
    a = await make_user()
    sa = await connect(a)
    await http.post("/api/v1/auth/logout", headers=a.headers)
    for _ in range(20):
        if not sa.sio.connected:
            break
        await asyncio.sleep(0.05)
    assert not sa.sio.connected
