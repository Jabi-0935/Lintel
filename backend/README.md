# House Backend API

FastAPI + Beanie (MongoDB 7 replica set) backend for House v1.

## Quickstart

```bash
# From repo root, start MongoDB RS, MinIO, Mailpit
docker compose -f infra/docker-compose.yml up -d --wait

# Install backend dependencies
cd backend
uv sync --all-extras

# Run dev server
uv run uvicorn app.main:app --reload --port 8000
```

## Quality Checks

```bash
uv run ruff check .
uv run ruff format --check .
uv run pyright app/domain app/core
uv run pytest tests/unit/domain --cov=app/domain --cov-report=term-missing --cov-fail-under=95
uv run pytest
uv run python scripts/export_openapi.py
```

## Module Conventions & Core Utilities

- **Config**: `app.core.config.get_settings()` loads environment variables via `pydantic-settings`. Production (`APP_ENV=prod`) rejects weak/default `JWT_SECRET` (<32 chars) and invalid `ID_ENCRYPTION_KEY`.
- **Database & Transactions**:
  - Register Beanie models in `app/main.py` (`DOCUMENT_MODELS` append-only list).
  - Use `async with transaction() as session:` from `app.core.db` for multi-document writes (auto-retries `TransientTransactionError`).
  - Inherit from `OwnedDocument` for owner-scoped collections and always query via `find_owned(...)` / `get_owned_or_404(...)` (foreign `owner_id` always yields HTTP `404`).
- **Errors & Schemas**:
  - Inherit request/response schemas from `StrictBaseModel` (`extra="forbid"`).
  - Use `PaiseInt` / `NonNegativePaiseInt`, `BusinessDate`, `ObjectIdStr`, and `sanitize_no_mongo_operators`.
  - Raise `DomainError(status_code, ErrorCode.<code_name>, message, details=...)`.
- **Pagination**: `paginate(...)` in `app.core.pagination` provides opaque base64 cursor pagination (`?limit=20&cursor=...`, max 100).
- **Idempotency**: `IdempotencyGuard` / `claim_idempotency` in `app.core.idempotency` (24h TTL, SHA-256 payload verification, `409 idempotency_in_flight` / `idempotency_key_reused`).
- **Clock**: `app.core.clock.today()` returns the current business date in `Asia/Kolkata` (`TZ_BUSINESS`), overridable in tests.
- **Audit**: Call `await audit.record(owner_id=..., actor_id=..., entity_type=..., entity_id=..., action=..., before=..., after=..., session=session)` inside the same transaction. Sensitive keys are redacted automatically.
- **Storage Health Hook**: `app.core.health.register_storage_health_check(fn)` allows `core/storage` (M7-BE) to plug in S3/MinIO/R2 checks for `/api/v1/health`.
