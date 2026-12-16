"""Create the initial administrator and (optionally) the demo accounts. Safe to re-run.

    python -m app.scripts.seed            # admin from ADMIN_PHONE / ADMIN_PASSWORD, demo users if SEED_DEMO_DATA=true
    python -m app.scripts.seed --demo     # also seed demo users regardless of SEED_DEMO_DATA

Credentials come only from environment variables; nothing is hardcoded.
"""

import asyncio
import sys

from sqlalchemy import select

from app.core.config import settings
from app.core.phone import normalize_phone
from app.core.security import hash_password
from app.database.session import SessionLocal, engine
from app.models import User


async def ensure_user(db, name: str, phone: str, password: str, role: str) -> str:
    phone = normalize_phone(phone)
    user = await db.scalar(select(User).where(User.phone_number == phone))
    if user:
        if user.role != role and role == "admin":
            user.role = "admin"
            return f"promoted existing {phone} to admin"
        return f"exists: {name} ({phone})"
    db.add(User(name=name, phone_number=phone, password_hash=hash_password(password), role=role))
    return f"created {role}: {name} ({phone})"


async def main(demo: bool) -> int:
    report = []
    async with SessionLocal() as db:
        if settings.ADMIN_PHONE and settings.ADMIN_PASSWORD:
            if len(settings.ADMIN_PASSWORD) < 12:
                print("ADMIN_PASSWORD must be at least 12 characters", file=sys.stderr)
                return 1
            report.append(
                await ensure_user(db, settings.ADMIN_NAME, settings.ADMIN_PHONE, settings.ADMIN_PASSWORD, "admin")
            )
        else:
            report.append("skipped admin: set ADMIN_PHONE and ADMIN_PASSWORD")
        if demo:
            if len(settings.DEMO_PASSWORD) < 8:
                print("DEMO_PASSWORD must be set (>= 8 characters) to seed demo users", file=sys.stderr)
                return 1
            for name, phone in settings.demo_users:
                report.append(await ensure_user(db, name, phone, settings.DEMO_PASSWORD, "user"))
        await db.commit()
    await engine.dispose()
    print("\n".join(report))
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main(demo=settings.SEED_DEMO_DATA or "--demo" in sys.argv)))
