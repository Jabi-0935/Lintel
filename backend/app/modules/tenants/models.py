# pyright: strict
"""Tenant Beanie model."""

from __future__ import annotations

from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel
from pymongo import IndexModel

from app.core.db import ArchivableMixin, OwnedDocument

IdProofType = Literal[
    "aadhaar",
    "pan",
    "passport",
    "driving_license",
    "voter_id",
    "agreement",
    "police_verification",
    "bill",
    "payment_proof",
    "receipt",
    "photo",
    "other",
]


class EmergencyContact(BaseModel):
    """Embedded emergency contact details for a tenant."""

    name: str
    phone: str
    relation: str


class Tenant(ArchivableMixin, OwnedDocument):
    """Owner-scoped offline tenant record (v1)."""

    full_name: str
    phone: str
    alt_phone: str | None = None
    email: str | None = None
    permanent_address: str | None = None
    occupation: str | None = None
    emergency_contact: EmergencyContact | None = None
    id_proof_type: IdProofType | None = None
    id_number_encrypted: str | None = None
    notes: str | None = None
    user_id: PydanticObjectId | None = None

    class Settings:
        name = "tenants"
        indexes = [
            IndexModel(
                [("owner_id", 1), ("phone", 1)],
                name="idx_tenant_owner_phone",
            ),
            IndexModel(
                [("owner_id", 1), ("archived_at", 1), ("full_name", 1)],
                name="idx_tenant_owner_archived_name",
            ),
        ]
