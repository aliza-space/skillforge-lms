from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Validated runtime settings for the internal recommendation service."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    APP_ENV: Literal["development", "production", "test"] = "development"
    RECO_SERVICE_NAME: str = "fsd2-reco"
    RECO_PORT: int = Field(default=8000, ge=1, le=65535)
    RECO_LOG_LEVEL: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    # Security: required shared secret validated via constant-time comparison
    RECO_INTERNAL_API_KEY: str = Field(min_length=16)

    # Read-only least-privilege PostgreSQL connection string
    RECO_READONLY_DATABASE_URL: str = Field(min_length=12)

    # Optional Redis cache (never mandatory for recommendation correctness)
    REDIS_URL: str | None = Field(default="redis://localhost:6379")
    RECO_CACHE_TTL_SECONDS: int = Field(default=300, ge=0, le=86400)

    # Bounded query limits
    RECO_DEFAULT_USER_LIMIT: int = Field(default=10, ge=1, le=50)
    RECO_DEFAULT_SIMILAR_LIMIT: int = Field(default=6, ge=1, le=50)
    RECO_MAX_LIMIT: int = Field(default=50, ge=1, le=100)

    # Configurable hybrid ranking weights (normalized automatically)
    RECO_HYBRID_CONTENT_WEIGHT: float = Field(default=0.45, ge=0.0, le=1.0)
    RECO_HYBRID_COLLAB_WEIGHT: float = Field(default=0.35, ge=0.0, le=1.0)
    RECO_HYBRID_POPULARITY_WEIGHT: float = Field(default=0.20, ge=0.0, le=1.0)

    # Restrictive CORS: empty by default because browsers must never call this directly
    RECO_CORS_ORIGINS: str = ""

    @model_validator(mode="after")
    def validate_weights_and_urls(self) -> "Settings":
        total = (
            self.RECO_HYBRID_CONTENT_WEIGHT
            + self.RECO_HYBRID_COLLAB_WEIGHT
            + self.RECO_HYBRID_POPULARITY_WEIGHT
        )
        if total <= 0:
            raise ValueError("Sum of hybrid recommendation weights must be greater than 0")

        if not self.RECO_READONLY_DATABASE_URL.startswith(("postgresql://", "postgres://")):
            raise ValueError(
                "RECO_READONLY_DATABASE_URL must use a postgresql:// or postgres:// scheme"
            )

        if "lms_user" in self.RECO_READONLY_DATABASE_URL and self.APP_ENV == "production":
            raise ValueError(
                "Production must not use writable lms_user in RECO_READONLY_DATABASE_URL"
            )
        return self

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.RECO_CORS_ORIGINS.split(",") if o.strip()]

    @property
    def normalized_hybrid_weights(self) -> tuple[float, float, float]:
        total = (
            self.RECO_HYBRID_CONTENT_WEIGHT
            + self.RECO_HYBRID_COLLAB_WEIGHT
            + self.RECO_HYBRID_POPULARITY_WEIGHT
        )
        return (
            self.RECO_HYBRID_CONTENT_WEIGHT / total,
            self.RECO_HYBRID_COLLAB_WEIGHT / total,
            self.RECO_HYBRID_POPULARITY_WEIGHT / total,
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Cached application settings loader."""
    return Settings()
