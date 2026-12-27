import { useMemo } from 'react';
import { ArrowRight, Phone, UserPlus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { formatTelHref } from '@/features/tenants/schemas';
import { UnitDetailPage } from '@/features/units/UnitDetailPage';
import type { UnitOut } from '@/features/units/schemas';
import { formatDate } from '@/lib/format';
import { useUnitTenanciesQuery } from './api';
import { FlatHistoryTimeline } from './FlatHistoryTimeline';
import { getTenancyTenantName, getTenancyTenantPhone } from './schemas';

function CurrentTenantCard({ unit }: { unit: UnitOut }) {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const summary = unit.current_tenancy;
  const unitTenanciesQuery = useUnitTenanciesQuery(summary ? unit.id : undefined);

  const activeTenancy = useMemo(() => {
    if (!summary) return undefined;
    const list = unitTenanciesQuery.data ?? [];
    return list.find((t) => t.id === summary.tenancy_id) ?? list.find((t) => t.status === 'active');
  }, [summary, unitTenanciesQuery.data]);

  if (summary) {
    const tenantId = activeTenancy?.tenant_id;
    const tenantName = activeTenancy ? getTenancyTenantName(activeTenancy) : summary.tenant_name;
    const tenantPhone = activeTenancy ? getTenancyTenantPhone(activeTenancy) : null;
    const startDate = activeTenancy?.start_date;
    const billingDay = activeTenancy?.billing_day;

    return (
      <Card className="space-y-3" data-slot="current-tenant">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-headline text-title-md text-on-surface">Current Tenant</h2>
          <Link
            to={`/tenancies/${summary.tenancy_id}`}
            className="inline-flex items-center gap-1 font-label text-label-sm font-semibold text-primary hover:underline"
          >
            View tenancy
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Avatar name={tenantName} size="md" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {tenantId ? (
                  <Link
                    to={`/tenants/${tenantId}`}
                    className="font-title text-body-md font-semibold text-on-surface hover:text-primary hover:underline truncate"
                  >
                    {tenantName}
                  </Link>
                ) : (
                  <span className="font-title text-body-md font-semibold text-on-surface truncate">
                    {tenantName}
                  </span>
                )}
              </div>
              <p className="mt-0.5 font-body text-label-sm text-on-surface-variant">
                {startDate ? `Since ${formatDate(startDate)} · ` : ''}
                Agreed <MoneyText paise={summary.agreed_rent_paise} size="sm" className="text-xs" />
                {billingDay ? ` · Billing day ${billingDay}` : ''}
              </p>
            </div>
          </div>

          {tenantPhone && (
            <a
              href={formatTelHref(tenantPhone)}
              aria-label={`Call ${tenantName}`}
              className="flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-primary hover:bg-surface-container-low transition-colors duration-state-change ease-state-change shrink-0"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
        </div>
      </Card>
    );
  }

  return (
    <Card className="space-y-3" data-slot="current-tenant">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-headline text-title-md text-on-surface">Current Tenant</h2>
      </div>

      {unit.under_maintenance ? (
        <p className="font-body text-label-sm text-on-surface-variant leading-relaxed">
          This flat is currently marked under maintenance. Clear the maintenance status before
          assigning a tenant.
        </p>
      ) : unit.archived_at ? (
        <p className="font-body text-label-sm text-on-surface-variant leading-relaxed">
          This flat is archived. Restore it before assigning a new tenant.
        </p>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-body text-label-sm text-on-surface-variant leading-relaxed">
            No active tenant right now. Assign a tenant and set billing terms in under a minute.
          </p>
          <Button
            size="sm"
            disabled={!isOnline}
            leftIcon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => navigate(`/tenancies/new?unitId=${encodeURIComponent(unit.id)}`)}
            className="shrink-0"
          >
            Add tenant
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * Wraps `UnitDetailPage` using its `UnitDetailSlots` contract without modifying
 * `web/src/features/units/`.
 */
export function UnitDetailWithTenanciesPage() {
  return (
    <UnitDetailPage
      slots={{
        renderCurrentTenant: (unit) => <CurrentTenantCard unit={unit} />,
        renderHistory: (unit) => <FlatHistoryTimeline unitId={unit.id} />,
      }}
    />
  );
}
