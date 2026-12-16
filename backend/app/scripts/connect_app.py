"""Connect an application to WoozApp in one step: a two-way integration, an API key and a webhook.

    python -m app.scripts.connect_app --name SonaSaakshi --webhook-url http://localhost:8000/webhooks/woozapp

Prints the API key and webhook secret once (only their hashes / the signing secret are stored), in the
form the application's .env expects. Re-running for an existing name adds a new key and, if the URL is
new, a new webhook; it never prints an old secret again.
"""

import argparse
import asyncio
import secrets
import sys

from sqlalchemy import select

from app.core.security import api_key_display_prefix, generate_api_key, hash_api_key
from app.database.session import SessionLocal, engine
from app.models import ApiKey, Integration, Webhook
from app.schemas import ALL_WEBHOOK_EVENTS


async def main(name: str, description: str, icon: str, webhook_url: str | None, env_prefix: str) -> int:
    async with SessionLocal() as db:
        integration = await db.scalar(select(Integration).where(Integration.name == name))
        if integration is None:
            integration = Integration(
                name=name, description=description, icon=icon or name[0].upper(), accepts_replies=True
            )
            db.add(integration)
            await db.flush()
            print(f"created integration {name!r} (two-way)")
        else:
            integration.accepts_replies = True
            integration.is_active = True
            print(f"integration {name!r} exists; replies allowed")

        raw_key = generate_api_key()
        db.add(
            ApiKey(
                integration_id=integration.id,
                name="connect_app",
                key_prefix=api_key_display_prefix(raw_key),
                key_hash=hash_api_key(raw_key),
            )
        )

        secret = None
        if webhook_url:
            hook = await db.scalar(
                select(Webhook).where(Webhook.integration_id == integration.id, Webhook.endpoint_url == webhook_url)
            )
            if hook is None:
                secret = "whsec_" + secrets.token_urlsafe(24)
                db.add(
                    Webhook(
                        integration_id=integration.id,
                        endpoint_url=webhook_url,
                        secret=secret,
                        subscribed_events=list(ALL_WEBHOOK_EVENTS),
                    )
                )
                print(f"created webhook -> {webhook_url}")
            else:
                hook.subscribed_events = list(ALL_WEBHOOK_EVENTS)
                hook.is_active = True
                print(f"webhook -> {webhook_url} exists; its secret was shown when it was created")
        await db.commit()
    await engine.dispose()

    print("\nAdd these to the application's .env (shown once):")
    print(f"{env_prefix}API_KEY={raw_key}")
    if secret:
        print(f"{env_prefix}WEBHOOK_SECRET={secret}")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--name", required=True, help="shown to users as the chat name, e.g. SonaSaakshi")
    parser.add_argument("--description", default="", help="shown under the chat name")
    parser.add_argument("--icon", default="", help="one or two characters for the avatar")
    parser.add_argument("--webhook-url", help="where replies and delivery receipts are POSTed")
    parser.add_argument("--env-prefix", default="WOOZAPP_", help="variable-name prefix in the printed lines")
    args = parser.parse_args()
    if len(args.name.strip()) < 2:
        sys.exit("--name must be at least 2 characters")
    name, description, icon = args.name.strip(), args.description.strip(), args.icon.strip()[:2]
    sys.exit(asyncio.run(main(name, description, icon, args.webhook_url, args.env_prefix)))
