"""Idempotent database seed CLI for House v1.

Supports incremental wave stages and performance benchmarking datasets:
  - Stage 1 (Wave 1/2): Demo owner account + 3 properties / 11 flats.
  - Stage 2 (Wave 3): 12 tenants + mixed-state tenancies (active with billing
    days 1/3/5/10/15, upcoming, ended history of 3 historical tenants, deposits).
  - Stage 3 (Wave 4): 6 months of realistic rent history (full, partial,
    overdue + late fee, overpayment credit, edited payment, cancelled charge).
  - Stage 4 (Wave 5): Monthly electricity bills for occupied flats (3 months),
    equal-split property water bill, and owner-paid municipal bill.
  - --scale perf: 30 flats x 36 months (~1,080+ rent charges & payments across
    3 properties) idempotently for Phase 8/9 performance benchmarking.

Usage:
  uv run python scripts/seed.py [--stage 1|2|3|4] [--scale dev|perf]
"""

from __future__ import annotations

import argparse
import asyncio
import calendar
import importlib
import sys
from collections.abc import Sequence
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Literal

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core import clock  # noqa: E402
from app.core.clock import freeze_clock  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.db import close_db, init_db, register_document_models  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.domain.allocation import (  # noqa: E402
    OpenCharge,
    OpenPayment,
    reallocate_all,
)
from app.domain.periods import FirstPeriodMode  # noqa: E402
from app.domain.rent import LastPeriodMode  # noqa: E402
from app.domain.splits import SplitMode  # noqa: E402
from app.main import DOCUMENT_MODELS, _register_cross_module_hooks  # noqa: E402
from app.modules.billing import service as billing_service  # noqa: E402
from app.modules.billing.models import (  # noqa: E402
    Allocation,
    Charge,
    ChargeType,
    Payment,
)
from app.modules.billing.models import (  # noqa: E402
    PaymentMode as BillingPaymentMode,
)
from app.modules.billing.schemas import (  # noqa: E402
    CancelRequest,
    ChargeCreate,
    PaymentCreate,
    PaymentUpdate,
)
from app.modules.bills import service as bills_service  # noqa: E402
from app.modules.bills.models import Bill, BillScope  # noqa: E402
from app.modules.bills.schemas import BillCreate  # noqa: E402
from app.modules.deposits import service as deposits_service  # noqa: E402
from app.modules.deposits.schemas import (  # noqa: E402
    DepositUpsert,
    SettlementCommitRequest,
    SettlementDeductionInput,
)
from app.modules.properties.models import Property  # noqa: E402
from app.modules.properties.schemas import UtilityType  # noqa: E402
from app.modules.tenancies import service as tenancies_service  # noqa: E402
from app.modules.tenancies.models import (  # noqa: E402
    PaymentMode as TenancyPaymentMode,
)
from app.modules.tenancies.models import Tenancy  # noqa: E402
from app.modules.tenancies.schemas import RentRevisionCreate, TenancyCreate  # noqa: E402
from app.modules.tenants import service as tenants_service  # noqa: E402
from app.modules.tenants.models import Tenant  # noqa: E402
from app.modules.tenants.schemas import EmergencyContactSchema, TenantCreate  # noqa: E402
from app.modules.units.models import Unit  # noqa: E402
from app.modules.users.models import User  # noqa: E402
from beanie import PydanticObjectId  # noqa: E402

DEMO_OWNER_EMAIL = "owner@house.local"
DEMO_OWNER_PASSWORD = "DemoOwner#2026!"  # noqa: S105
DEMO_OWNER_NAME = "Asha Verma"
DEMO_OWNER_PHONE = "+919876543210"

STAGE1_PROPERTIES: list[dict[str, Any]] = [
    {
        "name": "Shanti Apartments",
        "type": "apartment_building",
        "address_line": "42 12th Main, HAL 2nd Stage, Indiranagar",
        "city": "Bengaluru",
        "state": "Karnataka",
        "pincode": "560038",
        "notes": "8-flat 4-storey residential apartment building",
        "utility_connections": [
            {
                "type": "electricity",
                "consumer_number": "BESCOM-IND-44010",
                "meter_number": "CM-44010",
                "provider": "BESCOM",
                "notes": "Common area & lift meter",
            },
            {
                "type": "water",
                "consumer_number": "BWSSB-IND-88120",
                "meter_number": "WM-88120",
                "provider": "BWSSB",
                "notes": "Main sump connection",
            },
            {
                "type": "municipal",
                "consumer_number": "BBMP-PID-104288",
                "provider": "BBMP",
                "notes": "Annual property tax & SWM",
            },
        ],
        "units": [
            {
                "name": "101",
                "floor": "1",
                "bhk": "2BHK",
                "area_sqft": 1050,
                "listed_rent_paise": 2_000_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-IND-44101",
                        "meter_number": "EM-101",
                        "provider": "BESCOM",
                    }
                ],
            },
            {
                "name": "102",
                "floor": "1",
                "bhk": "2BHK",
                "area_sqft": 1080,
                "listed_rent_paise": 2_100_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-IND-44102",
                        "meter_number": "EM-102",
                        "provider": "BESCOM",
                    }
                ],
            },
            {
                "name": "201",
                "floor": "2",
                "bhk": "2BHK",
                "area_sqft": 1050,
                "listed_rent_paise": 2_150_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-IND-44201",
                        "meter_number": "EM-201",
                        "provider": "BESCOM",
                    }
                ],
            },
            {
                "name": "202",
                "floor": "2",
                "bhk": "3BHK",
                "area_sqft": 1350,
                "listed_rent_paise": 2_600_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-IND-44202",
                        "meter_number": "EM-202",
                        "provider": "BESCOM",
                    }
                ],
            },
            {
                "name": "301",
                "floor": "3",
                "bhk": "2BHK",
                "area_sqft": 1050,
                "listed_rent_paise": 2_200_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-IND-44301",
                        "meter_number": "EM-301",
                        "provider": "BESCOM",
                    }
                ],
            },
            {
                "name": "302",
                "floor": "3",
                "bhk": "3BHK",
                "area_sqft": 1350,
                "listed_rent_paise": 2_650_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-IND-44302",
                        "meter_number": "EM-302",
                        "provider": "BESCOM",
                    }
                ],
            },
            {
                "name": "401",
                "floor": "4",
                "bhk": "2BHK",
                "area_sqft": 1050,
                "listed_rent_paise": 2_250_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-IND-44401",
                        "meter_number": "EM-401",
                        "provider": "BESCOM",
                    }
                ],
            },
            {
                "name": "402",
                "floor": "4",
                "bhk": "2BHK",
                "area_sqft": 1050,
                "listed_rent_paise": 2_250_000,
                "under_maintenance": True,
                "notes": "Bathroom tile work in progress",
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-IND-44402",
                        "meter_number": "EM-402",
                        "provider": "BESCOM",
                    }
                ],
            },
        ],
    },
    {
        "name": "Lakshmi Niwas",
        "type": "independent_house",
        "address_line": "19 4th Block East, Jayanagar",
        "city": "Bengaluru",
        "state": "Karnataka",
        "pincode": "560041",
        "notes": "Independent two-portion house",
        "utility_connections": [
            {
                "type": "water",
                "consumer_number": "BWSSB-JYN-55210",
                "meter_number": "WM-55210",
                "provider": "BWSSB",
            },
            {
                "type": "municipal",
                "consumer_number": "BBMP-PID-209341",
                "provider": "BBMP",
            },
        ],
        "units": [
            {
                "name": "Ground Floor",
                "floor": "Ground",
                "bhk": "2BHK",
                "area_sqft": 1200,
                "listed_rent_paise": 2_400_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-JYN-55001",
                        "meter_number": "EM-LN-GF",
                        "provider": "BESCOM",
                    }
                ],
            },
            {
                "name": "First Floor",
                "floor": "First",
                "bhk": "2BHK",
                "area_sqft": 1150,
                "listed_rent_paise": 2_200_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-JYN-55002",
                        "meter_number": "EM-LN-FF",
                        "provider": "BESCOM",
                    }
                ],
            },
        ],
    },
    {
        "name": "Palm Grove Villa",
        "type": "villa",
        "address_line": "7 Palm Meadows, Whitefield",
        "city": "Bengaluru",
        "state": "Karnataka",
        "pincode": "560066",
        "notes": "Single-tenant duplex villa with garden",
        "utility_connections": [
            {
                "type": "municipal",
                "consumer_number": "BBMP-PID-308912",
                "provider": "BBMP",
            }
        ],
        "units": [
            {
                "name": "Main Villa",
                "floor": "Ground + 1",
                "bhk": "4BHK",
                "area_sqft": 2650,
                "listed_rent_paise": 5_500_000,
                "under_maintenance": False,
                "utility_connections": [
                    {
                        "type": "electricity",
                        "consumer_number": "BESCOM-WTF-77001",
                        "meter_number": "EM-PGV-01",
                        "provider": "BESCOM",
                    },
                    {
                        "type": "water",
                        "consumer_number": "BWSSB-WTF-77002",
                        "meter_number": "WM-PGV-01",
                        "provider": "BWSSB",
                    },
                ],
            }
        ],
    },
]

STAGE2_TENANTS: list[dict[str, Any]] = [
    {
        "key": "T01",
        "full_name": "Arjun Nair",
        "phone": "+919845000101",
        "email": "arjun.nair@example.com",
        "occupation": "Product Manager",
        "id_proof_type": "aadhaar",
        "id_number": "412398765401",
        "emergency_contact": {
            "name": "Lakshmi Nair",
            "phone": "+919845099101",
            "relation": "Mother",
        },
    },
    {
        "key": "T02",
        "full_name": "Priya Sharma",
        "phone": "+919845000102",
        "email": "priya.sharma@example.com",
        "occupation": "UX Designer",
        "id_proof_type": "pan",
        "id_number": "ABCPS1234D",
        "emergency_contact": {
            "name": "Rajesh Sharma",
            "phone": "+919845099102",
            "relation": "Father",
        },
    },
    {
        "key": "T03",
        "full_name": "Karthik Rao",
        "phone": "+919845000103",
        "email": "karthik.rao@example.com",
        "occupation": "Software Engineer",
        "id_proof_type": "aadhaar",
        "id_number": "512398765403",
    },
    {
        "key": "T04",
        "full_name": "Sneha Joshi",
        "phone": "+919845000104",
        "email": "sneha.joshi@example.com",
        "occupation": "Data Analyst",
        "id_proof_type": "passport",
        "id_number": "Z4829104",
    },
    {
        "key": "T05",
        "full_name": "Ananya Menon",
        "phone": "+919845000105",
        "email": "ananya.menon@example.com",
        "occupation": "Architect",
        "id_proof_type": "driving_license",
        "id_number": "KA0320190012345",
    },
    {
        "key": "T06",
        "full_name": "Siddharth Gupta",
        "phone": "+919845000106",
        "email": "siddharth.gupta@example.com",
        "occupation": "Consultant",
        "id_proof_type": "aadhaar",
        "id_number": "612398765406",
    },
    {
        "key": "T07",
        "full_name": "Neha Kapoor",
        "phone": "+919845000107",
        "email": "neha.kapoor@example.com",
        "occupation": "Chartered Accountant",
        "id_proof_type": "pan",
        "id_number": "DEFPK5678L",
    },
    {
        "key": "T08",
        "full_name": "Rahul Verma",
        "phone": "+919845000108",
        "email": "rahul.verma@example.com",
        "occupation": "Banker",
        "id_proof_type": "aadhaar",
        "id_number": "712398765408",
    },
    {
        "key": "T09",
        "full_name": "Kavita Reddy",
        "phone": "+919845000109",
        "email": "kavita.reddy@example.com",
        "occupation": "Startup Founder",
        "id_proof_type": "passport",
        "id_number": "M9938120",
    },
    {
        "key": "T10",
        "full_name": "Rohan Kulkarni",
        "phone": "+919845000110",
        "occupation": "Civil Engineer",
        "id_proof_type": "aadhaar",
        "id_number": "812398765410",
        "notes": "Past tenant (2023-2024)",
    },
    {
        "key": "T11",
        "full_name": "Meera Iyer",
        "phone": "+919845000111",
        "occupation": "Professor",
        "id_proof_type": "voter_id",
        "id_number": "KRN1948271",
        "notes": "Past tenant (2024-2025)",
    },
    {
        "key": "T12",
        "full_name": "Vikram Desai",
        "phone": "+919845000112",
        "occupation": "Marketing Lead",
        "id_proof_type": "aadhaar",
        "id_number": "912398765412",
        "notes": "Past tenant (2025-2026)",
    },
]


def _shift_month(anchor: date, delta_months: int, *, day: int | None = None) -> date:
    total_months = (anchor.year * 12 + (anchor.month - 1)) + delta_months
    year, month0 = divmod(total_months, 12)
    month = month0 + 1
    max_day = calendar.monthrange(year, month)[1]
    target_day = min(day if day is not None else anchor.day, max_day)
    return date(year, month, target_day)


def _month_bounds(anchor: date, delta_months: int) -> tuple[date, date]:
    start = _shift_month(anchor, delta_months, day=1)
    last_day = calendar.monthrange(start.year, start.month)[1]
    return start, date(start.year, start.month, last_day)


def _start_for_billing_day(today_date: date, billing_day: int, months: int) -> date:
    delta = -(months - 1) if today_date.day >= billing_day else -months
    return _shift_month(today_date, delta, day=billing_day)


def _try_import(module_path: str) -> Any | None:
    try:
        return importlib.import_module(module_path)
    except ModuleNotFoundError:
        return None


async def _ensure_demo_owner() -> User:
    existing = await User.find_one(User.email == DEMO_OWNER_EMAIL)
    if existing is not None:
        print(f"[seed] Stage 1: Demo owner already present ({DEMO_OWNER_EMAIL})")
        return existing

    owner = User(
        email=DEMO_OWNER_EMAIL,
        password_hash=hash_password(DEMO_OWNER_PASSWORD),
        name=DEMO_OWNER_NAME,
        phone=DEMO_OWNER_PHONE,
        roles=["owner"],
        is_active=True,
    )
    await owner.insert()
    print(f"[seed] Stage 1: Created demo owner ({DEMO_OWNER_EMAIL})")
    return owner


async def _ensure_property_and_units(
    owner_id: PydanticObjectId,
    spec: dict[str, Any],
) -> tuple[Property, dict[str, Unit], int, int]:
    prop_created = 0
    units_created = 0
    prop_doc = await Property.find_one(
        Property.owner_id == owner_id,
        Property.name == spec["name"],
        {"archived_at": None},
    )
    if prop_doc is None:
        prop_doc = Property(
            owner_id=owner_id,
            name=spec["name"],
            type=spec["type"],
            address_line=spec["address_line"],
            city=spec["city"],
            state=spec["state"],
            pincode=spec["pincode"],
            notes=spec.get("notes"),
            utility_connections=spec.get("utility_connections", []),
        )
        await prop_doc.insert()
        prop_created = 1

    assert prop_doc.id is not None
    unit_map: dict[str, Unit] = {}
    for unit_spec in spec["units"]:
        unit_doc = await Unit.find_one(
            Unit.owner_id == owner_id,
            Unit.property_id == prop_doc.id,
            Unit.name == unit_spec["name"],
            {"archived_at": None},
        )
        if unit_doc is None:
            unit_doc = Unit(
                owner_id=owner_id,
                property_id=prop_doc.id,
                name=unit_spec["name"],
                floor=unit_spec.get("floor"),
                bhk=unit_spec.get("bhk"),
                area_sqft=unit_spec.get("area_sqft"),
                listed_rent_paise=unit_spec["listed_rent_paise"],
                under_maintenance=unit_spec.get("under_maintenance", False),
                notes=unit_spec.get("notes"),
                utility_connections=unit_spec.get("utility_connections", []),
            )
            await unit_doc.insert()
            units_created += 1
        unit_map[unit_doc.name] = unit_doc
    return prop_doc, unit_map, prop_created, units_created


async def _seed_stage_1_properties(
    owner: User,
) -> tuple[dict[str, Property], dict[tuple[str, str], Unit]]:
    assert owner.id is not None
    props_by_name: dict[str, Property] = {}
    units_by_key: dict[tuple[str, str], Unit] = {}
    created_props = 0
    created_units = 0

    for spec in STAGE1_PROPERTIES:
        prop_doc, unit_map, p_new, u_new = await _ensure_property_and_units(
            owner.id, spec
        )
        created_props += p_new
        created_units += u_new
        props_by_name[prop_doc.name] = prop_doc
        for unit_name, unit_doc in unit_map.items():
            units_by_key[(prop_doc.name, unit_name)] = unit_doc

    print(
        f"[seed] Stage 1: properties={len(STAGE1_PROPERTIES)} "
        f"(created {created_props}), units created={created_units}"
    )
    return props_by_name, units_by_key


async def _ensure_tenant(owner_id: PydanticObjectId, spec: dict[str, Any]) -> Tenant:
    existing = await Tenant.find_one(
        Tenant.owner_id == owner_id,
        Tenant.phone == spec["phone"],
        {"archived_at": None},
    )
    if existing is not None:
        return existing

    created = await tenants_service.create_tenant(
        owner_id=owner_id,
        actor_id=owner_id,
        payload=TenantCreate(
            full_name=spec["full_name"],
            phone=spec["phone"],
            email=spec.get("email"),
            occupation=spec.get("occupation"),
            emergency_contact=(
                EmergencyContactSchema.model_validate(spec["emergency_contact"])
                if spec.get("emergency_contact")
                else None
            ),
            id_proof_type=spec.get("id_proof_type"),
            id_number=spec.get("id_number"),
            notes=spec.get("notes"),
        ),
    )
    doc = await Tenant.get(PydanticObjectId(created.id))
    assert doc is not None
    return doc


async def _seed_stage_2_tenancies(
    owner: User,
    units_by_key: dict[tuple[str, str], Unit],
) -> dict[str, Tenancy]:
    assert owner.id is not None
    biz_today = clock.today()

    tenants_by_key: dict[str, Tenant] = {}
    created_tenants = 0
    for spec in STAGE2_TENANTS:
        existing_before = await Tenant.find_one(
            Tenant.owner_id == owner.id,
            Tenant.phone == spec["phone"],
            {"archived_at": None},
        )
        tenant_doc = await _ensure_tenant(owner.id, spec)
        if existing_before is None:
            created_tenants += 1
        tenants_by_key[spec["key"]] = tenant_doc

    created_tenancies = 0
    unit_101 = units_by_key[("Shanti Apartments", "101")]
    assert unit_101.id is not None

    # 3 historical ended tenancies on Shanti Apartments 101 (non-overlapping).
    cur_month_first = _shift_month(biz_today, 0, day=1)
    historical_specs: list[tuple[str, date, date, int, int]] = [
        (
            "T10",
            _shift_month(cur_month_first, -36, day=1),
            _month_bounds(cur_month_first, -25)[1],
            1_700_000,
            5_000_000,
        ),
        (
            "T11",
            _shift_month(cur_month_first, -24, day=1),
            _month_bounds(cur_month_first, -13)[1],
            1_800_000,
            5_400_000,
        ),
        (
            "T12",
            _shift_month(cur_month_first, -12, day=1),
            _month_bounds(cur_month_first, -7)[1],
            1_900_000,
            5_700_000,
        ),
    ]

    for t_key, hist_start, hist_end, hist_rent, hist_deposit in historical_specs:
        tenant_doc = tenants_by_key[t_key]
        assert tenant_doc.id is not None
        existing_hist = await Tenancy.find_one(
            Tenancy.owner_id == owner.id,
            Tenancy.unit_id == unit_101.id,
            Tenancy.tenant_id == tenant_doc.id,
        )
        if existing_hist is not None:
            continue

        with freeze_clock(hist_end + timedelta(days=1)):
            created_dto = await tenancies_service.create_tenancy(
                owner_id=owner.id,
                actor_id=owner.id,
                payload=TenancyCreate(
                    unit_id=str(unit_101.id),
                    tenant_id=str(tenant_doc.id),
                    start_date=hist_start,
                    agreed_rent_paise=hist_rent,
                    billing_day=1,
                    grace_days=3,
                    first_period_mode=FirstPeriodMode.FULL,
                    deposit_amount_paise=hist_deposit,
                    notes=f"Historical tenancy ({t_key})",
                ),
            )
            await deposits_service.upsert_deposit(
                owner_id=owner.id,
                actor_id=owner.id,
                tenancy_id=created_dto.id,
                payload=DepositUpsert(
                    amount_paise=hist_deposit,
                    received_on=hist_start,
                    mode=TenancyPaymentMode.BANK_TRANSFER,
                    notes="Historical security deposit",
                ),
            )
            hist_doc = await Tenancy.get(PydanticObjectId(created_dto.id))
            assert hist_doc is not None
            charges = await billing_service.generate_rent_for_tenancy(
                hist_doc, as_of_date=hist_end, actor_id=owner.id
            )
            all_charges = await Charge.find(
                Charge.owner_id == owner.id,
                Charge.tenancy_id == hist_doc.id,
                Charge.cancelled_at == None,  # noqa: E711
            ).to_list()
            total_due = sum(c.amount_paise for c in all_charges)
            if total_due > 0:
                await billing_service.create_payment(
                    owner_id=owner.id,
                    actor_id=owner.id,
                    payload=PaymentCreate(
                        tenancy_id=created_dto.id,
                        amount_paise=total_due,
                        paid_on=hist_end,
                        mode=BillingPaymentMode.BANK_TRANSFER,
                        reference=f"SEED-HIST-{t_key}",
                    ),
                )
            _ = charges
            await deposits_service.commit_settlement(
                owner_id=owner.id,
                actor_id=owner.id,
                tenancy_id=created_dto.id,
                payload=SettlementCommitRequest(
                    end_date=hist_end,
                    last_period_mode=LastPeriodMode.FULL,
                    deductions=[
                        SettlementDeductionInput(
                            reason="Painting & deep cleaning",
                            amount_paise=250_000,
                        )
                    ],
                    apply_dues_from_deposit=True,
                    refunded_on=hist_end,
                    mode=TenancyPaymentMode.BANK_TRANSFER,
                    notes=f"Settled on move-out ({t_key})",
                ),
            )
            created_tenancies += 1

    # Current active + upcoming tenancies across units
    current_specs: list[dict[str, Any]] = [
        {
            "key": "T01",
            "unit": ("Shanti Apartments", "101"),
            "billing_day": 1,
            "grace_days": 3,
            "start_date": _start_for_billing_day(biz_today, 1, 6),
            "first_period_mode": FirstPeriodMode.FULL,
            "rent": 2_000_000,
            "deposit": 6_000_000,
            "deposit_received": True,
        },
        {
            "key": "T02",
            "unit": ("Shanti Apartments", "102"),
            "billing_day": 3,
            "grace_days": 3,
            "start_date": _shift_month(biz_today, -5, day=12),
            "first_period_mode": FirstPeriodMode.PRORATED,
            "rent": 2_100_000,
            "deposit": 6_300_000,
            "deposit_received": True,
            "revision": {
                "effective_from": _shift_month(biz_today, -2, day=3),
                "amount_paise": 2_250_000,
                "reason": "Annual maintenance adjustment",
            },
        },
        {
            "key": "T03",
            "unit": ("Shanti Apartments", "201"),
            "billing_day": 5,
            "grace_days": 2,
            "start_date": _start_for_billing_day(biz_today, 5, 6),
            "first_period_mode": FirstPeriodMode.FULL,
            "rent": 2_150_000,
            "deposit": 6_450_000,
            "deposit_received": True,
        },
        {
            "key": "T04",
            "unit": ("Shanti Apartments", "202"),
            "billing_day": 10,
            "grace_days": 5,
            "start_date": _start_for_billing_day(biz_today, 10, 6),
            "first_period_mode": FirstPeriodMode.FULL,
            "rent": 2_600_000,
            "deposit": 7_800_000,
            "deposit_received": True,
        },
        {
            "key": "T05",
            "unit": ("Shanti Apartments", "301"),
            "billing_day": 15,
            "grace_days": 3,
            "start_date": _start_for_billing_day(biz_today, 15, 6),
            "first_period_mode": FirstPeriodMode.FULL,
            "rent": 2_200_000,
            "deposit": 6_600_000,
            "deposit_received": False,
        },
        {
            "key": "T06",
            "unit": ("Shanti Apartments", "302"),
            "billing_day": 1,
            "grace_days": 3,
            "start_date": _start_for_billing_day(biz_today, 1, 6),
            "first_period_mode": FirstPeriodMode.FULL,
            "rent": 2_650_000,
            "deposit": 7_950_000,
            "deposit_received": True,
        },
        {
            "key": "T07",
            "unit": ("Shanti Apartments", "401"),
            "billing_day": 1,
            "grace_days": 3,
            "start_date": biz_today + timedelta(days=10),
            "first_period_mode": FirstPeriodMode.PRORATED,
            "rent": 2_250_000,
            "deposit": 6_750_000,
            "deposit_received": False,
        },
        {
            "key": "T08",
            "unit": ("Lakshmi Niwas", "Ground Floor"),
            "billing_day": 5,
            "grace_days": 3,
            "start_date": _start_for_billing_day(biz_today, 5, 6),
            "first_period_mode": FirstPeriodMode.FULL,
            "rent": 2_400_000,
            "deposit": 7_200_000,
            "deposit_received": True,
        },
        {
            "key": "T09",
            "unit": ("Palm Grove Villa", "Main Villa"),
            "billing_day": 10,
            "grace_days": 5,
            "start_date": _start_for_billing_day(biz_today, 10, 6),
            "first_period_mode": FirstPeriodMode.FULL,
            "rent": 5_500_000,
            "deposit": 15_000_000,
            "deposit_received": True,
        },
    ]

    tenancies_by_key: dict[str, Tenancy] = {}
    for spec in current_specs:
        unit_doc = units_by_key[spec["unit"]]
        tenant_doc = tenants_by_key[spec["key"]]
        assert unit_doc.id is not None and tenant_doc.id is not None
        existing = await Tenancy.find_one(
            Tenancy.owner_id == owner.id,
            Tenancy.unit_id == unit_doc.id,
            Tenancy.tenant_id == tenant_doc.id,
        )
        if existing is None:
            created_dto = await tenancies_service.create_tenancy(
                owner_id=owner.id,
                actor_id=owner.id,
                payload=TenancyCreate(
                    unit_id=str(unit_doc.id),
                    tenant_id=str(tenant_doc.id),
                    start_date=spec["start_date"],
                    agreed_rent_paise=spec["rent"],
                    billing_day=spec["billing_day"],
                    grace_days=spec["grace_days"],
                    first_period_mode=spec["first_period_mode"],
                    deposit_amount_paise=spec["deposit"],
                    notes=f"Seeded tenancy ({spec['key']})",
                ),
            )
            if spec["deposit_received"]:
                await deposits_service.upsert_deposit(
                    owner_id=owner.id,
                    actor_id=owner.id,
                    tenancy_id=created_dto.id,
                    payload=DepositUpsert(
                        amount_paise=spec["deposit"],
                        received_on=spec["start_date"],
                        mode=TenancyPaymentMode.BANK_TRANSFER,
                        notes="Security deposit received at move-in",
                    ),
                )
            existing = await Tenancy.get(PydanticObjectId(created_dto.id))
            assert existing is not None
            created_tenancies += 1

        if spec.get("revision") and len(existing.rent_revisions) < 2:
            rev = spec["revision"]
            await tenancies_service.add_rent_revision(
                owner_id=owner.id,
                actor_id=owner.id,
                tenancy_id=str(existing.id),
                payload=RentRevisionCreate(
                    effective_from=rev["effective_from"],
                    amount_paise=rev["amount_paise"],
                    reason=rev["reason"],
                    force=True,
                ),
            )
            refreshed = await Tenancy.get(existing.id)
            assert refreshed is not None
            existing = refreshed

        tenancies_by_key[spec["key"]] = existing

    print(
        f"[seed] Stage 2: tenants={len(STAGE2_TENANTS)} (created {created_tenants}), "
        f"tenancies created={created_tenancies}"
    )
    return tenancies_by_key


async def _ensure_seeded_payment(
    owner_id: PydanticObjectId,
    tenancy: Tenancy,
    *,
    amount_paise: int,
    paid_on: date,
    mode: BillingPaymentMode,
    reference: str,
    notes: str | None = None,
    accepted_references: Sequence[str] | None = None,
) -> tuple[Payment, bool]:
    assert tenancy.id is not None
    refs = list(accepted_references) if accepted_references else [reference]
    existing = await Payment.find_one(
        Payment.owner_id == owner_id,
        Payment.tenancy_id == tenancy.id,
        {"reference": {"$in": refs}},
        Payment.cancelled_at == None,  # noqa: E711
    )
    if existing is not None:
        return existing, False

    created = await billing_service.create_payment(
        owner_id=owner_id,
        actor_id=owner_id,
        payload=PaymentCreate(
            tenancy_id=str(tenancy.id),
            amount_paise=amount_paise,
            paid_on=paid_on,
            mode=mode,
            reference=reference,
            notes=notes,
        ),
    )
    doc = await Payment.get(PydanticObjectId(created.id))
    assert doc is not None
    return doc, True


async def _seed_stage_3_ledger(
    owner: User,
    tenancies_by_key: dict[str, Tenancy],
) -> None:
    assert owner.id is not None
    biz_today = clock.today()
    charges_created = 0
    payments_created = 0

    active_keys = ["T01", "T02", "T03", "T04", "T05", "T06", "T08", "T09"]
    charges_by_key: dict[str, list[Charge]] = {}
    for key in active_keys:
        tenancy = tenancies_by_key[key]
        assert tenancy.id is not None
        new_charges = await billing_service.generate_rent_for_tenancy(
            tenancy, as_of_date=biz_today, actor_id=owner.id
        )
        charges_created += len(new_charges)
        all_rent = (
            await Charge.find(
                Charge.owner_id == owner.id,
                Charge.tenancy_id == tenancy.id,
                Charge.type == ChargeType.RENT,
                Charge.cancelled_at == None,  # noqa: E711
            )
            .sort("due_date")
            .to_list()
        )
        charges_by_key[key] = all_rent

    def _safe_paid_on(t: Tenancy, due: date) -> date:
        return max(t.start_date, min(biz_today, due + timedelta(days=1)))

    # Full on-time payers: T01, T08, T09
    for key, mode in (
        ("T01", BillingPaymentMode.UPI),
        ("T08", BillingPaymentMode.UPI),
        ("T09", BillingPaymentMode.BANK_TRANSFER),
    ):
        t = tenancies_by_key[key]
        for idx, ch in enumerate(charges_by_key[key], start=1):
            _, created = await _ensure_seeded_payment(
                owner.id,
                t,
                amount_paise=ch.amount_paise,
                paid_on=_safe_paid_on(t, ch.due_date),
                mode=mode,
                reference=f"SEED-S3-{key}-{idx:02d}",
                notes="Monthly rent payment",
            )
            if created:
                payments_created += 1

    # Partial payer: T02 (first n-1 full, latest half paid)
    t2 = tenancies_by_key["T02"]
    t2_charges = charges_by_key["T02"]
    for idx, ch in enumerate(t2_charges, start=1):
        is_last = idx == len(t2_charges)
        amt = ch.amount_paise // 2 if is_last else ch.amount_paise
        _, created = await _ensure_seeded_payment(
            owner.id,
            t2,
            amount_paise=amt,
            paid_on=_safe_paid_on(t2, ch.due_date),
            mode=BillingPaymentMode.UPI,
            reference=f"SEED-S3-T02-{idx:02d}",
            notes="Partial payment for current cycle" if is_last else "Monthly rent",
        )
        if created:
            payments_created += 1

    # Overdue payer + late fee: T03 (last 2 rent charges left unpaid)
    t3 = tenancies_by_key["T03"]
    t3_charges = charges_by_key["T03"]
    paid_cutoff = max(0, len(t3_charges) - 2)
    for idx, ch in enumerate(t3_charges[:paid_cutoff], start=1):
        _, created = await _ensure_seeded_payment(
            owner.id,
            t3,
            amount_paise=ch.amount_paise,
            paid_on=_safe_paid_on(t3, ch.due_date),
            mode=BillingPaymentMode.CASH,
            reference=f"SEED-S3-T03-{idx:02d}",
        )
        if created:
            payments_created += 1

    late_fee_label = "Late fee - delayed rent"
    existing_late_fee = await Charge.find_one(
        Charge.owner_id == owner.id,
        Charge.tenancy_id == t3.id,
        Charge.label == late_fee_label,
    )
    if existing_late_fee is None and t3_charges:
        late_due = max(
            t3.start_date,
            min(biz_today, t3_charges[paid_cutoff].due_date + timedelta(days=5)),
        )
        await billing_service.create_manual_charge(
            owner_id=owner.id,
            actor_id=owner.id,
            payload=ChargeCreate(
                tenancy_id=str(t3.id),
                type=ChargeType.LATE_FEE,
                label=late_fee_label,
                amount_paise=50_000,
                due_date=late_due,
                notes="Seeded late fee on overdue cycle",
            ),
        )
        charges_created += 1

    # Overpayment credit: T04 pays all rent + extra ₹5,000 advance
    t4 = tenancies_by_key["T04"]
    for idx, ch in enumerate(charges_by_key["T04"], start=1):
        _, created = await _ensure_seeded_payment(
            owner.id,
            t4,
            amount_paise=ch.amount_paise,
            paid_on=_safe_paid_on(t4, ch.due_date),
            mode=BillingPaymentMode.BANK_TRANSFER,
            reference=f"SEED-S3-T04-{idx:02d}",
        )
        if created:
            payments_created += 1

    _, adv_created = await _ensure_seeded_payment(
        owner.id,
        t4,
        amount_paise=500_000,
        paid_on=max(t4.start_date, biz_today - timedelta(days=2)),
        mode=BillingPaymentMode.UPI,
        reference="SEED-S3-T04-ADVANCE",
        notes="Advance overpayment credit",
    )
    if adv_created:
        payments_created += 1

    # Edited payment: T05 pays all rent, latest payment edited (-₹100 correction)
    t5 = tenancies_by_key["T05"]
    t5_charges = charges_by_key["T05"]
    last_t5_payment: Payment | None = None
    for idx, ch in enumerate(t5_charges, start=1):
        orig_ref = f"SEED-S3-T05-{idx:02d}"
        corr_ref = f"{orig_ref}-CORR"
        pay_doc, created = await _ensure_seeded_payment(
            owner.id,
            t5,
            amount_paise=ch.amount_paise,
            paid_on=_safe_paid_on(t5, ch.due_date),
            mode=BillingPaymentMode.BANK_TRANSFER,
            reference=orig_ref,
            accepted_references=[orig_ref, corr_ref],
        )
        if created:
            payments_created += 1
        last_t5_payment = pay_doc

    if last_t5_payment is not None and not last_t5_payment.is_edited:
        await billing_service.update_payment(
            owner_id=owner.id,
            actor_id=owner.id,
            payment_id=str(last_t5_payment.id),
            payload=PaymentUpdate(
                amount_paise=max(10_000, last_t5_payment.amount_paise - 10_000),
                reference=f"{last_t5_payment.reference}-CORR",
                notes="Corrected bank transfer entry",
            ),
        )

    # Cancelled charge: T06 pays first n-1 rent charges + 1 cancelled manual charge
    t6 = tenancies_by_key["T06"]
    t6_charges = charges_by_key["T06"]
    for idx, ch in enumerate(t6_charges[:-1], start=1):
        _, created = await _ensure_seeded_payment(
            owner.id,
            t6,
            amount_paise=ch.amount_paise,
            paid_on=_safe_paid_on(t6, ch.due_date),
            mode=BillingPaymentMode.UPI,
            reference=f"SEED-S3-T06-{idx:02d}",
        )
        if created:
            payments_created += 1

    cancelled_label = "Parking pass fee (waived)"
    existing_cancelled = await Charge.find_one(
        Charge.owner_id == owner.id,
        Charge.tenancy_id == t6.id,
        Charge.label == cancelled_label,
    )
    if existing_cancelled is None:
        ch_read = await billing_service.create_manual_charge(
            owner_id=owner.id,
            actor_id=owner.id,
            payload=ChargeCreate(
                tenancy_id=str(t6.id),
                type=ChargeType.OTHER,
                label=cancelled_label,
                amount_paise=100_000,
                due_date=max(t6.start_date, biz_today - timedelta(days=5)),
                notes="Two-wheeler sticker fee",
            ),
        )
        await billing_service.cancel_charge(
            owner_id=owner.id,
            actor_id=owner.id,
            charge_id=ch_read.id,
            payload=CancelRequest(reason="Waived by owner"),
        )
        charges_created += 1

    print(
        f"[seed] Stage 3: rent/manual charges created={charges_created}, "
        f"payments created={payments_created}"
    )


async def _ensure_seeded_bill(
    owner_id: PydanticObjectId,
    *,
    bill_number: str,
    payload: BillCreate,
) -> bool:
    existing = await Bill.find_one(
        Bill.owner_id == owner_id,
        Bill.bill_number == bill_number,
        Bill.cancelled_at == None,  # noqa: E711
    )
    if existing is not None:
        return False
    await bills_service.create_bill(
        owner_id=owner_id,
        actor_id=owner_id,
        payload=payload,
    )
    return True


async def _seed_stage_4_bills(
    owner: User,
    props_by_name: dict[str, Property],
    units_by_key: dict[tuple[str, str], Unit],
) -> None:
    assert owner.id is not None
    biz_today = clock.today()
    bills_created = 0

    occupied_unit_keys: list[tuple[str, str]] = [
        ("Shanti Apartments", "101"),
        ("Shanti Apartments", "102"),
        ("Shanti Apartments", "201"),
        ("Shanti Apartments", "202"),
        ("Shanti Apartments", "301"),
        ("Shanti Apartments", "302"),
        ("Lakshmi Niwas", "Ground Floor"),
        ("Palm Grove Villa", "Main Villa"),
    ]

    # 3 months of electricity bills for all occupied flats
    for month_offset in (-3, -2, -1):
        p_start, p_end = _month_bounds(biz_today, month_offset)
        ym = p_start.strftime("%Y-%m")
        for idx, u_key in enumerate(occupied_unit_keys, start=1):
            unit_doc = units_by_key[u_key]
            assert unit_doc.id is not None
            bill_no = f"SEED-ELEC-{unit_doc.name.upper().replace(' ', '')}-{ym}"
            units_kwh = 145.0 + (idx * 18.0) + ((month_offset + 4) * 12.0)
            amount_paise = int(round(units_kwh * 850))  # ~₹8.50/kWh in paise
            created = await _ensure_seeded_bill(
                owner.id,
                bill_number=bill_no,
                payload=BillCreate(
                    scope=BillScope.UNIT,
                    property_id=str(unit_doc.property_id),
                    unit_id=str(unit_doc.id),
                    type=UtilityType.ELECTRICITY,
                    period_start=p_start,
                    period_end=p_end,
                    amount_paise=amount_paise,
                    units_consumed=units_kwh,
                    bill_number=bill_no,
                    bill_due_date=min(biz_today, p_end + timedelta(days=10)),
                    charge_tenant=True,
                    notes=f"Monthly BESCOM bill ({ym})",
                ),
            )
            if created:
                bills_created += 1

    # Equal-split property water bill & owner-paid municipal bill on Shanti Apartments
    shanti = props_by_name["Shanti Apartments"]
    assert shanti.id is not None
    prev_start, prev_end = _month_bounds(biz_today, -1)
    prev_ym = prev_start.strftime("%Y-%m")

    water_no = f"SEED-WATER-SHANTI-{prev_ym}"
    if await _ensure_seeded_bill(
        owner.id,
        bill_number=water_no,
        payload=BillCreate(
            scope=BillScope.PROPERTY,
            property_id=str(shanti.id),
            type=UtilityType.WATER,
            period_start=prev_start,
            period_end=prev_end,
            amount_paise=360_000,
            bill_number=water_no,
            bill_due_date=prev_end + timedelta(days=7),
            split_mode=SplitMode.EQUAL,
            notes="BWSSB shared water bill split across occupied flats",
        ),
    ):
        bills_created += 1

    muni_no = f"SEED-MUNI-SHANTI-{prev_ym}"
    if await _ensure_seeded_bill(
        owner.id,
        bill_number=muni_no,
        payload=BillCreate(
            scope=BillScope.PROPERTY,
            property_id=str(shanti.id),
            type=UtilityType.MUNICIPAL,
            period_start=prev_start,
            period_end=prev_end,
            amount_paise=1_200_000,
            bill_number=muni_no,
            bill_due_date=prev_end + timedelta(days=15),
            split_mode=SplitMode.OWNER_PAYS,
            notes="BBMP municipal assessment absorbed by owner",
        ),
    ):
        bills_created += 1

    print(f"[seed] Stage 4: utility bills created={bills_created}")


async def _seed_perf_dataset(owner: User) -> None:
    """Seed 30 flats x 36 months (~1,080+ charges & payments) idempotently."""
    assert owner.id is not None
    biz_today = clock.today()

    perf_props_spec: list[dict[str, Any]] = []
    for block_idx, block_name in enumerate(
        ("Perf Heights Block A", "Perf Heights Block B", "Perf Heights Block C"),
        start=1,
    ):
        units: list[dict[str, Any]] = []
        for flat_num in range(1, 11):
            floor_num = (flat_num - 1) // 2 + 1
            units.append(
                {
                    "name": f"{block_idx}{floor_num}{flat_num % 2 or 2}",
                    "floor": str(floor_num),
                    "bhk": "2BHK" if flat_num % 2 else "3BHK",
                    "area_sqft": 1050 if flat_num % 2 else 1320,
                    "listed_rent_paise": 1_800_000 + (flat_num * 100_000),
                    "under_maintenance": False,
                }
            )
        perf_props_spec.append(
            {
                "name": block_name,
                "type": "apartment_building",
                "address_line": f"{100 + block_idx} Outer Ring Road, Bellandur",
                "city": "Bengaluru",
                "state": "Karnataka",
                "pincode": "560103",
                "notes": "Perf benchmark property",
                "units": units,
            }
        )

    billing_days = (1, 3, 5, 10, 15)
    perf_units: list[Unit] = []
    for spec in perf_props_spec:
        _, unit_map, _, _ = await _ensure_property_and_units(owner.id, spec)
        perf_units.extend(unit_map.values())

    tenancies_created = 0
    charges_created = 0
    payments_created = 0

    for idx, unit_doc in enumerate(perf_units, start=1):
        assert unit_doc.id is not None
        tenant_spec = {
            "full_name": f"Perf Tenant {idx:02d}",
            "phone": f"+91990000{idx:04d}",
            "occupation": "Benchmark Resident",
        }
        tenant_doc = await _ensure_tenant(owner.id, tenant_spec)
        assert tenant_doc.id is not None

        bd = billing_days[(idx - 1) % len(billing_days)]
        start_d = _start_for_billing_day(biz_today, bd, 36)

        tenancy = await Tenancy.find_one(
            Tenancy.owner_id == owner.id,
            Tenancy.unit_id == unit_doc.id,
            Tenancy.tenant_id == tenant_doc.id,
        )
        if tenancy is None:
            created_dto = await tenancies_service.create_tenancy(
                owner_id=owner.id,
                actor_id=owner.id,
                payload=TenancyCreate(
                    unit_id=str(unit_doc.id),
                    tenant_id=str(tenant_doc.id),
                    start_date=start_d,
                    agreed_rent_paise=unit_doc.listed_rent_paise,
                    billing_day=bd,
                    grace_days=3,
                    first_period_mode=FirstPeriodMode.FULL,
                    deposit_amount_paise=unit_doc.listed_rent_paise * 3,
                    notes="Perf 36-month benchmark tenancy",
                ),
            )
            tenancy = await Tenancy.get(PydanticObjectId(created_dto.id))
            assert tenancy is not None
            tenancies_created += 1

        assert tenancy.id is not None
        new_charges = await billing_service.generate_rent_for_tenancy(
            tenancy, as_of_date=biz_today, actor_id=owner.id
        )
        charges_created += len(new_charges)

        existing_pay_cnt = await Payment.find(
            Payment.owner_id == owner.id,
            Payment.tenancy_id == tenancy.id,
            Payment.cancelled_at == None,  # noqa: E711
        ).count()
        if existing_pay_cnt > 0:
            continue

        all_charges = (
            await Charge.find(
                Charge.owner_id == owner.id,
                Charge.tenancy_id == tenancy.id,
                Charge.cancelled_at == None,  # noqa: E711
            )
            .sort("due_date")
            .to_list()
        )
        if not all_charges:
            continue

        # Leave last 2 months unpaid on 3 tenancies; add advance credit on 2 tenancies
        pay_charges = all_charges[:-2] if idx <= 3 else all_charges
        pay_docs: list[Payment] = []
        for p_idx, ch in enumerate(pay_charges, start=1):
            paid_on = max(
                tenancy.start_date,
                min(biz_today, ch.due_date + timedelta(days=1)),
            )
            pay_docs.append(
                Payment(
                    owner_id=owner.id,
                    tenancy_id=tenancy.id,
                    tenant_id=tenancy.tenant_id,
                    amount_paise=ch.amount_paise,
                    paid_on=paid_on,
                    mode=(
                        BillingPaymentMode.UPI
                        if p_idx % 2
                        else BillingPaymentMode.BANK_TRANSFER
                    ),
                    reference=f"SEED-PERF-{idx:02d}-{p_idx:02d}",
                )
            )
        if idx in (4, 5):
            pay_docs.append(
                Payment(
                    owner_id=owner.id,
                    tenancy_id=tenancy.id,
                    tenant_id=tenancy.tenant_id,
                    amount_paise=250_000,
                    paid_on=biz_today,
                    mode=BillingPaymentMode.UPI,
                    reference=f"SEED-PERF-{idx:02d}-ADV",
                )
            )

        if pay_docs:
            await Payment.insert_many(pay_docs)
            payments_created += len(pay_docs)

            persisted_payments = (
                await Payment.find(
                    Payment.owner_id == owner.id,
                    Payment.tenancy_id == tenancy.id,
                    Payment.cancelled_at == None,  # noqa: E711
                )
                .sort("paid_on")
                .to_list()
            )

            open_charges = [
                OpenCharge(
                    charge_id=str(ch.id),
                    amount_paise=ch.amount_paise,
                    due_date=ch.due_date,
                    created_at=ch.created_at,
                )
                for ch in all_charges
            ]
            open_payments = [
                OpenPayment(
                    payment_id=str(p.id),
                    amount_paise=p.amount_paise,
                    paid_on=p.paid_on,
                    created_at=p.created_at,
                )
                for p in persisted_payments
            ]
            alloc_lines = reallocate_all(open_charges, open_payments)
            if alloc_lines:
                alloc_docs = [
                    Allocation(
                        owner_id=owner.id,
                        tenancy_id=tenancy.id,
                        payment_id=PydanticObjectId(line.payment_id),
                        charge_id=PydanticObjectId(line.charge_id),
                        amount_paise=line.amount_paise,
                    )
                    for line in alloc_lines
                ]
                await Allocation.insert_many(alloc_docs)

    print(
        f"[seed] --scale perf: 30 flats x 36 months ready "
        f"(tenancies created={tenancies_created}, "
        f"charges created={charges_created}, payments created={payments_created})"
    )


async def run_seed(*, stage: int, scale: Literal["dev", "perf"]) -> None:
    """Run idempotent seed up to ``stage`` for ``scale``."""
    settings = get_settings()
    models = list(DOCUMENT_MODELS)
    for mod_path, cls_name in (
        ("app.modules.properties.models", "Property"),
        ("app.modules.units.models", "Unit"),
        ("app.modules.tenants.models", "Tenant"),
        ("app.modules.tenancies.models", "Tenancy"),
        ("app.modules.billing.models", "Charge"),
        ("app.modules.billing.models", "Payment"),
        ("app.modules.billing.models", "Allocation"),
        ("app.modules.billing.models", "TenancyLedgerLock"),
        ("app.modules.bills.models", "Bill"),
        ("app.modules.documents.models", "DocumentRecord"),
    ):
        mod = _try_import(mod_path)
        if mod is not None and hasattr(mod, cls_name):
            cls = getattr(mod, cls_name)
            if cls not in models:
                models.append(cls)

    register_document_models(models)
    await init_db(
        models=models,
        mongodb_uri=settings.mongodb_uri,
        mongodb_db=settings.mongodb_db,
    )
    _register_cross_module_hooks()
    try:
        owner = await _ensure_demo_owner()
        props_by_name, units_by_key = await _seed_stage_1_properties(owner)
        tenancies_by_key: dict[str, Tenancy] = {}
        if stage >= 2:
            tenancies_by_key = await _seed_stage_2_tenancies(owner, units_by_key)
        if stage >= 3:
            await _seed_stage_3_ledger(owner, tenancies_by_key)
        if stage >= 4:
            await _seed_stage_4_bills(owner, props_by_name, units_by_key)
        if scale == "perf":
            await _seed_perf_dataset(owner)
    finally:
        await close_db()


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Seed House database idempotently.")
    parser.add_argument(
        "--stage",
        type=int,
        choices=[1, 2, 3, 4],
        default=4,
        help=(
            "Seed stage to run up to "
            "(1=owner+properties/flats, 2=+tenancies, 3=+ledger, 4=+bills)."
        ),
    )
    parser.add_argument(
        "--scale",
        choices=["dev", "perf"],
        default="dev",
        help="Dataset scale: dev (default) or perf (30 flats x 36 months).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    asyncio.run(run_seed(stage=args.stage, scale=args.scale))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
