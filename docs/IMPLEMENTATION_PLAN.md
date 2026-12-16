# WoozApp — Implementation Plan

Living document. Updated as phases complete.

## Repository inspection (start of work)

- Repository was **empty** (no files, not a git repository). No existing code to reuse or preserve.
- Toolchain available locally: Python 3.13, Node 22 / npm 10, PostgreSQL 17 binaries. Docker CLI present, daemon not running
  (compose file validated with `docker compose config`; images never built).
- Local PostgreSQL service requires a password that was not available, so development/testing uses a
  private throwaway cluster (`initdb` with trust auth on port 55432) that does not touch the existing server.

## Architecture decisions

| Decision | Choice | Why |
|---|---|---|
| Layout | Monorepo: `frontend/`, `backend/`, `docs/` | Matches Vercel (`rootDir=frontend`) and Render (`rootDir=backend`). |
| DB access | SQLAlchemy 2.0 **async** + `asyncpg` | Socket.IO handlers are async; asyncpg works on Windows (psycopg async needs a selector loop) and with Supabase session pooler (prepared statements supported). |
| Migrations | Alembic (async env) with a Postgres advisory lock | Free Render plan has no `preDeployCommand`; the lock makes concurrent `alembic upgrade` runs serialize safely. |
| ASGI | `socketio.ASGIApp(sio, other_asgi_app=fastapi_app)` exported as `app.main:asgi_app` | One process serves HTTP and Socket.IO. |
| Passwords | Argon2id (`argon2-cffi`) | Spec. |
| API keys | `wz_live_<43 url-safe chars>`; stored as HMAC-SHA256(pepper, key) | Keys are high-entropy, so a keyed fast hash is appropriate and allows indexed lookup. |
| Auth tokens | Short-lived JWT (HS256) in `sessionStorage`; Socket.IO auth payload | Cross-origin Vercel↔Render; no cookies needed. Logout adds the token's `jti` to an in-memory denylist and drops its sockets. |
| Rate limiting | In-memory sliding window | Single instance; no Redis required. Documented upgrade path. |
| Presence | In-memory `user_id → {sid}` registry; `last_seen` persisted | Single instance. Multi-instance needs Redis manager + shared presence. |
| Offline sync | Status-based: `GET /messages/pending` returns undelivered messages (cursor-paginated); client acks → `delivered` | Avoids the timestamp-cursor race where a slow transaction commits "in the past". |
| Dedup | Direct/integration conversations have a unique `dedupe_key`; user messages carry a client id unique per sender; integration API uses `idempotency_records` | DB-level guarantees, not just app checks. |
| Error shape | `{"success": false, "error": {"code", "message"}}` everywhere | Consistent client handling; never leaks internals. |
| Frontend | React 19 + Vite + TS + Tailwind v4 + TanStack Query + React Router + RHF + Zod + socket.io-client | Spec. |

## Phases

- [x] Phase 1 — Foundation: models, migrations, config, health, auth.
- [x] Phase 2 — Frontend shell: branding, auth pages, chat layout.
- [x] Phase 3 — Messaging: Socket.IO, persistence, presence, typing, receipts, sync.
- [x] Phase 4 — Integration API: keys, notify, bulk, idempotency, status.
- [x] Phase 5 — Developer console: overview, integrations, keys, logs, docs.
- [x] Phase 6 — Hardening: authz audit, rate limits, tests.
- [ ] Phase 7 — Deployment: config and docs are written; **the actual Supabase / Render / Vercel deployment has not been done** (needs the owner's accounts — see Blockers).

Details of what was verified for each phase are in the "Status" section at the end.

## Status (2026-12-16)

### Verified

| What | How |
|---|---|
| Schema and migrations | `alembic upgrade head` on an empty DB; `alembic check` reports no drift; downgrade to base and back; RLS enabled on every table. |
| Backend behaviour | `pytest`: 64 tests against a real Uvicorn server, real Socket.IO clients and real Postgres. Auth and expiry, search and masking, blocking, conversation dedupe, socket auth, sent → delivered → read, multi-tab presence, offline sync and paging, typing, forged sender/status ignored, logout disconnects sockets, notification API end to end, key hashing, revoked/inactive keys, cross-integration isolation, idempotency including concurrent duplicates, bulk, rate limits, logs, signed webhooks with retries and no duplicates. |
| Backend lint | `ruff check` and `ruff format --check` clean. |
| Frontend behaviour | `vitest`: 20 tests (registration, login, demo login, protected routes, session expiry, chat list loading/error/retry, contact search, sending with ack, failed send + retry with the same client id, incoming messages + delivery ack + mark read, unread counts, receipts, presence/typing, read-only app chats, not-found chat). |
| Frontend build | `eslint`, `tsc --noEmit`, `vite build` clean; production bundle contains no localhost URL and no secrets. |
| Real browsers | Local backend + Vite, two Chromium sessions (Abhishek, Rahul) plus an admin: search by number, start chat, live delivery, grey → blue ticks, typing indicator, reply, app-notification chat (read-only footer), mobile 390 px list and chat, developer console (overview, integration detail, one-time key dialog, docs, message logs). `scripts/demo_notification.py` → 201, notification appeared live in the recipient's open browser. |
| Design detector | `impeccable detect` over `frontend/src`: no findings. |

### Not verified / outstanding

- **Deployment.** Nothing has been deployed. Supabase connectivity (session pooler, TLS), Render's Python runtime and `render.yaml` blueprint, and the Vercel build were not exercised against the real services. The steps are in [DEPLOYMENT.md](DEPLOYMENT.md).
- **Docker.** `backend/Dockerfile` was never built (daemon not running); `docker-compose.yml` only passed `docker compose config`.
- Browser testing used Chromium only, not Safari/Firefox or real phones.
- No load testing.

### Known limitations

- Single instance only: presence, rate-limit counters and the logout denylist are in memory. A restart resets them; a logged-out token is accepted again until it expires (≤ 60 min). Scaling path in [ARCHITECTURE.md](ARCHITECTURE.md).
- Per-IP rate limits (register, login) rely on `X-Forwarded-For` via Uvicorn's `--forwarded-allow-ips='*'`, which a client can spoof; the per-phone login limit and per-key API limit don't depend on it.
- No refresh tokens: sessions last `ACCESS_TOKEN_EXPIRE_MINUTES` (60), then the user logs in again.
- Logs and idempotency records have no automatic retention (SQL in [DATABASE.md](DATABASE.md)).
- Text messages and voice notes only (no images, files, groups, editing or deleting). Voice notes were added on 2026-12-16.
- The main JS chunk is ~520 kB (163 kB gzipped); Vite prints a size warning. The developer console is already split out.

### Blockers (need the project owner)

1. A Supabase project and its session-pooler connection string.
2. A Render account connected to the Git repository (Blueprint deploy), with `DATABASE_URL`, `ADMIN_PHONE`, `ADMIN_PASSWORD`, `CORS_ORIGINS`.
3. A Vercel project with root directory `frontend` and `VITE_API_BASE_URL` / `VITE_SOCKET_URL`.
4. The repository is not a git repository yet; it needs `git init` and a push to a host Render and Vercel can read.
