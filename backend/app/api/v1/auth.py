from fastapi import APIRouter, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from app.api.deps import DB, CurrentUser, client_ip
from app.core.config import settings
from app.core.errors import AppError
from app.core.ratelimit import limiter
from app.core.security import DUMMY_PASSWORD_HASH, create_access_token, hash_password, revoke_token, verify_password
from app.models import User
from app.schemas import DemoLoginIn, LoginIn, PublicConfigOut, RegisterIn, TokenOut, UserOut
from app.socket.server import disconnect_token

router = APIRouter(prefix="/auth", tags=["auth"])
config_router = APIRouter(tags=["config"])


def _token(user: User) -> TokenOut:
    token, expires_in = create_access_token(user.id)
    return TokenOut(access_token=token, expires_in=expires_in, user=UserOut.model_validate(user))


@router.post("/register", response_model=TokenOut, status_code=201)
async def register(body: RegisterIn, request: Request, db: DB) -> TokenOut:
    limiter.check(f"register:{client_ip(request)}", 10, 3600)
    # Role is never taken from the request: public sign-ups are always plain users.
    user = User(
        name=body.name,
        phone_number=body.phone_number,
        password_hash=await run_in_threadpool(hash_password, body.password),
    )
    db.add(user)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise AppError(409, "phone_taken", "An account with this phone number already exists") from None
    return _token(user)


@router.post("/login", response_model=TokenOut)
async def login(body: LoginIn, request: Request, db: DB) -> TokenOut:
    limiter.check(f"login-ip:{client_ip(request)}", 30, 300)
    limiter.check(f"login-phone:{body.phone_number}", 10, 300)
    user = await db.scalar(select(User).where(User.phone_number == body.phone_number))
    # Verify against a dummy hash for unknown numbers so timing doesn't reveal registration.
    ok = await run_in_threadpool(verify_password, body.password, user.password_hash if user else DUMMY_PASSWORD_HASH)
    if user is None or not ok or not user.is_active:
        raise AppError(401, "invalid_credentials", "Incorrect phone number or password")
    return _token(user)


@router.post("/demo-login", response_model=TokenOut)
async def demo_login(body: DemoLoginIn, request: Request, db: DB) -> TokenOut:
    if not settings.DEMO_MODE:
        raise AppError(404, "not_found", "Not found")
    limiter.check(f"demo-login:{client_ip(request)}", 30, 300)
    if body.phone_number not in {phone for _, phone in settings.demo_users}:
        raise AppError(403, "not_demo_account", "One-click login is only available for demo accounts")
    user = await db.scalar(select(User).where(User.phone_number == body.phone_number, User.role == "user"))
    if user is None or not user.is_active:
        raise AppError(404, "not_found", "Demo account has not been seeded")
    return _token(user)


@router.post("/logout", status_code=204)
async def logout(request: Request, user: CurrentUser) -> Response:
    payload = request.state.token_payload
    revoke_token(payload["jti"], payload["exp"])
    await disconnect_token(user.id, payload["jti"])
    return Response(status_code=204)


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser) -> User:
    return user


@config_router.get("/config", response_model=PublicConfigOut)
async def public_config() -> PublicConfigOut:
    accounts = [{"name": n, "phone_number": p} for n, p in settings.demo_users] if settings.DEMO_MODE else []
    return PublicConfigOut(demo_mode=settings.DEMO_MODE, demo_accounts=accounts)
