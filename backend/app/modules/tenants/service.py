# pyright: strict
"""Tenants service layer (CRUD, search, ID encryption/masking, audit)."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Awaitable, Callable, Sequence
from typing import Any

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core.clock import now_utc
from app.core.crypto import decrypt_field, encrypt_field, mask_id_number
from app.core.db import transaction
from app.core.errors import DomainError, ErrorCode
from app.core.pagination import DEFAULT_PAGE_LIMIT, PageResult, paginate
from app.modules.audit import service as audit_service
from app.modules.tenants.models import EmergencyContact, Tenant
from app.modules.tenants.schemas import (
    EmergencyContactSchema,
    TenantCreate,
    TenantRead,
    TenantUpdate,
)

# ---------------------------------------------------------------------------
# Cross-module tenancy hook (wired in app/main.py)
# ---------------------------------------------------------------------------

TenantInUseChecker = Callable[
    [PydanticObjectId, PydanticObjectId, AsyncIOMotorClientSession | None],
    Awaitable[bool],
]


async def _default_tenant_in_use_checker(
    _owner_id: PydanticObjectId,
    _tenant_id: PydanticObjectId,
    _session: AsyncIOMotorClientSession | None = None,
) -> bool:
    return False


_tenant_in_use_checker: TenantInUseChecker = _default_tenant_in_use_checker


def register_tenant_in_use_checker(fn: TenantInUseChecker | None) -> None:
    """Register callback checking whether a tenant was ever referenced by a tenancy."""
    global _tenant_in_use_checker
    _tenant_in_use_checker = fn or _default_tenant_in_use_checker


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _to_embedded_emergency_contact(
    item: EmergencyContactSchema | None,
) -> EmergencyContact | None:
    if item is None:
        return None
    return EmergencyContact(
        name=item.name,
        phone=item.phone,
        relation=item.relation,
    )


def _to_schema_emergency_contact(
    item: EmergencyContact | None,
) -> EmergencyContactSchema | None:
    if item is None:
        return None
    return EmergencyContactSchema(
        name=item.name,
        phone=item.phone,
        relation=item.relation,
    )


def _id_fingerprint(encrypted_value: str | None) -> str | None:
    if encrypted_value is None:
        return None
    plain = decrypt_field(encrypted_value)
    return hashlib.sha256(plain.encode("utf-8")).hexdigest()[:12]


def _tenant_snapshot(tenant: Tenant) -> dict[str, Any]:
    """Build an audit snapshot without ever exposing plaintext id_number."""
    return {
        "id": str(tenant.id) if tenant.id is not None else None,
        "full_name": tenant.full_name,
        "phone": tenant.phone,
        "alt_phone": tenant.alt_phone,
        "email": tenant.email,
        "permanent_address": tenant.permanent_address,
        "occupation": tenant.occupation,
        "emergency_contact": (
            tenant.emergency_contact.model_dump(mode="json")
            if tenant.emergency_contact
            else None
        ),
        "id_proof_type": tenant.id_proof_type,
        "id_number": mask_id_number(tenant.id_number_encrypted),
        "id_number_digest": _id_fingerprint(tenant.id_number_encrypted),
        "notes": tenant.notes,
        "user_id": str(tenant.user_id) if tenant.user_id is not None else None,
        "archived_at": tenant.archived_at.isoformat() if tenant.archived_at else None,
    }


def to_tenant_read(tenant: Tenant, *, mask_id: bool = False) -> TenantRead:
    assert tenant.id is not None
    if tenant.id_number_encrypted is None:
        id_number_out: str | None = None
    elif mask_id:
        id_number_out = mask_id_number(tenant.id_number_encrypted)
    else:
        id_number_out = decrypt_field(tenant.id_number_encrypted)

    return TenantRead(
        id=str(tenant.id),
        owner_id=str(tenant.owner_id),
        full_name=tenant.full_name,
        phone=tenant.phone,
        alt_phone=tenant.alt_phone,
        email=tenant.email,
        permanent_address=tenant.permanent_address,
        occupation=tenant.occupation,
        emergency_contact=_to_schema_emergency_contact(tenant.emergency_contact),
        id_proof_type=tenant.id_proof_type,
        id_number=id_number_out,
        notes=tenant.notes,
        user_id=str(tenant.user_id) if tenant.user_id is not None else None,
        archived_at=tenant.archived_at,
        created_at=tenant.created_at,
        updated_at=tenant.updated_at,
    )


# ---------------------------------------------------------------------------
# Exported cross-module helpers (consumed by tenancies, etc.)
# ---------------------------------------------------------------------------


async def get_tenant_or_404(
    owner_id: PydanticObjectId,
    tenant_id: str | PydanticObjectId,
    *,
    include_archived: bool = True,
    session: AsyncIOMotorClientSession | None = None,
) -> Tenant:
    """Fetch an owner-scoped Tenant or raise 404."""
    return await Tenant.get_owned_or_404(
        owner_id,
        tenant_id,
        include_archived=include_archived,
        session=session,
        not_found_message="Tenant not found",
    )


async def tenant_owned_exists(
    owner_id: PydanticObjectId,
    tenant_id: PydanticObjectId,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if a Tenant with `tenant_id` exists for `owner_id`."""
    count = await Tenant.find_owned(
        owner_id,
        Tenant.id == tenant_id,
        include_archived=True,
        session=session,
    ).count()
    return count > 0


async def get_tenants_by_ids(
    owner_id: PydanticObjectId,
    tenant_ids: Sequence[PydanticObjectId],
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> dict[PydanticObjectId, Tenant]:
    """Batch-fetch owner-scoped Tenants by IDs (including archived for history)."""
    ids = list(dict.fromkeys(tenant_ids))
    if not ids:
        return {}
    docs = await Tenant.find_owned(
        owner_id,
        {"_id": {"$in": ids}},
        include_archived=True,
        session=session,
    ).to_list()
    return {doc.id: doc for doc in docs if doc.id is not None}


# ---------------------------------------------------------------------------
# Tenant CRUD, search, archive/unarchive, delete
# ---------------------------------------------------------------------------


async def list_tenants(
    *,
    owner_id: PydanticObjectId,
    q: str | None = None,
    include_archived: bool = False,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[TenantRead], str | None]:
    """List owner-scoped tenants with masked id_number and optional search."""
    criteria: list[Any] = []
    if q is not None and q.strip():
        escaped = re.escape(q.strip())
        regex = {"$regex": escaped, "$options": "i"}
        criteria.append(
            {
                "$or": [
                    {"full_name": regex},
                    {"phone": regex},
                ]
            }
        )

    query = Tenant.find_owned(
        owner_id,
        *criteria,
        include_archived=include_archived,
    )
    page: PageResult[Tenant] = await paginate(
        query,
        limit=limit,
        cursor=cursor,
        sort=[("full_name", 1), ("_id", 1)],
    )
    return [to_tenant_read(doc, mask_id=True) for doc in page.items], page.next_cursor


async def create_tenant(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payload: TenantCreate,
) -> TenantRead:
    """Create a tenant with AES-GCM encrypted id_number and record audit log."""
    encrypted_id = (
        encrypt_field(payload.id_number) if payload.id_number is not None else None
    )
    tenant = Tenant(
        owner_id=owner_id,
        full_name=payload.full_name,
        phone=payload.phone,
        alt_phone=payload.alt_phone,
        email=str(payload.email) if payload.email is not None else None,
        permanent_address=payload.permanent_address,
        occupation=payload.occupation,
        emergency_contact=_to_embedded_emergency_contact(payload.emergency_contact),
        id_proof_type=payload.id_proof_type,
        id_number_encrypted=encrypted_id,
        notes=payload.notes,
    )
    async with transaction() as session:
        await tenant.insert(session=session)
        assert tenant.id is not None
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="tenant",
            entity_id=tenant.id,
            action="create",
            before=None,
            after=_tenant_snapshot(tenant),
            session=session,
        )

    return to_tenant_read(tenant, mask_id=False)


async def get_tenant_detail(
    *,
    owner_id: PydanticObjectId,
    tenant_id: str | PydanticObjectId,
) -> TenantRead:
    """Return owner-scoped tenant details with decrypted id_number."""
    tenant = await get_tenant_or_404(owner_id, tenant_id, include_archived=True)
    return to_tenant_read(tenant, mask_id=False)


async def update_tenant(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenant_id: str | PydanticObjectId,
    payload: TenantUpdate,
) -> TenantRead:
    """Update tenant fields and write an audit entry."""
    non_nullable = ("full_name", "phone")
    null_violations = [
        {"loc": f"body.{field}", "msg": f"{field} cannot be null"}
        for field in non_nullable
        if field in payload.model_fields_set and getattr(payload, field) is None
    ]
    if null_violations:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Validation failed",
            details={"fields": null_violations},
        )

    async with transaction() as session:
        tenant = await get_tenant_or_404(
            owner_id, tenant_id, include_archived=True, session=session
        )
        assert tenant.id is not None
        before = _tenant_snapshot(tenant)

        if payload.full_name is not None:
            tenant.full_name = payload.full_name
        if payload.phone is not None:
            tenant.phone = payload.phone
        if "alt_phone" in payload.model_fields_set:
            tenant.alt_phone = payload.alt_phone
        if "email" in payload.model_fields_set:
            tenant.email = str(payload.email) if payload.email is not None else None
        if "permanent_address" in payload.model_fields_set:
            tenant.permanent_address = payload.permanent_address
        if "occupation" in payload.model_fields_set:
            tenant.occupation = payload.occupation
        if "emergency_contact" in payload.model_fields_set:
            tenant.emergency_contact = _to_embedded_emergency_contact(
                payload.emergency_contact
            )
        if "id_proof_type" in payload.model_fields_set:
            tenant.id_proof_type = payload.id_proof_type
        if "id_number" in payload.model_fields_set:
            if payload.id_number is None:
                tenant.id_number_encrypted = None
            else:
                existing_plain = (
                    decrypt_field(tenant.id_number_encrypted)
                    if tenant.id_number_encrypted is not None
                    else None
                )
                if existing_plain != payload.id_number:
                    tenant.id_number_encrypted = encrypt_field(payload.id_number)
        if "notes" in payload.model_fields_set:
            tenant.notes = payload.notes

        await tenant.replace(session=session)
        after = _tenant_snapshot(tenant)
        if before != after:
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="tenant",
                entity_id=tenant.id,
                action="update",
                before=before,
                after=after,
                session=session,
            )

    return to_tenant_read(tenant, mask_id=False)


async def archive_tenant(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenant_id: str | PydanticObjectId,
) -> TenantRead:
    """Soft-archive a tenant record."""
    async with transaction() as session:
        tenant = await get_tenant_or_404(
            owner_id, tenant_id, include_archived=True, session=session
        )
        assert tenant.id is not None
        if tenant.archived_at is None:
            before = _tenant_snapshot(tenant)
            tenant.archived_at = now_utc()
            await tenant.replace(session=session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="tenant",
                entity_id=tenant.id,
                action="archive",
                before=before,
                after=_tenant_snapshot(tenant),
                session=session,
            )

    return to_tenant_read(tenant, mask_id=False)


async def unarchive_tenant(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenant_id: str | PydanticObjectId,
) -> TenantRead:
    """Restore an archived tenant record."""
    async with transaction() as session:
        tenant = await get_tenant_or_404(
            owner_id, tenant_id, include_archived=True, session=session
        )
        assert tenant.id is not None
        if tenant.archived_at is not None:
            before = _tenant_snapshot(tenant)
            tenant.archived_at = None
            await tenant.replace(session=session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="tenant",
                entity_id=tenant.id,
                action="update",
                before=before,
                after=_tenant_snapshot(tenant),
                session=session,
            )

    return to_tenant_read(tenant, mask_id=False)


async def delete_tenant(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenant_id: str | PydanticObjectId,
) -> None:
    """Hard-delete a tenant only if never referenced by any tenancy."""
    tenant = await get_tenant_or_404(owner_id, tenant_id, include_archived=True)
    assert tenant.id is not None

    if await _tenant_in_use_checker(owner_id, tenant.id, None):
        raise DomainError(
            409,
            ErrorCode.ENTITY_IN_USE,
            "Tenant has tenancy history and cannot be deleted; archive instead.",
            details={"tenant_id": str(tenant.id)},
        )

    async with transaction() as session:
        locked = await get_tenant_or_404(
            owner_id, tenant.id, include_archived=True, session=session
        )
        assert locked.id is not None
        if await _tenant_in_use_checker(owner_id, locked.id, session):
            raise DomainError(
                409,
                ErrorCode.ENTITY_IN_USE,
                "Tenant has tenancy history and cannot be deleted; archive instead.",
                details={"tenant_id": str(locked.id)},
            )
        before = _tenant_snapshot(locked)
        await locked.delete(session=session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="tenant",
            entity_id=locked.id,
            action="delete",
            before=before,
            after=None,
            session=session,
        )
