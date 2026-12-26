# pyright: strict
"""Units service layer (CRUD, bulk create, derived occupancy hooks, audit logging)."""

from __future__ import annotations

import re
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorClientSession
from pymongo.errors import DuplicateKeyError

from app.core.clock import now_utc
from app.core.db import transaction
from app.core.errors import DomainError, ErrorCode
from app.core.pagination import (
    DEFAULT_PAGE_LIMIT,
    PageResult,
    clamp_limit,
    encode_cursor,
    paginate,
)
from app.modules.audit import service as audit_service
from app.modules.properties import service as properties_service
from app.modules.properties.schemas import UtilityConnectionSchema
from app.modules.units.models import Unit, UnitUtilityConnection
from app.modules.units.schemas import (
    CurrentTenancySummary,
    OccupancyStatus,
    UnitBulkCreate,
    UnitCreate,
    UnitRead,
    UnitUpdate,
)

# ---------------------------------------------------------------------------
# Cross-module tenancy hook protocols (default Wave 2 no-ops; wired in M3-BE)
# ---------------------------------------------------------------------------

OccupancyProvider = Callable[
    [PydanticObjectId, Sequence[PydanticObjectId]],
    Awaitable[Mapping[PydanticObjectId, CurrentTenancySummary]],
]
UnitInUseChecker = Callable[[PydanticObjectId, PydanticObjectId], Awaitable[bool]]
ActiveTenancyChecker = Callable[
    [PydanticObjectId, Sequence[PydanticObjectId]], Awaitable[bool]
]


async def _default_occupancy_provider(
    _owner_id: PydanticObjectId,
    _unit_ids: Sequence[PydanticObjectId],
) -> dict[PydanticObjectId, CurrentTenancySummary]:
    return {}


async def _default_unit_in_use_checker(
    _owner_id: PydanticObjectId,
    _unit_id: PydanticObjectId,
) -> bool:
    return False


async def _default_active_tenancy_checker(
    _owner_id: PydanticObjectId,
    _unit_ids: Sequence[PydanticObjectId],
) -> bool:
    return False


_occupancy_provider: OccupancyProvider = _default_occupancy_provider
_unit_in_use_checker: UnitInUseChecker = _default_unit_in_use_checker
_active_tenancy_checker: ActiveTenancyChecker = _default_active_tenancy_checker


def register_occupancy_provider(fn: OccupancyProvider | None) -> None:
    """Register callback returning active tenancy summaries keyed by unit_id."""
    global _occupancy_provider
    _occupancy_provider = fn or _default_occupancy_provider


def register_unit_in_use_checker(fn: UnitInUseChecker | None) -> None:
    """Register callback checking if a unit was ever referenced by a tenancy."""
    global _unit_in_use_checker
    _unit_in_use_checker = fn or _default_unit_in_use_checker


def register_active_tenancy_checker(fn: ActiveTenancyChecker | None) -> None:
    """Register callback returning True if any given unit has an active tenancy."""
    global _active_tenancy_checker
    _active_tenancy_checker = fn or _default_active_tenancy_checker


@dataclass(frozen=True, slots=True)
class UnitOccupancyInfo:
    occupancy: OccupancyStatus
    current_tenancy: CurrentTenancySummary | None = None


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _to_embedded_connections(
    items: list[UtilityConnectionSchema],
) -> list[UnitUtilityConnection]:
    return [
        UnitUtilityConnection(
            type=item.type,
            consumer_number=item.consumer_number,
            meter_number=item.meter_number,
            provider=item.provider,
            notes=item.notes,
        )
        for item in items
    ]


def _to_schema_connections(
    items: list[UnitUtilityConnection],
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


def _unit_snapshot(unit: Unit) -> dict[str, Any]:
    return {
        "id": str(unit.id) if unit.id is not None else None,
        "property_id": str(unit.property_id),
        "name": unit.name,
        "floor": unit.floor,
        "bhk": unit.bhk,
        "area_sqft": unit.area_sqft,
        "listed_rent_paise": unit.listed_rent_paise,
        "under_maintenance": unit.under_maintenance,
        "notes": unit.notes,
        "utility_connections": [
            c.model_dump(mode="json") for c in unit.utility_connections
        ],
        "archived_at": unit.archived_at.isoformat() if unit.archived_at else None,
    }


def _derive_occupancy(
    unit: Unit,
    active_tenancy: CurrentTenancySummary | None,
) -> OccupancyStatus:
    if active_tenancy is not None:
        return OccupancyStatus.OCCUPIED
    if unit.under_maintenance:
        return OccupancyStatus.MAINTENANCE
    return OccupancyStatus.VACANT


def to_unit_read(
    unit: Unit,
    *,
    occupancy: OccupancyStatus = OccupancyStatus.VACANT,
    current_tenancy: CurrentTenancySummary | None = None,
    property_archived: bool = False,
) -> UnitRead:
    assert unit.id is not None
    return UnitRead(
        id=str(unit.id),
        owner_id=str(unit.owner_id),
        property_id=str(unit.property_id),
        name=unit.name,
        floor=unit.floor,
        bhk=unit.bhk,
        area_sqft=unit.area_sqft,
        listed_rent_paise=unit.listed_rent_paise,
        under_maintenance=unit.under_maintenance,
        notes=unit.notes,
        utility_connections=_to_schema_connections(unit.utility_connections),
        occupancy=occupancy,
        current_tenancy=current_tenancy,
        property_archived=property_archived,
        archived_at=unit.archived_at,
        created_at=unit.created_at,
        updated_at=unit.updated_at,
    )


async def _fetch_active_tenancy_map(
    owner_id: PydanticObjectId,
    unit_ids: Sequence[PydanticObjectId],
) -> dict[PydanticObjectId, CurrentTenancySummary]:
    ids = list(dict.fromkeys(unit_ids))
    if not ids:
        return {}
    raw = await _occupancy_provider(owner_id, ids)
    return dict(raw)


# ---------------------------------------------------------------------------
# Exported cross-module service helpers (consumed by properties, tenancies, etc.)
# ---------------------------------------------------------------------------


async def get_unit_or_404(
    owner_id: PydanticObjectId,
    unit_id: str | PydanticObjectId,
    *,
    include_archived: bool = True,
    session: AsyncIOMotorClientSession | None = None,
) -> Unit:
    """Fetch an owner-scoped Unit or raise 404."""
    return await Unit.get_owned_or_404(
        owner_id,
        unit_id,
        include_archived=include_archived,
        session=session,
        not_found_message="Unit not found",
    )


async def occupancy_map(
    owner_id: PydanticObjectId,
    unit_ids: Sequence[PydanticObjectId],
) -> dict[PydanticObjectId, UnitOccupancyInfo]:
    """Resolve derived occupancy & current_tenancy summary for given unit IDs."""
    ids = list(dict.fromkeys(unit_ids))
    if not ids:
        return {}
    units = await Unit.find_owned(
        owner_id,
        {"_id": {"$in": ids}},
        include_archived=True,
    ).to_list()
    active_map = await _fetch_active_tenancy_map(owner_id, ids)
    result: dict[PydanticObjectId, UnitOccupancyInfo] = {}
    for unit in units:
        if unit.id is None:
            continue
        summary = active_map.get(unit.id)
        result[unit.id] = UnitOccupancyInfo(
            occupancy=_derive_occupancy(unit, summary),
            current_tenancy=summary,
        )
    return result


async def count_units_by_property(
    owner_id: PydanticObjectId,
    property_ids: Sequence[PydanticObjectId],
) -> dict[PydanticObjectId, tuple[int, int]]:
    """Return {property_id: (unit_count, occupied_count)} for non-archived units."""
    ids = list(dict.fromkeys(property_ids))
    if not ids:
        return {}
    units = await Unit.find_owned(
        owner_id,
        {"property_id": {"$in": ids}},
        include_archived=False,
    ).to_list()
    unit_ids = [u.id for u in units if u.id is not None]
    active_map = await _fetch_active_tenancy_map(owner_id, unit_ids)
    counts: dict[PydanticObjectId, list[int]] = {pid: [0, 0] for pid in ids}
    for unit in units:
        if unit.id is None:
            continue
        bucket = counts.setdefault(unit.property_id, [0, 0])
        bucket[0] += 1
        if unit.id in active_map:
            bucket[1] += 1
    return {pid: (pair[0], pair[1]) for pid, pair in counts.items()}


async def has_any_units_for_property(
    owner_id: PydanticObjectId,
    property_id: PydanticObjectId,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if the property has any units ever (including archived)."""
    count = await Unit.find_owned(
        owner_id,
        Unit.property_id == property_id,
        include_archived=True,
        session=session,
    ).count()
    return count > 0


async def has_active_tenancy_for_property(
    owner_id: PydanticObjectId,
    property_id: PydanticObjectId,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if any non-archived unit in the property has an active tenancy."""
    units = await Unit.find_owned(
        owner_id,
        Unit.property_id == property_id,
        include_archived=False,
        session=session,
    ).to_list()
    unit_ids = [u.id for u in units if u.id is not None]
    if not unit_ids:
        return False
    return await _active_tenancy_checker(owner_id, unit_ids)


# ---------------------------------------------------------------------------
# Unit CRUD, listing, bulk creation, archive/unarchive, delete
# ---------------------------------------------------------------------------


async def _enrich_units(
    owner_id: PydanticObjectId,
    units: list[Unit],
    *,
    known_archived_properties: set[PydanticObjectId] | None = None,
) -> list[UnitRead]:
    if not units:
        return []
    unit_ids = [u.id for u in units if u.id is not None]
    active_map = await _fetch_active_tenancy_map(owner_id, unit_ids)
    if known_archived_properties is None:
        prop_ids = list({u.property_id for u in units})
        archived_props = await properties_service.get_archived_property_ids(
            owner_id, prop_ids
        )
    else:
        archived_props = known_archived_properties

    items: list[UnitRead] = []
    for unit in units:
        assert unit.id is not None
        summary = active_map.get(unit.id)
        occ = _derive_occupancy(unit, summary)
        items.append(
            to_unit_read(
                unit,
                occupancy=occ,
                current_tenancy=summary,
                property_archived=unit.property_id in archived_props,
            )
        )
    return items


async def list_units(
    *,
    owner_id: PydanticObjectId,
    property_id: str | None = None,
    occupancy: OccupancyStatus | None = None,
    q: str | None = None,
    include_archived: bool = False,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[UnitRead], str | None]:
    """List owner-scoped units with filters and derived occupancy."""
    effective_limit = clamp_limit(limit)
    criteria: list[Any] = []

    archived_prop_ids = await properties_service.get_archived_property_ids(owner_id)

    if property_id is not None:
        try:
            prop_oid = PydanticObjectId(property_id)
        except Exception as exc:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Invalid property_id",
                details={"field": "property_id"},
            ) from exc
        if not include_archived and prop_oid in archived_prop_ids:
            return [], None
        criteria.append(Unit.property_id == prop_oid)
    elif not include_archived and archived_prop_ids:
        criteria.append({"property_id": {"$nin": list(archived_prop_ids)}})

    if q is not None and q.strip():
        escaped = re.escape(q.strip())
        regex = {"$regex": escaped, "$options": "i"}
        criteria.append(
            {
                "$or": [
                    {"name": regex},
                    {"bhk": regex},
                    {"floor": regex},
                ]
            }
        )

    base_query = Unit.find_owned(
        owner_id,
        *criteria,
        include_archived=include_archived,
    )
    sort_spec: list[tuple[str, int]] = [("name", 1), ("_id", 1)]

    if occupancy is None:
        page: PageResult[Unit] = await paginate(
            base_query,
            limit=effective_limit,
            cursor=cursor,
            sort=sort_spec,
        )
        items = await _enrich_units(
            owner_id,
            page.items,
            known_archived_properties=archived_prop_ids,
        )
        return items, page.next_cursor

    # Derived occupancy filter: stream keyset batches in exact sort order
    matched_reads: list[UnitRead] = []
    matched_docs: list[Unit] = []
    batch_cursor = cursor
    batch_size = max(effective_limit * 2, 50)

    while True:
        batch = await paginate(
            base_query,
            limit=batch_size,
            cursor=batch_cursor,
            sort=sort_spec,
        )
        if not batch.items:
            break
        enriched = await _enrich_units(
            owner_id,
            batch.items,
            known_archived_properties=archived_prop_ids,
        )
        for doc, read_item in zip(batch.items, enriched, strict=True):
            if read_item.occupancy == occupancy:
                matched_docs.append(doc)
                matched_reads.append(read_item)
                if len(matched_reads) > effective_limit:
                    break
        if len(matched_reads) > effective_limit or batch.next_cursor is None:
            break
        batch_cursor = batch.next_cursor

    next_cursor: str | None = None
    if len(matched_reads) > effective_limit:
        matched_reads = matched_reads[:effective_limit]
        last_doc = matched_docs[effective_limit - 1]
        assert last_doc.id is not None
        next_cursor = encode_cursor([last_doc.name, last_doc.id])

    return matched_reads, next_cursor


async def list_property_units(
    *,
    owner_id: PydanticObjectId,
    property_id: str,
    occupancy: OccupancyStatus | None = None,
    q: str | None = None,
    include_archived: bool = False,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[UnitRead], str | None]:
    """List units belonging to a specific owner-scoped property (404 if missing)."""
    prop = await properties_service.get_property_or_404(
        owner_id, property_id, include_archived=True
    )
    assert prop.id is not None
    if not include_archived and prop.archived_at is not None:
        return [], None
    return await list_units(
        owner_id=owner_id,
        property_id=str(prop.id),
        occupancy=occupancy,
        q=q,
        include_archived=include_archived,
        limit=limit,
        cursor=cursor,
    )


async def create_unit(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    property_id: str | PydanticObjectId,
    payload: UnitCreate,
) -> UnitRead:
    """Create a single unit under an owner-scoped property."""
    prop = await properties_service.get_property_or_404(
        owner_id, property_id, include_archived=True
    )
    assert prop.id is not None
    if prop.archived_at is not None:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot add units to an archived property.",
            details={"property_id": str(prop.id)},
        )

    unit = Unit(
        owner_id=owner_id,
        property_id=prop.id,
        name=payload.name,
        floor=payload.floor,
        bhk=payload.bhk,
        area_sqft=payload.area_sqft,
        listed_rent_paise=payload.listed_rent_paise,
        under_maintenance=payload.under_maintenance,
        notes=payload.notes,
        utility_connections=_to_embedded_connections(payload.utility_connections),
    )
    try:
        async with transaction() as session:
            await unit.insert(session=session)
            assert unit.id is not None
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="unit",
                entity_id=unit.id,
                action="create",
                before=None,
                after=_unit_snapshot(unit),
                session=session,
            )
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.UNIT_NAME_TAKEN,
            f"A unit named '{payload.name}' already exists in this property.",
            details={"field": "name"},
        ) from exc

    occ = (
        OccupancyStatus.MAINTENANCE
        if unit.under_maintenance
        else OccupancyStatus.VACANT
    )
    return to_unit_read(
        unit, occupancy=occ, current_tenancy=None, property_archived=False
    )


async def bulk_create_units(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    property_id: str | PydanticObjectId,
    payload: UnitBulkCreate,
) -> list[UnitRead]:
    """Atomically create multiple units with shared attributes under a property."""
    prop = await properties_service.get_property_or_404(
        owner_id, property_id, include_archived=True
    )
    assert prop.id is not None
    if prop.archived_at is not None:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot add units to an archived property.",
            details={"property_id": str(prop.id)},
        )

    created_units: list[Unit] = []
    try:
        async with transaction() as session:
            for name in payload.names:
                unit = Unit(
                    owner_id=owner_id,
                    property_id=prop.id,
                    name=name,
                    floor=payload.floor,
                    bhk=payload.bhk,
                    area_sqft=payload.area_sqft,
                    listed_rent_paise=payload.listed_rent_paise,
                    under_maintenance=payload.under_maintenance,
                    notes=payload.notes,
                    utility_connections=[],
                )
                await unit.insert(session=session)
                assert unit.id is not None
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="unit",
                    entity_id=unit.id,
                    action="create",
                    before=None,
                    after=_unit_snapshot(unit),
                    session=session,
                )
                created_units.append(unit)
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.UNIT_NAME_TAKEN,
            "One or more unit names already exist in this property.",
            details={"field": "names"},
        ) from exc

    occ = (
        OccupancyStatus.MAINTENANCE
        if payload.under_maintenance
        else OccupancyStatus.VACANT
    )
    return [
        to_unit_read(u, occupancy=occ, current_tenancy=None, property_archived=False)
        for u in created_units
    ]


async def get_unit_detail(
    *,
    owner_id: PydanticObjectId,
    unit_id: str | PydanticObjectId,
) -> UnitRead:
    unit = await get_unit_or_404(owner_id, unit_id, include_archived=True)
    enriched = await _enrich_units(owner_id, [unit])
    return enriched[0]


async def update_unit(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    unit_id: str | PydanticObjectId,
    payload: UnitUpdate,
) -> UnitRead:
    """Update unit fields and write an audit log entry."""
    non_nullable = (
        "name",
        "listed_rent_paise",
        "under_maintenance",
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
            unit = await get_unit_or_404(
                owner_id, unit_id, include_archived=True, session=session
            )
            assert unit.id is not None
            before = _unit_snapshot(unit)

            if payload.name is not None:
                unit.name = payload.name
            if "floor" in payload.model_fields_set:
                unit.floor = payload.floor
            if "bhk" in payload.model_fields_set:
                unit.bhk = payload.bhk
            if "area_sqft" in payload.model_fields_set:
                unit.area_sqft = payload.area_sqft
            if payload.listed_rent_paise is not None:
                unit.listed_rent_paise = payload.listed_rent_paise
            if payload.under_maintenance is not None:
                unit.under_maintenance = payload.under_maintenance
            if "notes" in payload.model_fields_set:
                unit.notes = payload.notes
            if payload.utility_connections is not None:
                unit.utility_connections = _to_embedded_connections(
                    payload.utility_connections
                )

            await unit.replace(session=session)
            after = _unit_snapshot(unit)
            if before != after:
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="unit",
                    entity_id=unit.id,
                    action="update",
                    before=before,
                    after=after,
                    session=session,
                )
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.UNIT_NAME_TAKEN,
            f"A unit named '{payload.name}' already exists in this property.",
            details={"field": "name"},
        ) from exc

    enriched = await _enrich_units(owner_id, [unit])
    return enriched[0]


async def archive_unit(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    unit_id: str | PydanticObjectId,
) -> UnitRead:
    """Archive a unit if it does not have an active tenancy."""
    unit = await get_unit_or_404(owner_id, unit_id, include_archived=True)
    assert unit.id is not None

    if unit.archived_at is None:
        if await _active_tenancy_checker(owner_id, [unit.id]):
            raise DomainError(
                409,
                ErrorCode.UNIT_HAS_ACTIVE_TENANCY,
                "Cannot archive unit with an active tenancy.",
                details={"unit_id": str(unit.id)},
            )
        async with transaction() as session:
            locked = await get_unit_or_404(
                owner_id, unit.id, include_archived=True, session=session
            )
            assert locked.id is not None
            if locked.archived_at is None:
                if await _active_tenancy_checker(owner_id, [locked.id]):
                    raise DomainError(
                        409,
                        ErrorCode.UNIT_HAS_ACTIVE_TENANCY,
                        "Cannot archive unit with an active tenancy.",
                        details={"unit_id": str(locked.id)},
                    )
                before = _unit_snapshot(locked)
                locked.archived_at = now_utc()
                await locked.replace(session=session)
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="unit",
                    entity_id=locked.id,
                    action="archive",
                    before=before,
                    after=_unit_snapshot(locked),
                    session=session,
                )
            unit = locked

    enriched = await _enrich_units(owner_id, [unit])
    return enriched[0]


async def unarchive_unit(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    unit_id: str | PydanticObjectId,
) -> UnitRead:
    """Restore an archived unit."""
    try:
        async with transaction() as session:
            unit = await get_unit_or_404(
                owner_id, unit_id, include_archived=True, session=session
            )
            assert unit.id is not None
            if unit.archived_at is not None:
                before = _unit_snapshot(unit)
                unit.archived_at = None
                await unit.replace(session=session)
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="unit",
                    entity_id=unit.id,
                    action="update",
                    before=before,
                    after=_unit_snapshot(unit),
                    session=session,
                )
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.UNIT_NAME_TAKEN,
            "An active unit with this name already exists in this property.",
            details={"field": "name"},
        ) from exc

    enriched = await _enrich_units(owner_id, [unit])
    return enriched[0]


async def delete_unit(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    unit_id: str | PydanticObjectId,
) -> None:
    """Hard-delete a unit only if it has never been referenced by a tenancy."""
    unit = await get_unit_or_404(owner_id, unit_id, include_archived=True)
    assert unit.id is not None

    if await _unit_in_use_checker(owner_id, unit.id):
        raise DomainError(
            409,
            ErrorCode.ENTITY_IN_USE,
            "Unit has tenancy history and cannot be deleted; archive it instead.",
            details={"unit_id": str(unit.id)},
        )

    async with transaction() as session:
        locked = await get_unit_or_404(
            owner_id, unit.id, include_archived=True, session=session
        )
        assert locked.id is not None
        if await _unit_in_use_checker(owner_id, locked.id):
            raise DomainError(
                409,
                ErrorCode.ENTITY_IN_USE,
                "Unit has tenancy history and cannot be deleted; archive it instead.",
                details={"unit_id": str(locked.id)},
            )
        before = _unit_snapshot(locked)
        await locked.delete(session=session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="unit",
            entity_id=locked.id,
            action="delete",
            before=before,
            after=None,
            session=session,
        )
