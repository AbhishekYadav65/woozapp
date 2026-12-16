import re
from functools import cached_property
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_INSECURE_DEFAULT = "dev-insecure-change-me-0123456789abcdef"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    APP_ENV: str = "development"  # development | test | production
    LOG_LEVEL: str = "INFO"

    DATABASE_URL: str = "postgresql://postgres:postgres@localhost:5432/woozapp"
    DB_POOL_SIZE: int = 5
    DB_MAX_OVERFLOW: int = 5
    DB_POOL_RECYCLE: int = 1800
    DB_CONNECT_TIMEOUT: int = 10
    DB_COMMAND_TIMEOUT: int = 30

    JWT_SECRET: str = _INSECURE_DEFAULT
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1000000
    API_KEY_PEPPER: str = _INSECURE_DEFAULT

    CORS_ORIGINS: str = "http://localhost:5173"
    # Optional: regex for Vercel preview deployments, e.g. ^https://woozapp-[a-z0-9-]+-myteam\.vercel\.app$
    CORS_ORIGIN_REGEX: str = ""

    DEFAULT_PHONE_REGION: str = "IN"

    DEMO_MODE: bool = False
    SEED_DEMO_DATA: bool = False
    DEMO_PASSWORD: str = ""
    DEMO_USERS: str = "Abhishek:+919876543210,Rahul:+919876543211,Priya:+919876543212"
    ADMIN_NAME: str = "WoozApp Admin"
    ADMIN_PHONE: str = ""
    ADMIN_PASSWORD: str = ""

    INTEGRATION_RATE_LIMIT_PER_MINUTE: int = 120
    BULK_MAX_RECIPIENTS: int = 100
    MESSAGE_MAX_LENGTH: int = 4096

    # Voice notes: audio is stored in Postgres, so keep clips small.
    VOICE_MAX_BYTES: int = 2_000_000
    VOICE_MAX_SECONDS: int = 180

    WEBHOOK_TIMEOUT_SECONDS: float = 5.0
    WEBHOOK_MAX_ATTEMPTS: int = 6

    @property
    def is_production(self) -> bool:
        return self.APP_ENV == "production"

    @cached_property
    def demo_users(self) -> list[tuple[str, str]]:
        """[(name, phone)] parsed from DEMO_USERS="Name:+phone,Name:+phone"."""
        pairs = [item.split(":", 1) for item in self.DEMO_USERS.split(",") if ":" in item]
        return [(name.strip(), phone.strip()) for name, phone in pairs]

    @cached_property
    def cors_origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.CORS_ORIGINS.split(",") if o.strip()]

    def origin_allowed(self, origin: str | None) -> bool:
        if not origin:
            return False
        origin = origin.rstrip("/")
        if origin in self.cors_origins:
            return True
        return bool(self.CORS_ORIGIN_REGEX) and re.fullmatch(self.CORS_ORIGIN_REGEX, origin) is not None

    @cached_property
    def async_database_url(self) -> str:
        """Accept the plain postgres URL Supabase gives and adapt it for asyncpg."""
        parts = urlsplit(self.DATABASE_URL)
        scheme = "postgresql+asyncpg"
        query = []
        for k, v in parse_qsl(parts.query):
            # asyncpg takes `ssl`, libpq-style URLs carry `sslmode`
            query.append(("ssl", v) if k == "sslmode" else (k, v))
        return urlunsplit((scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))

    @model_validator(mode="after")
    def _check_production(self) -> "Settings":
        if self.APP_ENV == "production":
            for name in ("JWT_SECRET", "API_KEY_PEPPER"):
                value = getattr(self, name)
                if value == _INSECURE_DEFAULT or len(value) < 32:
                    raise ValueError(f"{name} must be set to a strong secret (>= 32 chars) in production")
            if not self.cors_origins or "*" in self.cors_origins:
                raise ValueError("CORS_ORIGINS must be an explicit allowlist in production")
        return self


settings = Settings()
