"""Extensible test data factories for House backend tests.

Supports both direct Beanie/service creation (default, ``client=None``) and
REST API creation (when ``client`` and ``headers`` are provided).
"""

from __future__ import annotations

import itertools
import uuid
from datetime import date
from typing import Any

from app.core.security import create_access_token, hash_password
from app.domain.periods import FirstPeriodMode
from app.domain.splits import SplitMode
from app.modules.billing import service as billing_service
from app.modules.billing.models import (
    Charge,
    ChargeSource,
    ChargeType,
    Payment,
)
from app.modules.billing.models import PaymentMode as BillingPaymentMode
from app.modules.billing.schemas import (
    ChargeCreate,
    PaymentAllocationInput,
    PaymentCreate,
)
from app.modules.bills import service as bills_service
from app.modules.bills.models import Bill, BillScope
from app.modules.bills.schemas import BillCreate, BillManualShareInput
from app.modules.deposits import service as deposits_service
from app.modules.deposits.schemas import DepositUpsert
from app.modules.documents.models import DocCategory, DocRef, DocRefKind, DocumentRecord
from app.modules.properties import service as properties_service
from app.modules.properties.models import Property
from app.modules.properties.schemas import (
    PropertyCreate,
    PropertyType,
    UtilityConnectionSchema,
    UtilityType,
)
from app.modules.tenancies import service as tenancies_service
from app.modules.tenancies.models import PaymentMode as TenancyPaymentMode
from app.modules.tenancies.models import Tenancy
from app.modules.tenancies.schemas import TenancyCreate
from app.modules.tenants import service as tenants_service
from app.modules.tenants.models import IdProofType, Tenant
from app.modules.tenants.schemas import EmergencyContactSchema, TenantCreate
from app.modules.units import service as units_service
from app.modules.units.models import Unit
from app.modules.units.schemas import UnitCreate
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


def _parse_date(value: date | str) -> date:
    return value if isinstance(value, date) else date.fromisoformat(str(value))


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


async def create_property(
    owner_id: str | PydanticObjectId,
    *,
    name: str | None = None,
    property_type: PropertyType | str = PropertyType.APARTMENT_BUILDING,
    address_line: str = "12 MG Road",
    city: str = "Bengaluru",
    state: str = "Karnataka",
    pincode: str = "560001",
    notes: str | None = None,
    utility_connections: list[dict[str, Any]] | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Property via API client or ``properties.service``."""
    resolved_name = name or f"Property {_next_id()}"
    prop_type = PropertyType(property_type)
    connections = utility_connections or []

    if client is not None:
        payload: dict[str, Any] = {
            "name": resolved_name,
            "type": prop_type.value,
            "address_line": address_line,
            "city": city,
            "state": state,
            "pincode": pincode,
            "notes": notes,
            "utility_connections": connections,
        }
        return await _post_via_api(client, "/api/v1/properties", payload, headers)

    owner_oid = PydanticObjectId(str(owner_id))
    created = await properties_service.create_property(
        owner_id=owner_oid,
        actor_id=owner_oid,
        payload=PropertyCreate(
            name=resolved_name,
            type=prop_type,
            address_line=address_line,
            city=city,
            state=state,
            pincode=pincode,
            notes=notes,
            utility_connections=[
                UtilityConnectionSchema.model_validate(item) for item in connections
            ],
        ),
    )
    doc = await Property.get(PydanticObjectId(created.id))
    assert doc is not None
    return doc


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
    """Create a Unit/flat via API client or ``units.service``."""
    resolved_name = name or f"Flat {_next_id()}"
    connections = utility_connections or []

    if client is not None:
        payload: dict[str, Any] = {
            "name": resolved_name,
            "floor": floor,
            "bhk": bhk,
            "area_sqft": area_sqft,
            "listed_rent_paise": listed_rent_paise,
            "under_maintenance": under_maintenance,
            "notes": notes,
            "utility_connections": connections,
        }
        return await _post_via_api(
            client,
            f"/api/v1/properties/{property_id}/units",
            payload,
            headers,
        )

    owner_oid = PydanticObjectId(str(owner_id))
    created = await units_service.create_unit(
        owner_id=owner_oid,
        actor_id=owner_oid,
        property_id=str(property_id),
        payload=UnitCreate(
            name=resolved_name,
            floor=floor,
            bhk=bhk,
            area_sqft=area_sqft,
            listed_rent_paise=listed_rent_paise,
            under_maintenance=under_maintenance,
            notes=notes,
            utility_connections=[
                UtilityConnectionSchema.model_validate(item) for item in connections
            ],
        ),
    )
    doc = await Unit.get(PydanticObjectId(created.id))
    assert doc is not None
    return doc


async def create_tenant(
    owner_id: str | PydanticObjectId,
    *,
    full_name: str | None = None,
    phone: str | None = None,
    alt_phone: str | None = None,
    email: str | None = None,
    permanent_address: str | None = None,
    occupation: str | None = "Software Engineer",
    emergency_contact: dict[str, str] | None = None,
    id_proof_type: IdProofType | None = None,
    id_number: str | None = None,
    notes: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Tenant via API client or ``tenants.service``."""
    seq = _next_id()
    resolved_name = full_name or f"Tenant {seq}"
    resolved_phone = phone or f"+9198000{seq:05d}"

    if client is not None:
        payload: dict[str, Any] = {
            "full_name": resolved_name,
            "phone": resolved_phone,
            "alt_phone": alt_phone,
            "email": email,
            "permanent_address": permanent_address,
            "occupation": occupation,
            "emergency_contact": emergency_contact,
            "id_proof_type": id_proof_type,
            "id_number": id_number,
            "notes": notes,
        }
        return await _post_via_api(client, "/api/v1/tenants", payload, headers)

    owner_oid = PydanticObjectId(str(owner_id))
    created = await tenants_service.create_tenant(
        owner_id=owner_oid,
        actor_id=owner_oid,
        payload=TenantCreate(
            full_name=resolved_name,
            phone=resolved_phone,
            alt_phone=alt_phone,
            email=email,
            permanent_address=permanent_address,
            occupation=occupation,
            emergency_contact=(
                EmergencyContactSchema.model_validate(emergency_contact)
                if emergency_contact is not None
                else None
            ),
            id_proof_type=id_proof_type,
            id_number=id_number,
            notes=notes,
        ),
    )
    doc = await Tenant.get(PydanticObjectId(created.id))
    assert doc is not None
    return doc


async def create_tenancy(
    owner_id: str | PydanticObjectId,
    unit_id: str | PydanticObjectId,
    tenant_id: str | PydanticObjectId,
    *,
    start_date: date | str = "2026-01-01",
    agreement_end_date: date | str | None = None,
    agreed_rent_paise: int = 2_000_000,
    billing_day: int = 1,
    grace_days: int = 3,
    first_period_mode: FirstPeriodMode | str = FirstPeriodMode.FULL,
    deposit_amount_paise: int | None = None,
    deposit_received_on: date | str | None = None,
    deposit_mode: TenancyPaymentMode | str | None = None,
    notes: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Tenancy via API client or ``tenancies.service``."""
    parsed_start = _parse_date(start_date)
    parsed_agreement_end = (
        _parse_date(agreement_end_date) if agreement_end_date is not None else None
    )
    mode_enum = FirstPeriodMode(first_period_mode)

    if client is not None:
        payload: dict[str, Any] = {
            "unit_id": str(unit_id),
            "tenant_id": str(tenant_id),
            "start_date": parsed_start.isoformat(),
            "agreed_rent_paise": agreed_rent_paise,
            "billing_day": billing_day,
            "grace_days": grace_days,
            "first_period_mode": mode_enum.value,
            "notes": notes,
        }
        if parsed_agreement_end is not None:
            payload["agreement_end_date"] = parsed_agreement_end.isoformat()
        if deposit_amount_paise is not None:
            payload["deposit_amount_paise"] = deposit_amount_paise
        created = await _post_via_api(client, "/api/v1/tenancies", payload, headers)
        if deposit_received_on is not None and deposit_amount_paise is not None:
            dep_payload: dict[str, Any] = {
                "amount_paise": deposit_amount_paise,
                "received_on": _parse_date(deposit_received_on).isoformat(),
                "mode": (
                    TenancyPaymentMode(deposit_mode).value
                    if deposit_mode is not None
                    else TenancyPaymentMode.BANK_TRANSFER.value
                ),
            }
            dep_resp = await client.put(
                f"/api/v1/tenancies/{created['id']}/deposit",
                json=dep_payload,
                headers=headers or {},
            )
            dep_resp.raise_for_status()
        return created

    owner_oid = PydanticObjectId(str(owner_id))
    created_dto = await tenancies_service.create_tenancy(
        owner_id=owner_oid,
        actor_id=owner_oid,
        payload=TenancyCreate(
            unit_id=str(unit_id),
            tenant_id=str(tenant_id),
            start_date=parsed_start,
            agreement_end_date=parsed_agreement_end,
            agreed_rent_paise=agreed_rent_paise,
            billing_day=billing_day,
            grace_days=grace_days,
            first_period_mode=mode_enum,
            deposit_amount_paise=deposit_amount_paise,
            notes=notes,
        ),
    )
    if deposit_received_on is not None and deposit_amount_paise is not None:
        await deposits_service.upsert_deposit(
            owner_id=owner_oid,
            actor_id=owner_oid,
            tenancy_id=created_dto.id,
            payload=DepositUpsert(
                amount_paise=deposit_amount_paise,
                received_on=_parse_date(deposit_received_on),
                mode=(
                    TenancyPaymentMode(deposit_mode)
                    if deposit_mode is not None
                    else TenancyPaymentMode.BANK_TRANSFER
                ),
            ),
        )
    doc = await Tenancy.get(PydanticObjectId(created_dto.id))
    assert doc is not None
    return doc


async def create_charge(
    owner_id: str | PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    unit_id: str | PydanticObjectId | None = None,
    tenant_id: str | PydanticObjectId | None = None,
    charge_type: ChargeType | str = ChargeType.OTHER,
    label: str = "Miscellaneous charge",
    amount_paise: int = 50_000,
    due_date: date | str = "2026-01-05",
    period_start: date | str | None = None,
    period_end: date | str | None = None,
    source: ChargeSource | str = ChargeSource.MANUAL,
    notes: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Charge via API client or ``billing.service`` / ``Charge`` model."""
    parsed_due = _parse_date(due_date)
    ctype = ChargeType(charge_type)
    csource = ChargeSource(source)

    if client is not None:
        payload: dict[str, Any] = {
            "tenancy_id": str(tenancy_id),
            "type": ctype.value,
            "label": label,
            "amount_paise": amount_paise,
            "due_date": parsed_due.isoformat(),
            "notes": notes,
        }
        return await _post_via_api(client, "/api/v1/charges", payload, headers)

    owner_oid = PydanticObjectId(str(owner_id))
    if csource == ChargeSource.MANUAL and ctype in (
        ChargeType.LATE_FEE,
        ChargeType.OTHER,
    ):
        created = await billing_service.create_manual_charge(
            owner_id=owner_oid,
            actor_id=owner_oid,
            payload=ChargeCreate(
                tenancy_id=str(tenancy_id),
                type=ctype,
                label=label,
                amount_paise=amount_paise,
                due_date=parsed_due,
                notes=notes,
            ),
        )
        doc = await Charge.get(PydanticObjectId(created.id))
        assert doc is not None
        return doc

    tenancy_oid = PydanticObjectId(str(tenancy_id))
    resolved_unit = PydanticObjectId(str(unit_id)) if unit_id else None
    resolved_tenant = PydanticObjectId(str(tenant_id)) if tenant_id else None
    if resolved_unit is None or resolved_tenant is None:
        tenancy = await Tenancy.get(tenancy_oid)
        if tenancy is not None:
            resolved_unit = resolved_unit or tenancy.unit_id
            resolved_tenant = resolved_tenant or tenancy.tenant_id

    doc = Charge(
        owner_id=owner_oid,
        tenancy_id=tenancy_oid,
        unit_id=resolved_unit,
        tenant_id=resolved_tenant,
        type=ctype,
        label=label,
        period_start=_parse_date(period_start) if period_start else None,
        period_end=_parse_date(period_end) if period_end else None,
        amount_paise=amount_paise,
        due_date=parsed_due,
        source=csource,
        notes=notes,
    )
    return await doc.insert()


async def create_payment(
    owner_id: str | PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    amount_paise: int = 2_000_000,
    paid_on: date | str = "2026-01-05",
    mode: BillingPaymentMode | str = BillingPaymentMode.UPI,
    reference: str | None = None,
    notes: str | None = None,
    proof_document_id: str | PydanticObjectId | None = None,
    allocations: list[dict[str, Any]] | None = None,
    idempotency_key: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Payment via API client or ``billing.service``."""
    parsed_paid = _parse_date(paid_on)
    mode_enum = BillingPaymentMode(mode)

    if client is not None:
        payload: dict[str, Any] = {
            "tenancy_id": str(tenancy_id),
            "amount_paise": amount_paise,
            "paid_on": parsed_paid.isoformat(),
            "mode": mode_enum.value,
            "reference": reference,
            "notes": notes,
        }
        if proof_document_id is not None:
            payload["proof_document_id"] = str(proof_document_id)
        if allocations is not None:
            payload["allocations"] = allocations
        req_headers = dict(headers or {})
        if idempotency_key:
            req_headers["Idempotency-Key"] = idempotency_key
        return await _post_via_api(client, "/api/v1/payments", payload, req_headers)

    owner_oid = PydanticObjectId(str(owner_id))
    alloc_inputs = (
        [PaymentAllocationInput.model_validate(item) for item in allocations]
        if allocations is not None
        else None
    )
    created = await billing_service.create_payment(
        owner_id=owner_oid,
        actor_id=owner_oid,
        payload=PaymentCreate(
            tenancy_id=str(tenancy_id),
            amount_paise=amount_paise,
            paid_on=parsed_paid,
            mode=mode_enum,
            reference=reference,
            notes=notes,
            proof_document_id=str(proof_document_id) if proof_document_id else None,
            allocations=alloc_inputs,
        ),
    )
    doc = await Payment.get(PydanticObjectId(created.id))
    assert doc is not None
    return doc


async def create_bill(
    owner_id: str | PydanticObjectId,
    property_id: str | PydanticObjectId,
    *,
    scope: BillScope | str = BillScope.PROPERTY,
    unit_id: str | PydanticObjectId | None = None,
    utility_type: UtilityType | str = UtilityType.ELECTRICITY,
    period_start: date | str | None = "2026-01-01",
    period_end: date | str | None = "2026-01-31",
    amount_paise: int = 300_000,
    units_consumed: float | None = None,
    bill_number: str | None = None,
    bill_due_date: date | str | None = None,
    bill_document_id: str | PydanticObjectId | None = None,
    split_mode: SplitMode | str | None = SplitMode.EQUAL,
    manual_shares: list[dict[str, Any]] | None = None,
    charge_tenant: bool = True,
    notes: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create a Utility Bill via API client or ``bills.service``."""
    scope_enum = BillScope(scope)
    util_enum = UtilityType(utility_type)
    parsed_start = _parse_date(period_start) if period_start is not None else None
    parsed_end = _parse_date(period_end) if period_end is not None else None
    parsed_due = _parse_date(bill_due_date) if bill_due_date is not None else None
    split_enum = (
        SplitMode(split_mode)
        if scope_enum == BillScope.PROPERTY and split_mode is not None
        else None
    )

    if client is not None:
        payload: dict[str, Any] = {
            "scope": scope_enum.value,
            "property_id": str(property_id),
            "type": util_enum.value,
            "period_start": parsed_start.isoformat() if parsed_start else None,
            "period_end": parsed_end.isoformat() if parsed_end else None,
            "amount_paise": amount_paise,
            "units_consumed": units_consumed,
            "bill_number": bill_number,
            "bill_due_date": parsed_due.isoformat() if parsed_due else None,
            "bill_document_id": str(bill_document_id) if bill_document_id else None,
            "notes": notes,
        }
        if scope_enum == BillScope.UNIT:
            payload["unit_id"] = str(unit_id) if unit_id else None
            payload["charge_tenant"] = charge_tenant
        else:
            payload["split_mode"] = split_enum.value if split_enum else None
            if manual_shares is not None:
                payload["manual_shares"] = manual_shares
        return await _post_via_api(client, "/api/v1/bills", payload, headers)

    owner_oid = PydanticObjectId(str(owner_id))
    created = await bills_service.create_bill(
        owner_id=owner_oid,
        actor_id=owner_oid,
        payload=BillCreate(
            scope=scope_enum,
            property_id=str(property_id),
            unit_id=str(unit_id) if unit_id else None,
            type=util_enum,
            period_start=parsed_start,
            period_end=parsed_end,
            amount_paise=amount_paise,
            units_consumed=units_consumed,
            bill_number=bill_number,
            bill_due_date=parsed_due,
            bill_document_id=str(bill_document_id) if bill_document_id else None,
            split_mode=split_enum,
            manual_shares=(
                [BillManualShareInput.model_validate(item) for item in manual_shares]
                if manual_shares is not None
                else None
            ),
            charge_tenant=charge_tenant,
            notes=notes,
        ),
    )
    doc = await Bill.get(PydanticObjectId(created.id))
    assert doc is not None
    return doc


async def create_document(
    owner_id: str | PydanticObjectId,
    ref_kind: DocRefKind,
    ref_id: str | PydanticObjectId,
    *,
    category: DocCategory = "other",
    file_name: str = "document.pdf",
    content_type: str = "application/pdf",
    size_bytes: int = 1024,
    storage_key: str | None = None,
    uploaded_by: str | PydanticObjectId | None = None,
    note: str | None = None,
    client: AsyncClient | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    """Create Document metadata via API client or ``DocumentRecord``."""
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

    doc = DocumentRecord(
        owner_id=PydanticObjectId(str(owner_id)),
        ref=DocRef(kind=ref_kind, id=PydanticObjectId(str(ref_id))),
        category=category,
        file_name=file_name,
        content_type=content_type,
        size_bytes=size_bytes,
        storage_key=resolved_key,
        uploaded_by=PydanticObjectId(str(uploaded_by or owner_id)),
        note=note,
    )
    return await doc.insert()
