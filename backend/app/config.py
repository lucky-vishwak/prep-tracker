from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Turso: `turso db show <db> --url` and `turso db tokens create <db>`.
    # Leave empty to use the local SQLite file below.
    turso_database_url: str = ""
    turso_auth_token: str = ""
    # Local fallback for development and tests.
    database_url: str = "sqlite+aiosqlite:///./prep.db"

    jwt_secret: str = "change-me"
    jwt_expire_minutes: int = 60 * 24 * 7
    # Secret for encrypting LLM API keys at rest. Empty = JWT_SECRET is used.
    # Set it separately so rotating JWT_SECRET doesn't make stored keys unreadable.
    encryption_key: str = ""

    google_client_id: str = ""
    # Lets you sign in without Google while developing locally. Never enable in production.
    allow_dev_login: bool = False

    # Comma-separated list of frontend origins allowed by CORS.
    cors_origins: str = "http://localhost:4200"

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
