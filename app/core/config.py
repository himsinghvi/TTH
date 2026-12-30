import os
from functools import lru_cache
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]
ON_VERCEL = bool(os.environ.get("VERCEL"))


def _default_database_url() -> str:
    # Vercel Postgres / Neon integrations expose POSTGRES_URL. The Vercel filesystem is read-only except /tmp,
    # and /tmp is wiped on every cold start, so SQLite there is only good for a demo.
    if os.environ.get("POSTGRES_URL"):
        return os.environ["POSTGRES_URL"]
    if ON_VERCEL:
        return "sqlite:////tmp/tth.db"
    return f"sqlite:///{(ROOT_DIR / 'tth.db').as_posix()}"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT_DIR / ".env", extra="ignore")

    APP_ENV: str = "development"
    DATABASE_URL: str = ""
    JWT_SECRET: str = "change-me-in-production-tth-secret"
    # Sessions renew themselves while in use (see deps.py), so these are "idle for this long" limits.
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 60
    CUSTOMER_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 365
    FRONTEND_URL: str = "http://localhost:5173"
    # When true, OTP codes are returned in the API response (no SMS/WhatsApp provider configured).
    DEMO_OTP: bool = True
    OTP_EXPIRE_MINUTES: int = 10
    # An empty database always gets the shop, owner login, menu and Chai Card rules.
    # SEED_DEMO also adds demo customers, sales and campaigns.
    SEED_DEMO: bool = False

    @model_validator(mode="after")
    def _normalise_db_url(self):
        url = self.DATABASE_URL or _default_database_url()
        if url.startswith("postgres://"):
            url = "postgresql://" + url[len("postgres://"):]
        if url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url[len("postgresql://"):]
        self.DATABASE_URL = url
        return self

    @property
    def is_production(self) -> bool:
        return self.APP_ENV == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
