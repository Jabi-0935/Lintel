# pyright: strict
"""FastAPI application factory with append-only model, router, and hook registries."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from beanie import Document, PydanticObjectId
from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.core.db import close_db, init_db, register_document_models
from app.core.errors import DomainError, register_exception_handlers
from app.core.health import register_storage_health_check
from app.core.health import router as health_router
from app.core.idempotency import IdempotencyRecord
from app.core.logging import configure_logging
from app.core.observability import init_observability
from app.core.security import RequestContextMiddleware, SecurityHeadersMiddleware
from app.core.storage import storage_health_check
from app.jobs.cleanup_job import run_document_cleanup
from app.jobs.rent_job import run_rent_generation
from app.jobs.scheduler import (
    register_cron_job,
    register_daily_job,
    run_daily_jobs,
    start_scheduler,
    stop_scheduler,
)
from app.modules.audit.models import AuditLog
from app.modules.audit.router import router as audit_router
from app.modules.auth.models import PasswordResetToken, RefreshToken
from app.modules.auth.router import router as auth_router
from app.modules.billing.models import Allocation, Charge, Payment, TenancyLedgerLock
from app.modules.billing.router import router as billing_router
from app.modules.billing.service import (
    has_generated_charges,
    latest_rent_period_end,
    on_tenancy_created_hook,
    on_tenancy_ended_hook,
    payment_owned_exists,
)
from app.modules.bills.models import Bill
from app.modules.bills.router import router as bills_router
from app.modules.bills.service import bill_owned_exists
from app.modules.dashboard.router import router as dashboard_router
from app.modules.deposits.router import router as deposits_router
from app.modules.deposits.service import settlement_required_for_end
from app.modules.documents.models import DocumentRecord
from app.modules.documents.router import router as documents_router
from app.modules.documents.service import register_ref_checker
from app.modules.exports.router import router as exports_router
from app.modules.properties.models import Property
from app.modules.properties.router import router as properties_router
from app.modules.properties.service import get_property_or_404
from app.modules.tenancies import service as tenancies_service
from app.modules.tenancies.models import Tenancy
from app.modules.tenancies.router import router as tenancies_router
from app.modules.tenancies.service import (
    active_tenancy_map,
    has_active_tenancy_for_units,
    has_any_tenancy_for_tenant,
    has_any_tenancy_for_unit,
    tenancy_owned_exists,
)
from app.modules.tenants.models import Tenant
from app.modules.tenants.router import router as tenants_router
from app.modules.tenants.service import (
    register_tenant_in_use_checker,
    tenant_owned_exists,
)
from app.modules.units import service as units_service
from app.modules.units.models import Unit
from app.modules.units.router import router as units_router
from app.modules.units.service import get_unit_or_404
from app.modules.users.models import User
from app.modules.users.router import router as users_router

# === Append-only Beanie Document Models Registry ===
DOCUMENT_MODELS: list[type[Document]] = [
    IdempotencyRecord,
    User,
    RefreshToken,
    PasswordResetToken,
    AuditLog,
    Property,
    Unit,
    DocumentRecord,
    Tenant,
    Tenancy,
    Charge,
    Payment,
    Allocation,
    TenancyLedgerLock,
    Bill,
]

# === Append-only API v1 Routers Registry ===
API_V1_ROUTERS: list[APIRouter] = [
    health_router,
    auth_router,
    users_router,
    audit_router,
    properties_router,
    units_router,
    documents_router,
    tenants_router,
    tenancies_router,
    billing_router,
    bills_router,
    deposits_router,
    dashboard_router,
    exports_router,
]


async def _check_property_owned(
    owner_id: PydanticObjectId, ref_id: PydanticObjectId
) -> bool:
    try:
        await get_property_or_404(owner_id, ref_id)
        return True
    except DomainError:
        return False


async def _check_unit_owned(
    owner_id: PydanticObjectId, ref_id: PydanticObjectId
) -> bool:
    try:
        await get_unit_or_404(owner_id, ref_id)
        return True
    except DomainError:
        return False


async def _check_tenant_owned(
    owner_id: PydanticObjectId, ref_id: PydanticObjectId
) -> bool:
    return await tenant_owned_exists(owner_id, ref_id)


async def _check_tenancy_owned(
    owner_id: PydanticObjectId, ref_id: PydanticObjectId
) -> bool:
    return await tenancy_owned_exists(owner_id, ref_id)


async def _check_payment_owned(
    owner_id: PydanticObjectId, ref_id: PydanticObjectId
) -> bool:
    return await payment_owned_exists(owner_id, ref_id)


async def _check_bill_owned(
    owner_id: PydanticObjectId, ref_id: PydanticObjectId
) -> bool:
    return await bill_owned_exists(owner_id, ref_id)


def _register_cross_module_hooks() -> None:
    """Wire provider callbacks between isolated modules at startup (append-only)."""
    settings = get_settings()
    if settings.feature_documents:
        register_ref_checker("property", _check_property_owned)
        register_ref_checker("unit", _check_unit_owned)
        register_ref_checker("tenant", _check_tenant_owned)
        register_ref_checker("tenancy", _check_tenancy_owned)
        register_ref_checker("payment", _check_payment_owned)
        register_ref_checker("bill", _check_bill_owned)
    units_service.register_occupancy_provider(active_tenancy_map)
    units_service.register_unit_in_use_checker(has_any_tenancy_for_unit)
    units_service.register_active_tenancy_checker(has_active_tenancy_for_units)
    register_tenant_in_use_checker(has_any_tenancy_for_tenant)
    tenancies_service.register_on_tenancy_created(on_tenancy_created_hook)
    tenancies_service.register_on_tenancy_ended(on_tenancy_ended_hook)
    tenancies_service.register_has_generated_charges_checker(has_generated_charges)
    tenancies_service.register_latest_rent_period_end_checker(latest_rent_period_end)
    tenancies_service.register_settlement_required_checker(settlement_required_for_end)
    register_daily_job("rent_job", run_rent_generation, order=20)
    if settings.feature_documents:
        register_cron_job("cleanup_job", run_document_cleanup, hour=2, minute=0)


async def _on_startup() -> None:
    """Run startup tasks (e.g. scheduler start & catch-up jobs; append-only)."""
    if get_settings().feature_documents:
        register_storage_health_check(storage_health_check)
    start_scheduler()
    await run_daily_jobs()


async def _on_shutdown() -> None:
    """Run shutdown tasks (e.g. scheduler stop; append-only)."""
    stop_scheduler()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    register_document_models(DOCUMENT_MODELS)
    await init_db(models=DOCUMENT_MODELS)
    _register_cross_module_hooks()
    await _on_startup()
    try:
        yield
    finally:
        await _on_shutdown()
        await close_db()


def create_app() -> FastAPI:
    """Create and configure the FastAPI application."""
    settings = get_settings()
    configure_logging()
    init_observability()

    docs_url = "/docs" if not settings.is_prod else None
    redoc_url = "/redoc" if not settings.is_prod else None

    app = FastAPI(
        title="House API",
        version=settings.app_version,
        openapi_url="/api/v1/openapi.json",
        docs_url=docs_url,
        redoc_url=redoc_url,
        lifespan=lifespan,
    )

    # Middlewares (outermost added last)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(RequestContextMiddleware)

    register_exception_handlers(app)

    for router in API_V1_ROUTERS:
        if router is documents_router and not settings.feature_documents:
            continue
        app.include_router(router, prefix="/api/v1")

    return app


app = create_app()
