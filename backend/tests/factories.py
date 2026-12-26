"""Extensible test data factories for House backend tests.

Wave 1 implements user/owner/auth helpers directly against ``app.modules.users``
and ``app.core.security``. Wave 2-5 entity helpers guard imports dynamically or
accept an ``httpx.AsyncClient`` + ``headers`` so they grow cleanly as modules land.
"""

from __future__ import annotations

import importlib
import itertools
import uuid
from datetime import date
from typing import Any

from app.core.security import create_access_token, hash_password
from app.modules.users.models import User, UserRole
from app.modules.users.service import create_user as create_user_record
from beanie import PydanticObjectId
from httpx import AsyncClient

DEFAULT_TEST_PASSWORD = "TestOwner#2026!"

_seq = itertools.count(1)


def _next_id() -> int:
    return next(_seq)


def _unique_email(prefix: str = "owner") -> str:
    return f"{prefix}.{_next_id()}.{uuid.uuid4().hex[:6]}@house.test"


def _import_optional(module_path: str, wave_hint: str) -> Any:
    try:
        return importlib.import_module(module_path)
    except ModuleNotFoundError as exc:
        raise NotImplementedError(
            f"{module_path} is not available yet ({wave_hint})."
        ) from exc


async def create_user(
    *,
    email: str | None = None,
    password: str = DEFAULT_TEST_PASSWORD,
    name: str = "Test User",
    phone: str | None = "+919876543210",
    roles: list[UserRole] | None = None,
    is_active: bool = True,
) -> User:
    """Create and persist a ``User`` document in MongoDB."""
    resolved_email = (email or _unique_email("user")).strip().lower()
    pw_hash = hash_password(password)

    if roles is None and is_active:
        return await create_user_record(
            email=resolved_email,
            password_hash=pw_hash,
            name=name,
            phone=phone,
        )

    user = User(
        email=resolved_email,
        password_hash=pw_hash,
        name=name.strip(),
        phone=phone.strip() if phone else None,
        roles=list(roles) if roles is not None else ["owner"],
        is_active=is_active,
    )
    return await user.insert()


async def create_owner(
    *,
    email: str | None = None,
    password: str = DEFAULT_TEST_PASSWORD,
    name: str = "Test Owner",
    phone: str | None = "+919876543210",
    is_active: bool = True,
) -> User:
    """Create and persist an owner ``User`` document."""
    return await create_user(
        email=email or _unique_email("owner"),
        password=password,
        name=name,
        phone=phone,
        roles=["owner"],
        is_active=is_active,
    )


def auth_headers_for(
    user: User,
    *,
    ttl_minutes: int | None = None,
) -> dict[str, str]:
    """Build ``Authorization: Bearer <jwt>`` headers for the given user."""
    if user.id is None:
        raise ValueError("User must be persisted (user.id is None) before signing JWT")
    token, _ = create_access_token(
        user_id=str(user.id),
        roles=list(user.roles),
        ttl_minutes=ttl_minutes,
    )
    return {"Authorization": f"Bearer {token}"}


async def create_authenticated_owner(
    *,
    email: str | None = None,
    password: str = DEFAULT_TEST_PASSWORD,
    name: str = "Test Owner",
    phone: str | None = "+919876543210",
) -> tuple[User, dict[str, str]]:
    """Create an owner and return ``(user, auth_headers)``."""
    owner = await create_owner(email=email, password=password, name=name, phone=phone)
    return owner, auth_headers_for(owner)


async def _post_via_api(
    client: AsyncClient,
    path: str,
    payload: dict[str, Any],
    headers: dict[str, str] | None,
) -> dict[str, Any]:
    response = await client.post(path, json=payload, headers=headers or {})
    response.raise_for_status()
    return dict(response.json())


# ---------------------------------------------------------------------------
# Wave 2-5 Extensible Entity Factories
# ---------------------------------------------------------------------------


async def create_property(
    owner_id: str | PydanticObjectId,
    *,
    name: str | None = None,
    property_type: str = "apartment_building",
    address_line: str = "12 MG Road",
    city: str = "Bengaluru",
    state: str = "Karnataka",
    pincode: str = "560001",
    notes: str | None = None,
    utility_connections: list[dict[str, Any]] | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Property via API client or Wave 2 ``properties`` module."""
    resolved_name = name or f"Property {_next_id()}"
    payload: dict[str, Any] = {
        "name": resolved_name,
        "type": property_type,
        "address_line": address_line,
        "city": city,
        "state": state,
        "pincode": pincode,
        "notes": notes,
        "utility_connections": utility_connections or [],
    }
    if client is not None:
        return await _post_via_api(client, "/api/v1/properties", payload, headers)

    mod = _import_optional("app.modules.properties.models", "Wave 2")
    prop_cls = mod.Property
    doc = prop_cls(
        owner_id=PydanticObjectId(str(owner_id)),
        **payload,
    )
    return await doc.insert()


async def create_unit(
    owner_id: str | PydanticObjectId,
    property_id: str | PydanticObjectId,
    *,
    name: str | None = None,
    floor: str | None = "1",
    bhk: str | None = "2BHK",
    area_sqft: float | None = 1050.0,
    listed_rent_paise: int = 2_000_000,
    under_maintenance: bool = False,
    notes: str | None = None,
    utility_connections: list[dict[str, Any]] | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Unit/flat via API client or Wave 2 ``units`` module."""
    resolved_name = name or f"Flat {_next_id()}"
    payload: dict[str, Any] = {
        "name": resolved_name,
        "floor": floor,
        "bhk": bhk,
        "area_sqft": area_sqft,
        "listed_rent_paise": listed_rent_paise,
        "under_maintenance": under_maintenance,
        "notes": notes,
        "utility_connections": utility_connections or [],
    }
    if client is not None:
        return await _post_via_api(
            client,
            f"/api/v1/properties/{property_id}/units",
            payload,
            headers,
        )

    mod = _import_optional("app.modules.units.models", "Wave 2")
    unit_cls = mod.Unit
    doc = unit_cls(
        owner_id=PydanticObjectId(str(owner_id)),
        property_id=PydanticObjectId(str(property_id)),
        **payload,
    )
    return await doc.insert()


async def create_tenant(
    owner_id: str | PydanticObjectId,
    *,
    full_name: str | None = None,
    phone: str | None = None,
    email: str | None = None,
    occupation: str | None = "Software Engineer",
    id_proof_type: str | None = None,
    id_number: str | None = None,
    notes: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Tenant via API client or Wave 3 ``tenants`` module."""
    seq = _next_id()
    payload: dict[str, Any] = {
        "full_name": full_name or f"Tenant {seq}",
        "phone": phone or f"+9198000{seq:05d}",
        "email": email,
        "occupation": occupation,
        "id_proof_type": id_proof_type,
        "id_number": id_number,
        "notes": notes,
    }
    if client is not None:
        return await _post_via_api(client, "/api/v1/tenants", payload, headers)

    mod = _import_optional("app.modules.tenants.models", "Wave 3")
    tenant_cls = mod.Tenant
    doc = tenant_cls(
        owner_id=PydanticObjectId(str(owner_id)),
        **payload,
    )
    return await doc.insert()


async def create_tenancy(
    owner_id: str | PydanticObjectId,
    unit_id: str | PydanticObjectId,
    tenant_id: str | PydanticObjectId,
    *,
    start_date: date | str = "2026-01-01",
    agreed_rent_paise: int = 2_000_000,
    billing_day: int = 1,
    grace_days: int = 3,
    first_period_mode: str = "full",
    deposit_amount_paise: int | None = None,
    notes: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Tenancy via API client or Wave 3 ``tenancies`` module."""
    start_str = (
        start_date.isoformat() if isinstance(start_date, date) else str(start_date)
    )
    if client is not None:
        payload: dict[str, Any] = {
            "unit_id": str(unit_id),
            "tenant_id": str(tenant_id),
            "start_date": start_str,
            "agreed_rent_paise": agreed_rent_paise,
            "billing_day": billing_day,
            "grace_days": grace_days,
            "first_period_mode": first_period_mode,
            "notes": notes,
        }
        if deposit_amount_paise is not None:
            payload["deposit_amount_paise"] = deposit_amount_paise
        return await _post_via_api(client, "/api/v1/tenancies", payload, headers)

    mod = _import_optional("app.modules.tenancies.models", "Wave 3")
    tenancy_cls = mod.Tenancy
    parsed_start = (
        start_date if isinstance(start_date, date) else date.fromisoformat(start_date)
    )
    doc = tenancy_cls(
        owner_id=PydanticObjectId(str(owner_id)),
        unit_id=PydanticObjectId(str(unit_id)),
        tenant_id=PydanticObjectId(str(tenant_id)),
        start_date=parsed_start,
        billing_day=billing_day,
        grace_days=grace_days,
        first_period_mode=first_period_mode,
        rent_revisions=[
            {
                "effective_from": parsed_start,
                "amount_paise": agreed_rent_paise,
                "reason": "Initial agreed rent",
            }
        ],
        notes=notes,
    )
    return await doc.insert()


async def create_charge(
    owner_id: str | PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    unit_id: str | PydanticObjectId | None = None,
    tenant_id: str | PydanticObjectId | None = None,
    charge_type: str = "other",
    label: str = "Miscellaneous charge",
    amount_paise: int = 50_000,
    due_date: date | str = "2026-01-05",
    source: str = "manual",
    notes: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Charge via API client or Wave 4 ``billing`` module."""
    due_str = due_date.isoformat() if isinstance(due_date, date) else str(due_date)
    if client is not None:
        payload: dict[str, Any] = {
            "tenancy_id": str(tenancy_id),
            "type": charge_type,
            "label": label,
            "amount_paise": amount_paise,
            "due_date": due_str,
            "notes": notes,
        }
        return await _post_via_api(client, "/api/v1/charges", payload, headers)

    mod = _import_optional("app.modules.billing.models", "Wave 4")
    charge_cls = mod.Charge
    parsed_due = (
        due_date if isinstance(due_date, date) else date.fromisoformat(due_date)
    )
    doc = charge_cls(
        owner_id=PydanticObjectId(str(owner_id)),
        tenancy_id=PydanticObjectId(str(tenancy_id)),
        unit_id=PydanticObjectId(str(unit_id)) if unit_id else None,
        tenant_id=PydanticObjectId(str(tenant_id)) if tenant_id else None,
        type=charge_type,
        label=label,
        amount_paise=amount_paise,
        due_date=parsed_due,
        source=source,
        notes=notes,
    )
    return await doc.insert()


async def create_payment(
    owner_id: str | PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    tenant_id: str | PydanticObjectId | None = None,
    amount_paise: int = 2_000_000,
    paid_on: date | str = "2026-01-05",
    mode: str = "upi",
    reference: str | None = None,
    notes: str | None = None,
    allocations: list[dict[str, Any]] | None = None,
    idempotency_key: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Payment via API client or Wave 4 ``billing`` module."""
    paid_str = paid_on.isoformat() if isinstance(paid_on, date) else str(paid_on)
    if client is not None:
        payload: dict[str, Any] = {
            "tenancy_id": str(tenancy_id),
            "amount_paise": amount_paise,
            "paid_on": paid_str,
            "mode": mode,
            "reference": reference,
            "notes": notes,
        }
        if allocations is not None:
            payload["allocations"] = allocations
        req_headers = dict(headers or {})
        if idempotency_key:
            req_headers["Idempotency-Key"] = idempotency_key
        return await _post_via_api(client, "/api/v1/payments", payload, req_headers)

    mod = _import_optional("app.modules.billing.models", "Wave 4")
    payment_cls = mod.Payment
    parsed_paid = paid_on if isinstance(paid_on, date) else date.fromisoformat(paid_on)
    doc = payment_cls(
        owner_id=PydanticObjectId(str(owner_id)),
        tenancy_id=PydanticObjectId(str(tenancy_id)),
        tenant_id=PydanticObjectId(str(tenant_id)) if tenant_id else None,
        amount_paise=amount_paise,
        paid_on=parsed_paid,
        mode=mode,
        reference=reference,
        notes=notes,
    )
    return await doc.insert()


async def create_bill(
    owner_id: str | PydanticObjectId,
    property_id: str | PydanticObjectId,
    *,
    scope: str = "property",
    unit_id: str | PydanticObjectId | None = None,
    utility_type: str = "electricity",
    period_start: date | str = "2026-01-01",
    period_end: date | str = "2026-01-31",
    amount_paise: int = 300_000,
    split_mode: str = "equal",
    charge_tenant: bool = True,
    notes: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Utility Bill via API client or Wave 4 ``bills`` module."""
    start_str = (
        period_start.isoformat()
        if isinstance(period_start, date)
        else str(period_start)
    )
    end_str = (
        period_end.isoformat() if isinstance(period_end, date) else str(period_end)
    )
    if client is not None:
        payload: dict[str, Any] = {
            "scope": scope,
            "property_id": str(property_id),
            "type": utility_type,
            "period_start": start_str,
            "period_end": end_str,
            "amount_paise": amount_paise,
            "notes": notes,
        }
        if scope == "unit":
            payload["unit_id"] = str(unit_id) if unit_id else None
            payload["charge_tenant"] = charge_tenant
        else:
            payload["split_mode"] = split_mode
        return await _post_via_api(client, "/api/v1/bills", payload, headers)

    mod = _import_optional("app.modules.bills.models", "Wave 4")
    bill_cls = mod.Bill
    doc = bill_cls(
        owner_id=PydanticObjectId(str(owner_id)),
        property_id=PydanticObjectId(str(property_id)),
        unit_id=PydanticObjectId(str(unit_id)) if unit_id else None,
        scope=scope,
        type=utility_type,
        period_start=(
            period_start
            if isinstance(period_start, date)
            else date.fromisoformat(period_start)
        ),
        period_end=(
            period_end
            if isinstance(period_end, date)
            else date.fromisoformat(period_end)
        ),
        amount_paise=amount_paise,
        split_mode=split_mode if scope == "property" else None,
        charge_tenant=charge_tenant,
        notes=notes,
    )
    return await doc.insert()


async def create_document(
    owner_id: str | PydanticObjectId,
    ref_kind: str,
    ref_id: str | PydanticObjectId,
    *,
    category: str = "other",
    file_name: str = "document.pdf",
    content_type: str = "application/pdf",
    size_bytes: int = 1024,
    storage_key: str | None = None,
    uploaded_by: str | PydanticObjectId | None = None,
    note: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create Document metadata via API client or Wave 2 ``documents`` module."""
    resolved_key = storage_key or f"owners/{owner_id}/{uuid.uuid4().hex}-{file_name}"
    if client is not None:
        payload: dict[str, Any] = {
            "storage_key": resolved_key,
            "ref": {"kind": ref_kind, "id": str(ref_id)},
            "category": category,
            "file_name": file_name,
            "content_type": content_type,
            "size_bytes": size_bytes,
            "note": note,
        }
        return await _post_via_api(client, "/api/v1/documents", payload, headers)

    mod = _import_optional("app.modules.documents.models", "Wave 2")
    doc_cls = mod.DocumentRecord
    doc_ref_cls = mod.DocRef
    doc = doc_cls(
        owner_id=PydanticObjectId(str(owner_id)),
        ref=doc_ref_cls(kind=ref_kind, id=PydanticObjectId(str(ref_id))),
        category=category,
        file_name=file_name,
        content_type=content_type,
        size_bytes=size_bytes,
        storage_key=resolved_key,
        uploaded_by=PydanticObjectId(str(uploaded_by or owner_id)),
        note=note,
    )
    return await doc.insert()
