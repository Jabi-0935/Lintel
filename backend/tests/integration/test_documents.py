"""Unit & integration tests for M7-BE (core.storage, documents module, cleanup_job)."""

from __future__ import annotations

import os
import sys
from collections.abc import AsyncIterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import boto3
import httpx
import pytest
import pytest_asyncio
from beanie import PydanticObjectId
from httpx import ASGITransport, AsyncClient

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Configure local Mongo RS + MinIO test environment before importing app modules
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017/?replicaSet=rs0")
os.environ.setdefault("MONGODB_DB", "house_test_m7be")
os.environ.setdefault("JWT_SECRET", "test-jwt-secret-key-with-more-than-32-characters")
os.environ.setdefault(
    "ID_ENCRYPTION_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
)
os.environ.setdefault("S3_ENDPOINT", "http://localhost:9000")
os.environ.setdefault("S3_BUCKET", "house-docs")
os.environ.setdefault("S3_ACCESS_KEY", "minioadmin")
os.environ.setdefault("S3_SECRET_KEY", "minioadmin123")
os.environ.setdefault("S3_REGION", "auto")

from app.core.clock import freeze_clock, now_utc  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.db import (  # noqa: E402
    close_db,
    get_database,
    init_db,
    register_document_models,
)
from app.core.errors import DomainError, ErrorCode  # noqa: E402
from app.core.health import register_storage_health_check  # noqa: E402
from app.core.security import rate_limiter  # noqa: E402
from app.core.storage import (  # noqa: E402
    InMemoryStorageBackend,
    S3StorageBackend,
    build_storage_key,
    get_storage_backend,
    reset_storage_backend,
    set_storage_backend,
    storage_health_check,
)
from app.jobs.cleanup_job import run_document_cleanup  # noqa: E402
from app.main import DOCUMENT_MODELS, _register_cross_module_hooks, create_app  # noqa: E402
from app.modules.audit.models import AuditLog  # noqa: E402
from app.modules.documents.models import DocumentRecord  # noqa: E402
from app.modules.documents.schemas import MAX_DOCUMENT_BYTES  # noqa: E402
from app.modules.documents.service import (  # noqa: E402
    clear_ref_checkers,
    ensure_owned_document,
    register_ref_checker,
)


def _ensure_minio_bucket_exists() -> None:
    settings = get_settings()
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        region_name=settings.s3_region,
    )
    existing = [b["Name"] for b in client.list_buckets().get("Buckets", [])]
    if settings.s3_bucket not in existing:
        client.create_bucket(Bucket=settings.s3_bucket)


async def _cleanup_minio_prefix(prefix: str = "owners/") -> None:
    storage = get_storage_backend()
    if isinstance(storage, S3StorageBackend):
        for obj in await storage.list_objects(prefix):
            await storage.delete_object(obj.key)


@pytest_asyncio.fixture
async def doc_client() -> AsyncIterator[AsyncClient]:
    """Spin up test FastAPI app with DocumentRecord + documents.router on real Mongo RS & MinIO."""
    get_settings.cache_clear()
    reset_storage_backend()
    clear_ref_checkers()
    rate_limiter.clear()
    settings = get_settings()
    _ensure_minio_bucket_exists()

    models = DOCUMENT_MODELS
    register_document_models(models)
    db = await init_db(
        models=models,
        mongodb_uri=settings.mongodb_uri,
        mongodb_db=settings.mongodb_db,
    )
    for col in await db.list_collection_names():
        await db[col].delete_many({})
    await _cleanup_minio_prefix("owners/")

    _register_cross_module_hooks()
    test_app = create_app()
    register_storage_health_check(storage_health_check)

    transport = ASGITransport(app=test_app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client

    await _cleanup_minio_prefix("owners/")
    for col in await db.list_collection_names():
        await db[col].delete_many({})
    register_storage_health_check(None)
    clear_ref_checkers()
    reset_storage_backend()
    rate_limiter.clear()
    await close_db()


async def _register_owner(
    client: AsyncClient,
    *,
    email: str,
    name: str = "Owner",
) -> tuple[PydanticObjectId, dict[str, str]]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword123!",
            "name": name,
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    owner_id = PydanticObjectId(body["user"]["id"])
    headers = {"Authorization": f"Bearer {body['access_token']}"}
    return owner_id, headers


async def _seed_owned_entity(
    collection: str,
    owner_id: PydanticObjectId,
    extra: dict[str, Any] | None = None,
) -> PydanticObjectId:
    oid = PydanticObjectId()
    doc: dict[str, Any] = {"_id": oid, "owner_id": owner_id}
    if extra:
        doc.update(extra)
    await get_database()[collection].insert_one(doc)
    return oid


@pytest.mark.asyncio
async def test_storage_health_and_in_memory_backend(doc_client: AsyncClient) -> None:
    health = await doc_client.get("/api/v1/health")
    assert health.status_code == 200
    assert health.json() == {
        "status": "ok",
        "db": "ok",
        "storage": "ok",
        "env": "test",
    }

    fake = InMemoryStorageBackend()
    assert await fake.ping() is True
    key = build_storage_key(
        "507f1f77bcf86cd799439011",
        "tenant",
        "507f1f77bcf86cd799439012",
        "Aadhaar Card.PDF",
        content_type="application/pdf",
    )
    assert key.startswith(
        "owners/507f1f77bcf86cd799439011/tenant/507f1f77bcf86cd799439012/"
    )
    assert key.endswith(".pdf")

    put_info = await fake.presign_put(key, "application/pdf")
    assert put_info.expires_in == 300
    assert put_info.headers["Content-Type"] == "application/pdf"

    fake.put_object(key, b"%PDF-1.4\nhello", content_type="application/pdf")
    head = await fake.head_object(key)
    assert head is not None
    assert head.size_bytes == 14
    assert head.content_type == "application/pdf"

    listed = await fake.list_objects("owners/")
    assert len(listed) == 1
    assert listed[0].key == key

    await fake.delete_object(key)
    assert await fake.head_object(key) is None


@pytest.mark.asyncio
async def test_minio_presigned_upload_confirm_list_download_and_private_bucket(
    doc_client: AsyncClient,
) -> None:
    owner_a, hdr_a = await _register_owner(doc_client, email="ownera@example.com")
    tenant_id = await _seed_owned_entity("tenants", owner_a, {"full_name": "Ravi"})
    sample_bytes = b"\x89PNG\r\n\x1a\n" + b"0" * 128

    # 1. Request presigned PUT URL
    url_resp = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_a,
        json={
            "ref": {"kind": "tenant", "id": str(tenant_id)},
            "category": "aadhaar",
            "file_name": "ravi aadhaar.png",
            "content_type": "image/png",
            "size_bytes": len(sample_bytes),
        },
    )
    assert url_resp.status_code == 200, url_resp.text
    url_data = url_resp.json()
    assert url_data["expires_in"] == 300
    storage_key = url_data["storage_key"]
    assert storage_key.startswith(f"owners/{owner_a}/tenant/{tenant_id}/")
    assert storage_key.endswith(".png")

    # 2. Direct upload to real MinIO via presigned PUT
    async with httpx.AsyncClient(timeout=10.0) as s3_http:
        put_res = await s3_http.put(
            url_data["upload_url"],
            content=sample_bytes,
            headers=url_data["headers"],
        )
        assert put_res.status_code in (200, 204), put_res.text

        # Private bucket: direct unauthenticated GET must be denied (403)
        settings = get_settings()
        direct_get = await s3_http.get(
            f"{settings.s3_endpoint}/{settings.s3_bucket}/{storage_key}"
        )
        assert direct_get.status_code == 403

    # 3. Confirm document metadata
    confirm_resp = await doc_client.post(
        "/api/v1/documents",
        headers=hdr_a,
        json={
            "storage_key": storage_key,
            "ref": {"kind": "tenant", "id": str(tenant_id)},
            "category": "aadhaar",
            "file_name": "ravi aadhaar.png",
            "content_type": "image/png",
            "size_bytes": len(sample_bytes),
            "note": "Front scan",
        },
    )
    assert confirm_resp.status_code == 201, confirm_resp.text
    doc_json = confirm_resp.json()
    assert "storage_key" not in doc_json
    assert doc_json["file_name"] == "ravi aadhaar.png"
    assert doc_json["size_bytes"] == len(sample_bytes)
    assert doc_json["note"] == "Front scan"
    doc_id = doc_json["id"]

    # Confirming the same storage_key again returns 409 conflict
    dup_resp = await doc_client.post(
        "/api/v1/documents",
        headers=hdr_a,
        json={
            "storage_key": storage_key,
            "ref": {"kind": "tenant", "id": str(tenant_id)},
            "category": "aadhaar",
            "file_name": "ravi aadhaar.png",
            "content_type": "image/png",
            "size_bytes": len(sample_bytes),
        },
    )
    assert dup_resp.status_code == 409

    # Audit log recorded without leaking storage_key
    audits = await AuditLog.find(
        AuditLog.owner_id == owner_a, AuditLog.entity_id == doc_id
    ).to_list()
    assert len(audits) == 1
    assert audits[0].action == "create"
    assert audits[0].after is not None
    assert "storage_key" not in audits[0].after

    # 4. List documents never exposes storage_key
    list_resp = await doc_client.get(
        f"/api/v1/documents?ref_kind=tenant&ref_id={tenant_id}&category=aadhaar",
        headers=hdr_a,
    )
    assert list_resp.status_code == 200
    items = list_resp.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == doc_id
    assert "storage_key" not in items[0]

    # 5. Download URL fetches real object from MinIO with Content-Disposition
    dl_resp = await doc_client.get(
        f"/api/v1/documents/{doc_id}/download-url",
        headers=hdr_a,
    )
    assert dl_resp.status_code == 200
    dl_data = dl_resp.json()
    assert dl_data["expires_in"] == 300
    async with httpx.AsyncClient(timeout=10.0) as s3_http:
        fetched = await s3_http.get(dl_data["download_url"])
        assert fetched.status_code == 200
        assert fetched.content == sample_bytes
        assert "ravi aadhaar.png" in fetched.headers.get("content-disposition", "")


@pytest.mark.asyncio
async def test_validation_abuse_missing_upload_and_tampered_keys(
    doc_client: AsyncClient,
) -> None:
    owner_a, hdr_a = await _register_owner(doc_client, email="abuse_a@example.com")
    owner_b, hdr_b = await _register_owner(doc_client, email="abuse_b@example.com")
    tenant_a = await _seed_owned_entity("tenants", owner_a)
    unit_a = await _seed_owned_entity("units", owner_a)

    # Disallowed content type -> file_type_not_allowed
    bad_type = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_a,
        json={
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "other",
            "file_name": "script.js",
            "content_type": "application/javascript",
            "size_bytes": 100,
        },
    )
    assert bad_type.status_code == 422
    assert bad_type.json()["error"]["code"] == ErrorCode.FILE_TYPE_NOT_ALLOWED

    # Oversized file -> file_too_large
    too_big = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_a,
        json={
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "agreement",
            "file_name": "huge.pdf",
            "content_type": "application/pdf",
            "size_bytes": MAX_DOCUMENT_BYTES + 1,
        },
    )
    assert too_big.status_code == 422
    assert too_big.json()["error"]["code"] == ErrorCode.FILE_TOO_LARGE

    # Missing object on confirm -> upload_not_found
    url_ok = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_a,
        json={
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "pan",
            "file_name": "pan.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 120,
        },
    )
    assert url_ok.status_code == 200
    missing_key = url_ok.json()["storage_key"]

    missing_confirm = await doc_client.post(
        "/api/v1/documents",
        headers=hdr_a,
        json={
            "storage_key": missing_key,
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "pan",
            "file_name": "pan.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 120,
        },
    )
    assert missing_confirm.status_code == 404
    assert missing_confirm.json()["error"]["code"] == ErrorCode.UPLOAD_NOT_FOUND

    # Tampered keys rejected: path traversal / mismatched ref / foreign owner key
    traversal = await doc_client.post(
        "/api/v1/documents",
        headers=hdr_a,
        json={
            "storage_key": f"owners/{owner_a}/tenant/{tenant_a}/../../secret.pdf",
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "pan",
            "file_name": "pan.pdf",
            "content_type": "application/pdf",
            "size_bytes": 120,
        },
    )
    assert traversal.status_code == 422

    # Key belonging to unit_a cannot be confirmed against tenant_a
    mismatch_ref = await doc_client.post(
        "/api/v1/documents",
        headers=hdr_a,
        json={
            "storage_key": f"owners/{owner_a}/unit/{unit_a}/{'a' * 32}.pdf",
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "pan",
            "file_name": "pan.pdf",
            "content_type": "application/pdf",
            "size_bytes": 120,
        },
    )
    assert mismatch_ref.status_code == 422

    # Owner B trying to confirm using Owner A's storage_key -> 404
    tenant_b = await _seed_owned_entity("tenants", owner_b)
    foreign_key_attempt = await doc_client.post(
        "/api/v1/documents",
        headers=hdr_b,
        json={
            "storage_key": missing_key,
            "ref": {"kind": "tenant", "id": str(tenant_b)},
            "category": "pan",
            "file_name": "pan.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 120,
        },
    )
    assert foreign_key_attempt.status_code == 404

    # Real upload exceeding 5MB in MinIO rejected even if upload-url was requested small
    storage = get_storage_backend()
    assert isinstance(storage, S3StorageBackend)
    oversized_bytes = b"%PDF-1.4\n" + b"X" * (MAX_DOCUMENT_BYTES + 100)
    oversized_put = await storage.presign_put(missing_key, "application/pdf")
    async with httpx.AsyncClient(timeout=20.0) as s3_http:
        r = await s3_http.put(
            oversized_put.url,
            content=oversized_bytes,
            headers=oversized_put.headers,
        )
        assert r.status_code in (200, 204)

    confirm_oversized = await doc_client.post(
        "/api/v1/documents",
        headers=hdr_a,
        json={
            "storage_key": missing_key,
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "pan",
            "file_name": "big.pdf",
            "content_type": "application/pdf",
            "size_bytes": 500,
        },
    )
    assert confirm_oversized.status_code == 422
    assert confirm_oversized.json()["error"]["code"] == ErrorCode.FILE_TOO_LARGE

    # Content-type spoofing on InMemoryStorageBackend (uploaded text/plain, claimed image/jpeg)
    fake = InMemoryStorageBackend()
    set_storage_backend(fake)
    spoof_key = f"owners/{owner_a}/tenant/{tenant_a}/{'b' * 32}.jpg"
    fake.put_object(spoof_key, b"not-an-image", content_type="text/plain")
    spoof_resp = await doc_client.post(
        "/api/v1/documents",
        headers=hdr_a,
        json={
            "storage_key": spoof_key,
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "photo",
            "file_name": "photo.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 12,
        },
    )
    assert spoof_resp.status_code == 422
    assert spoof_resp.json()["error"]["code"] == ErrorCode.FILE_TYPE_NOT_ALLOWED


@pytest.mark.asyncio
async def test_cross_owner_isolation_checklist_archive_and_helper(
    doc_client: AsyncClient,
) -> None:
    fake = InMemoryStorageBackend()
    set_storage_backend(fake)

    owner_a, hdr_a = await _register_owner(doc_client, email="iso_a@example.com")
    owner_b, hdr_b = await _register_owner(doc_client, email="iso_b@example.com")
    tenant_a = await _seed_owned_entity("tenants", owner_a)
    payment_a = await _seed_owned_entity("payments", owner_a)

    # Foreign ref on upload-url -> 404 (via registered unit checker + fallback)
    unit_a = await _seed_owned_entity(
        "units",
        owner_a,
        {
            "property_id": PydanticObjectId(),
            "name": "101",
            "listed_rent_paise": 1000000,
            "under_maintenance": False,
            "utility_connections": [],
        },
    )
    unit_upload_ok = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_a,
        json={
            "ref": {"kind": "unit", "id": str(unit_a)},
            "category": "photo",
            "file_name": "unit.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 100,
        },
    )
    assert unit_upload_ok.status_code == 200

    foreign_unit_upload = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_b,
        json={
            "ref": {"kind": "unit", "id": str(unit_a)},
            "category": "photo",
            "file_name": "unit.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 100,
        },
    )
    assert foreign_unit_upload.status_code == 404

    foreign_upload = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_b,
        json={
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "aadhaar",
            "file_name": "id.pdf",
            "content_type": "application/pdf",
            "size_bytes": 100,
        },
    )
    assert foreign_upload.status_code == 404

    # Custom ref_checker hook test
    async def _deny_bills(_owner: PydanticObjectId, _ref: PydanticObjectId) -> bool:
        return False

    register_ref_checker("bill", _deny_bills)
    bill_a = await _seed_owned_entity("bills", owner_a)
    blocked_by_hook = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_a,
        json={
            "ref": {"kind": "bill", "id": str(bill_a)},
            "category": "bill",
            "file_name": "bill.pdf",
            "content_type": "application/pdf",
            "size_bytes": 100,
        },
    )
    assert blocked_by_hook.status_code == 404

    # Initial KYC checklist -> all 4 missing
    chk0 = await doc_client.get(
        f"/api/v1/tenants/{tenant_a}/document-checklist", headers=hdr_a
    )
    assert chk0.status_code == 200
    assert chk0.json()["complete"] is False
    assert chk0.json()["missing_categories"] == [
        "aadhaar",
        "pan",
        "agreement",
        "police_verification",
    ]

    # Foreign owner cannot read tenant checklist -> 404
    chk_foreign = await doc_client.get(
        f"/api/v1/tenants/{tenant_a}/document-checklist", headers=hdr_b
    )
    assert chk_foreign.status_code == 404

    # Upload & confirm aadhaar + agreement for tenant_a, and payment_proof for payment_a
    doc_ids: list[str] = []
    for ref_kind, ref_id, cat, fname in (
        ("tenant", tenant_a, "aadhaar", "aadhaar.pdf"),
        ("tenant", tenant_a, "agreement", "agreement.pdf"),
        ("payment", payment_a, "payment_proof", "upi.png"),
    ):
        ct = "image/png" if fname.endswith(".png") else "application/pdf"
        payload = b"data-" + fname.encode()
        up = await doc_client.post(
            "/api/v1/documents/upload-url",
            headers=hdr_a,
            json={
                "ref": {"kind": ref_kind, "id": str(ref_id)},
                "category": cat,
                "file_name": fname,
                "content_type": ct,
                "size_bytes": len(payload),
            },
        )
        assert up.status_code == 200
        key = up.json()["storage_key"]
        fake.put_object(key, payload, content_type=ct)
        conf = await doc_client.post(
            "/api/v1/documents",
            headers=hdr_a,
            json={
                "storage_key": key,
                "ref": {"kind": ref_kind, "id": str(ref_id)},
                "category": cat,
                "file_name": fname,
                "content_type": ct,
                "size_bytes": len(payload),
            },
        )
        assert conf.status_code == 201
        doc_ids.append(conf.json()["id"])

    aadhaar_doc_id, _, payment_doc_id = doc_ids

    # Checklist updated
    chk1 = await doc_client.get(
        f"/api/v1/tenants/{tenant_a}/document-checklist", headers=hdr_a
    )
    assert chk1.status_code == 200
    assert chk1.json()["missing_categories"] == ["pan", "police_verification"]
    by_cat = {item["category"]: item for item in chk1.json()["recommended"]}
    assert by_cat["aadhaar"]["present"] is True
    assert by_cat["agreement"]["present"] is True
    assert by_cat["pan"]["present"] is False

    # Pagination works
    page1 = await doc_client.get("/api/v1/documents?limit=2", headers=hdr_a)
    assert page1.status_code == 200
    assert len(page1.json()["items"]) == 2
    assert page1.json()["next_cursor"] is not None
    page2 = await doc_client.get(
        f"/api/v1/documents?limit=2&cursor={page1.json()['next_cursor']}",
        headers=hdr_a,
    )
    assert page2.status_code == 200
    assert len(page2.json()["items"]) == 1
    assert page2.json()["next_cursor"] is None

    # Owner B gets 404 on download-url & archive, and empty list
    assert (
        await doc_client.get(
            f"/api/v1/documents/{payment_doc_id}/download-url", headers=hdr_b
        )
    ).status_code == 404
    assert (
        await doc_client.post(
            f"/api/v1/documents/{payment_doc_id}/archive", headers=hdr_b
        )
    ).status_code == 404
    assert (await doc_client.get("/api/v1/documents", headers=hdr_b)).json()[
        "items"
    ] == []

    # ensure_owned_document helper for M4-BE / M5-BE
    owned_doc = await ensure_owned_document(owner_a, payment_doc_id)
    assert str(owned_doc.id) == payment_doc_id
    with pytest.raises(DomainError) as foreign_helper_exc:
        await ensure_owned_document(owner_b, payment_doc_id)
    assert foreign_helper_exc.value.status_code == 404

    # Archive aadhaar_doc -> excluded from default list, checklist, and ensure_owned_document
    arch = await doc_client.post(
        f"/api/v1/documents/{aadhaar_doc_id}/archive", headers=hdr_a
    )
    assert arch.status_code == 200
    assert arch.json()["archived_at"] is not None

    with pytest.raises(DomainError) as archived_helper_exc:
        await ensure_owned_document(owner_a, aadhaar_doc_id)
    assert archived_helper_exc.value.status_code == 404

    chk2 = await doc_client.get(
        f"/api/v1/tenants/{tenant_a}/document-checklist", headers=hdr_a
    )
    assert "aadhaar" in chk2.json()["missing_categories"]

    default_list = await doc_client.get("/api/v1/documents", headers=hdr_a)
    assert len(default_list.json()["items"]) == 2
    with_archived = await doc_client.get(
        "/api/v1/documents?include_archived=true", headers=hdr_a
    )
    assert len(with_archived.json()["items"]) == 3


@pytest.mark.asyncio
async def test_cleanup_job_in_memory_and_real_minio(doc_client: AsyncClient) -> None:
    owner_a, hdr_a = await _register_owner(doc_client, email="cleanup@example.com")
    tenant_a = await _seed_owned_entity("tenants", owner_a)

    # Part A: Unit test with InMemoryStorageBackend (dry_run + real delete)
    fake = InMemoryStorageBackend()
    set_storage_backend(fake)
    t_now = now_utc()

    old_orphan_key = f"owners/{owner_a}/tenant/{tenant_a}/{'1' * 32}.pdf"
    recent_orphan_key = f"owners/{owner_a}/tenant/{tenant_a}/{'2' * 32}.pdf"
    active_key = f"owners/{owner_a}/tenant/{tenant_a}/{'3' * 32}.pdf"
    recent_archived_key = f"owners/{owner_a}/tenant/{tenant_a}/{'4' * 32}.pdf"
    expired_archived_key = f"owners/{owner_a}/tenant/{tenant_a}/{'5' * 32}.pdf"

    fake.put_object(
        old_orphan_key, b"old-orphan", last_modified=t_now - timedelta(hours=25)
    )
    fake.put_object(
        recent_orphan_key, b"new-orphan", last_modified=t_now - timedelta(hours=2)
    )
    fake.put_object(active_key, b"active", last_modified=t_now - timedelta(days=40))
    fake.put_object(
        recent_archived_key,
        b"recent-arch",
        last_modified=t_now - timedelta(days=10),
    )
    fake.put_object(
        expired_archived_key,
        b"expired-arch",
        last_modified=t_now - timedelta(days=35),
    )

    from app.modules.documents.models import DocRef

    active_doc = DocumentRecord(
        owner_id=owner_a,
        ref=DocRef(kind="tenant", id=tenant_a),
        category="aadhaar",
        file_name="active.pdf",
        content_type="application/pdf",
        size_bytes=6,
        storage_key=active_key,
        uploaded_by=owner_a,
    )
    await active_doc.insert()

    recent_arch_doc = DocumentRecord(
        owner_id=owner_a,
        ref=DocRef(kind="tenant", id=tenant_a),
        category="pan",
        file_name="recent_arch.pdf",
        content_type="application/pdf",
        size_bytes=11,
        storage_key=recent_archived_key,
        uploaded_by=owner_a,
        archived_at=t_now - timedelta(days=10),
    )
    await recent_arch_doc.insert()

    expired_arch_doc = DocumentRecord(
        owner_id=owner_a,
        ref=DocRef(kind="tenant", id=tenant_a),
        category="agreement",
        file_name="expired_arch.pdf",
        content_type="application/pdf",
        size_bytes=12,
        storage_key=expired_archived_key,
        uploaded_by=owner_a,
        archived_at=t_now - timedelta(days=31),
    )
    await expired_arch_doc.insert()

    # Dry-run: finds targets, deletes nothing
    dry = await run_document_cleanup(dry_run=True)
    assert dry.dry_run is True
    assert dry.orphan_keys_found == 1
    assert dry.orphan_keys_deleted == 0
    assert dry.orphan_keys == [old_orphan_key]
    assert dry.archived_docs_found == 1
    assert dry.archived_docs_purged == 0
    assert await fake.head_object(old_orphan_key) is not None
    assert await fake.head_object(expired_archived_key) is not None

    # Live run: purges expired archive + old orphan, preserves rest
    live = await run_document_cleanup(dry_run=False)
    assert live.orphan_keys_found == 1
    assert live.orphan_keys_deleted == 1
    assert live.archived_docs_found == 1
    assert live.archived_docs_purged == 1
    assert await fake.head_object(old_orphan_key) is None
    assert await fake.head_object(expired_archived_key) is None
    assert await fake.head_object(recent_orphan_key) is not None
    assert await fake.head_object(active_key) is not None
    assert await fake.head_object(recent_archived_key) is not None
    assert await DocumentRecord.get(expired_arch_doc.id) is None
    assert await DocumentRecord.get(active_doc.id) is not None

    # Part B: Real MinIO orphan cleanup integration test
    reset_storage_backend()
    up = await doc_client.post(
        "/api/v1/documents/upload-url",
        headers=hdr_a,
        json={
            "ref": {"kind": "tenant", "id": str(tenant_a)},
            "category": "photo",
            "file_name": "orphan.png",
            "content_type": "image/png",
            "size_bytes": 12,
        },
    )
    assert up.status_code == 200
    minio_orphan_key = up.json()["storage_key"]
    async with httpx.AsyncClient(timeout=10.0) as s3_http:
        put_res = await s3_http.put(
            up.json()["upload_url"],
            content=b"\x89PNG\r\n\x1a\n1234",
            headers=up.json()["headers"],
        )
        assert put_res.status_code in (200, 204)

    s3_backend = get_storage_backend()
    assert await s3_backend.head_object(minio_orphan_key) is not None

    # Advance clock 26h so MinIO object's LastModified is older than 24h cutoff
    with freeze_clock(now_utc() + timedelta(hours=26)):
        minio_cleanup = await run_document_cleanup(dry_run=False)
        assert minio_cleanup.orphan_keys_found >= 1
        assert minio_cleanup.orphan_keys_deleted >= 1
        assert minio_orphan_key in minio_cleanup.orphan_keys

    assert await s3_backend.head_object(minio_orphan_key) is None
