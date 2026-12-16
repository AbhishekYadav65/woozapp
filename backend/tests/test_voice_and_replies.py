"""Voice notes (users and integrations) and two-way application chats (`message.received`)."""

import asyncio
import json
import uuid

from app.core.config import settings

from .test_integrations import SEND, _receiver, bearer

VOICE = "/api/v1/integrations/messages/voice"
AUDIO = b"OggS" + bytes(range(256)) * 8  # bytes are stored and served as-is; format is not decoded
WEBM = {"Content-Type": "audio/webm;codecs=opus"}


async def _direct(http, a, b) -> str:
    r = await http.post("/api/v1/conversations", json={"user_id": b.id}, headers=a.headers)
    assert r.status_code == 200, r.text
    return r.json()["id"]


async def test_user_voice_note_end_to_end(http, make_user, connect):
    alice, bob, eve = await make_user("Alice"), await make_user("Bob"), await make_user("Eve")
    conv = await _direct(http, alice, bob)
    bob_socket = await connect(bob)

    r = await http.post(
        f"/api/v1/conversations/{conv}/voice",
        params={"client_id": "v-1", "duration_ms": 4200},
        content=AUDIO,
        headers={**alice.headers, **WEBM},
    )
    assert r.status_code == 201, r.text
    msg = r.json()
    assert msg["message_type"] == "voice" and msg["content"] == "" and msg["client_id"] == "v-1"
    meta = msg["metadata"]
    assert meta["mime_type"] == "audio/webm;codecs=opus"
    assert meta["duration_ms"] == 4200 and meta["size_bytes"] == len(AUDIO)

    pushed = await bob_socket.next("message:new")
    assert pushed["id"] == msg["id"] and pushed["metadata"]["media_id"] == meta["media_id"]

    # retried upload with the same client id: same message, no duplicate
    again = await http.post(
        f"/api/v1/conversations/{conv}/voice",
        params={"client_id": "v-1"},
        content=AUDIO,
        headers={**alice.headers, **WEBM},
    )
    assert again.json()["id"] == msg["id"]

    audio = await http.get(f"/api/v1/media/{meta['media_id']}", headers=bob.headers)
    assert audio.status_code == 200 and audio.content == AUDIO
    assert audio.headers["content-type"].startswith("audio/webm")
    assert (await http.get(f"/api/v1/media/{meta['media_id']}", headers=eve.headers)).status_code == 404


async def test_voice_upload_is_validated(http, make_user, monkeypatch):
    alice, bob = await make_user(), await make_user()
    conv = await _direct(http, alice, bob)
    url = f"/api/v1/conversations/{conv}/voice"

    r = await http.post(url, content=AUDIO, headers={**alice.headers, "Content-Type": "text/html"})
    assert r.status_code == 415 and r.json()["error"]["code"] == "unsupported_media_type"
    r = await http.post(url, content=b"", headers={**alice.headers, **WEBM})
    assert r.status_code == 400 and r.json()["error"]["code"] == "empty_audio"
    r = await http.post(url, params={"duration_ms": 10**7}, content=AUDIO, headers={**alice.headers, **WEBM})
    assert r.status_code == 422 and r.json()["error"]["code"] == "audio_too_long"
    monkeypatch.setattr(settings, "VOICE_MAX_BYTES", 100)
    r = await http.post(url, content=AUDIO, headers={**alice.headers, **WEBM})
    assert r.status_code == 413 and r.json()["error"]["code"] == "audio_too_large"


async def test_integration_sends_voice_note(http, api_key, make_user, connect):
    user = await make_user()
    integration, key, _ = await api_key("SonaSaakshi")
    other_integration, other_key, _ = await api_key("Other App")
    sock = await connect(user)

    r = await http.post(
        VOICE,
        params={"to": user.phone, "caption": "ನಮಸ್ಕಾರ", "duration_ms": 3000},
        content=AUDIO,
        headers={**bearer(key), "Content-Type": "audio/mpeg"},
    )
    assert r.status_code == 201, r.text
    data = r.json()["data"]
    pushed = await sock.next("message:new")
    assert pushed["message_type"] == "voice" and pushed["content"] == "ನಮಸ್ಕಾರ"
    assert pushed["sender_integration_id"] == integration["id"]
    assert pushed["metadata"]["media_id"] == data["media_id"]

    assert (await http.get(f"/api/v1/media/{data['media_id']}", headers=user.headers)).content == AUDIO
    own = await http.get(f"/api/v1/integrations/media/{data['media_id']}", headers=bearer(key))
    assert own.status_code == 200 and own.content == AUDIO
    foreign = await http.get(f"/api/v1/integrations/media/{data['media_id']}", headers=bearer(other_key))
    assert foreign.status_code == 404

    missing = await http.post(
        VOICE, params={"to": "+919999999999"}, content=AUDIO, headers={**bearer(key), "Content-Type": "audio/mpeg"}
    )
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "recipient_not_found"


async def test_replies_only_where_the_application_accepts_them(http, api_key, make_user, db):
    user = await make_user()
    integration, key, admin = await api_key()
    await http.post(SEND, json={"to": user.phone, "message": "Exam tomorrow"}, headers=bearer(key))
    conv = (await http.get("/api/v1/conversations", headers=user.headers)).json()[0]
    assert conv["integration"]["accepts_replies"] is False

    r = await http.post(
        f"/api/v1/conversations/{conv['id']}/messages", json={"content": "thanks"}, headers=user.headers
    )
    assert r.status_code == 403 and r.json()["error"]["code"] == "read_only"
    r = await http.post(f"/api/v1/conversations/{conv['id']}/voice", content=AUDIO, headers={**user.headers, **WEBM})
    assert r.status_code == 403

    r = await http.patch(
        f"/api/v1/integrations/{integration['id']}", json={"accepts_replies": True}, headers=admin.headers
    )
    assert r.status_code == 200 and r.json()["accepts_replies"] is True
    r = await http.post(
        f"/api/v1/conversations/{conv['id']}/messages", json={"content": "thanks"}, headers=user.headers
    )
    assert r.status_code == 201, r.text
    reply = r.json()
    assert reply["recipient_user_id"] is None and reply["recipient_integration_id"] == integration["id"]


async def test_user_replies_reach_the_application_by_webhook(http, api_key, make_user, connect, db):
    user = await make_user("Manju")
    integration, key, admin = await api_key("SonaSaakshi")
    await http.patch(f"/api/v1/integrations/{integration['id']}", json={"accepts_replies": True}, headers=admin.headers)
    runner, url, received = await _receiver([])
    try:
        r = await http.post(
            f"/api/v1/integrations/{integration['id']}/webhooks",
            json={"endpoint_url": url, "events": ["message.received"]},
            headers=admin.headers,
        )
        assert r.status_code == 201, r.text
        await http.post(SEND, json={"to": user.phone, "message": "Gold issued"}, headers=bearer(key))
        conv = (await http.get("/api/v1/conversations", headers=user.headers)).json()[0]["id"]
        sock = await connect(user)

        text = await http.post(
            f"/api/v1/conversations/{conv}/messages", json={"content": "how much gold?"}, headers=user.headers
        )
        _, body = await asyncio.wait_for(received.get(), 10)
        event = json.loads(body)
        assert event["type"] == "message.received"
        data = event["data"]
        assert data["message_id"] == text.json()["id"]
        assert data["from"] == user.phone and data["from_name"] == "Manju"
        assert data["type"] == "text" and data["text"] == "how much gold?" and data["voice"] is None

        # the app answered 2xx: the user's message shows as delivered
        delivered = await sock.next("message:delivered")
        assert delivered["message_ids"] == [data["message_id"]]
        status = await db.fetchval("SELECT status FROM messages WHERE id = $1", uuid.UUID(data["message_id"]))
        assert status == "delivered"

        voice = await http.post(
            f"/api/v1/conversations/{conv}/voice",
            params={"duration_ms": 2500},
            content=AUDIO,
            headers={**user.headers, **WEBM},
        )
        assert voice.status_code == 201, voice.text
        _, body = await asyncio.wait_for(received.get(), 10)
        data = json.loads(body)["data"]
        assert data["type"] == "voice" and data["text"] is None
        assert data["voice"]["mime_type"] == "audio/webm;codecs=opus" and data["voice"]["duration_ms"] == 2500
        audio = await http.get(f"/api/v1/integrations/media/{data['voice']['media_id']}", headers=bearer(key))
        assert audio.status_code == 200 and audio.content == AUDIO
    finally:
        await runner.cleanup()
