"""Idempotent database seed CLI for House v1.

Supports incremental wave stages:
  - Stage 1 (Wave 1/2): Demo owner account + 3 properties / 11 flats (when
    properties/units modules are present).
  - Stage 2 (Wave 3): Tenants & tenancies (placeholder skeleton).
  - Stage 3 (Wave 4): 6-month rent ledger history (placeholder skeleton).
  - Stage 4 (Wave 5): Utility bills (placeholder skeleton).

Usage:
  uv run python scripts/seed.py [--stage 1|2|3|4] [--scale dev|perf]
"""

from __future__ import annotations

import argparse
import asyncio
import importlib
import sys
from pathlib import Path
from typing import Any, Literal

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings  # noqa: E402
from app.core.db import close_db, init_db, register_document_models  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.main import DOCUMENT_MODELS  # noqa: E402
from app.modules.users.models import User  # noqa: E402

DEMO_OWNER_EMAIL = "owner@house.local"
DEMO_OWNER_PASSWORD = "DemoOwner#2026!"  # noqa: S105
DEMO_OWNER_NAME = "Asha Verma"
DEMO_OWNER_PHONE = "+919876543210"

Stage1PropertySpec = dict[str, Any]

STAGE1_PROPERTIES: list[Stage1PropertySpec] = [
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


async def _seed_stage_1_properties(owner: User) -> None:
    prop_mod = _try_import("app.modules.properties.models")
    unit_mod = _try_import("app.modules.units.models")
    if prop_mod is None or unit_mod is None:
        print(
            "[seed] Stage 1: properties/units modules not yet present — "
            "skipping 3 properties / 11 flats"
        )
        return

    assert owner.id is not None
    property_cls = prop_mod.Property
    unit_cls = unit_mod.Unit

    created_props = 0
    created_units = 0

    for spec in STAGE1_PROPERTIES:
        prop_doc = await property_cls.find_one(
            property_cls.owner_id == owner.id,
            property_cls.name == spec["name"],
            {"archived_at": None},
        )
        if prop_doc is None:
            prop_doc = property_cls(
                owner_id=owner.id,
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
            created_props += 1

        for unit_spec in spec["units"]:
            unit_doc = await unit_cls.find_one(
                unit_cls.owner_id == owner.id,
                unit_cls.property_id == prop_doc.id,
                unit_cls.name == unit_spec["name"],
                {"archived_at": None},
            )
            if unit_doc is None:
                unit_doc = unit_cls(
                    owner_id=owner.id,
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
                created_units += 1

    print(
        f"[seed] Stage 1: properties={len(STAGE1_PROPERTIES)} "
        f"(created {created_props}), units created={created_units}"
    )


async def _seed_stage_2_tenancies(_owner: User, _scale: str) -> None:
    if (
        _try_import("app.modules.tenants.models") is None
        or _try_import("app.modules.tenancies.models") is None
    ):
        print("[seed] Stage 2: tenants/tenancies modules not yet present — skipping")
        return
    print("[seed] Stage 2: ready for P3-QA-01 seeding")


async def _seed_stage_3_ledger(_owner: User, _scale: str) -> None:
    if _try_import("app.modules.billing.models") is None:
        print("[seed] Stage 3: billing module not yet present — skipping")
        return
    print("[seed] Stage 3: ready for P4-QA-01 seeding")


async def _seed_stage_4_bills(_owner: User, _scale: str) -> None:
    if _try_import("app.modules.bills.models") is None:
        print("[seed] Stage 4: bills module not yet present — skipping")
        return
    print("[seed] Stage 4: ready for P5-QA-01 seeding")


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
    try:
        owner = await _ensure_demo_owner()
        if stage >= 1:
            await _seed_stage_1_properties(owner)
        if stage >= 2:
            await _seed_stage_2_tenancies(owner, scale)
        if stage >= 3:
            await _seed_stage_3_ledger(owner, scale)
        if stage >= 4:
            await _seed_stage_4_bills(owner, scale)
        if scale == "perf":
            print(
                "[seed] --scale perf: 30 flats x 36 months dataset "
                "activates once Wave 3-5 modules are present"
            )
    finally:
        await close_db()


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Seed House database idempotently.")
    parser.add_argument(
        "--stage",
        type=int,
        choices=[1, 2, 3, 4],
        default=1,
        help=(
            "Seed stage to run up to "
            "(1=owner+properties/flats, 2=+tenancies, 3=+ledger, 4=+bills)."
        ),
    )
    parser.add_argument(
        "--scale",
        choices=["dev", "perf"],
        default="dev",
        help=(
            "Dataset scale: dev (default) or perf "
            "(30 flats x 36 months in later waves)."
        ),
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    asyncio.run(run_seed(stage=args.stage, scale=args.scale))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
