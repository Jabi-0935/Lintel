# pyright: strict
"""Owner data export service: JSON + CSV ZIP archive strictly scoped to owner_id."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import zipfile
from datetime import date, datetime
from typing import Any, cast

from beanie import PydanticObjectId

from app.core import clock
from app.core.crypto import decrypt_field
from app.core.db import get_database
from app.core.errors import DomainError, ErrorCode
from app.core.logging import redact_pii
from app.modules.audit import service as audit_service
from app.modules.exports.schemas import ExportCounts, ExportManifest
from app.modules.users import service as users_service

_CSV_COLUMNS: dict[str, tuple[str, ...]] = {
    "properties": (
        "id",
        "owner_id",
        "name",
        "type",
        "address_line",
        "city",
        "state",
        "pincode",
        "notes",
        "utility_connections",
        "archived_at",
        "created_at",
        "updated_at",
    ),
    "units": (
        "id",
        "owner_id",
        "property_id",
        "name",
        "floor",
        "bhk",
        "area_sqft",
        "listed_rent_paise",
        "under_maintenance",
        "notes",
        "utility_connections",
        "archived_at",
        "created_at",
        "updated_at",
    ),
    "tenants": (
        "id",
        "owner_id",
        "full_name",
        "phone",
        "alt_phone",
        "email",
        "permanent_address",
        "occupation",
        "emergency_contact",
        "id_proof_type",
        "id_number",
        "notes",
        "user_id",
        "archived_at",
        "created_at",
        "updated_at",
    ),
    "tenancies": (
        "id",
        "owner_id",
        "unit_id",
        "tenant_id",
        "status",
        "start_date",
        "end_date",
        "agreement_end_date",
        "billing_day",
        "grace_days",
        "first_period_mode",
        "pending_last_period_mode",
        "rent_revisions",
        "deposit",
        "settlement",
        "notes",
        "is_edited",
        "last_edited_at",
        "archived_at",
        "created_at",
        "updated_at",
    ),
    "charges": (
        "id",
        "owner_id",
        "tenancy_id",
        "unit_id",
        "tenant_id",
        "type",
        "label",
        "period_start",
        "period_end",
        "amount_paise",
        "due_date",
        "source",
        "bill_id",
        "notes",
        "cancelled_at",
        "cancel_reason",
        "last_edited_at",
        "created_at",
        "updated_at",
    ),
    "payments": (
        "id",
        "owner_id",
        "tenancy_id",
        "tenant_id",
        "amount_paise",
        "paid_on",
        "mode",
        "reference",
        "notes",
        "proof_document_id",
        "status",
        "cancelled_at",
        "cancel_reason",
        "last_edited_at",
        "created_at",
        "updated_at",
    ),
    "allocations": (
        "id",
        "owner_id",
        "payment_id",
        "charge_id",
        "tenancy_id",
        "amount_paise",
        "created_at",
        "updated_at",
    ),
    "bills": (
        "id",
        "owner_id",
        "scope",
        "property_id",
        "unit_id",
        "type",
        "period_start",
        "period_end",
        "amount_paise",
        "units_consumed",
        "bill_number",
        "bill_due_date",
        "bill_document_id",
        "split_mode",
        "charge_tenant",
        "shares",
        "owner_absorbed_paise",
        "notes",
        "cancelled_at",
        "cancel_reason",
        "last_edited_at",
        "created_at",
        "updated_at",
    ),
    "documents": (
        "id",
        "owner_id",
        "ref",
        "category",
        "file_name",
        "content_type",
        "size_bytes",
        "uploaded_by",
        "note",
        "archived_at",
        "created_at",
        "updated_at",
    ),
    "audit_logs": (
        "id",
        "owner_id",
        "actor_id",
        "entity_type",
        "entity_id",
        "action",
        "before",
        "after",
        "at",
        "request_id",
        "created_at",
        "updated_at",
    ),
}


def _to_json_value(val: Any) -> Any:
    if isinstance(val, PydanticObjectId) or type(val).__name__ == "ObjectId":
        return str(val)
    if isinstance(val, datetime):
        return val.isoformat()
    if isinstance(val, date):
        return val.isoformat()
    if isinstance(val, dict):
        raw_dict = cast(dict[Any, Any], val)
        return {str(k): _to_json_value(v) for k, v in raw_dict.items()}
    if isinstance(val, list):
        raw_list = cast(list[Any], val)
        return [_to_json_value(item) for item in raw_list]
    return val


def _normalize_doc(doc: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, val in doc.items():
        if key == "_id":
            out["id"] = str(val)
        else:
            out[key] = _to_json_value(val)
    return out


def _normalize_tenant_doc(doc: dict[str, Any]) -> dict[str, Any]:
    out = _normalize_doc(doc)
    encrypted = out.pop("id_number_encrypted", None)
    if isinstance(encrypted, str) and encrypted.strip():
        out["id_number"] = decrypt_field(encrypted)
    else:
        out["id_number"] = None
    return out


def _normalize_document_doc(doc: dict[str, Any]) -> dict[str, Any]:
    out = _normalize_doc(doc)
    out.pop("storage_key", None)
    return out


def _normalize_audit_doc(doc: dict[str, Any]) -> dict[str, Any]:
    out = _normalize_doc(doc)
    if out.get("before") is not None:
        out["before"] = redact_pii(out["before"])
    if out.get("after") is not None:
        out["after"] = redact_pii(out["after"])
    return out


def _serialize_json(payload: Any) -> str:
    return json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def _serialize_csv(columns: tuple[str, ...], rows: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.DictWriter(
        buf,
        fieldnames=list(columns),
        extrasaction="ignore",
        lineterminator="\n",
    )
    writer.writeheader()
    for row in rows:
        flat: dict[str, str] = {}
        for col in columns:
            val = row.get(col)
            if val is None:
                flat[col] = ""
            elif isinstance(val, (dict, list)):
                flat[col] = json.dumps(
                    val, sort_keys=True, separators=(",", ":"), ensure_ascii=False
                )
            elif isinstance(val, bool):
                flat[col] = "true" if val else "false"
            else:
                flat[col] = str(val)
        writer.writerow(flat)
    return buf.getvalue()


async def build_owner_export_zip(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
) -> tuple[bytes, str]:
    """Collect all owner-scoped records into a JSON/CSV ZIP archive and audit."""
    user = await users_service.get_user_by_id(owner_id)
    if user is None or not user.is_active:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "User not found or inactive")

    owner_profile = users_service.to_user_read(user).model_dump(mode="json")
    db = get_database()
    owner_filter = {"owner_id": owner_id}

    (
        prop_docs,
        unit_docs,
        tenant_docs,
        tenancy_docs,
        charge_docs,
        payment_docs,
        alloc_docs,
        bill_docs,
        document_docs,
        audit_docs,
    ) = await asyncio.gather(
        db["properties"].find(owner_filter).sort("_id", 1).to_list(length=None),
        db["units"].find(owner_filter).sort("_id", 1).to_list(length=None),
        db["tenants"].find(owner_filter).sort("_id", 1).to_list(length=None),
        db["tenancies"].find(owner_filter).sort("_id", 1).to_list(length=None),
        db["charges"].find(owner_filter).sort("_id", 1).to_list(length=None),
        db["payments"].find(owner_filter).sort("_id", 1).to_list(length=None),
        db["allocations"].find(owner_filter).sort("_id", 1).to_list(length=None),
        db["bills"].find(owner_filter).sort("_id", 1).to_list(length=None),
        db["documents"]
        .find(owner_filter, {"storage_key": 0})
        .sort("_id", 1)
        .to_list(length=None),
        db["audit_logs"].find(owner_filter).sort("at", -1).to_list(length=None),
    )

    datasets: dict[str, list[dict[str, Any]]] = {
        "properties": [_normalize_doc(d) for d in prop_docs],
        "units": [_normalize_doc(d) for d in unit_docs],
        "tenants": [_normalize_tenant_doc(d) for d in tenant_docs],
        "tenancies": [_normalize_doc(d) for d in tenancy_docs],
        "charges": [_normalize_doc(d) for d in charge_docs],
        "payments": [_normalize_doc(d) for d in payment_docs],
        "allocations": [_normalize_doc(d) for d in alloc_docs],
        "bills": [_normalize_doc(d) for d in bill_docs],
        "documents": [_normalize_document_doc(d) for d in document_docs],
        "audit_logs": [_normalize_audit_doc(d) for d in audit_docs],
    }

    counts = ExportCounts(
        properties=len(datasets["properties"]),
        units=len(datasets["units"]),
        tenants=len(datasets["tenants"]),
        tenancies=len(datasets["tenancies"]),
        charges=len(datasets["charges"]),
        payments=len(datasets["payments"]),
        allocations=len(datasets["allocations"]),
        bills=len(datasets["bills"]),
        documents=len(datasets["documents"]),
        audit_logs=len(datasets["audit_logs"]),
    )

    exported_at = clock.now_utc()
    business_date = clock.today().isoformat()
    filename = f"house-export-{business_date}.zip"

    archive_files: list[str] = ["manifest.json", "json/owner_profile.json"]
    for name in datasets:
        archive_files.append(f"json/{name}.json")
        archive_files.append(f"csv/{name}.csv")

    manifest = ExportManifest(
        exported_at=exported_at,
        business_date=business_date,
        owner_id=str(owner_id),
        format_version=1,
        counts=counts,
        files=archive_files,
    )

    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "manifest.json",
            _serialize_json(manifest.model_dump(mode="json")),
        )
        zf.writestr("json/owner_profile.json", _serialize_json(owner_profile))
        for name, rows in datasets.items():
            zf.writestr(f"json/{name}.json", _serialize_json(rows))
            zf.writestr(
                f"csv/{name}.csv",
                _serialize_csv(_CSV_COLUMNS[name], rows),
            )

    await audit_service.record(
        owner_id=owner_id,
        actor_id=actor_id,
        entity_type="user",
        entity_id=owner_id,
        action="create",
        after={
            "export": "zip",
            "counts": counts.model_dump(mode="json"),
        },
    )

    return zip_buffer.getvalue(), filename
