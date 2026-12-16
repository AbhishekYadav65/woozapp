"""Test harness: migrates an isolated *_test database, runs the real ASGI app (FastAPI + Socket.IO)
under uvicorn in a background thread, and talks to it over HTTP and WebSocket like a client would."""

import asyncio
import os
import socket
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit

os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL", "postgresql://postgres@localhost:55432/woozapp_test")
os.environ.update(
    APP_ENV="test",
    JWT_SECRET="test-jwt-secret-" + "x" * 32,
    API_KEY_PEPPER="test-pepper-" + "y" * 32,
    CORS_ORIGINS="http://localhost:5173",
    DEMO_MODE="true",
    DEMO_PASSWORD="demo-password",
    LOG_LEVEL="WARNING",
)

import asyncpg  # noqa: E402
import httpx  # noqa: E402
import pytest  # noqa: E402
import socketio  # noqa: E402
import uvicorn  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

DB_URL = os.environ["DATABASE_URL"]
if not urlsplit(DB_URL).path.rstrip("/").endswith("_test"):
    raise RuntimeError(f"Refusing to run destructive tests against a non-test database: {urlsplit(DB_URL).path}")

TABLES = (
    "webhook_deliveries, webhooks, idempotency_records, api_request_logs, blocks, api_keys, media, messages, "
    "conversation_participants, conversations, integrations, users"
)
PASSWORD = "correct-horse-battery"


async def _reset_schema() -> None:
    conn = await asyncpg.connect(DB_URL)
    try:
        await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    finally:
        await conn.close()


@pytest.fixture(scope="session")
def database():
    asyncio.run(_reset_schema())
    command.upgrade(Config(str(Path(__file__).parent.parent / "alembic.ini")), "head")
    return DB_URL


@pytest.fixture(scope="session")
def server(database):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    srv = uvicorn.Server(uvicorn.Config("app.main:asgi_app", host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    deadline = time.time() + 15
    while not srv.started:
        if time.time() > deadline:
            raise RuntimeError("test server did not start")
        time.sleep(0.05)
    yield f"http://127.0.0.1:{port}"
    srv.should_exit = True
    thread.join(timeout=10)


@pytest.fixture(autouse=True)
async def clean(database):
    from app.core.ratelimit import limiter

    conn = await asyncpg.connect(DB_URL)
    try:
        await conn.execute(f"TRUNCATE {TABLES} RESTART IDENTITY CASCADE")
    finally:
        await conn.close()
    limiter.reset()


@pytest.fixture
async def db():
    conn = await asyncpg.connect(DB_URL)
    yield conn
    await conn.close()


@pytest.fixture
async def http(server):
    async with httpx.AsyncClient(base_url=server, timeout=10) as client:
        yield client


class TestUser:
    def __init__(self, data: dict):
        self.token: str = data["access_token"]
        self.id: str = data["user"]["id"]
        self.phone: str = data["user"]["phone_number"]
        self.name: str = data["user"]["name"]

    @property
    def headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}


_phone_counter = iter(range(10_000))


def next_phone() -> str:
    return f"+9198{next(_phone_counter):08d}"


@pytest.fixture
def make_user(http):
    async def _make(name: str | None = None, phone: str | None = None) -> TestUser:
        phone = phone or next_phone()
        r = await http.post(
            "/api/v1/auth/register",
            json={
                "name": name or f"User {phone[-4:]}",
                "phone_number": phone,
                "password": PASSWORD,
                "confirm_password": PASSWORD,
            },
        )
        assert r.status_code == 201, r.text
        return TestUser(r.json())

    return _make


@pytest.fixture
def make_admin(make_user, db):
    async def _make() -> TestUser:
        user = await make_user("Admin")
        await db.execute("UPDATE users SET role = 'admin' WHERE id = $1", uuid.UUID(user.id))
        return user

    return _make


@pytest.fixture
def api_key(http, make_admin):
    """Returns (integration dict, plaintext key, admin user)."""

    async def _make(name: str = "Examination Portal"):
        admin = await make_admin()
        r = await http.post(
            "/api/v1/integrations", json={"name": name, "description": "Exam reminders"}, headers=admin.headers
        )
        assert r.status_code == 201, r.text
        integration = r.json()
        r = await http.post(
            f"/api/v1/integrations/{integration['id']}/api-keys", json={"name": "default"}, headers=admin.headers
        )
        assert r.status_code == 201, r.text
        return integration, r.json()["key"], admin

    return _make


class SocketClient:
    """A Socket.IO client that records every server event it receives."""

    EVENTS = (
        "message:new",
        "message:delivered",
        "message:read",
        "typing:start",
        "typing:stop",
        "user:online",
        "user:offline",
        "conversation:updated",
        "session:expired",
    )

    def __init__(self):
        self.sio = socketio.AsyncClient(reconnection=False)
        self.events: dict[str, asyncio.Queue] = {e: asyncio.Queue() for e in self.EVENTS}
        for event in self.EVENTS:
            self.sio.on(event, self._recorder(event))

    def _recorder(self, event):
        async def record(data):
            await self.events[event].put(data)

        return record

    async def connect(self, url: str, token: str | None):
        await self.sio.connect(url, auth={"token": token} if token else None, transports=["websocket"], wait_timeout=5)
        return self

    async def next(self, event: str, wait: float = 5):
        return await asyncio.wait_for(self.events[event].get(), wait)

    async def none(self, event: str, wait: float = 0.5) -> bool:
        try:
            await asyncio.wait_for(self.events[event].get(), wait)
            return False
        except TimeoutError:
            return True

    async def call(self, event: str, data):
        return await self.sio.call(event, data, timeout=5)

    async def close(self):
        if self.sio.connected:
            await self.sio.disconnect()


@pytest.fixture
async def connect(server):
    clients: list[SocketClient] = []

    async def _connect(user: TestUser | None = None, token: str | None = None) -> SocketClient:
        client = SocketClient()
        clients.append(client)
        return await client.connect(server, token if token is not None else user.token if user else None)

    yield _connect
    for c in clients:
        await c.close()
    await asyncio.sleep(0.1)  # let the server process disconnects before the next test truncates
