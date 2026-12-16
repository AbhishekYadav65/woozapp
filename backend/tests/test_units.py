import pytest

from app.core.errors import AppError
from app.core.phone import mask_phone, normalize_phone
from app.core.ratelimit import RateLimiter
from app.core.security import generate_api_key, hash_api_key, hash_password, verify_password


@pytest.mark.parametrize(
    "raw", ["+919876543210", "+91 98765 43210", "09876543210", "9876543210", "+91-98765-43210", "(+91) 98765 43210"]
)
def test_phone_normalization(raw):
    assert normalize_phone(raw) == "+919876543210"


@pytest.mark.parametrize("raw", ["", "abc", "12", "+91123", "+1 555"])
def test_invalid_phones(raw):
    with pytest.raises(ValueError):
        normalize_phone(raw)


def test_other_regions_need_plus_prefix():
    assert normalize_phone("+1 650 253 0000") == "+16502530000"
    assert normalize_phone("+44 20 7946 0958") == "+442079460958"


def test_mask_phone():
    assert mask_phone("+919876543210") == "+91••••••3210"


def test_password_hashing():
    h = hash_password("s3cret-pass")
    assert h.startswith("$argon2id$") and verify_password("s3cret-pass", h)
    assert not verify_password("wrong", h) and not verify_password("x", "not-a-hash")


def test_api_keys_are_random_and_hashed_with_pepper():
    a, b = generate_api_key(), generate_api_key()
    assert a != b and a.startswith("wz_live_")
    assert hash_api_key(a) == hash_api_key(a) != hash_api_key(b)
    assert len(hash_api_key(a)) == 64 and a not in hash_api_key(a)


def test_rate_limiter_window():
    limiter = RateLimiter()
    for _ in range(3):
        limiter.check("k", 3, 60)
    with pytest.raises(AppError) as exc:
        limiter.check("k", 3, 60)
    assert exc.value.status_code == 429 and exc.value.retry_after >= 1
    limiter.check("other", 3, 60)  # keys are independent
