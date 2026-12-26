# pyright: strict
"""Daily rent charge generation job (P4-BE-04)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from app.core import clock
from app.core.logging import get_logger
from app.modules.billing.service import generate_rent_for_tenancy
from app.modules.tenancies import service as tenancies_service

logger = get_logger(__name__)


def _empty_id_list() -> list[str]:
    return []


@dataclass(frozen=True, slots=True)
class RentGenerationSummary:
    """Counts and IDs processed in a single rent_job run."""

    as_of: date
    tenancies_processed: int
    charges_created: int
    tenancy_ids_charged: list[str] = field(default_factory=_empty_id_list)


async def run_rent_generation(
    as_of: date | None = None,
) -> RentGenerationSummary:
    """Idempotently generate due/catch-up rent charges for all active tenancies."""
    target_date = as_of or clock.today()
    active_tenancies = await tenancies_service.list_active_tenancies()

    charges_created = 0
    tenancy_ids_charged: list[str] = []

    for tenancy in active_tenancies:
        if tenancy.id is None:
            continue
        created = await generate_rent_for_tenancy(tenancy, target_date)
        if created:
            charges_created += len(created)
            tenancy_ids_charged.append(str(tenancy.id))

    summary = RentGenerationSummary(
        as_of=target_date,
        tenancies_processed=len(active_tenancies),
        charges_created=charges_created,
        tenancy_ids_charged=tenancy_ids_charged,
    )
    logger.info(
        "Rent generation job completed",
        extra={
            "as_of": target_date.isoformat(),
            "tenancies_processed": summary.tenancies_processed,
            "charges_created": summary.charges_created,
        },
    )
    return summary
