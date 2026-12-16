import asyncio
import logging
import time
from contextlib import asynccontextmanager

import socketio
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func, text, update
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1 import admin, auth, conversations, integrations, users
from app.core.config import settings
from app.core.errors import AppError
from app.database.session import SessionLocal, engine
from app.models import ApiRequestLog, User
from app.services import webhooks
from app.socket import handlers as _socket_handlers  # noqa: F401  (registers the Socket.IO events)
from app.socket.server import presence, sio

logging.basicConfig(level=settings.LOG_LEVEL, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("woozapp")


@asynccontextmanager
async def lifespan(_: FastAPI):
    stop = asyncio.Event()
    dispatcher = asyncio.create_task(webhooks.run_dispatcher(stop))
    log.info("WoozApp API started (env=%s)", settings.APP_ENV)
    yield
    stop.set()
    await dispatcher
    online = presence.online_user_ids()
    if online:  # users connected at shutdown were last seen now
        async with SessionLocal() as db:
            await db.execute(update(User).where(User.id.in_(online)).values(last_seen=func.now()))
            await db.commit()
    await engine.dispose()


app = FastAPI(title="WoozApp API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.CORS_ORIGIN_REGEX or None,
    allow_credentials=False,  # bearer tokens, no cookies
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
    expose_headers=["Idempotent-Replayed", "Retry-After"],
    max_age=600,
)

INTEGRATION_API_PREFIX = "/api/v1/integrations/messages"


@app.middleware("http")
async def log_integration_api_requests(request: Request, call_next):
    """Record every external-API call (never headers or bodies, so no credentials are logged)."""
    if not request.url.path.startswith(INTEGRATION_API_PREFIX):
        return await call_next(request)
    start = time.perf_counter()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        return response
    finally:
        # Route template (no ids in the path). Newer FastAPI stores it relative to the /api/v1 include.
        endpoint = getattr(request.scope.get("route"), "path", None) or request.url.path
        if not endpoint.startswith("/api/"):
            endpoint = "/api/v1" + endpoint
        try:
            async with SessionLocal() as db:
                db.add(
                    ApiRequestLog(
                        integration_id=getattr(request.state, "integration_id", None),
                        api_key_id=getattr(request.state, "api_key_id", None),
                        endpoint=endpoint[:200],
                        method=request.method,
                        response_status=status,
                        duration_ms=int((time.perf_counter() - start) * 1000),
                        error_code=getattr(request.state, "error_code", None),
                    )
                )
                await db.commit()
        except Exception:
            log.exception("could not write API request log")


def _error(status: int, code: str, message: str, **extra) -> JSONResponse:
    return JSONResponse({"success": False, "error": {"code": code, "message": message, **extra}}, status_code=status)


@app.exception_handler(AppError)
async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    request.state.error_code = exc.code
    response = JSONResponse(exc.to_dict(), status_code=exc.status_code)
    if exc.retry_after:
        response.headers["Retry-After"] = str(exc.retry_after)
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    if any(e.get("type") == "json_invalid" for e in errors):
        request.state.error_code = "invalid_payload"
        return _error(400, "invalid_payload", "Request body is not valid JSON")
    # Never echo `input` back: it may contain a password.
    details = [
        {"field": ".".join(str(p) for p in e["loc"] if p != "body"), "message": e["msg"].removeprefix("Value error, ")}
        for e in errors
    ]
    request.state.error_code = "validation_error"
    first = details[0]
    message = f"{first['field']}: {first['message']}" if first["field"] else first["message"]
    return _error(422, "validation_error", message, details=details)


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    codes = {404: "not_found", 405: "method_not_allowed", 401: "not_authenticated", 403: "forbidden"}
    message = exc.detail if isinstance(exc.detail, str) else "Request failed"
    return _error(exc.status_code, codes.get(exc.status_code, "http_error"), message)


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    log.exception("Unhandled error on %s %s", request.method, request.url.path)
    return _error(500, "internal_error", "An unexpected error occurred")


@app.get("/health", tags=["health"])
async def health() -> dict:
    """Liveness: the process is up. Used by Render's health check (does not depend on the DB)."""
    return {"status": "ok"}


@app.get("/health/ready", tags=["health"])
async def ready() -> JSONResponse:
    """Readiness: the database answers."""
    try:
        async with SessionLocal() as db:
            await db.execute(text("SELECT 1"))
    except Exception:
        log.exception("readiness check failed")
        return JSONResponse({"status": "unavailable", "database": "error"}, status_code=503)
    return JSONResponse({"status": "ready", "database": "ok"})


for router in (auth.router, auth.config_router, users.router, conversations.router, integrations.router, admin.router):
    app.include_router(router, prefix="/api/v1")

# One ASGI app: /socket.io/* goes to Socket.IO, everything else to FastAPI.
asgi_app = socketio.ASGIApp(sio, other_asgi_app=app, socketio_path="socket.io")
