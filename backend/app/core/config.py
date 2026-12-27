# pyright: strict
"""Application configuration loaded via pydantic-settings."""

from __future__ import annotations

import base64
import binascii
from functools import lru_cache
from typing import Any, Literal, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEFAULT_WEAK_JWT_PREFIX = "dev-insecure"
_DEFAULT_ID_KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="


def _decode_aes256_key(raw: str) -> bytes:
    """Decode a base64 or urlsafe-base64 32-byte key."""
    candidate = raw.strip()
    if not candidate:
        raise ValueError("ID_ENCRYPTION_KEY cannot be empty")
    for decoder in (base64.urlsafe_b64decode, base64.b64decode):
        try:
            decoded = decoder(candidate)
        except (binascii.Error, ValueError):
            decoded = b""
        if len(decoded) == 32:
            return decoded
    raise ValueError("ID_ENCRYPTION_KEY must be base64-encoded 32 bytes")


class Settings(BaseSettings):
    """Typed application settings."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    app_env: Literal["dev", "test", "prod"] = Field(default="dev", alias="APP_ENV")
    app_version: str = Field(default="0.1.0", alias="APP_VERSION")
    tz_business: str = Field(default="Asia/Kolkata", alias="TZ_BUSINESS")
    cors_origins: str = Field(default="http://localhost:5173", alias="CORS_ORIGINS")
    web_base_url: str = Field(default="http://localhost:5173", alias="WEB_BASE_URL")

    # Database
    mongodb_uri: str = Field(
        default="mongodb://localhost:27017/?replicaSet=rs0",
        alias="MONGODB_URI",
    )
    mongodb_db: str = Field(default="house", alias="MONGODB_DB")

    # Auth & Cryptography
    jwt_secret: str = Field(
        default="dev-insecure-jwt-secret-change-in-prod-min-32-chars",
        alias="JWT_SECRET",
    )
    jwt_access_ttl_min: int = Field(default=15, alias="JWT_ACCESS_TTL_MIN")
    jwt_refresh_ttl_days: int = Field(default=30, alias="JWT_REFRESH_TTL_DAYS")
    jwt_issuer: str = Field(default="house-api", alias="JWT_ISSUER")
    jwt_audience: str = Field(default="house-client", alias="JWT_AUDIENCE")
    id_encryption_key: str = Field(default=_DEFAULT_ID_KEY, alias="ID_ENCRYPTION_KEY")

    # Storage (S3 / MinIO / R2)
    s3_endpoint: str = Field(default="", alias="S3_ENDPOINT")
    s3_bucket: str = Field(default="house-docs", alias="S3_BUCKET")
    s3_access_key: str = Field(default="", alias="S3_ACCESS_KEY")
    s3_secret_key: str = Field(default="", alias="S3_SECRET_KEY")
    s3_region: str = Field(default="auto", alias="S3_REGION")

    # Internal Jobs
    internal_job_secret: str = Field(
        default="dev-insecure-job-secret-change-in-prod",
        alias="INTERNAL_JOB_SECRET",
    )

    # Email
    email_provider: Literal["console", "mailpit", "resend", "brevo"] = Field(
        default="console",
        alias="EMAIL_PROVIDER",
    )
    email_api_key: str = Field(default="", alias="EMAIL_API_KEY")
    email_from: str = Field(default="House <no-reply@house.local>", alias="EMAIL_FROM")
    smtp_host: str = Field(default="localhost", alias="SMTP_HOST")
    smtp_port: int = Field(default=1025, alias="SMTP_PORT")

    # Observability
    sentry_dsn: str = Field(default="", alias="SENTRY_DSN")

    # Feature flags
    feature_documents: bool = Field(default=False, alias="FEATURE_DOCUMENTS")

    # Rate limiting
    rate_limit_enabled: bool = Field(default=True, alias="RATE_LIMIT_ENABLED")
    auth_rate_limit_max: int = Field(default=5, alias="AUTH_RATE_LIMIT_MAX")
    auth_rate_limit_window_sec: int = Field(
        default=60, alias="AUTH_RATE_LIMIT_WINDOW_SEC"
    )

    @property
    def cors_origins_list(self) -> list[str]:
        raw = self.cors_origins.strip()
        if not raw:
            return []
        if raw.startswith("[") and raw.endswith("]"):
            import json

            parsed: Any = json.loads(raw)
            if isinstance(parsed, list):
                items = cast(list[Any], parsed)
                return [str(item).strip() for item in items if str(item).strip()]
        return [item.strip() for item in raw.split(",") if item.strip()]

    @property
    def id_encryption_key_bytes(self) -> bytes:
        return _decode_aes256_key(self.id_encryption_key)

    @property
    def is_prod(self) -> bool:
        return self.app_env == "prod"

    @model_validator(mode="after")
    def _validate_settings(self) -> Settings:
        try:
            ZoneInfo(self.tz_business)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(
                f"Invalid TZ_BUSINESS timezone: {self.tz_business}"
            ) from exc

        # Always validate key format so misconfiguration fails early
        _ = _decode_aes256_key(self.id_encryption_key)

        if self.app_env == "prod":
            secret = self.jwt_secret.strip()
            if len(secret) < 32 or secret.startswith(_DEFAULT_WEAK_JWT_PREFIX):
                raise ValueError(
                    "JWT_SECRET must be a strong secret (>= 32 chars) in APP_ENV=prod"
                )
            if self.id_encryption_key.strip() == _DEFAULT_ID_KEY:
                raise ValueError(
                    "ID_ENCRYPTION_KEY cannot use the default dev key in APP_ENV=prod"
                )
            job_secret = self.internal_job_secret.strip()
            if len(job_secret) < 16 or job_secret.startswith(_DEFAULT_WEAK_JWT_PREFIX):
                raise ValueError(
                    "INTERNAL_JOB_SECRET must be a strong secret in APP_ENV=prod"
                )
            if "*" in self.cors_origins_list:
                raise ValueError(
                    "CORS_ORIGINS cannot contain '*' with credentials in APP_ENV=prod"
                )
        return self


@lru_cache
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()
