"""Shared pytest fixtures for House backend tests.

Domain unit tests under ``tests/unit/domain`` do not request DB/app fixtures
and therefore run without a running MongoDB instance. Integration, e2e, and
security tests opt in via ``clean_db``, ``async_client``, ``auth_headers``, etc.
"""

from __future__ import annotations

import os
import sys
import uuid
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import AbstractContextManager
from datetime import date, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from pymongo import MongoClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Provide safe test defaults before importing app settings/modules.
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017/?replicaSet=rs0")
os.environ.setdefault("JWT_SECRET", "test-jwt-secret-key-with-more-than-32-characters")
os.environ.setdefault(
    "ID_ENCRYPTION_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
)
os.environ.setdefault("INTERNAL_JOB_SECRET", "test-internal-job-secret-1234")
os.environ.setdefault("EMAIL_PROVIDER", "mailpit")
os.environ.setdefault("SMTP_HOST", "localhost")
os.environ.setdefault("SMTP_PORT", "1025")
os.environ.setdefault("WEB_BASE_URL", "http://localhost:5173")
os.environ.setdefault("FEATURE_DOCUMENTS", "true")

from app.core.clock import freeze_clock  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.modules.users.models import User  # noqa: E402

from tests.factories import auth_headers_for, create_owner  # noqa: E402

DEFAULT_TEST_MONGODB_URI = "mongodb://localhost:27017/?replicaSet=rs0"
DEFAULT_MAILPIT_API_URL = "http://localhost:8025/api/v1"


class MailpitClient:
    """Async helper for inspecting and clearing Mailpit test emails."""

    def __init__(self, base_url: str | None = None) -> None:
        self.base_url = (
            base_url or os.environ.get("MAILPIT_API_URL") or DEFAULT_MAILPIT_API_URL
        ).rstrip("/")

    async def list_messages(self) -> list[dict[str, Any]]:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(f"{self.base_url}/messages")
            response.raise_for_status()
            payload = response.json()
            return list(payload.get("messages", []))

    async def get_message(self, message_id: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(f"{self.base_url}/message/{message_id}")
            response.raise_for_status()
            return dict(response.json())

    async def clear(self) -> None:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.delete(f"{self.base_url}/messages")
            response.raise_for_status()


class _FrozenScope:
    """Context manager wrapper for a clock freeze entered on call."""

    def __init__(
        self,
        cm: AbstractContextManager[None],
        on_exit: Callable[[_FrozenScope], None],
    ) -> None:
        self._cm = cm
        self._on_exit = on_exit
        self._closed = False

    def __enter__(self) -> _FrozenScope:
        return self

    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> None:
        self.close()

    def close(self) -> None:
        if not self._closed:
            self._closed = True
            try:
                self._cm.__exit__(None, None, None)
            finally:
                self._on_exit(self)


@pytest.fixture(scope="session")
def mongo_db() -> Iterator[dict[str, str]]:
    """Configure a session-isolated MongoDB replica-set test database.

    Uses ``TEST_MONGODB_DB`` when provided or a unique ``house_test_<hex>``
    database name so the development database is never modified. Drops the
    test database on session teardown.
    """
    uri = os.environ.get("TEST_MONGODB_URI") or os.environ.get(
        "MONGODB_URI", DEFAULT_TEST_MONGODB_URI
    )
    explicit_db = os.environ.get("TEST_MONGODB_DB", "").strip()
    db_name = explicit_db or f"house_test_{uuid.uuid4().hex[:8]}"

    prev_uri = os.environ.get("MONGODB_URI")
    prev_db = os.environ.get("MONGODB_DB")

    os.environ["MONGODB_URI"] = uri
    os.environ["MONGODB_DB"] = db_name
    get_settings.cache_clear()

    # Verify Mongo replica set is reachable at session start.
    sync_client: MongoClient[dict[str, Any]] = MongoClient(
        uri, serverSelectionTimeoutMS=5000
    )
    sync_client.admin.command("ping")

    try:
        yield {"uri": uri, "db_name": db_name}
    finally:
        try:
            if db_name != "house":
                sync_client.drop_database(db_name)
        finally:
            sync_client.close()
            if prev_uri is None:
                os.environ.pop("MONGODB_URI", None)
            else:
                os.environ["MONGODB_URI"] = prev_uri
            if prev_db is None:
                os.environ.pop("MONGODB_DB", None)
            else:
                os.environ["MONGODB_DB"] = prev_db
            get_settings.cache_clear()


@pytest_asyncio.fixture
async def clean_db(mongo_db: dict[str, str]) -> AsyncIterator[Any]:
    """Initialize Beanie on the current event loop and clear collections per test."""
    import app.main as app_main
    from app.core.db import (
        close_db,
        init_db,
        register_document_models,
    )
    from app.core.health import register_storage_health_check
    from app.core.security import rate_limiter

    get_settings.cache_clear()
    rate_limiter.clear()
    register_storage_health_check(None)

    models = getattr(app_main, "DOCUMENT_MODELS", [])
    register_document_models(models)
    db = await init_db(
        models=models,
        mongodb_uri=mongo_db["uri"],
        mongodb_db=mongo_db["db_name"],
    )

    hook_fn = getattr(app_main, "_register_cross_module_hooks", None)
    if callable(hook_fn):
        hook_fn()

    for collection_name in await db.list_collection_names():
        if not collection_name.startswith("system."):
            await db[collection_name].delete_many({})

    try:
        yield db
    finally:
        for collection_name in await db.list_collection_names():
            if not collection_name.startswith("system."):
                await db[collection_name].delete_many({})
        register_storage_health_check(None)
        rate_limiter.clear()
        await close_db()


@pytest_asyncio.fixture
async def async_client(clean_db: Any) -> AsyncIterator[AsyncClient]:
    """Yield an httpx.AsyncClient bound to the FastAPI app and clean Mongo RS DB."""
    from app.main import create_app

    test_app = create_app()
    transport = ASGITransport(app=test_app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client


@pytest_asyncio.fixture
async def owner(clean_db: Any) -> User:
    """Create and return the primary test owner account."""
    return await create_owner(name="Primary Test Owner")


@pytest_asyncio.fixture
async def second_owner(clean_db: Any) -> User:
    """Create and return a secondary test owner for cross-owner 404 isolation."""
    return await create_owner(name="Secondary Test Owner")


@pytest_asyncio.fixture
async def auth_headers(owner: User) -> dict[str, str]:
    """Authorization headers for the primary test owner."""
    return auth_headers_for(owner)


@pytest_asyncio.fixture
async def second_owner_headers(second_owner: User) -> dict[str, str]:
    """Authorization headers for the secondary test owner."""
    return auth_headers_for(second_owner)


@pytest.fixture
def freeze_date() -> Iterator[Callable[[date | datetime | str], _FrozenScope]]:
    """Freeze the business clock via ``app.core.clock.freeze_clock``.

    Supports both direct calls (``freeze_date(date(2026, 4, 15))``) and
    context-manager usage (``with freeze_date(date(2026, 4, 15)): ...``).
    Automatically restores the clock at the end of the test.
    """
    active_scopes: list[_FrozenScope] = []

    def _remove_scope(scope: _FrozenScope) -> None:
        if scope in active_scopes:
            active_scopes.remove(scope)

    def _freeze(value: date | datetime | str) -> _FrozenScope:
        target: date | datetime = (
            date.fromisoformat(value) if isinstance(value, str) else value
        )
        cm = freeze_clock(target)
        cm.__enter__()
        scope = _FrozenScope(cm, _remove_scope)
        active_scopes.append(scope)
        return scope

    try:
        yield _freeze
    finally:
        while active_scopes:
            active_scopes[-1].close()


@pytest.fixture
def mailpit_client() -> MailpitClient:
    """Return a Mailpit API helper for checking/clearing test emails."""
    return MailpitClient()
