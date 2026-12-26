# pyright: strict
"""Properties service layer (CRUD, counts, archive/delete guards, audit logging)."""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Any

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorClientSession
from pymongo.errors import DuplicateKeyError

from app.core.clock import now_utc
from app.core.db import transaction
from app.core.errors import DomainError, ErrorCode
from app.core.pagination import PageResult, paginate
from app.modules.audit import service as audit_service
from app.modules.properties.models import Property, UtilityConnection
from app.modules.properties.schemas import (
    PropertyCreate,
    PropertyRead,
    PropertyUpdate,
    UtilityConnectionSchema,
)


def _to_embedded_connections(
    items: list[UtilityConnectionSchema],
) -> list[UtilityConnection]:
    return [
        UtilityConnection(
            type=item.type,
            consumer_number=item.consumer_number,
            meter_number=item.meter_number,
            provider=item.provider,
            notes=item.notes,
        )
        for item in items
    ]


def _to_schema_connections(
    items: list[UtilityConnection],
) -> list[UtilityConnectionSchema]:
    return [
        UtilityConnectionSchema(
            type=item.type,
            consumer_number=item.consumer_number,
            meter_number=item.meter_number,
            provider=item.provider,
            notes=item.notes,
        )
        for item in items
    ]


def _property_snapshot(prop: Property) -> dict[str, Any]:
    return {
        "id": str(prop.id) if prop.id is not None else None,
        "name": prop.name,
        "type": prop.type.value,
        "address_line": prop.address_line,
        "city": prop.city,
        "state": prop.state,
        "pincode": prop.pincode,
        "notes": prop.notes,
        "utility_connections": [
            c.model_dump(mode="json") for c in prop.utility_connections
        ],
        "archived_at": prop.archived_at.isoformat() if prop.archived_at else None,
    }


def to_property_read(
    prop: Property,
    *,
    unit_count: int = 0,
    occupied_count: int = 0,
) -> PropertyRead:
    assert prop.id is not None
    return PropertyRead(
        id=str(prop.id),
        owner_id=str(prop.owner_id),
        name=prop.name,
        type=prop.type,
        address_line=prop.address_line,
        city=prop.city,
        state=prop.state,
        pincode=prop.pincode,
        notes=prop.notes,
        utility_connections=_to_schema_connections(prop.utility_connections),
        unit_count=unit_count,
        occupied_count=occupied_count,
        archived_at=prop.archived_at,
        created_at=prop.created_at,
        updated_at=prop.updated_at,
    )


async def get_property_or_404(
    owner_id: PydanticObjectId,
    property_id: str | PydanticObjectId,
    *,
    include_archived: bool = True,
    session: AsyncIOMotorClientSession | None = None,
) -> Property:
    """Fetch an owner-scoped Property or raise 404."""
    return await Property.get_owned_or_404(
        owner_id,
        property_id,
        include_archived=include_archived,
        session=session,
        not_found_message="Property not found",
    )


async def is_property_archived(
    owner_id: PydanticObjectId,
    property_id: PydanticObjectId,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if the property exists for owner and is archived."""
    prop = await Property.find_one(
        Property.id == property_id,
        Property.owner_id == owner_id,
        session=session,
    )
    return prop is not None and prop.archived_at is not None


async def get_archived_property_ids(
    owner_id: PydanticObjectId,
    property_ids: Sequence[PydanticObjectId] | None = None,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> set[PydanticObjectId]:
    """Return IDs of archived properties owned by `owner_id`."""
    criteria: list[Any] = [{"archived_at": {"$ne": None}}]
    if property_ids is not None:
        ids = list(property_ids)
        if not ids:
            return set()
        criteria.append({"_id": {"$in": ids}})

    docs = await Property.find_owned(
        owner_id,
        *criteria,
        include_archived=True,
        session=session,
    ).to_list()
    return {doc.id for doc in docs if doc.id is not None}


async def _get_property_counts(
    owner_id: PydanticObjectId,
    property_ids: Sequence[PydanticObjectId],
) -> dict[PydanticObjectId, tuple[int, int]]:
    from app.modules.units import service as units_service

    return await units_service.count_units_by_property(owner_id, property_ids)


async def list_properties(
    *,
    owner_id: PydanticObjectId,
    q: str | None = None,
    include_archived: bool = False,
    limit: int = 20,
    cursor: str | None = None,
) -> tuple[PageResult[Property], dict[PydanticObjectId, tuple[int, int]]]:
    """List owner-scoped properties with optional search and cursor pagination."""
    criteria: list[Any] = []
    if q is not None and q.strip():
        escaped = re.escape(q.strip())
        regex = {"$regex": escaped, "$options": "i"}
        criteria.append(
            {
                "$or": [
                    {"name": regex},
                    {"address_line": regex},
                    {"city": regex},
                    {"pincode": regex},
                ]
            }
        )

    query = Property.find_owned(
        owner_id,
        *criteria,
        include_archived=include_archived,
    )
    page = await paginate(
        query,
        limit=limit,
        cursor=cursor,
        sort=[("name", 1), ("_id", 1)],
    )
    prop_ids = [doc.id for doc in page.items if doc.id is not None]
    counts = await _get_property_counts(owner_id, prop_ids)
    return page, counts


async def create_property(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payload: PropertyCreate,
) -> PropertyRead:
    """Create a property and record an audit log entry."""
    prop = Property(
        owner_id=owner_id,
        name=payload.name,
        type=payload.type,
        address_line=payload.address_line,
        city=payload.city,
        state=payload.state,
        pincode=payload.pincode,
        notes=payload.notes,
        utility_connections=_to_embedded_connections(payload.utility_connections),
    )
    try:
        async with transaction() as session:
            await prop.insert(session=session)
            assert prop.id is not None
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="property",
                entity_id=prop.id,
                action="create",
                before=None,
                after=_property_snapshot(prop),
                session=session,
            )
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.PROPERTY_NAME_TAKEN,
            f"A property named '{payload.name}' already exists.",
            details={"field": "name"},
        ) from exc

    return to_property_read(prop, unit_count=0, occupied_count=0)


async def get_property_detail(
    *,
    owner_id: PydanticObjectId,
    property_id: str | PydanticObjectId,
) -> PropertyRead:
    prop = await get_property_or_404(owner_id, property_id, include_archived=True)
    assert prop.id is not None
    counts = await _get_property_counts(owner_id, [prop.id])
    unit_count, occupied_count = counts.get(prop.id, (0, 0))
    return to_property_read(prop, unit_count=unit_count, occupied_count=occupied_count)


async def update_property(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    property_id: str | PydanticObjectId,
    payload: PropertyUpdate,
) -> PropertyRead:
    """Update property fields and write an audit entry."""
    non_nullable = (
        "name",
        "type",
        "address_line",
        "city",
        "state",
        "pincode",
        "utility_connections",
    )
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

    try:
        async with transaction() as session:
            prop = await get_property_or_404(
                owner_id, property_id, include_archived=True, session=session
            )
            assert prop.id is not None
            before = _property_snapshot(prop)

            if payload.name is not None:
                prop.name = payload.name
            if payload.type is not None:
                prop.type = payload.type
            if payload.address_line is not None:
                prop.address_line = payload.address_line
            if payload.city is not None:
                prop.city = payload.city
            if payload.state is not None:
                prop.state = payload.state
            if payload.pincode is not None:
                prop.pincode = payload.pincode
            if "notes" in payload.model_fields_set:
                prop.notes = payload.notes
            if payload.utility_connections is not None:
                prop.utility_connections = _to_embedded_connections(
                    payload.utility_connections
                )

            await prop.replace(session=session)
            after = _property_snapshot(prop)
            if before != after:
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="property",
                    entity_id=prop.id,
                    action="update",
                    before=before,
                    after=after,
                    session=session,
                )
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.PROPERTY_NAME_TAKEN,
            f"A property named '{payload.name}' already exists.",
            details={"field": "name"},
        ) from exc

    assert prop.id is not None
    counts = await _get_property_counts(owner_id, [prop.id])
    unit_count, occupied_count = counts.get(prop.id, (0, 0))
    return to_property_read(prop, unit_count=unit_count, occupied_count=occupied_count)


async def archive_property(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    property_id: str | PydanticObjectId,
) -> PropertyRead:
    """Archive a property if none of its units have an active tenancy."""
    from app.modules.units import service as units_service

    prop = await get_property_or_404(owner_id, property_id, include_archived=True)
    assert prop.id is not None

    if prop.archived_at is None:
        if await units_service.has_active_tenancy_for_property(owner_id, prop.id):
            raise DomainError(
                409,
                ErrorCode.UNIT_HAS_ACTIVE_TENANCY,
                "Cannot archive property while any unit has an active tenancy.",
                details={"property_id": str(prop.id)},
            )

        async with transaction() as session:
            locked = await get_property_or_404(
                owner_id, prop.id, include_archived=True, session=session
            )
            assert locked.id is not None
            if locked.archived_at is None:
                if await units_service.has_active_tenancy_for_property(
                    owner_id, locked.id, session=session
                ):
                    raise DomainError(
                        409,
                        ErrorCode.UNIT_HAS_ACTIVE_TENANCY,
                        "Cannot archive property while any unit has an active tenancy.",
                        details={"property_id": str(locked.id)},
                    )
                before = _property_snapshot(locked)
                locked.archived_at = now_utc()
                await locked.replace(session=session)
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="property",
                    entity_id=locked.id,
                    action="archive",
                    before=before,
                    after=_property_snapshot(locked),
                    session=session,
                )
            prop = locked

    assert prop.id is not None
    counts = await _get_property_counts(owner_id, [prop.id])
    unit_count, occupied_count = counts.get(prop.id, (0, 0))
    return to_property_read(prop, unit_count=unit_count, occupied_count=occupied_count)


async def unarchive_property(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    property_id: str | PydanticObjectId,
) -> PropertyRead:
    """Restore an archived property."""
    try:
        async with transaction() as session:
            prop = await get_property_or_404(
                owner_id, property_id, include_archived=True, session=session
            )
            assert prop.id is not None
            if prop.archived_at is not None:
                before = _property_snapshot(prop)
                prop.archived_at = None
                await prop.replace(session=session)
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="property",
                    entity_id=prop.id,
                    action="update",
                    before=before,
                    after=_property_snapshot(prop),
                    session=session,
                )
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.PROPERTY_NAME_TAKEN,
            "An active property with this name already exists.",
            details={"field": "name"},
        ) from exc

    assert prop.id is not None
    counts = await _get_property_counts(owner_id, [prop.id])
    unit_count, occupied_count = counts.get(prop.id, (0, 0))
    return to_property_read(prop, unit_count=unit_count, occupied_count=occupied_count)


async def delete_property(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    property_id: str | PydanticObjectId,
) -> None:
    """Hard-delete a property only if it has zero units ever."""
    from app.modules.units import service as units_service

    prop = await get_property_or_404(owner_id, property_id, include_archived=True)
    assert prop.id is not None

    if await units_service.has_any_units_for_property(owner_id, prop.id):
        raise DomainError(
            409,
            ErrorCode.ENTITY_IN_USE,
            "Property has units and cannot be deleted; archive it instead.",
            details={"property_id": str(prop.id)},
        )

    async with transaction() as session:
        locked = await get_property_or_404(
            owner_id, prop.id, include_archived=True, session=session
        )
        assert locked.id is not None
        if await units_service.has_any_units_for_property(
            owner_id, locked.id, session=session
        ):
            raise DomainError(
                409,
                ErrorCode.ENTITY_IN_USE,
                "Property has units and cannot be deleted; archive it instead.",
                details={"property_id": str(locked.id)},
            )
        before = _property_snapshot(locked)
        await locked.delete(session=session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="property",
            entity_id=locked.id,
            action="delete",
            before=before,
            after=None,
            session=session,
        )
