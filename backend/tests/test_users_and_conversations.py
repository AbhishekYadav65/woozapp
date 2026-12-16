import asyncio
import uuid


async def test_user_endpoints_require_auth(http):
    for path in ("/api/v1/users/me", "/api/v1/users/search?q=abc", "/api/v1/conversations"):
        r = await http.get(path)
        assert r.status_code == 401 and r.json()["error"]["code"] == "not_authenticated"


async def test_update_profile(http, make_user):
    user = await make_user()
    r = await http.patch("/api/v1/users/me", json={"name": "New Name", "status_text": "Busy"}, headers=user.headers)
    assert r.status_code == 200 and r.json()["name"] == "New Name" and r.json()["status_text"] == "Busy"
    r = await http.patch(
        "/api/v1/users/me", json={"profile_picture": "http://insecure.example/x.png"}, headers=user.headers
    )
    assert r.status_code == 422


async def test_search_by_phone_and_by_name(http, make_user):
    me = await make_user("Searcher")
    rahul = await make_user("Rahul Sharma", phone="+919876543211")
    await make_user("Rahim Khan")
    by_phone = (await http.get("/api/v1/users/search", params={"q": "98765 43211"}, headers=me.headers)).json()
    assert [u["id"] for u in by_phone] == [rahul.id]
    assert by_phone[0]["phone_number"] == "+919876543211"  # caller already knows the number
    assert "password_hash" not in by_phone[0] and "role" not in by_phone[0]

    by_name = (await http.get("/api/v1/users/search", params={"q": "rah"}, headers=me.headers)).json()
    assert {u["name"] for u in by_name} == {"Rahul Sharma", "Rahim Khan"}
    assert all("•" in u["phone_number"] for u in by_name)  # masked: no bulk phone scraping by name

    assert (await http.get("/api/v1/users/search", params={"q": "ra"}, headers=me.headers)).status_code == 422
    assert (await http.get("/api/v1/users/search", params={"q": me.phone}, headers=me.headers)).json() == []
    assert (await http.get("/api/v1/users/search", params={"q": "+910000000000"}, headers=me.headers)).json() == []


async def test_search_name_pattern_is_escaped(http, make_user):
    me = await make_user()
    await make_user("Alice")
    assert (await http.get("/api/v1/users/search", params={"q": "%%%"}, headers=me.headers)).json() == []


async def test_search_is_rate_limited(http, make_user):
    me = await make_user()
    codes = [
        (await http.get("/api/v1/users/search", params={"q": "abc"}, headers=me.headers)).status_code for _ in range(31)
    ]
    assert codes[-1] == 429 and set(codes[:30]) == {200}


async def test_start_conversation_and_no_duplicates(http, make_user, db):
    a, b = await make_user(), await make_user()
    first = await http.post("/api/v1/conversations", json={"user_id": b.id}, headers=a.headers)
    assert first.status_code == 200
    conv = first.json()
    assert conv["conversation_type"] == "direct" and conv["other_user"]["id"] == b.id
    # same pair from either side, including concurrent requests, resolves to one conversation
    results = await asyncio.gather(
        *[http.post("/api/v1/conversations", json={"user_id": b.id}, headers=a.headers) for _ in range(5)],
        *[http.post("/api/v1/conversations", json={"user_id": a.id}, headers=b.headers) for _ in range(5)],
    )
    assert {r.json()["id"] for r in results} == {conv["id"]}
    assert await db.fetchval("SELECT count(*) FROM conversations") == 1
    assert await db.fetchval("SELECT count(*) FROM conversation_participants") == 2


async def test_cannot_start_conversation_with_self_or_unknown(http, make_user):
    a = await make_user()
    assert (await http.post("/api/v1/conversations", json={"user_id": a.id}, headers=a.headers)).status_code == 400
    r = await http.post("/api/v1/conversations", json={"user_id": str(uuid.uuid4())}, headers=a.headers)
    assert r.status_code == 404


async def _conversation(http, a, b) -> str:
    return (await http.post("/api/v1/conversations", json={"user_id": b.id}, headers=a.headers)).json()["id"]


async def test_send_message_is_persisted(http, make_user, db):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    r = await http.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": "  hello  "}, headers=a.headers)
    assert r.status_code == 201
    msg = r.json()
    assert msg["content"] == "hello" and msg["status"] == "sent" and msg["sender_user_id"] == a.id
    row = await db.fetchrow("SELECT * FROM messages WHERE id = $1", uuid.UUID(msg["id"]))
    assert row["content"] == "hello" and str(row["recipient_user_id"]) == b.id and row["status"] == "sent"

    convs = (await http.get("/api/v1/conversations", headers=b.headers)).json()
    assert len(convs) == 1 and convs[0]["unread_count"] == 1 and convs[0]["last_message"]["id"] == msg["id"]


async def test_client_id_makes_sends_idempotent(http, make_user, db):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    body = {"content": "once", "client_id": "c-123"}
    ids = {
        (await http.post(f"/api/v1/conversations/{conv_id}/messages", json=body, headers=a.headers)).json()["id"]
        for _ in range(3)
    }
    assert len(ids) == 1 and await db.fetchval("SELECT count(*) FROM messages") == 1


async def test_message_validation(http, make_user):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    url = f"/api/v1/conversations/{conv_id}/messages"
    assert (await http.post(url, json={"content": "   "}, headers=a.headers)).status_code == 422
    assert (await http.post(url, json={"content": "x" * 4097}, headers=a.headers)).status_code == 422


async def test_outsiders_cannot_access_a_conversation(http, make_user):
    a, b, c = await make_user(), await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    await http.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": "private"}, headers=a.headers)
    for method, path, body in (
        ("GET", f"/api/v1/conversations/{conv_id}", None),
        ("GET", f"/api/v1/conversations/{conv_id}/messages", None),
        ("POST", f"/api/v1/conversations/{conv_id}/messages", {"content": "intrude"}),
        ("POST", f"/api/v1/conversations/{conv_id}/read", None),
    ):
        r = await http.request(method, path, json=body, headers=c.headers)
        assert r.status_code == 404, (method, path)
    assert (await http.get("/api/v1/conversations", headers=c.headers)).json() == []


async def test_history_pagination_is_chronological(http, make_user):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    for i in range(7):
        await http.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": f"m{i}"}, headers=a.headers)
    url = f"/api/v1/conversations/{conv_id}/messages"
    page1 = (await http.get(url, params={"limit": 3}, headers=b.headers)).json()
    assert [m["content"] for m in page1["items"]] == ["m4", "m5", "m6"]  # newest page, oldest first
    page2 = (await http.get(url, params={"limit": 3, "before": page1["next_cursor"]}, headers=b.headers)).json()
    assert [m["content"] for m in page2["items"]] == ["m1", "m2", "m3"]
    page3 = (await http.get(url, params={"limit": 3, "before": page2["next_cursor"]}, headers=b.headers)).json()
    assert [m["content"] for m in page3["items"]] == ["m0"] and page3["next_cursor"] is None


async def test_read_receipts_via_http(http, make_user, db):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    for text in ("one", "two"):
        await http.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": text}, headers=a.headers)
    # the sender reading their own conversation changes nothing
    assert (await http.post(f"/api/v1/conversations/{conv_id}/read", headers=a.headers)).json() == {"updated": 0}
    assert (await http.post(f"/api/v1/conversations/{conv_id}/read", headers=b.headers)).json() == {"updated": 2}
    rows = await db.fetch("SELECT status, read_at, delivered_at FROM messages")
    assert all(r["status"] == "read" and r["read_at"] and r["delivered_at"] for r in rows)
    assert (await http.get("/api/v1/conversations", headers=b.headers)).json()[0]["unread_count"] == 0


async def test_delivery_ack_only_for_own_messages(http, make_user, db):
    a, b, c = await make_user(), await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    msg = (
        await http.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": "x"}, headers=a.headers)
    ).json()
    # neither an outsider nor the sender can mark it delivered
    for user in (c, a):
        r = await http.post("/api/v1/messages/delivered", json={"message_ids": [msg["id"]]}, headers=user.headers)
        assert r.json() == {"updated": 0}
    assert await db.fetchval("SELECT status FROM messages") == "sent"
    r = await http.post("/api/v1/messages/delivered", json={"message_ids": [msg["id"]]}, headers=b.headers)
    assert r.json() == {"updated": 1}
    assert await db.fetchval("SELECT status FROM messages") == "delivered"


async def test_blocking_stops_direct_messages_both_ways(http, make_user):
    a, b = await make_user(), await make_user()
    conv_id = await _conversation(http, a, b)
    assert (await http.post(f"/api/v1/users/{a.id}/block", headers=b.headers)).status_code == 204
    for sender in (a, b):
        r = await http.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": "hi"}, headers=sender.headers)
        assert r.status_code == 403 and r.json()["error"]["code"] == "blocked"
    assert (await http.post("/api/v1/conversations", json={"user_id": b.id}, headers=a.headers)).status_code == 403
    conv = (await http.get(f"/api/v1/conversations/{conv_id}", headers=b.headers)).json()
    assert conv["other_user"]["blocked_by_me"] is True
    assert (await http.delete(f"/api/v1/users/{a.id}/block", headers=b.headers)).status_code == 204
    r = await http.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": "hi"}, headers=a.headers)
    assert r.status_code == 201
