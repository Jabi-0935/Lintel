# pyright: strict
"""MongoDB (Motor) + Beanie init, transactions, and owner-scoped base models."""

from __future__ import annotations

from collections.abc import AsyncGenerator, Awaitable, Callable, Sequence
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import datetime
from typing import Any, TypeVar

from beanie import (
    Document,
    Insert,
    PydanticObjectId,
    Replace,
    Save,
    before_event,
    init_beanie,  # pyright: ignore[reportUnknownVariableType]
)
from beanie.odm.queries.find import FindMany
from motor.motor_asyncio import (
    AsyncIOMotorClient,
    AsyncIOMotorClientSession,
    AsyncIOMotorDatabase,
)
from pydantic import BaseModel, Field
from pymongo.errors import ConnectionFailure, OperationFailure, PyMongoError

from app.core.clock import now_utc
from app.core.config import get_settings
from app.core.errors import DomainError, ErrorCode
from app.core.logging import get_logger

logger = get_logger(__name__)

_client: AsyncIOMotorClient[Any] | None = None
_database: AsyncIOMotorDatabase[Any] | None = None
_registered_models: list[type[Document]] = []
_current_session: ContextVar[AsyncIOMotorClientSession | None] = ContextVar(
    "_current_session", default=None
)

DocT = TypeVar("DocT", bound="OwnedDocument")


def register_document_models(models: Sequence[type[Document]]) -> None:
    """Register Beanie Document classes in the central registry."""
    for model in models:
        if model not in _registered_models:
            _registered_models.append(model)


def get_registered_models() -> list[type[Document]]:
    """Return registered Beanie Document classes."""
    return list(_registered_models)


def get_client() -> AsyncIOMotorClient[Any]:
    """Return initialized Motor client."""
    if _client is None:
        raise RuntimeError("Database client is not initialized; call init_db() first.")
    return _client


def get_database() -> AsyncIOMotorDatabase[Any]:
    """Return initialized Motor database."""
    if _database is None:
        raise RuntimeError("Database is not initialized; call init_db() first.")
    return _database


def get_current_session() -> AsyncIOMotorClientSession | None:
    """Return active MongoDB transaction session in current async context, if any."""
    return _current_session.get()


async def init_db(
    *,
    models: Sequence[type[Document]] | None = None,
    mongodb_uri: str | None = None,
    mongodb_db: str | None = None,
) -> AsyncIOMotorDatabase[Any]:
    """Initialize Motor client and Beanie ODM with all registered models and indexes."""
    global _client, _database
    settings = get_settings()
    uri = mongodb_uri or settings.mongodb_uri
    db_name = mongodb_db or settings.mongodb_db

    if models:
        register_document_models(models)

    if _client is not None:
        _client.close()

    _client = AsyncIOMotorClient(uri, tz_aware=True)
    _database = _client[db_name]

    try:
        await _database["idempotency_keys"].drop_index("uniq_owner_endpoint_key")
    except OperationFailure:
        pass

    doc_models = get_registered_models()
    await init_beanie(database=_database, document_models=doc_models)
    logger.info(
        "Database initialized",
        extra={"db": db_name, "model_count": len(doc_models)},
    )
    return _database


async def close_db() -> None:
    """Close Motor client on shutdown."""
    global _client, _database
    if _client is not None:
        _client.close()
        _client = None
        _database = None


async def ping_db() -> bool:
    """Check MongoDB responsiveness."""
    try:
        db = get_database()
        res = await db.command("ping")
        return bool(res.get("ok"))
    except Exception:
        return False


def _is_transient_error(exc: PyMongoError) -> bool:
    if isinstance(exc, (OperationFailure, ConnectionFailure)):
        return exc.has_error_label("TransientTransactionError") or exc.has_error_label(
            "UnknownTransactionCommitResult"
        )
    return False


@asynccontextmanager
async def transaction(
    *, max_attempts: int = 3
) -> AsyncGenerator[AsyncIOMotorClientSession]:
    """Run operations inside a MongoDB replica-set transaction.

    Commits are retried on `UnknownTransactionCommitResult`. For full-body retries
    on `TransientTransactionError`, use `run_in_transaction`.
    """
    existing = _current_session.get()
    if existing is not None:
        yield existing
        return

    client = get_client()
    session = await client.start_session()
    token = _current_session.set(session)
    try:
        async with session:
            session.start_transaction()
            try:
                yield session
            except BaseException:
                if bool(getattr(session, "in_transaction", False)):
                    await session.abort_transaction()
                raise
            else:
                for attempt in range(1, max_attempts + 1):
                    try:
                        await session.commit_transaction()
                        break
                    except PyMongoError as exc:
                        if (
                            isinstance(exc, (OperationFailure, ConnectionFailure))
                            and exc.has_error_label("UnknownTransactionCommitResult")
                            and attempt < max_attempts
                        ):
                            logger.warning(
                                "UnknownTransactionCommitResult, retrying commit",
                                extra={"attempt": attempt},
                            )
                            continue
                        raise
    finally:
        _current_session.reset(token)


async def run_in_transaction[ResultT](
    fn: Callable[[AsyncIOMotorClientSession], Awaitable[ResultT]],
    *,
    max_attempts: int = 3,
) -> ResultT:
    """Execute an async callable in a MongoDB transaction, retrying transients."""
    for attempt in range(1, max_attempts + 1):
        try:
            async with transaction(max_attempts=max_attempts) as session:
                return await fn(session)
        except PyMongoError as exc:
            if _is_transient_error(exc) and attempt < max_attempts:
                logger.warning(
                    "Transient MongoDB transaction error, retrying operation",
                    extra={"attempt": attempt},
                )
                continue
            raise
    raise RuntimeError("Transaction retry loop exhausted unexpectedly")


class TimestampMixin(BaseModel):
    """Adds UTC `created_at` and `updated_at` timestamps."""

    created_at: datetime = Field(default_factory=now_utc)
    updated_at: datetime = Field(default_factory=now_utc)

    @before_event(Insert)
    def _set_created_and_updated(self) -> None:
        ts = now_utc()
        self.created_at = ts
        self.updated_at = ts

    @before_event(Replace, Save)
    def _touch_updated_at(self) -> None:
        self.updated_at = now_utc()


class ArchivableMixin(BaseModel):
    """Adds soft-archive timestamp (`archived_at is None` means active)."""

    archived_at: datetime | None = Field(default=None)

    @property
    def is_archived(self) -> bool:
        return self.archived_at is not None


class OwnedDocument(TimestampMixin, Document):
    """Base Beanie Document enforcing `owner_id` scoping."""

    owner_id: PydanticObjectId

    @classmethod
    def find_owned(
        cls: type[DocT],
        owner_id: PydanticObjectId,
        *criteria: Any,
        include_archived: bool = False,
        session: AsyncIOMotorClientSession | None = None,
    ) -> FindMany[DocT]:
        """Return a Beanie FindMany query scoped strictly to `owner_id`."""
        filters: list[Any] = [cls.owner_id == owner_id, *criteria]
        if not include_archived and "archived_at" in cls.model_fields:
            filters.append({"archived_at": None})
        return cls.find(*filters, session=session or get_current_session())

    @classmethod
    async def get_owned_or_404(
        cls: type[DocT],
        owner_id: PydanticObjectId,
        doc_id: str | PydanticObjectId,
        *,
        include_archived: bool = True,
        session: AsyncIOMotorClientSession | None = None,
        not_found_message: str = "Resource not found",
    ) -> DocT:
        """Fetch doc by ID and `owner_id`; returns 404 for foreign or missing IDs."""
        try:
            oid = (
                doc_id
                if isinstance(doc_id, PydanticObjectId)
                else PydanticObjectId(str(doc_id))
            )
        except Exception as exc:
            raise DomainError(404, ErrorCode.NOT_FOUND, not_found_message) from exc

        filters: list[Any] = [cls.id == oid, cls.owner_id == owner_id]
        if not include_archived and "archived_at" in cls.model_fields:
            filters.append({"archived_at": None})

        doc = await cls.find_one(*filters, session=session or get_current_session())
        if doc is None:
            raise DomainError(404, ErrorCode.NOT_FOUND, not_found_message)
        return doc
