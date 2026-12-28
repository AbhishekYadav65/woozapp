# WoozApp

A real-time messaging web app with a notification API. People register with a mobile number and chat one-to-one; external applications (an examination portal, a school system) send notifications to a person's number, and those arrive live in a chat named after the application.

[Open the live app](https://woozapp.vercel.app) (the API may take a minute to wake up)

WoozApp is an independent project. It does not use or connect to WhatsApp, Meta, Twilio or Firebase, and it does not send SMS: a phone number is an account identifier and is never verified.

| Part | Stack | Hosted on |
|---|---|---|
| Web app | React 19, TypeScript, Vite, Tailwind CSS 4, TanStack Query, React Hook Form + Zod, Socket.IO client | Vercel |
| API + realtime | Python 3.13, FastAPI, python-socketio, SQLAlchemy 2 (async), Alembic, Argon2id, JWT | Render |
| Database | PostgreSQL (Supabase, used as plain Postgres) | Supabase |

## What it does

- **Accounts**: register with name, mobile number (normalized to E.164, unique) and password; log in and out; sessions expire. Optional one-click demo accounts.
- **Chats**: find people by exact number or by name (masked numbers), start chats, send text and **voice notes** (tap to record in the browser, up to 3 minutes, stored in Postgres), see sent / delivered / read ticks, typing, online and last seen. Block and unblock.
- **Realtime that survives drops**: every message is written to Postgres before anyone is told about it. Clients reconnect on their own, fetch anything they missed, and unsent messages retry without duplicates.
- **Notification API**: `POST /api/v1/integrations/messages` with a `wz_live_…` API key delivers a notification to a registered number; `…/messages/voice` sends a voice note. Idempotency keys, bulk sends, status lookup, rate limits, signed webhooks.
- **Two-way apps**: an integration with *Users can reply* on lets people answer in its chat by text or voice; each reply reaches the application as a signed `message.received` webhook. SonaSaakshi uses this so karigars can ask questions by voice.
- **Developer console** (admins): integrations, API keys (shown once, stored hashed, revocable), webhooks, API and message logs, live counts, built-in API docs.

## Run it locally

Needs Python 3.13, Node 20+ and a PostgreSQL 15+ database (local install, `docker compose up db`, or a Supabase project).

```bash
# 1. Backend
cd backend
python -m venv .venv
.venv/Scripts/activate            # Windows; on macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env              # set DATABASE_URL; for demo users also DEMO_MODE, SEED_DEMO_DATA, DEMO_PASSWORD
alembic upgrade head
python -m app.scripts.seed        # creates the admin (ADMIN_PHONE/ADMIN_PASSWORD) and, if enabled, demo users
uvicorn app.main:asgi_app --reload --port 8000

# 2. Frontend (another terminal)
cd frontend
npm install
npm run dev                       # http://localhost:5173, talks to http://localhost:8000 by default
```

Or with Docker: `docker compose up --build` starts Postgres and the API (demo mode on, local-only credentials in `docker-compose.yml`), then run the frontend as above.

### Try the realtime flow

1. Set `DEMO_MODE=true`, `SEED_DEMO_DATA=true` and `DEMO_PASSWORD` in `backend/.env`, then seed.
2. Open http://localhost:5173 in two browser windows (or a normal and a private window). Click **Abhishek** in one and **Rahul** in the other.
3. As Abhishek: **New chat** → `+91 98765 43211` → send a message. Rahul sees it instantly; Abhishek's ticks go grey (delivered), then blue when Rahul opens the chat.

### Send a notification from "another application"

Log in as the admin, open **Developer console → Integrations**, create "Examination Portal" and generate a key. Then:

```bash
cd backend
WOOZAPP_API_URL=http://localhost:8000/api/v1 \
WOOZAPP_API_KEY=wz_live_... \
WOOZAPP_TO=+919876543211 \
python scripts/demo_notification.py
```

Rahul's browser shows a new **Examination Portal** chat marked *App*, with the notification. Full reference: [docs/API.md](docs/API.md), also inside the app under **Developer console → API docs**.

### Connect SonaSaakshi (two-way, with voice notes)

When running next to SonaSaakshi, use ports 8001 / 5174 for WoozApp (SonaSaakshi uses 8000 / 5173): run the API with `--port 8001`, the web app with `npm run dev -- --port 5174`, set `VITE_API_BASE_URL=http://localhost:8001/api/v1` and `VITE_SOCKET_URL=http://localhost:8001` in `frontend/.env.local`, and add `http://localhost:5174` to `CORS_ORIGINS`. Then, once:

```bash
cd backend
python -m app.scripts.connect_app --name SonaSaakshi --description "Gold job-work record" --icon SS \
  --webhook-url http://localhost:8000/webhooks/woozapp
```

It creates (or updates) the integration with replies on, a fresh API key and a webhook for every event, and prints `WOOZAPP_API_KEY=` and `WOOZAPP_WEBHOOK_SECRET=` for SonaSaakshi's `.env`. Running it again prints a new API key; the webhook secret is printed only when the webhook is first created (delete the webhook in the console to get a new one).

## Tests

```bash
cd backend && pytest          # needs a database named *_test; see below
cd frontend && npm test && npm run lint && npm run typecheck && npm run build
```

The backend suite starts a real Uvicorn server and talks to it over HTTP and Socket.IO, against a real Postgres database. It refuses to run unless the database name ends in `_test`, rebuilds that schema with Alembic, and truncates between tests. Set `DATABASE_URL` (default: `postgresql://postgres@localhost:55432/woozapp_test`). Never point it at production.

## Repository layout

```
backend/
  app/api/v1/        REST routes: auth, users, conversations, integrations (external + admin), admin
  app/socket/        Socket.IO server, auth, presence, event handlers
  app/services/      messaging, integration sends + idempotency, webhooks
  app/core/          settings, security (Argon2id, JWT, API key hashing), phone numbers, rate limits, errors
  app/models/        SQLAlchemy models (one file)
  migrations/        Alembic (the only way the schema changes)
  scripts/demo_notification.py
  tests/
frontend/
  src/pages/         login, register, developer console
  src/components/    chat UI and shared UI
  src/socket/        realtime provider and query-cache updates
docs/                ARCHITECTURE, API, DATABASE, DEPLOYMENT, IMPLEMENTATION_PLAN
render.yaml          Render blueprint for the backend
frontend/vercel.json Vercel config for the web app
```

## Deploying

Step by step for Supabase, Render and Vercel: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Security notes

Passwords are Argon2id hashes. API keys are stored as HMAC-SHA256 hashes with a server-side pepper and shown once. JWTs are signed with a server-only secret and kept in `sessionStorage` (per tab, cleared when the tab closes). CORS is an explicit allowlist, without credentials. Senders, recipients and statuses are always derived on the server, never taken from the client. API request logs never store headers, keys or request bodies. Tables have row-level security enabled with no policies, so Supabase's public Data API cannot read them.
