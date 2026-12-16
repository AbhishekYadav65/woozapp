"""Send one WoozApp notification, the way an external application would.

Standard library only, so it runs anywhere Python 3.10+ does:

    WOOZAPP_API_URL=https://<your-backend>.onrender.com/api/v1 \
    WOOZAPP_API_KEY=wz_live_... \
    WOOZAPP_TO=+919876543211 \
    python scripts/demo_notification.py

Optional: WOOZAPP_MESSAGE (text), WOOZAPP_IDEMPOTENCY_KEY (defaults to a fresh UUID).
"""

import json
import os
import sys
import urllib.error
import urllib.request
import uuid

DEFAULT_MESSAGE = "Your examination is scheduled for today at 10:00 AM. Please arrive 15 minutes early."


def main() -> int:
    missing = [name for name in ("WOOZAPP_API_URL", "WOOZAPP_API_KEY", "WOOZAPP_TO") if not os.environ.get(name)]
    if missing:
        print(f"Set {', '.join(missing)} first (see the docstring at the top of this file).", file=sys.stderr)
        return 2

    url = os.environ["WOOZAPP_API_URL"].rstrip("/") + "/integrations/messages"
    body = {
        "to": os.environ["WOOZAPP_TO"],
        "message": os.environ.get("WOOZAPP_MESSAGE") or DEFAULT_MESSAGE,
        "type": "notification",
        "metadata": {"source": "demo_script", "category": "exam_reminder", "reference_id": "EXAM-2026-001"},
    }
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        method="POST",
        headers={
            "Authorization": f"Bearer {os.environ['WOOZAPP_API_KEY']}",
            "Content-Type": "application/json",
            "Idempotency-Key": os.environ.get("WOOZAPP_IDEMPOTENCY_KEY") or str(uuid.uuid4()),
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:  # free-tier backends can take ~1 min to wake
            status, payload = response.status, json.load(response)
    except urllib.error.HTTPError as error:
        status, payload = error.code, json.loads(error.read() or b"{}")
    except urllib.error.URLError as error:
        print(f"Could not reach {url}: {error.reason}", file=sys.stderr)
        return 1

    print(f"HTTP {status}")
    print(json.dumps(payload, indent=2))
    return 0 if 200 <= status < 300 else 1


if __name__ == "__main__":
    sys.exit(main())
