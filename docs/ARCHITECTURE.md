# Architecture

```
 Browser (React SPA on Vercel)                       External application
   │  HTTPS: REST /api/v1 (Bearer JWT)                 │  HTTPS: /api/v1/integrations/* (Bearer wz_live_ key)
   │  WSS:   Socket.IO (JWT in the auth payload)       │
   ▼                                                   ▼
 ┌──────────────────── one ASGI app on Render (app.main:asgi_app) ─────────────────────┐
 │ socketio.ASGIApp ── Socket.IO server (rooms per user, presence, typing, receipts)   │
 │        └── FastAPI ── REST routes, API-key auth, request logging, error envelopes   │
 │ background task: webhook dispatcher (leases due deliveries, retries with backoff)    │
 └──────────────────────────────────────┬───────────────────────────────────────────────┘
                                        │ asyncpg (SQLAlchemy 2 async), TLS
                                        ▼
                         PostgreSQL on Supabase (source of truth)
```

One process serves both REST and WebSockets, so a message written by a REST call (notification API, HTTP fallback send) can be pushed to sockets in the same process without a broker.

## Message lifecycle

1. **Send.** A user sends over the socket (`message:send`, acknowledged) or over HTTP. An integration sends over HTTP. The server checks membership, blocks and read-only channels, takes the sender from the authenticated session, and **commits the row with `status='sent'` before emitting anything**.
2. **Push.** `message:new` goes to the recipient's room (every tab and device of theirs) and to the sender's other tabs.
3. **Delivered.** A recipient client that receives a message acknowledges it (`message:delivered`, or `POST /messages/delivered`). The server updates only rows where that user is the recipient and the status is still `sent`, then tells the sender (`message:delivered`).
4. **Read.** Opening a chat while the page is visible calls `POST /conversations/{id}/read` (or `message:read`). Every unread message to that user in that conversation becomes `read`; senders get `message:read`.
5. **Webhooks.** For integration messages, each transition enqueues a `message.sent / delivered / read` event in the same transaction as the status change.

Statuses only move forward (`sent → delivered → read`); the update statements enforce that, so replays and races can't move a message backwards.

## Offline and reconnects

- Socket.IO reconnects with backoff. On every (re)connect the client pages through `GET /messages/pending` (messages to it still `sent`), acknowledges them, refetches the open views, and resends any messages still pending in its outbox.
- Unsent messages carry a `client_id` (UUID). The server stores it with a unique index per sender, so a resend after a lost acknowledgement returns the original message instead of creating a second one.
- If the socket is down, sending falls back to HTTP with the same `client_id`.
- When a session expires or is logged out, the server disconnects that token's sockets and the client signs out with a notice.

## Presence and typing

The server counts sockets per user. The first connection marks a user online and tells their contacts (people they share a direct chat with); the last disconnect stores `last_seen` and announces it. Typing events go only to the other participant of a direct chat, are rate limited, and expire on the client after 6 seconds without a `typing:stop`.

## Authentication

- Users: Argon2id password hashes; HS256 JWTs with `sub`, `jti`, `exp`, `iss`, `type=access`. Logout adds the `jti` to an in-memory denylist until the token's expiry and disconnects its sockets.
- Sockets: the JWT is sent in the Socket.IO `auth` payload (not the URL, so it never reaches access logs) and checked on connect; every event re-checks expiry and revocation.
- Integrations: `Authorization: Bearer wz_live_<secret>`. The server stores `HMAC-SHA256(pepper, key)` and looks keys up by that hash. Revoked keys and inactive integrations get 403. User JWTs and API keys are not interchangeable.
- Roles: public registration always creates `user`. Admins are created only by the seed script from environment variables.

## Idempotency (notification API)

A request with `Idempotency-Key` first inserts an `idempotency_records` row inside the same transaction as the message. A concurrent duplicate blocks on the unique index until the first commits, then reads its stored response (`Idempotent-Replayed: true`). The same key with a different body gets 409. Only successful responses are stored, so a failed request can be retried with the same key.

## Single-instance state (and how to scale past it)

These live in process memory, which is correct for one instance (the Render blueprint pins `numInstances: 1`):

| State | Effect of a restart | To run several instances |
|---|---|---|
| Socket rooms and presence | clients reconnect and resync; presence rebuilds | `socketio.AsyncRedisManager` + presence counts in Redis |
| Rate-limit windows | counters reset | Redis or a Postgres-backed limiter |
| Logout denylist | a logged-out token works again until it expires (≤ 60 min by default) | Redis set with TTL, or a `revoked_tokens` table |

Webhook dispatch is already multi-instance safe (`FOR UPDATE SKIP LOCKED` leases), as are migrations (advisory lock).

## Frontend

- Server state lives in TanStack Query. Socket events patch the cache directly (new messages, receipts, unread counts, list order) instead of refetching, with a status rank so an older event can never downgrade a tick.
- Messages not yet confirmed live in an outbox in the realtime provider and render as pending, then failed with Retry / Delete.
- The developer console is a lazily loaded chunk, so the chat bundle doesn't carry it.
- Only `VITE_API_BASE_URL` and `VITE_SOCKET_URL` are compiled in. No secrets reach the browser.

## Key decisions

| Decision | Why |
|---|---|
| asyncpg driver | Async SQLAlchemy with the most mature Postgres driver; works with Supabase's session pooler. |
| Session pooler, port 5432 | IPv4-reachable from Render; keeps session semantics (advisory locks, prepared statements) that the transaction pooler (6543) breaks. |
| RLS on, no policies, grants revoked from `anon`/`authenticated` | Supabase exposes `public` tables over its Data API; this closes it. The backend connects as the owner and isn't affected. |
| `sessionStorage` for the JWT | Survives reloads, isolated per tab (two demo users in two tabs), cleared on close; short token lifetime limits exposure. No refresh tokens. |
| Status-based offline sync instead of per-device cursors | "Not yet delivered to this user" is exactly the set a reconnecting client needs; no extra table. |
