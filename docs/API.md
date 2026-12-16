# API reference

Base URL: `https://<your-backend>/api/v1` (locally `http://localhost:8000/api/v1`). Interactive OpenAPI docs are served at `/docs` on the backend.

All bodies are JSON. Every error has the same shape and never contains stack traces, SQL or credentials:

```json
{ "success": false, "error": { "code": "recipient_not_found", "message": "No WoozApp account is registered with this phone number" } }
```

Validation errors (422 `validation_error`) add `error.details: [{ "field": "...", "message": "..." }]`. Rate-limited responses (429 `rate_limited`) carry a `Retry-After` header.

## Notification API (for external applications)

Authenticate with an integration's API key: `Authorization: Bearer wz_live_<secret>`. Create integrations and keys in the developer console. Keys are shown once and stored hashed; call the API from your server only.

### `POST /integrations/messages`

| Field | Type | |
|---|---|---|
| `to` | string | Recipient's registered number. E.164 (`+919876543211`) recommended; local formats are parsed with the server's default region. |
| `message` | string | 1–4096 characters. |
| `type` | string | Optional, only `"notification"`. |
| `metadata` | object | Optional, ≤ 4 KB. `category` and `reference_id` are shown to the recipient. |

Optional header `Idempotency-Key` (≤ 255 chars). Response **201**:

```json
{
  "success": true,
  "message": "Notification accepted successfully",
  "data": {
    "message_id": "4f6c2a9e-8f2b-4c1e-9a57-2d1b0c7e5a10",
    "integration": "Examination Portal",
    "recipient": "+919876543211",
    "status": "sent",
    "created_at": "2026-12-16T04:30:00.123456+00:00"
  }
}
```

The message is stored, then pushed live to every open session of the recipient. It appears in a chat named after the integration, marked as an app notification. Recipients can reply only if the integration has `accepts_replies` on (see [Two-way apps](#two-way-apps)).

### `POST /integrations/messages/voice`

Sends a voice note. The request body **is** the audio (not JSON, not multipart), with its `Content-Type`: `audio/webm`, `audio/ogg`, `audio/mp4`, `audio/x-m4a`, `audio/aac`, `audio/mpeg` or `audio/wav` (codec parameters such as `; codecs=opus` are kept). Query parameters:

| Parameter | |
|---|---|
| `to` | Recipient's registered number, as for text. |
| `duration_ms` | Optional, shown on the player. At most `VOICE_MAX_SECONDS` (180) seconds. |
| `caption` | Optional text shown under the player, ≤ 4096 characters. |

At most `VOICE_MAX_BYTES` (2 MB). Accepts `Idempotency-Key` (the fingerprint includes a hash of the audio). Response **201** is the same as for text plus `data.media_id`. Extra errors: 400 `empty_audio`, 413 `audio_too_large`, 415 `unsupported_media_type`, 422 `audio_too_long`.

```bash
curl -X POST "$WOOZAPP_API_URL/integrations/messages/voice?to=%2B919876543211&duration_ms=4200" \
  -H "Authorization: Bearer $WOOZAPP_API_KEY" -H "Content-Type: audio/ogg" --data-binary @reply.ogg
```

### `GET /integrations/media/{media_id}`

The audio of a voice note in one of this integration's chats (sent by it, or recorded by a user replying to it), with its original `Content-Type`. Other media return 404 `media_not_found`.

### Two-way apps

An integration created with `"accepts_replies": true` (or switched on later with `PATCH /integrations/{id}`) shows a message box in its chat. What a user types or records there is stored like any message and sent to the integration's webhooks as `message.received`:

```json
{
  "id": "evt_…", "type": "message.received", "created_at": "2026-12-16T04:31:00+00:00",
  "data": {
    "message_id": "…", "conversation_id": "…",
    "from": "+919876543211", "from_name": "Rahul",
    "type": "voice",                       // or "text"
    "text": null,                          // the text, for type "text"
    "caption": null,
    "voice": { "media_id": "…", "mime_type": "audio/webm;codecs=opus", "size_bytes": 18234, "duration_ms": 4200 },
    "created_at": "2026-12-16T04:31:00.123456+00:00"
  }
}
```

Download the audio with `GET /integrations/media/{voice.media_id}`. The user's message turns *delivered* when a webhook answers 2xx. Users cannot reply to an inactive integration, or one with `accepts_replies` off (403 `read_only`).

### `POST /integrations/messages/bulk`

`{ "messages": [{ "to", "message", "metadata"? }, ...] }`, up to `BULK_MAX_RECIPIENTS` (default 100). Each item succeeds or fails on its own; the response (200) lists `results[]` in input order with `status: "accepted"` and the message data, or `status: "failed"` with `error.code` of `invalid_phone`, `recipient_not_found` or `duplicate_recipient`. Totals are in `data.total`, `data.accepted`, `data.failed`. Accepts `Idempotency-Key`.

### `GET /integrations/messages/{message_id}`

Status of a message this integration sent: `sent` (stored), `delivered` (a recipient device acknowledged it), `read` (the recipient opened the chat), with `delivered_at` and `read_at`. Messages of other integrations return 404.

### Idempotency

Same key + same body → the original response again, with header `Idempotent-Replayed: true`; no second message, even for concurrent retries. Same key + different body → 409 `idempotency_conflict`. Failed requests aren't recorded.

### Errors

| Status | Codes |
|---|---|
| 400 | `invalid_payload` (not JSON), `invalid_idempotency_key` |
| 401 | `missing_api_key`, `invalid_api_key` |
| 403 | `api_key_revoked`, `integration_inactive` |
| 404 | `recipient_not_found`, `message_not_found`, `media_not_found` |
| 409 | `idempotency_conflict` |
| 422 | `validation_error`, `invalid_phone` |
| 429 | `rate_limited` (`INTEGRATION_RATE_LIMIT_PER_MINUTE` per key, default 120) |
| 500 | `internal_error` (safe to retry with the same idempotency key) |

### Webhooks

Optional, configured per integration. Events: `message.sent`, `message.delivered`, `message.read`, `message.failed` (a bulk item that was rejected), `message.received` (a user replied in a two-way app). Each POST has:

- `X-WoozApp-Event`: the event type
- `X-WoozApp-Event-Id`: unique per event; deliveries are at-least-once, so de-duplicate on it
- `X-WoozApp-Signature: t=<unix seconds>,v1=<hex>` where `v1 = HMAC-SHA256(secret, "<t>." + raw_body)`

Any 2xx is success. Anything else, or no answer within `WEBHOOK_TIMEOUT_SECONDS`, is retried after 10 s, 20 s, 40 s… (capped at 1 h), up to `WEBHOOK_MAX_ATTEMPTS` (6) attempts. Verification example (Python):

```python
import hashlib, hmac, time

def verify(secret: str, header: str, body: bytes, tolerance: int = 300) -> bool:
    parts = dict(item.split("=", 1) for item in header.split(","))
    timestamp, signature = int(parts["t"]), parts["v1"]
    if abs(time.time() - timestamp) > tolerance:
        return False
    expected = hmac.new(secret.encode(), f"{timestamp}.".encode() + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)
```

## App API (used by the web client)

Authenticate with the JWT from login: `Authorization: Bearer <access_token>`.

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register` | `{name, phone_number, password, confirm_password}` → `{access_token, token_type, expires_in, user}`. 409 `phone_taken`. 10/hour per IP. |
| POST | `/auth/login` | `{phone_number, password}`. 401 `invalid_credentials` (same answer for unknown numbers). 30 per 5 min per IP, 10 per 5 min per number. |
| POST | `/auth/demo-login` | `{phone_number}` of a demo account. 404 unless `DEMO_MODE=true`. |
| POST | `/auth/logout` | Revokes the token and disconnects its sockets. 204. |
| GET | `/auth/me` | Current user. |
| GET | `/config` | Public: `{demo_mode, demo_accounts}`. |
| GET / PATCH | `/users/me` | Profile: `name`, `status_text`, `profile_picture` (https URL). |
| GET | `/users/search?q=` | A number → exact match with full number. ≥ 3 letters → name match, numbers masked unless you already share a chat. 30/min. |
| GET | `/users/{id}` | Contact card. |
| POST / DELETE | `/users/{id}/block` | Block / unblock. Blocked pairs can't message or see each other's typing. |
| GET | `/conversations` | Chats with last message and unread count, newest first. |
| POST | `/conversations` | `{user_id}` → the direct chat with that user (created once, reused after). |
| GET | `/conversations/{id}` | One chat. 404 if you're not in it. |
| GET | `/conversations/{id}/messages?before=&limit=` | Newest page first; `next_cursor` pages back. limit ≤ 100. |
| POST | `/conversations/{id}/messages` | `{content, client_id?}`. HTTP fallback for sending; same rules as the socket. 403 `read_only` for app chats that don't accept replies, `blocked`. |
| POST | `/conversations/{id}/voice?client_id=&duration_ms=&caption=` | Body = the recorded audio (same types and limits as the integration endpoint). Returns the message (`message_type: "voice"`, `metadata` = `{media_id, mime_type, size_bytes, duration_ms}`). |
| GET | `/media/{media_id}` | Audio of a voice note in one of your chats. |
| POST | `/conversations/{id}/read` | Marks everything addressed to you there as read. 204. |
| GET | `/messages/pending?after=&limit=` | Messages to you still `sent` (missed while offline). |
| POST | `/messages/delivered` | `{message_ids}` → acknowledge delivery. |

### Admin (role `admin`)

| Method | Path | |
|---|---|---|
| GET / POST | `/integrations` | List (with key counts, messages sent, last use) / create `{name, description?, icon?, accepts_replies?}`. 409 `name_taken`. |
| GET / PATCH | `/integrations/{id}` | Detail with keys and request counts / update, including `is_active` and `accepts_replies`. |
| POST | `/integrations/{id}/api-keys` | `{name}` → key metadata plus `key` (plaintext, shown once). |
| DELETE | `/integrations/{id}/api-keys/{key_id}` | Revoke. |
| GET / POST | `/integrations/{id}/webhooks` | List / create `{endpoint_url, events}` → includes `secret` once. |
| DELETE | `/integrations/{id}/webhooks/{webhook_id}` | Remove. |
| GET | `/integrations/{id}/webhook-deliveries?page=&page_size=` | Delivery attempts and results. |
| GET | `/admin/overview` | Counts and recent API activity, straight from the database. |
| GET | `/admin/api-logs?integration_id=&outcome=success\|failure&page=&page_size=` | Notification API requests. |
| GET | `/admin/message-logs?integration_id=&status=&page=&page_size=` | Notifications and their delivery state. |

## Socket.IO

Connect to the backend origin (same host as the API, path `/socket.io`) with `auth: { token: "<access_token>" }`. Invalid or expired tokens are refused with `connect_error` (`invalid_token`, `token_expired`, `not_authenticated`).

Client → server:

| Event | Payload | Ack |
|---|---|---|
| `message:send` | `{conversation_id, content, client_id}` | `{ok: true, message}` or `{ok: false, error: {code, message}}` |
| `message:delivered` | `{message_ids: [...]}` | |
| `message:read` | `{conversation_id}` | |
| `typing:start` / `typing:stop` | `{conversation_id}` | |

Server → client:

| Event | Payload |
|---|---|
| `message:new` | a message object (also sent to the sender's other tabs) |
| `message:delivered` | `{conversation_id, message_ids, delivered_at}` |
| `message:read` | `{conversation_id, message_ids, read_at}` |
| `typing:start` / `typing:stop` | `{conversation_id, user_id}` |
| `user:online` | `{user_id}` |
| `user:offline` | `{user_id, last_seen}` |
| `conversation:updated` | `{conversation_id}` |
| `session:expired` | `{}`, then the server disconnects |

Message object: `id, conversation_id, sender_user_id | sender_integration_id, recipient_user_id, message_type (text|notification), content, metadata, status (sent|delivered|read), client_id, created_at, delivered_at, read_at`.
