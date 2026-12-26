# Dashboard Module (`app/modules/dashboard`)

Read-only owner dashboard aggregations (`P8-BE-01..06`). All endpoints are strictly scoped to the authenticated `owner_id` (foreign `property_id` returns `404`), never mutate state, and match `billing.service.tenancy_balance` and `domain.dues` to the paisa.

## Metric Definitions

Let `today = clock.today()` in `Asia/Kolkata`, and let `[month_start, month_end]` be the inclusive calendar bounds of `month` (`YYYY-MM`, defaulting to the current month in `Asia/Kolkata`). When `?property_id=<id>` is supplied, ledger metrics (`expected_paise`, `collected_paise`, `pending_paise`, `overdue_paise`, `credit_paise`, `deposits_held_paise`, `owner_absorbed_paise`, and list endpoints) are scoped to that property's units/tenancies/bills.

### Summary (`GET /api/v1/dashboard/summary`)
- **`expected_paise`**: Sum of `amount_paise` across all non-cancelled charges (`cancelled_at == null`) with `due_date` in `[month_start, month_end]`.
- **`collected_paise`**: Sum of `amount_paise` across all confirmed non-cancelled payments (`status == "confirmed"` and `cancelled_at == null`) with `paid_on` in `[month_start, month_end]`.
- **`pending_paise`**: `max(0, sum(outstanding_paise))` across all non-cancelled charges with `due_date` in `[month_start, month_end]`, where `outstanding_paise = max(0, charge.amount_paise - allocated_paise)` (counting only allocations from confirmed non-cancelled payments).
- **`overdue_paise`**: Sum of `outstanding_paise` across all non-cancelled charges (across all dates) where `today > due_date + tenancy.grace_days` and `outstanding_paise > 0`.
- **`credit_paise`**: Sum across tenancies of `max(0, paid_paise - allocated_paise)`, where `paid_paise` is confirmed non-cancelled payments for the tenancy and `allocated_paise` is allocations linking non-cancelled confirmed payments to non-cancelled charges for that tenancy.
- **`occupancy`**: `{total, occupied, vacant, maintenance}` counted over non-archived units (`unit.archived_at == null`) whose parent property is also not archived (`property.archived_at == null`):
  - `occupied`: unit has an active non-archived tenancy (`status == "active"`, `archived_at == null`)
  - `maintenance`: not occupied and `unit.under_maintenance == true`
  - `vacant`: not occupied and `unit.under_maintenance == false`
  - `total = occupied + vacant + maintenance`
- **`deposits_held_paise`** (`P8-BE-06`): Total received security deposits (`deposit.received_on != null`) across active, unsettled, non-archived tenancies (via `deposits.service.deposits_held_total`).
- **`owner_absorbed_paise`** (`P8-BE-06`): Total `owner_absorbed_paise` across non-cancelled utility bills with `period_start` in `[month_start, month_end]` (via `bills.service.owner_absorbed_total`).

### Lists (`P8-BE-02`, `P8-BE-03`)
- **`GET /dashboard/overdue`**: Per-tenancy overdue summary (`overdue_paise > 0`), cursor paginated (`limit` default `20`, max `100`).
  - `oldest_overdue_date`: earliest `due_date` among overdue charges for the tenancy.
  - `days_overdue`: `(today - oldest_overdue_date).days`.
  - `last_payment_date`: latest `paid_on` among confirmed non-cancelled payments for the tenancy (`null` if none).
  - Default sort (`overdue_desc`): `overdue_paise` descending, `oldest_overdue_date` ascending, `tenancy_id` ascending. Also supports `sort=oldest_asc`.
- **`GET /dashboard/who-owes`**: Per-tenancy unpaid summary (`outstanding_paise > 0`), cursor paginated (`limit` default `20`, max `100`).
  - Supports `sort`: `outstanding_desc` (default), `outstanding_asc`, `overdue_desc`, `due_date_asc`, `tenant_asc`.
  - Consistency invariant: the sum of `outstanding_paise` across all `who-owes` items equals the sum of `billing.service.tenancy_balance(...).outstanding` across all tenancies.
- **`GET /dashboard/recent-payments`**: Latest confirmed non-cancelled payments sorted by `(paid_on desc, created_at desc, id desc)`. `limit` defaults to `10` (max `50`).
- **`GET /dashboard/upcoming-dues`**: Non-cancelled charges with `outstanding_paise > 0` and `due_date` in `[today, today + days]` (`days` defaults to `7`, max `90`), sorted by `(due_date asc, outstanding_paise desc, charge_id asc)`.
- **`GET /dashboard/vacant-units`**: Non-archived vacant units (`occupancy == vacant`) whose parent property is not archived, with `listed_rent_paise` and `vacant_since` derived from the latest ended non-archived tenancy's `end_date` (`null` if never leased).

## Indexes Used
Dashboard pipelines leverage the existing compound indexes:
- `charges`: `idx_charge_owner_due_date (owner_id, due_date)`
- `payments`: `idx_payment_owner_paid_on (owner_id, paid_on)`
- `allocations`: `idx_alloc_owner_tenancy (owner_id, tenancy_id)`, `idx_alloc_charge (charge_id)`
- `tenancies`: `idx_tenancy_owner_status (owner_id, status)`, `idx_tenancy_owner_unit_start (owner_id, unit_id, start_date)`
- `units`: `idx_unit_owner_prop_archived (owner_id, property_id, archived_at)`
- `bills`: `idx_bill_owner_period (owner_id, period_start)`
