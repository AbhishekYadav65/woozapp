import phonenumbers

from app.core.config import settings


def normalize_phone(raw: str, region: str | None = None) -> str:
    """Return the E.164 form of `raw` or raise ValueError. Numbers without '+' use DEFAULT_PHONE_REGION."""
    try:
        parsed = phonenumbers.parse(raw.strip(), region or settings.DEFAULT_PHONE_REGION)
    except phonenumbers.NumberParseException as exc:
        raise ValueError("Invalid phone number") from exc
    if not phonenumbers.is_valid_number(parsed):
        raise ValueError("Invalid phone number")
    return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)


def mask_phone(e164: str) -> str:
    """+919876543210 -> +91••••••3210"""
    if len(e164) <= 7:
        return e164
    return e164[:3] + "•" * (len(e164) - 7) + e164[-4:]
