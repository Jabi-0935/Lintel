"""Wave 1 integration tests for core infrastructure, auth, users, and audit."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import re
import sys
from collections.abc import AsyncIterator
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
import pytest_asyncio
from beanie import PydanticObjectId
from httpx import ASGITransport, AsyncClient

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Configure test environment before importing app modules
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017/?replicaSet=rs0")
os.environ.setdefault("MONGODB_DB", "house_test_m1be")
os.environ.setdefault("JWT_SECRET", "test-jwt-secret-key-with-more-than-32-characters")
os.environ.setdefault(
    "ID_ENCRYPTION_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
)
os.environ.setdefault("EMAIL_PROVIDER", "mailpit")
os.environ.setdefault("SMTP_HOST", "localhost")
os.environ.setdefault("SMTP_PORT", "1025")
os.environ.setdefault("INTERNAL_JOB_SECRET", "test-internal-job-secret-1234")
os.environ.setdefault("WEB_BASE_URL", "http://localhost:5173")

from app.core.clock import freeze_clock, now_utc, today  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.core.crypto import decrypt_field, encrypt_field, mask_id_number  # noqa: E402
from app.core.db import (  # noqa: E402
    close_db,
    get_database,
    init_db,
    register_document_models,
    transaction,
)
from app.core.errors import DomainError, ErrorCode  # noqa: E402
from app.core.health import register_storage_health_check  # noqa: E402
from app.core.idempotency import (  # noqa: E402
    IdempotencyRecord,
    claim_idempotency,
    complete_idempotency,
    release_idempotency,
)
from app.core.logging import JsonFormatter, redact_pii, request_id_var  # noqa: E402
from app.core.pagination import decode_cursor, paginate  # noqa: E402
from app.core.schemas import StrictBaseModel, sanitize_no_mongo_operators  # noqa: E402
from app.core.security import (  # noqa: E402
    SlidingWindowRateLimiter,
    hash_opaque_token,
    rate_limiter,
)
from app.main import DOCUMENT_MODELS, create_app  # noqa: E402
from app.modules.audit import service as audit_service  # noqa: E402
from app.modules.audit.models import AuditLog  # noqa: E402
from app.modules.auth.models import PasswordResetToken, RefreshToken  # noqa: E402
from app.modules.users.models import User  # noqa: E402

MAILPIT_API = "http://localhost:8025/api/v1"


@pytest_asyncio.fixture
async def app_client() -> AsyncIterator[AsyncClient]:
    """Initialize Beanie against real Mongo RS, yield AsyncClient, and clean DB."""
    get_settings.cache_clear()
    settings = get_settings()
    rate_limiter.clear()
    register_document_models(DOCUMENT_MODELS)
    db = await init_db(
        models=DOCUMENT_MODELS,
        mongodb_uri=settings.mongodb_uri,
        mongodb_db=settings.mongodb_db,
    )
    # Clean collections before test
    for col in await db.list_collection_names():
        await db[col].delete_many({})

    test_app = create_app()
    transport = ASGITransport(app=test_app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client

    for col in await db.list_collection_names():
        await db[col].delete_many({})
    register_storage_health_check(None)
    rate_limiter.clear()
    await close_db()


async def _clear_mailpit() -> None:
    async with httpx.AsyncClient(timeout=5.0) as client:
        await client.delete(f"{MAILPIT_API}/messages")


async def _list_mailpit_messages() -> list[dict[str, Any]]:
    async with httpx.AsyncClient(timeout=5.0) as client:
        resp = await client.get(f"{MAILPIT_API}/messages")
        resp.raise_for_status()
        data = resp.json()
        return list(data.get("messages", []))


async def _get_mailpit_message(msg_id: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=5.0) as client:
        resp = await client.get(f"{MAILPIT_API}/message/{msg_id}")
        resp.raise_for_status()
        return dict(resp.json())


async def _register_owner(
    client: AsyncClient,
    *,
    email: str = "owner@example.com",
    password: str = "StrongPass123!",  # noqa: S107
    name: str = "Asha Owner",
    headers: dict[str, str] | None = None,
) -> httpx.Response:
    return await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": password,
            "name": name,
            "phone": "+919876543210",
        },
        headers=headers or {},
    )


def test_prod_config_validation_rejects_weak_secrets() -> None:
    with pytest.raises(ValueError, match="JWT_SECRET"):
        Settings(
            APP_ENV="prod",
            JWT_SECRET="dev-insecure-jwt-secret-change-in-prod-min-32-chars",
            ID_ENCRYPTION_KEY="BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
            INTERNAL_JOB_SECRET="strong-prod-job-secret-1234",
        )

    with pytest.raises(ValueError, match="ID_ENCRYPTION_KEY"):
        Settings(
            APP_ENV="prod",
            JWT_SECRET="prod-very-strong-jwt-secret-at-least-32-bytes!",
            ID_ENCRYPTION_KEY="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            INTERNAL_JOB_SECRET="strong-prod-job-secret-1234",
        )

    with pytest.raises(ValueError, match="ID_ENCRYPTION_KEY"):
        Settings(
            APP_ENV="dev",
            ID_ENCRYPTION_KEY="not-valid-32-byte-key",
        )


def test_crypto_clock_schemas_and_pii_logging() -> None:
    key = b"k" * 32
    secret_id = "123456789012"
    encrypted = encrypt_field(secret_id, key=key)
    assert encrypted != secret_id
    assert encrypted.startswith("enc:v1:")
    assert decrypt_field(encrypted, key=key) == secret_id
    assert mask_id_number(secret_id) == "••••••••9012"
    assert mask_id_number("1234") == "••••"
    assert mask_id_number(None) is None

    with freeze_clock(date(2026, 4, 15)):
        assert today() == date(2026, 4, 15)
        assert now_utc().tzinfo is not None

    with pytest.raises(ValueError, match="Disallowed key"):
        sanitize_no_mongo_operators({"filter": {"$gt": 0}})

    class DemoSchema(StrictBaseModel):
        amount: int

    with pytest.raises(ValueError):
        DemoSchema.model_validate({"amount": 100, "extra_field": "nope"})

    # Logging PII redaction
    scrubbed = redact_pii(
        {
            "email": "owner@example.com",
            "password": "my-secret-password",
            "id_number": "123456789012",
            "nested": {"refresh_token": "tok-abc", "safe": "ok"},
            "msg": "Authorization: Bearer abc.def.ghi",
        }
    )
    assert scrubbed["password"] == "[REDACTED]"
    assert scrubbed["id_number"] == "[REDACTED]"
    assert scrubbed["nested"]["refresh_token"] == "[REDACTED]"
    assert scrubbed["nested"]["safe"] == "ok"
    assert "abc.def.ghi" not in scrubbed["msg"]

    formatter = JsonFormatter()
    token = request_id_var.set("req-12345")
    try:
        record = logging.LogRecord(
            name="test",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg="token=secret123",
            args=(),
            exc_info=None,
        )
        record.__dict__["password_hash"] = "argon2hash"
        formatted = json.loads(formatter.format(record))
        assert formatted["request_id"] == "req-12345"
        assert formatted["password_hash"] == "[REDACTED]"
    finally:
        request_id_var.reset(token)


@pytest.mark.asyncio
async def test_health_version_headers_and_validation_envelope(
    app_client: AsyncClient,
) -> None:
    res = await app_client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.json()["db"] == "ok"
    assert res.json()["storage"] == "unconfigured"
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["x-frame-options"] == "DENY"
    assert "x-request-id" in res.headers

    async def _healthy_storage() -> bool:
        return True

    async def _broken_storage() -> bool:
        return False

    register_storage_health_check(_healthy_storage)
    res_ok = await app_client.get("/api/v1/health")
    assert res_ok.status_code == 200
    assert res_ok.json()["storage"] == "ok"

    register_storage_health_check(_broken_storage)
    res_bad = await app_client.get("/api/v1/health")
    assert res_bad.status_code == 503
    assert res_bad.json()["status"] == "degraded"
    assert res_bad.json()["storage"] == "error"

    ver = await app_client.get("/api/v1/version")
    assert ver.status_code == 200
    assert ver.json()["name"] == "house-api"

    # Extra fields + $ operator rejected with standard 422 envelope
    bad_reg = await app_client.post(
        "/api/v1/auth/register",
        json={
            "email": "bad@example.com",
            "password": "StrongPass123!",
            "name": "Bad",
            "roles": ["admin"],
        },
        headers={"X-Request-ID": "custom-req-422"},
    )
    assert bad_reg.status_code == 422
    body = bad_reg.json()
    assert body["error"]["code"] == "validation_error"
    assert body["error"]["request_id"] == "custom-req-422"
    assert isinstance(body["error"]["details"]["fields"], list)

    inj = await app_client.post(
        "/api/v1/auth/login",
        json={"email": {"$ne": ""}, "password": "StrongPass123!"},
    )
    assert inj.status_code == 422
    assert inj.json()["error"]["code"] == "validation_error"


@pytest.mark.asyncio
async def test_transaction_rollback_and_owner_scoping(
    app_client: AsyncClient,
) -> None:
    owner_a = PydanticObjectId()
    owner_b = PydanticObjectId()

    # Forced failure inside transaction must roll back BOTH AuditLog and User writes
    with pytest.raises(RuntimeError, match="forced failure"):
        async with transaction() as session:
            u = User(
                email="txrollback@example.com",
                password_hash="hash",
                name="TX User",
            )
            await u.insert(session=session)
            await audit_service.record(
                owner_id=owner_a,
                actor_id=owner_a,
                entity_type="unit",
                entity_id="u1",
                action="create",
                after={"name": "101"},
                session=session,
            )
            raise RuntimeError("forced failure")

    assert await User.find_one(User.email == "txrollback@example.com") is None
    assert await AuditLog.find(AuditLog.owner_id == owner_a).count() == 0

    # Successful transaction commits and enforces OwnedDocument isolation
    async with transaction() as session:
        doc = await audit_service.record(
            owner_id=owner_a,
            actor_id=owner_a,
            entity_type="property",
            entity_id="p1",
            action="create",
            after={"name": "Green Park", "id_number": "123456789012"},
            session=session,
        )
    assert doc.id is not None
    assert doc.after is not None
    assert doc.after["id_number"] == "[REDACTED]"

    fetched = await AuditLog.get_owned_or_404(owner_a, doc.id)
    assert fetched.id == doc.id

    with pytest.raises(DomainError) as exc_info:
        await AuditLog.get_owned_or_404(owner_b, doc.id)
    assert exc_info.value.status_code == 404
    assert exc_info.value.code == ErrorCode.NOT_FOUND


@pytest.mark.asyncio
async def test_pagination_and_idempotency(app_client: AsyncClient) -> None:
    owner_id = PydanticObjectId()
    for i in range(5):
        await audit_service.record(
            owner_id=owner_id,
            actor_id=owner_id,
            entity_type="unit",
            entity_id=f"u{i}",
            action="create",
            after={"seq": i},
        )

    p1 = await paginate(
        AuditLog.find_owned(owner_id),
        limit=2,
        sort=[("at", -1), ("_id", -1)],
    )
    assert len(p1.items) == 2
    assert p1.next_cursor is not None

    p2 = await paginate(
        AuditLog.find_owned(owner_id),
        limit=2,
        cursor=p1.next_cursor,
        sort=[("at", -1), ("_id", -1)],
    )
    assert len(p2.items) == 2
    assert p2.next_cursor is not None

    p3 = await paginate(
        AuditLog.find_owned(owner_id),
        limit=2,
        cursor=p2.next_cursor,
        sort=[("at", -1), ("_id", -1)],
    )
    assert len(p3.items) == 1
    assert p3.next_cursor is None

    seen_ids = [d.entity_id for d in [*p1.items, *p2.items, *p3.items]]
    assert len(set(seen_ids)) == 5

    # Idempotency lifecycle
    claim1 = await claim_idempotency(
        owner_id=owner_id,
        endpoint="POST:/api/v1/payments",
        key="idem-1",
        payload={"amount_paise": 50000},
    )
    assert claim1.replayed is False
    assert claim1.record_id is not None

    # In-flight duplicate -> 409 idempotency_in_flight
    with pytest.raises(DomainError) as inflight_exc:
        await claim_idempotency(
            owner_id=owner_id,
            endpoint="POST:/api/v1/payments",
            key="idem-1",
            payload={"amount_paise": 50000},
        )
    assert inflight_exc.value.status_code == 409
    assert inflight_exc.value.code == ErrorCode.IDEMPOTENCY_IN_FLIGHT

    await complete_idempotency(
        claim1.record_id,
        response_status=201,
        response_body={"id": "pay-1", "amount_paise": 50000},
    )

    # Identical payload -> replay
    replay = await claim_idempotency(
        owner_id=owner_id,
        endpoint="POST:/api/v1/payments",
        key="idem-1",
        payload={"amount_paise": 50000},
    )
    assert replay.replayed is True
    assert replay.response_status == 201
    assert replay.response_body == {"id": "pay-1", "amount_paise": 50000}

    # Different payload -> 409 idempotency_key_reused
    with pytest.raises(DomainError) as reused_exc:
        await claim_idempotency(
            owner_id=owner_id,
            endpoint="POST:/api/v1/payments",
            key="idem-1",
            payload={"amount_paise": 60000},
        )
    assert reused_exc.value.status_code == 409
    assert reused_exc.value.code == ErrorCode.IDEMPOTENCY_KEY_REUSED

    # Cross-endpoint key reuse (even with identical payload) -> 409 idempotency_key_reused
    with pytest.raises(DomainError) as cross_ep_exc:
        await claim_idempotency(
            owner_id=owner_id,
            endpoint="POST:/api/v1/tenancies/123/settlement",
            key="idem-1",
            payload={"amount_paise": 50000},
        )
    assert cross_ep_exc.value.status_code == 409
    assert cross_ep_exc.value.code == ErrorCode.IDEMPOTENCY_KEY_REUSED

    # Failed claim released allows retry
    claim2 = await claim_idempotency(
        owner_id=owner_id,
        endpoint="POST:/api/v1/payments",
        key="idem-2",
        payload={"amount_paise": 1000},
    )
    assert claim2.record_id is not None
    await release_idempotency(claim2.record_id)
    assert await IdempotencyRecord.get(claim2.record_id) is None


@pytest.mark.asyncio
async def test_auth_json_transport_refresh_reuse_me_and_audit(
    app_client: AsyncClient,
) -> None:
    reg = await _register_owner(app_client, email="json.owner@example.com")
    assert reg.status_code == 201
    reg_body = reg.json()
    assert reg_body["refresh_token"]
    assert "refresh_token" not in reg.cookies

    # Duplicate email -> 409 email_taken
    dup = await _register_owner(app_client, email="JSON.OWNER@example.com")
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "email_taken"

    # Wrong password -> 401 invalid_credentials
    bad_login = await app_client.post(
        "/api/v1/auth/login",
        json={"email": "json.owner@example.com", "password": "WrongPassword!"},
    )
    assert bad_login.status_code == 401
    assert bad_login.json()["error"]["code"] == "invalid_credentials"

    # Valid login
    login = await app_client.post(
        "/api/v1/auth/login",
        json={"email": "json.owner@example.com", "password": "StrongPass123!"},
    )
    assert login.status_code == 200
    tokens = login.json()
    access = tokens["access_token"]
    r1 = tokens["refresh_token"]
    assert r1

    # /me GET & PATCH
    me = await app_client.get(
        "/api/v1/me", headers={"Authorization": f"Bearer {access}"}
    )
    assert me.status_code == 200
    assert me.json()["email"] == "json.owner@example.com"

    patched = await app_client.patch(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {access}"},
        json={"name": "Asha Updated", "phone": None},
    )
    assert patched.status_code == 200
    assert patched.json()["name"] == "Asha Updated"
    assert patched.json()["phone"] is None

    # Refresh rotation
    ref1 = await app_client.post("/api/v1/auth/refresh", json={"refresh_token": r1})
    assert ref1.status_code == 200
    r2 = ref1.json()["refresh_token"]
    assert r2 and r2 != r1

    # Replay r1 -> 401 token_reused and revokes whole family (so r2 also fails)
    reuse = await app_client.post("/api/v1/auth/refresh", json={"refresh_token": r1})
    assert reuse.status_code == 401
    assert reuse.json()["error"]["code"] == "token_reused"

    r2_after_reuse = await app_client.post(
        "/api/v1/auth/refresh", json={"refresh_token": r2}
    )
    assert r2_after_reuse.status_code == 401
    assert r2_after_reuse.json()["error"]["code"] == "token_reused"

    # Change password + audit logs
    ch = await app_client.post(
        "/api/v1/auth/change-password",
        headers={"Authorization": f"Bearer {access}"},
        json={
            "current_password": "StrongPass123!",
            "new_password": "NewStrongPass456!",
        },
    )
    assert ch.status_code == 200

    # Audit log written and owner-scoped
    logs = await app_client.get(
        "/api/v1/audit-logs?entity_type=user",
        headers={"Authorization": f"Bearer {access}"},
    )
    assert logs.status_code == 200
    assert len(logs.json()["items"]) == 1
    assert logs.json()["items"][0]["action"] == "update"

    # Other owner cannot see first owner's audit logs
    other = await _register_owner(app_client, email="other@example.com")
    other_logs = await app_client.get(
        "/api/v1/audit-logs",
        headers={"Authorization": f"Bearer {other.json()['access_token']}"},
    )
    assert other_logs.status_code == 200
    assert other_logs.json()["items"] == []

    # Old password fails, new password works
    old_login = await app_client.post(
        "/api/v1/auth/login",
        json={"email": "json.owner@example.com", "password": "StrongPass123!"},
    )
    assert old_login.status_code == 401

    new_login = await app_client.post(
        "/api/v1/auth/login",
        json={"email": "json.owner@example.com", "password": "NewStrongPass456!"},
    )
    assert new_login.status_code == 200


@pytest.mark.asyncio
async def test_web_cookie_transport_and_rate_limit(app_client: AsyncClient) -> None:
    reg = await _register_owner(
        app_client,
        email="web.owner@example.com",
        headers={"X-Client-Type": "web"},
    )
    assert reg.status_code == 201
    assert reg.json()["refresh_token"] is None
    assert "refresh_token" in reg.cookies
    set_cookie_hdr = reg.headers.get("set-cookie", "")
    assert "HttpOnly" in set_cookie_hdr
    assert "SameSite=lax" in set_cookie_hdr

    # Refresh using web cookie
    ref = await app_client.post(
        "/api/v1/auth/refresh",
        headers={"X-Client-Type": "web"},
    )
    assert ref.status_code == 200
    assert ref.json()["refresh_token"] is None
    assert "refresh_token" in ref.cookies

    # Logout clears cookie and revokes family
    out = await app_client.post(
        "/api/v1/auth/logout",
        headers={"X-Client-Type": "web"},
    )
    assert out.status_code == 200
    assert out.json() == {"ok": True}

    # Attempting refresh after logout fails
    after_out = await app_client.post(
        "/api/v1/auth/refresh",
        headers={"X-Client-Type": "web"},
    )
    assert after_out.status_code == 401

    # Rate limiter test (5 failed attempts -> 6th returns 429 rate_limited)
    rate_limiter.clear()
    for _ in range(5):
        r = await app_client.post(
            "/api/v1/auth/login",
            json={"email": "web.owner@example.com", "password": "WrongPassword!"},
        )
        assert r.status_code == 401

    limited = await app_client.post(
        "/api/v1/auth/login",
        json={"email": "web.owner@example.com", "password": "WrongPassword!"},
    )
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "rate_limited"
    assert "retry-after" in limited.headers

    # Secondary per-IP limit across distinct emails (2 * AUTH_RATE_LIMIT_MAX = 10)
    rate_limiter.clear()
    for i in range(10):
        r = await app_client.post(
            "/api/v1/auth/login",
            json={"email": f"enum{i}@example.com", "password": "WrongPassword!"},
        )
        assert r.status_code == 401
    ip_limited_login = await app_client.post(
        "/api/v1/auth/login",
        json={"email": "enum10@example.com", "password": "WrongPassword!"},
    )
    assert ip_limited_login.status_code == 429
    assert ip_limited_login.json()["error"]["code"] == "rate_limited"

    # Secondary per-IP limit on forgot-password across distinct emails
    rate_limiter.clear()
    for i in range(10):
        r = await app_client.post(
            "/api/v1/auth/forgot-password",
            json={"email": f"forgot{i}@example.com"},
        )
        assert r.status_code == 202
    ip_limited_forgot = await app_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "forgot10@example.com"},
    )
    assert ip_limited_forgot.status_code == 429
    assert ip_limited_forgot.json()["error"]["code"] == "rate_limited"


def test_rate_limiter_enforces_strict_max_buckets_cap() -> None:
    limiter = SlidingWindowRateLimiter(max_buckets=5)
    for i in range(25):
        limiter.check(f"active-key-{i}", limit=5, window_seconds=60)
    assert len(limiter._buckets) == 5
    # Oldest keys were evicted; newest 5 remain
    assert list(limiter._buckets.keys()) == [f"active-key-{i}" for i in range(20, 25)]


@pytest.mark.asyncio
async def test_forgot_and_reset_password_via_mailpit(app_client: AsyncClient) -> None:
    await _clear_mailpit()
    reg = await _register_owner(app_client, email="reset.owner@example.com")
    assert reg.status_code == 201
    existing_refresh = reg.json()["refresh_token"]

    # Unknown email still returns 202 and sends no email
    unknown = await app_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "nobody@example.com"},
    )
    assert unknown.status_code == 202
    assert await _list_mailpit_messages() == []

    # Known email returns 202 and delivers reset link to Mailpit
    forgot = await app_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "reset.owner@example.com"},
    )
    assert forgot.status_code == 202

    # Wait briefly for Mailpit indexing
    messages: list[dict[str, Any]] = []
    for _ in range(10):
        messages = await _list_mailpit_messages()
        if messages:
            break
        await asyncio.sleep(0.1)
    assert len(messages) == 1

    detail = await _get_mailpit_message(messages[0]["ID"])
    text_content = str(detail.get("Text", "")) + str(detail.get("HTML", ""))
    match = re.search(r"token=([A-Za-z0-9_\-]+)", text_content)
    assert match is not None
    reset_token = match.group(1)

    # Consume token to reset password
    reset = await app_client.post(
        "/api/v1/auth/reset-password",
        json={"token": reset_token, "new_password": "BrandNewPassword99!"},
    )
    assert reset.status_code == 200
    assert reset.json() == {"ok": True}

    # Reusing the same reset token must fail with 401 reset_token_invalid
    reused = await app_client.post(
        "/api/v1/auth/reset-password",
        json={"token": reset_token, "new_password": "AnotherPassword99!"},
    )
    assert reused.status_code == 401
    assert reused.json()["error"]["code"] == "reset_token_invalid"

    # Prior refresh token must be revoked
    old_ref = await app_client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": existing_refresh},
    )
    assert old_ref.status_code == 401

    # Can login with new password
    login = await app_client.post(
        "/api/v1/auth/login",
        json={"email": "reset.owner@example.com", "password": "BrandNewPassword99!"},
    )
    assert login.status_code == 200

    # Expired reset token check
    user = await User.find_one(User.email == "reset.owner@example.com")
    assert user is not None and user.id is not None
    expired_doc = PasswordResetToken(
        user_id=user.id,
        token_hash=hash_opaque_token("expired-raw-token"),
        expires_at=now_utc() - timedelta(minutes=1),
    )
    await expired_doc.insert()
    bad_reset = await app_client.post(
        "/api/v1/auth/reset-password",
        json={"token": "expired-raw-token", "new_password": "BrandNewPassword99!"},
    )
    assert bad_reset.status_code == 401
    assert bad_reset.json()["error"]["code"] == "reset_token_invalid"

    # Also verify DB connection helper returns expected database name
    assert get_database().name == get_settings().mongodb_db
    # Ensure RefreshToken model exists and records were persisted
    assert await RefreshToken.find(RefreshToken.user_id == user.id).count() >= 1


@pytest.mark.asyncio
async def test_concurrent_refresh_and_reset_password_race_safety(
    app_client: AsyncClient,
) -> None:
    await _clear_mailpit()
    reg = await _register_owner(app_client, email="race.owner@example.com")
    assert reg.status_code == 201
    r1 = reg.json()["refresh_token"]
    assert r1

    # 5 concurrent POST /auth/refresh calls on the same refresh token:
    # 0 server 500s, at most 1 winner, all losers 401 token_reused, and family/r2 revoked.
    refresh_responses = await asyncio.gather(
        *[
            app_client.post("/api/v1/auth/refresh", json={"refresh_token": r1})
            for _ in range(5)
        ]
    )
    statuses = [resp.status_code for resp in refresh_responses]
    assert all(code in (200, 401) for code in statuses), statuses
    assert statuses.count(200) <= 1
    for resp in refresh_responses:
        if resp.status_code == 401:
            assert resp.json()["error"]["code"] == "token_reused"
        else:
            r2 = resp.json()["refresh_token"]
            assert r2
            # Because concurrent reuse occurred, the entire family (incl. r2) is revoked
            follow_up = await app_client.post(
                "/api/v1/auth/refresh", json={"refresh_token": r2}
            )
            assert follow_up.status_code == 401
            assert follow_up.json()["error"]["code"] == "token_reused"

    # 2 concurrent POST /auth/reset-password calls on the same single-use token
    forgot = await app_client.post(
        "/api/v1/auth/forgot-password",
        json={"email": "race.owner@example.com"},
    )
    assert forgot.status_code == 202

    messages: list[dict[str, Any]] = []
    for _ in range(10):
        messages = await _list_mailpit_messages()
        if messages:
            break
        await asyncio.sleep(0.1)
    assert len(messages) == 1
    detail = await _get_mailpit_message(messages[0]["ID"])
    text_content = str(detail.get("Text", "")) + str(detail.get("HTML", ""))
    match = re.search(r"token=([A-Za-z0-9_\-]+)", text_content)
    assert match is not None
    reset_token = match.group(1)

    reset_responses = await asyncio.gather(
        *[
            app_client.post(
                "/api/v1/auth/reset-password",
                json={"token": reset_token, "new_password": "RaceSafePassword1!"},
            )
            for _ in range(2)
        ]
    )
    reset_statuses = sorted(resp.status_code for resp in reset_responses)
    assert reset_statuses == [200, 401], reset_statuses
    for resp in reset_responses:
        if resp.status_code == 401:
            assert resp.json()["error"]["code"] == "reset_token_invalid"


@pytest.mark.asyncio
async def test_deep_nesting_returns_422_and_cursor_rejects_nan_infinity(
    app_client: AsyncClient,
) -> None:
    # 1200-level nested JSON must return 422 validation_error, never 500 RecursionError
    nested_raw = ('{"email":' * 1200) + '"x@example.com"' + ("}" * 1200)
    deep_resp = await app_client.post(
        "/api/v1/auth/login",
        content=nested_raw,
        headers={"Content-Type": "application/json"},
    )
    assert deep_resp.status_code == 422
    assert deep_resp.json()["error"]["code"] == "validation_error"

    with pytest.raises(ValueError, match="Maximum payload nesting depth exceeded"):
        deep_dict: dict[str, Any] = {"leaf": 1}
        for _ in range(70):
            deep_dict = {"nested": deep_dict}
        sanitize_no_mongo_operators(deep_dict)

    # Pagination cursor containing NaN / Infinity / -Infinity must return 422
    reg = await _register_owner(app_client, email="cursor.owner@example.com")
    assert reg.status_code == 201
    access = reg.json()["access_token"]

    for bad_json in ('[NaN,"65f000000000000000000001"]', "[Infinity]", "[-Infinity]"):
        bad_cursor = (
            base64.urlsafe_b64encode(bad_json.encode("utf-8"))
            .decode("ascii")
            .rstrip("=")
        )
        with pytest.raises(DomainError) as exc_info:
            decode_cursor(bad_cursor, 2)
        assert exc_info.value.status_code == 422
        assert exc_info.value.code == ErrorCode.VALIDATION_ERROR

        api_resp = await app_client.get(
            f"/api/v1/audit-logs?cursor={bad_cursor}",
            headers={"Authorization": f"Bearer {access}"},
        )
        assert api_resp.status_code == 422
        assert api_resp.json()["error"]["code"] == "validation_error"
