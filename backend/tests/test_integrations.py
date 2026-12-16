import asyncio
import hashlib
import hmac
import json
import uuid

from aiohttp import web

EXAM = "Your examination is scheduled for today at 10:00 AM. Please arrive 15 minutes early."
SEND = "/api/v1/integrations/messages"


def bearer(key: str) -> dict:
    return {"Authorization": f"Bearer {key}"}


async def test_only_admins_manage_integrations(http, make_user):
    user = await make_user()
    for method, path, body in (
        ("POST", "/api/v1/integrations", {"name": "X"}),
        ("GET", "/api/v1/integrations", None),
        ("GET", "/api/v1/admin/overview", None),
        ("GET", "/api/v1/admin/api-logs", None),
        ("GET", "/api/v1/admin/message-logs", None),
    ):
        r = await http.request(method, path, json=body, headers=user.headers)
        assert r.status_code == 403, path


async def test_api_key_is_shown_once_and_stored_hashed(http, api_key, db):
    integration, key, admin = await api_key()
    assert key.startswith("wz_live_") and len(key) > 40
    stored = await db.fetchrow("SELECT key_prefix, key_hash FROM api_keys")
    assert key not in json.dumps(dict(stored)) and stored["key_hash"] != key
    assert key.startswith(stored["key_prefix"])
    detail = (await http.get(f"/api/v1/integrations/{integration['id']}", headers=admin.headers)).json()
    assert key not in json.dumps(detail)
    assert detail["api_keys"][0]["is_active"] is True and "key" not in detail["api_keys"][0]


async def test_notification_end_to_end(http, api_key, make_user, connect, db):
    rahul = await make_user("Rahul", phone="+919876543211")
    socket = await connect(rahul)
    integration, key, _ = await api_key()

    r = await http.post(
        SEND,
        json={
            "to": "+91 98765 43211",
            "message": EXAM,
            "type": "notification",
            "metadata": {"category": "exam_reminder"},
        },
        headers=bearer(key),
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["success"] is True and body["message"] == "Notification accepted successfully"
    data = body["data"]
    assert (
        data["integration"] == "Examination Portal"
        and data["recipient"] == "+919876543211"
        and data["status"] == "sent"
    )

    # stored, sent by the integration (not a fake user), in an integration conversation
    row = await db.fetchrow("SELECT * FROM messages WHERE id = $1", uuid.UUID(data["message_id"]))
    assert row["sender_user_id"] is None and str(row["sender_integration_id"]) == integration["id"]
    assert row["message_type"] == "notification" and json.loads(row["metadata"]) == {"category": "exam_reminder"}

    # online recipient gets it immediately
    incoming = await socket.next("message:new")
    assert incoming["id"] == data["message_id"] and incoming["sender_integration_id"] == integration["id"]

    convs = (await http.get("/api/v1/conversations", headers=rahul.headers)).json()
    assert len(convs) == 1 and convs[0]["conversation_type"] == "integration"
    assert convs[0]["integration"]["name"] == "Examination Portal" and convs[0]["other_user"] is None

    # notification channels are read-only for the recipient
    reply = await socket.call("message:send", {"conversation_id": convs[0]["id"], "content": "thanks"})
    assert reply["error"]["code"] == "read_only"

    # status API follows the recipient's acknowledgements
    status_url = f"{SEND}/{data['message_id']}"
    assert (await http.get(status_url, headers=bearer(key))).json()["data"]["status"] == "sent"
    await socket.call("message:delivered", {"message_ids": [data["message_id"]]})
    delivered = (await http.get(status_url, headers=bearer(key))).json()["data"]
    assert delivered["status"] == "delivered" and delivered["delivered_at"]
    await socket.call("message:read", {"conversation_id": convs[0]["id"]})
    read = (await http.get(status_url, headers=bearer(key))).json()["data"]
    assert read["status"] == "read" and read["read_at"]

    # a second notification reuses the same conversation
    await http.post(SEND, json={"to": "+919876543211", "message": "Results are out"}, headers=bearer(key))
    assert await db.fetchval("SELECT count(*) FROM conversations") == 1


async def test_offline_recipient_receives_notification_after_reconnect(http, api_key, make_user, connect):
    rahul = await make_user("Rahul", phone="+919876543211")
    _, key, _ = await api_key()
    r = await http.post(SEND, json={"to": rahul.phone, "message": EXAM}, headers=bearer(key))
    msg_id = r.json()["data"]["message_id"]
    socket = await connect(rahul)
    pending = (await http.get("/api/v1/messages/pending", headers=rahul.headers)).json()["items"]
    assert [m["id"] for m in pending] == [msg_id]
    await socket.call("message:delivered", {"message_ids": [msg_id]})
    assert (await http.get(f"{SEND}/{msg_id}", headers=bearer(key))).json()["data"]["status"] == "delivered"


async def test_api_key_authentication_errors(http, api_key, make_user):
    integration, key, admin = await api_key()
    user = await make_user()
    body = {"to": user.phone, "message": "hi"}
    missing = await http.post(SEND, json=body)
    assert missing.status_code == 401 and missing.json()["error"]["code"] == "missing_api_key"
    for bad in ("wz_live_invented", key + "x", user.token):  # a user JWT is not an API key
        r = await http.post(SEND, json=body, headers=bearer(bad))
        assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_api_key", bad[:12]
    # and an API key is not a user token
    assert (await http.get("/api/v1/conversations", headers=bearer(key))).status_code == 401


async def test_revoked_key_and_inactive_integration(http, api_key, make_user):
    integration, key, admin = await api_key()
    user = await make_user()
    body = {"to": user.phone, "message": "hi"}
    assert (await http.post(SEND, json=body, headers=bearer(key))).status_code == 201

    base = f"/api/v1/integrations/{integration['id']}"
    assert (await http.patch(base, json={"is_active": False}, headers=admin.headers)).json()["is_active"] is False
    r = await http.post(SEND, json=body, headers=bearer(key))
    assert r.status_code == 403 and r.json()["error"]["code"] == "integration_inactive"
    await http.patch(base, json={"is_active": True}, headers=admin.headers)

    key_id = (await http.get(base, headers=admin.headers)).json()["api_keys"][0]["id"]
    assert (await http.delete(f"{base}/api-keys/{key_id}", headers=admin.headers)).status_code == 204
    r = await http.post(SEND, json=body, headers=bearer(key))
    assert r.status_code == 403 and r.json()["error"]["code"] == "api_key_revoked"
    assert (await http.delete(f"{base}/api-keys/{uuid.uuid4()}", headers=admin.headers)).status_code == 404


async def test_integration_cannot_read_another_integrations_messages(http, api_key, make_user, db):
    user = await make_user()
    _, key_a, _ = await api_key("Exam Portal")
    _, key_b, _ = await api_key("Billing")
    msg_id = (await http.post(SEND, json={"to": user.phone, "message": "a"}, headers=bearer(key_a))).json()["data"][
        "message_id"
    ]
    assert (await http.get(f"{SEND}/{msg_id}", headers=bearer(key_a))).status_code == 200
    r = await http.get(f"{SEND}/{msg_id}", headers=bearer(key_b))
    assert r.status_code == 404 and r.json()["error"]["code"] == "message_not_found"


async def test_recipient_errors(http, api_key):
    _, key, _ = await api_key()
    r = await http.post(SEND, json={"to": "+919999900000", "message": "x"}, headers=bearer(key))
    assert r.status_code == 404 and r.json()["error"]["code"] == "recipient_not_found"
    r = await http.post(SEND, json={"to": "hello", "message": "x"}, headers=bearer(key))
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_phone"
    r = await http.post(SEND, json={"to": "+919999900000"}, headers=bearer(key))
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    r = await http.post(SEND, json={"to": "+919999900000", "message": "x", "type": "marketing"}, headers=bearer(key))
    assert r.status_code == 422


async def test_idempotency(http, api_key, make_user, db):
    user = await make_user()
    _, key, _ = await api_key()
    headers = {**bearer(key), "Idempotency-Key": "exam-2026-001"}
    body = {"to": user.phone, "message": EXAM, "metadata": {"reference_id": "EXAM-2026-001"}}

    first = await http.post(SEND, json=body, headers=headers)
    again = await http.post(SEND, json=body, headers=headers)
    assert first.status_code == again.status_code == 201
    assert first.json() == again.json() and again.headers["Idempotent-Replayed"] == "true"
    assert await db.fetchval("SELECT count(*) FROM messages") == 1

    conflict = await http.post(SEND, json={**body, "message": "changed"}, headers=headers)
    assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "idempotency_conflict"

    # concurrent retries with a fresh key still produce exactly one message
    headers2 = {**bearer(key), "Idempotency-Key": "burst"}
    results = await asyncio.gather(*[http.post(SEND, json=body, headers=headers2) for _ in range(6)])
    assert {r.status_code for r in results} == {201}
    assert len({r.json()["data"]["message_id"] for r in results}) == 1
    assert await db.fetchval("SELECT count(*) FROM messages") == 2

    # failures are not stored, so the same key can be retried once the problem is fixed
    headers3 = {**bearer(key), "Idempotency-Key": "later"}
    missing = {"to": "+919876512345", "message": "x"}
    assert (await http.post(SEND, json=missing, headers=headers3)).status_code == 404
    await http.post(
        "/api/v1/auth/register",
        json={
            "name": "Late",
            "phone_number": "+919876512345",
            "password": "password123",
            "confirm_password": "password123",
        },
    )
    assert (await http.post(SEND, json=missing, headers=headers3)).status_code == 201


async def test_bulk_notifications(http, api_key, make_user, db):
    u1, u2 = await make_user(), await make_user()
    _, key, _ = await api_key()
    items = [
        {"to": u1.phone, "message": "Exam at 10"},
        {"to": u2.phone, "message": "Exam at 11", "metadata": {"room": "B2"}},
        {"to": u1.phone, "message": "dup"},
        {"to": "+919999900000", "message": "nobody"},
        {"to": "garbage", "message": "bad"},
    ]
    r = await http.post(f"{SEND}/bulk", json={"messages": items}, headers=bearer(key))
    assert r.status_code == 200
    data = r.json()["data"]
    assert (data["total"], data["accepted"], data["failed"]) == (5, 2, 3)
    codes = [res.get("error", {}).get("code") or res["status"] for res in data["results"]]
    assert codes == ["accepted", "accepted", "duplicate_recipient", "recipient_not_found", "invalid_phone"]
    assert await db.fetchval("SELECT count(*) FROM messages") == 2

    too_many = [{"to": u1.phone, "message": "x"}] * 101
    assert (await http.post(f"{SEND}/bulk", json={"messages": too_many}, headers=bearer(key))).status_code == 422


async def test_api_rate_limit(http, api_key, make_user, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "INTEGRATION_RATE_LIMIT_PER_MINUTE", 3)
    user = await make_user()
    _, key, _ = await api_key()
    codes = [
        (await http.post(SEND, json={"to": user.phone, "message": "x"}, headers=bearer(key))).status_code
        for _ in range(4)
    ]
    assert codes == [201, 201, 201, 429]


async def test_request_logs_and_dashboard(http, api_key, make_user, db):
    user = await make_user()
    integration, key, admin = await api_key()
    await http.post(SEND, json={"to": user.phone, "message": "ok"}, headers=bearer(key))
    await http.post(SEND, json={"to": "+919999900000", "message": "missing"}, headers=bearer(key))
    await http.post(SEND, json={"to": user.phone, "message": "x"}, headers=bearer("wz_live_bad"))
    await asyncio.sleep(0.2)

    logs = (await http.get("/api/v1/admin/api-logs", headers=admin.headers)).json()
    assert logs["total"] == 3
    statuses = sorted((i["response_status"], i["error_code"]) for i in logs["items"])
    assert statuses == [(201, None), (401, "invalid_api_key"), (404, "recipient_not_found")]
    assert all(i["endpoint"] == "/api/v1/integrations/messages" for i in logs["items"])
    failures = (await http.get("/api/v1/admin/api-logs", params={"outcome": "failure"}, headers=admin.headers)).json()
    assert failures["total"] == 2
    # no credentials anywhere in the log table
    dump = json.dumps([dict(r) for r in await db.fetch("SELECT * FROM api_request_logs")], default=str)
    assert key not in dump and "Bearer" not in dump

    overview = (await http.get("/api/v1/admin/overview", headers=admin.headers)).json()
    assert overview["api_requests"] == 3 and overview["failed_requests"] == 2 and overview["notifications_sent"] == 1
    assert overview["integrations"] == 1 and len(overview["recent_activity"]) == 3

    messages = (await http.get("/api/v1/admin/message-logs", headers=admin.headers)).json()
    assert messages["total"] == 1 and messages["items"][0]["recipient"] == user.phone
    assert (await http.get("/api/v1/admin/message-logs", params={"status": "read"}, headers=admin.headers)).json()[
        "total"
    ] == 0

    listing = (await http.get("/api/v1/integrations", headers=admin.headers)).json()
    assert listing[0]["messages_sent"] == 1 and listing[0]["active_key_count"] == 1 and listing[0]["last_used_at"]


async def _receiver(statuses: list[int]):
    received: asyncio.Queue = asyncio.Queue()

    async def handler(request: web.Request):
        await received.put((dict(request.headers), await request.read()))
        return web.Response(status=statuses.pop(0) if statuses else 200)

    app = web.Application()
    app.router.add_post("/hook", handler)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    return runner, f"http://127.0.0.1:{port}/hook", received


async def test_webhooks_are_signed_retried_and_not_duplicated(http, api_key, make_user, db):
    user = await make_user()
    integration, key, admin = await api_key()
    runner, url, received = await _receiver([500])  # first attempt fails
    try:
        hook = (
            await http.post(
                f"/api/v1/integrations/{integration['id']}/webhooks",
                json={"endpoint_url": url, "events": ["message.sent", "message.delivered"]},
                headers=admin.headers,
            )
        ).json()
        secret = hook["secret"]
        assert secret.startswith("whsec_")
        listed = (await http.get(f"/api/v1/integrations/{integration['id']}/webhooks", headers=admin.headers)).json()
        assert "secret" not in listed[0]

        msg_id = (await http.post(SEND, json={"to": user.phone, "message": "hi"}, headers=bearer(key))).json()["data"][
            "message_id"
        ]

        headers, body = await asyncio.wait_for(received.get(), 10)
        event = json.loads(body)
        assert event["type"] == "message.sent" and event["data"]["message_id"] == msg_id
        ts, sig = (part.split("=", 1)[1] for part in headers["X-WoozApp-Signature"].split(","))
        expected = hmac.new(secret.encode(), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
        assert hmac.compare_digest(sig, expected)

        # the failed attempt is scheduled for retry; make it due now instead of waiting for backoff
        for _ in range(50):
            row = await db.fetchrow("SELECT attempt_count, response_status FROM webhook_deliveries")
            if row["response_status"] == 500:
                break
            await asyncio.sleep(0.1)
        await db.execute("UPDATE webhook_deliveries SET next_retry_at = now()")
        _, retry_body = await asyncio.wait_for(received.get(), 10)
        assert json.loads(retry_body)["id"] == event["id"]  # same event id on retry

        await http.post("/api/v1/messages/delivered", json={"message_ids": [msg_id]}, headers=user.headers)
        _, delivered_body = await asyncio.wait_for(received.get(), 10)
        assert json.loads(delivered_body)["type"] == "message.delivered"

        await asyncio.sleep(0.5)
        rows = await db.fetch(
            "SELECT event_type, attempt_count, delivered_at FROM webhook_deliveries ORDER BY created_at"
        )
        assert [(r["event_type"], r["attempt_count"]) for r in rows] == [("message.sent", 2), ("message.delivered", 1)]
        assert all(r["delivered_at"] for r in rows)
        deliveries = (
            await http.get(f"/api/v1/integrations/{integration['id']}/webhook-deliveries", headers=admin.headers)
        ).json()
        assert deliveries["total"] == 2
    finally:
        await runner.cleanup()
