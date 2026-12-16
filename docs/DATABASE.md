# Database

PostgreSQL 15+ (Supabase in production, any Postgres locally). The schema is defined in `backend/app/models/__init__.py` and changed **only** through Alembic migrations in `backend/migrations/versions/`. `create_all()` is never used.

## Tables

| Table | Purpose | Notable constraints and indexes |
|---|---|---|
| `users` | Accounts | `phone_number` unique (E.164); `role IN ('user','admin')`; `phone_number_verified` always false (no OTP) |
| `integrations` | External applications | `name` unique |
| `api_keys` | Integration keys | `key_hash` unique (HMAC-SHA256, never the key); `key_prefix` for display; `revoked_at` |
| `conversations` | Chats | `conversation_type IN ('direct','integration')`; `integration_id` set exactly for integration chats; `dedupe_key` unique, so one chat per user pair / per integration+user even under concurrent creation |
| `conversation_participants` | Who is in a chat | unique `(conversation_id, user_id)` |
| `messages` | All messages | exactly one of `sender_user_id` / `sender_integration_id`; `status IN ('sent','delivered','read')`; `metadata` JSONB; `idempotency_key` = client id, unique per user sender (partial index); `(conversation_id, created_at, id)` for paging; partial index on unread messages per recipient; `(sender_integration_id, created_at)` for logs |
| `blocks` | Block list | unique `(blocker, blocked)`; no self-blocks |
| `api_request_logs` | Notification API requests | method, endpoint template, status, duration, error code; never headers, keys or bodies; indexed by `created_at` |
| `idempotency_records` | Stored responses for `Idempotency-Key` | unique `(integration_id, key)`; body hash for conflict detection |
| `webhooks` | Webhook endpoints | signing secret, subscribed events |
| `webhook_deliveries` | One row per (webhook, event) | unique `(webhook_id, event_key)` prevents duplicate events; partial index on `next_retry_at` for due deliveries |

Timestamps are `timestamptz`. Message `created_at` uses `clock_timestamp()` so several messages in one transaction still order correctly.

## Migrations

```bash
cd backend
alembic upgrade head                      # apply (takes a Postgres advisory lock, so concurrent starts are safe)
alembic revision --autogenerate -m "..."  # after changing models; review the generated file
alembic check                             # fails if models and migrations disagree
alembic downgrade -1                      # step back (local only)
```

The initial migration also enables row-level security on every table and revokes all privileges from Supabase's `anon` and `authenticated` roles. With no policies, Supabase's auto-generated Data API (PostgREST) cannot read or write anything; the backend connects as the database owner and is unaffected. Keep this for new tables (`lock_down_tables()` in the first migration shows how).

## Seeding

`python -m app.scripts.seed` creates the admin from `ADMIN_PHONE` / `ADMIN_PASSWORD`, and with `SEED_DEMO_DATA=true` (or `--demo`) the demo users from `DEMO_USERS` with `DEMO_PASSWORD`. Existing users are left alone, so it's safe on every start.

## Retention

Logs and idempotency records grow without bound. Nothing deletes them automatically; run something like this periodically (Supabase: Database → Cron, or by hand) if the free tier's 500 MB starts to matter:

```sql
DELETE FROM api_request_logs    WHERE created_at < now() - interval '90 days';
DELETE FROM idempotency_records WHERE created_at < now() - interval '7 days';
DELETE FROM webhook_deliveries  WHERE next_retry_at IS NULL AND created_at < now() - interval '30 days';
```

## Backups

Supabase's free plan has no point-in-time recovery. For a demo, `pg_dump` with the session-pooler connection string is enough:

```bash
pg_dump "postgresql://postgres.<ref>:<password>@<pooler-host>:5432/postgres?sslmode=require" -Fc -f woozapp.dump
```
