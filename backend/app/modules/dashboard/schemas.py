# pyright: strict
"""Owner dashboard Pydantic response schemas and query enums."""

from __future__ import annotations

from datetime import date, datetime
from enum import StrEnum

from pydantic import Field

from app.core.pagination import CursorPage
from app.core.schemas import (
    NonNegativePaiseInt,
    ObjectIdStr,
    PaiseInt,
    StrictBaseModel,
)
from app.modules.billing.schemas import ChargeType, PaymentMode
from app.modules.tenancies.schemas import TenancyStatus


class OverdueSort(StrEnum):
    OVERDUE_DESC = "overdue_desc"
    OLDEST_ASC = "oldest_asc"


class WhoOwesSort(StrEnum):
    OUTSTANDING_DESC = "outstanding_desc"
    OUTSTANDING_ASC = "outstanding_asc"
    OVERDUE_DESC = "overdue_desc"
    DUE_DATE_ASC = "due_date_asc"
    TENANT_ASC = "tenant_asc"


class DashboardOccupancyRead(StrictBaseModel):
    total: int = Field(ge=0)
    occupied: int = Field(ge=0)
    vacant: int = Field(ge=0)
    maintenance: int = Field(ge=0)


class DashboardSummaryRead(StrictBaseModel):
    month: str
    property_id: ObjectIdStr | None = None
    expected_paise: NonNegativePaiseInt
    collected_paise: NonNegativePaiseInt
    pending_paise: NonNegativePaiseInt
    overdue_paise: NonNegativePaiseInt
    credit_paise: NonNegativePaiseInt
    occupancy: DashboardOccupancyRead
    deposits_held_paise: NonNegativePaiseInt
    owner_absorbed_paise: NonNegativePaiseInt


class OverdueTenancyItem(StrictBaseModel):
    tenancy_id: ObjectIdStr
    tenancy_status: TenancyStatus
    unit_id: ObjectIdStr
    unit_name: str
    property_id: ObjectIdStr
    property_name: str
    tenant_id: ObjectIdStr
    tenant_name: str
    tenant_phone: str
    overdue_paise: PaiseInt
    outstanding_paise: PaiseInt
    overdue_charges_count: int = Field(ge=1)
    oldest_overdue_date: date
    days_overdue: int = Field(ge=1)
    last_payment_date: date | None = None


class OverduePage(CursorPage[OverdueTenancyItem]):
    pass


class WhoOwesItem(StrictBaseModel):
    tenancy_id: ObjectIdStr
    tenancy_status: TenancyStatus
    unit_id: ObjectIdStr
    unit_name: str
    property_id: ObjectIdStr
    property_name: str
    tenant_id: ObjectIdStr
    tenant_name: str
    tenant_phone: str
    outstanding_paise: PaiseInt
    overdue_paise: NonNegativePaiseInt
    credit_paise: NonNegativePaiseInt = 0
    oldest_unpaid_due_date: date
    oldest_overdue_date: date | None = None
    days_overdue: int = Field(default=0, ge=0)
    last_payment_date: date | None = None


class WhoOwesPage(CursorPage[WhoOwesItem]):
    pass


class RecentPaymentItem(StrictBaseModel):
    id: ObjectIdStr
    tenancy_id: ObjectIdStr
    unit_id: ObjectIdStr
    unit_name: str
    property_id: ObjectIdStr
    property_name: str
    tenant_id: ObjectIdStr
    tenant_name: str
    amount_paise: PaiseInt
    paid_on: date
    mode: PaymentMode
    reference: str | None = None
    allocated_paise: NonNegativePaiseInt
    unallocated_paise: NonNegativePaiseInt
    created_at: datetime


class RecentPaymentsResponse(StrictBaseModel):
    items: list[RecentPaymentItem]


class UpcomingDueItem(StrictBaseModel):
    charge_id: ObjectIdStr
    tenancy_id: ObjectIdStr
    unit_id: ObjectIdStr
    unit_name: str
    property_id: ObjectIdStr
    property_name: str
    tenant_id: ObjectIdStr
    tenant_name: str
    tenant_phone: str
    type: ChargeType
    label: str
    amount_paise: PaiseInt
    allocated_paise: NonNegativePaiseInt
    outstanding_paise: PaiseInt
    due_date: date
    days_until_due: int = Field(ge=0)


class UpcomingDuesResponse(StrictBaseModel):
    days: int = Field(ge=1)
    total_outstanding_paise: NonNegativePaiseInt
    items: list[UpcomingDueItem]


class VacantUnitItem(StrictBaseModel):
    unit_id: ObjectIdStr
    unit_name: str
    property_id: ObjectIdStr
    property_name: str
    floor: str | None = None
    bhk: str | None = None
    area_sqft: float | None = None
    listed_rent_paise: PaiseInt
    vacant_since: date | None = None
    days_vacant: int | None = Field(default=None, ge=0)


class VacantUnitsResponse(StrictBaseModel):
    items: list[VacantUnitItem]
