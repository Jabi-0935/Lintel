import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { MoneyText } from '@/components/MoneyText';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { PageSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useTenantTenanciesHistoryQuery } from '@/features/tenancies/api';
import {
  TENANCY_STATUS_LABELS,
  getTenancyPropertyName,
  getTenancyUnitName,
  type TenancyStatus,
} from '@/features/tenancies/schemas';
import { isApiError } from '@/lib/apiClient';
import { formatDate } from '@/lib/format';
import { useIsDesktop } from '@/lib/utils';
import {
  mapTenantApiError,
  useArchiveTenantMutation,
  useDeleteTenantMutation,
  useTenantQuery,
  useUnarchiveTenantMutation,
} from './api';
import {
  ID_PROOF_TYPE_LABELS,
  formatTelHref,
  formatWhatsAppHref,
  maskIdDisplay,
  type TenantOut,
} from './schemas';
import { TenantFormSheet } from './TenantFormSheet';

/**
 * Reserved extension slot props for Phase 7 (`M7-FE`) to inject the tenant's
 * KYC Documents checklist and upload/preview controls.
 */
export interface TenantDetailSlots {
  renderDocumentsSlot?: (tenant: TenantOut) => ReactNode;
}

export interface TenantDetailPageProps {
  slots?: TenantDetailSlots;
}

function getTenancyStatusTone(status: TenancyStatus): 'occupied' | 'due' | 'vacant' {
  if (status === 'active') return 'occupied';
  if (status === 'upcoming') return 'due';
  return 'vacant';
}

export function DefaultTenantDocumentsSlot({ tenant }: { tenant: TenantOut }) {
  return (
    <Card className="space-y-3" data-slot="tenant-documents">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
          <h2 className="font-headline text-title-md text-on-surface">Documents &amp; KYC</h2>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Badge tone={tenant.id_number ? 'success' : 'warning'}>
          {tenant.id_proof_type ? ID_PROOF_TYPE_LABELS[tenant.id_proof_type] : 'ID Proof'}{' '}
          {tenant.id_number ? 'recorded' : 'missing'}
        </Badge>
      </div>
      <p className="font-body text-label-sm text-on-surface-variant leading-relaxed">
        No KYC documents uploaded yet. Upload Aadhaar, PAN, signed agreement, or police verification
        from the Documents section.
      </p>
    </Card>
  );
}

export function TenantDetailPage({ slots }: TenantDetailPageProps = {}) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const { toast } = useToast();

  const [idRevealed, setIdRevealed] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [deleteBlockedMsg, setDeleteBlockedMsg] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);

  useEffect(() => {
    setIdRevealed(false);
  }, [id]);

  useEffect(() => {
    if (!archiveOpen) {
      setDeleteBlockedMsg(null);
      setSheetError(null);
    }
  }, [archiveOpen]);

  const tenantQuery = useTenantQuery(id);
  const tenanciesQuery = useTenantTenanciesHistoryQuery(id);

  const archiveMutation = useArchiveTenantMutation();
  const unarchiveMutation = useUnarchiveTenantMutation();
  const deleteMutation = useDeleteTenantMutation();

  const tenant = tenantQuery.data;
  const tenancies = tenanciesQuery.data ?? [];

  if (tenantQuery.isPending) {
    return (
      <>
        <PageHeader
          title="Tenant Profile"
          leading={
            <Link
              to="/tenants"
              aria-label="Back to tenants"
              className="flex h-10 w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1160px] px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
          <PageSkeleton />
        </div>
      </>
    );
  }

  if (tenantQuery.isError || !tenant) {
    return (
      <>
        <PageHeader
          title="Tenant Profile"
          leading={
            <Link
              to="/tenants"
              aria-label="Back to tenants"
              className="flex h-10 w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="mx-auto max-w-[1160px] px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
          <ErrorState
            title="Could not load tenant"
            message={
              isApiError(tenantQuery.error)
                ? tenantQuery.error.message
                : 'Tenant not found or unavailable.'
            }
            requestId={isApiError(tenantQuery.error) ? tenantQuery.error.requestId : undefined}
            onRetry={() => {
              void tenantQuery.refetch();
            }}
          />
        </div>
      </>
    );
  }

  const isArchived = Boolean(tenant.archived_at);
  const idLabel = tenant.id_proof_type
    ? `${ID_PROOF_TYPE_LABELS[tenant.id_proof_type]} Number`
    : 'ID Number';

  const handleArchive = async () => {
    setSheetError(null);
    try {
      await archiveMutation.mutateAsync(tenant.id);
      toast({ title: 'Tenant archived', description: tenant.full_name, tone: 'success' });
      setArchiveOpen(false);
    } catch (err) {
      setSheetError(mapTenantApiError(err).message);
    }
  };

  const handleUnarchive = async () => {
    setSheetError(null);
    try {
      await unarchiveMutation.mutateAsync(tenant.id);
      toast({ title: 'Tenant restored', description: tenant.full_name, tone: 'success' });
      setArchiveOpen(false);
    } catch (err) {
      setSheetError(mapTenantApiError(err).message);
    }
  };

  const handleDelete = async () => {
    setSheetError(null);
    setDeleteBlockedMsg(null);
    try {
      await deleteMutation.mutateAsync(tenant.id);
      toast({ title: 'Tenant deleted', description: tenant.full_name, tone: 'success' });
      void navigate('/tenants', { replace: true });
    } catch (err) {
      const mapped = mapTenantApiError(err);
      if (mapped.code === 'entity_in_use') {
        setDeleteBlockedMsg(mapped.message);
      } else {
        setSheetError(mapped.message);
      }
    }
  };

  return (
    <>
      <PageHeader
        title={isDesktop ? tenant.full_name : 'Tenant Profile'}
        subtitle={isDesktop ? 'Tenant profile & tenancy records' : tenant.full_name}
        leading={
          <Link
            to="/tenants"
            aria-label="Back to tenants"
            className="flex h-10 w-10 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={!isOnline}
              aria-label={isArchived ? 'Restore tenant' : 'Archive tenant'}
              onClick={() => setArchiveOpen(true)}
            >
              {isArchived ? (
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Archive className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!isOnline}
              leftIcon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setEditOpen(true)}
            >
              {isDesktop ? 'Edit tenant' : 'Edit'}
            </Button>
            <Button
              size="sm"
              className="hidden lg:inline-flex"
              disabled={!isOnline || isArchived}
              leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => navigate(`/tenancies/new?tenantId=${encodeURIComponent(tenant.id)}`)}
            >
              New tenancy
            </Button>
          </div>
        }
      />

      <div className="mx-auto max-w-[1160px] space-y-5 px-gutter-md py-gutter-md lg:px-page-margin lg:py-gutter-lg">
        {isArchived && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-low px-4 py-3 font-body text-body-md">
            <span className="text-on-surface-variant">
              This tenant profile is <strong className="text-on-surface">archived</strong> and
              hidden from active lists.
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={!isOnline}
              onClick={() => setArchiveOpen(true)}
            >
              Restore tenant
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-gutter-xl lg:grid-cols-12 items-start">
          {/* Left column: Tenant Folio + Identity & Emergency Contact */}
          <div className="lg:col-span-5 space-y-4 min-w-0">
            <Card className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={tenant.full_name} size="lg" />
                  <div className="min-w-0">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Tenant folio
                    </span>
                    <h2 className="font-headline text-title-lg text-on-surface truncate">
                      {tenant.full_name}
                    </h2>
                    <p className="mt-0.5 font-body text-label-sm text-on-surface-variant truncate">
                      {tenant.occupation || 'Offline tenant profile'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <a
                    href={formatTelHref(tenant.phone)}
                    aria-label={`Call ${tenant.full_name}`}
                    className="flex h-10 w-10 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-primary hover:bg-surface-container-low transition-colors duration-state-change ease-state-change"
                  >
                    <Phone className="h-4 w-4" aria-hidden="true" />
                  </a>
                  <a
                    href={formatWhatsAppHref(tenant.phone)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`WhatsApp ${tenant.full_name}`}
                    className="flex h-10 w-10 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-paid hover:bg-paid-container/40 transition-colors duration-state-change ease-state-change"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              </div>

              <dl className="divide-y divide-outline-variant border-y border-outline-variant font-body text-body-md">
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-on-surface-variant">Phone</dt>
                  <dd className="font-mono text-mono-sm font-medium text-on-surface tabular-nums">
                    {tenant.phone}
                  </dd>
                </div>
                {tenant.alt_phone && (
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-on-surface-variant">Alt. phone</dt>
                    <dd className="font-mono text-mono-sm font-medium text-on-surface tabular-nums">
                      {tenant.alt_phone}
                    </dd>
                  </div>
                )}
                {tenant.email && (
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-on-surface-variant">Email</dt>
                    <dd className="font-medium text-on-surface truncate">{tenant.email}</dd>
                  </div>
                )}
                {tenant.permanent_address && (
                  <div className="py-2.5">
                    <dt className="text-on-surface-variant">Permanent address</dt>
                    <dd className="mt-1 text-label-sm text-on-surface leading-relaxed">
                      {tenant.permanent_address}
                    </dd>
                  </div>
                )}
                {tenant.notes && (
                  <div className="py-2.5">
                    <dt className="text-on-surface-variant">Notes</dt>
                    <dd className="mt-1 text-label-sm text-on-surface-variant leading-relaxed">
                      {tenant.notes}
                    </dd>
                  </div>
                )}
              </dl>
            </Card>

            <Card className="space-y-3">
              <h2 className="font-headline text-title-md text-on-surface">
                Identity &amp; Emergency Contact
              </h2>
              <dl className="divide-y divide-outline-variant border-t border-outline-variant font-body text-body-md">
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="text-on-surface-variant">{idLabel}</dt>
                  <dd className="flex items-center gap-2">
                    <span className="font-mono text-mono-sm font-semibold text-on-surface tabular-nums">
                      {tenant.id_number
                        ? idRevealed
                          ? tenant.id_number
                          : maskIdDisplay(tenant.id_number)
                        : 'Not recorded'}
                    </span>
                    {tenant.id_number && (
                      <button
                        type="button"
                        aria-pressed={idRevealed}
                        aria-label={idRevealed ? 'Hide ID number' : 'Reveal ID number'}
                        onClick={() => setIdRevealed((prev) => !prev)}
                        className="inline-flex min-h-[44px] lg:min-h-[36px] items-center gap-1 rounded px-2 font-label text-label-sm font-semibold text-primary hover:bg-surface-container-low transition-colors duration-state-change"
                      >
                        {idRevealed ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                            Hide
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Reveal
                          </>
                        )}
                      </button>
                    )}
                  </dd>
                </div>

                <div className="flex items-start justify-between gap-4 py-2.5">
                  <dt className="text-on-surface-variant shrink-0">Emergency</dt>
                  <dd className="text-right">
                    {tenant.emergency_contact ? (
                      <div>
                        <p className="font-title font-medium text-on-surface">
                          {tenant.emergency_contact.name} ({tenant.emergency_contact.relation})
                        </p>
                        <a
                          href={formatTelHref(tenant.emergency_contact.phone)}
                          className="mt-0.5 inline-block font-mono text-mono-sm font-medium text-primary hover:underline tabular-nums"
                        >
                          {tenant.emergency_contact.phone}
                        </a>
                      </div>
                    ) : (
                      <span className="text-label-sm text-outline">Not recorded</span>
                    )}
                  </dd>
                </div>
              </dl>
            </Card>
          </div>

          {/* Right column: Tenancies + Documents slot */}
          <div className="lg:col-span-7 space-y-4 min-w-0">
            <Card className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-headline text-title-md text-on-surface">
                  Tenancies ({tenancies.length})
                </h2>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!isOnline || isArchived}
                  leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() =>
                    navigate(`/tenancies/new?tenantId=${encodeURIComponent(tenant.id)}`)
                  }
                >
                  Assign to flat
                </Button>
              </div>

              {tenanciesQuery.isPending ? (
                <PageSkeleton />
              ) : tenanciesQuery.isError ? (
                <ErrorState
                  title="Could not load tenancies"
                  message={
                    isApiError(tenanciesQuery.error)
                      ? tenanciesQuery.error.message
                      : 'Unable to fetch tenancies for this tenant.'
                  }
                  onRetry={() => {
                    void tenanciesQuery.refetch();
                  }}
                />
              ) : tenancies.length === 0 ? (
                <EmptyState
                  title="No tenancies yet"
                  description="Assign this tenant to any vacant flat to begin tracking rent, bills, and deposits."
                  action={
                    !isArchived ? (
                      <Button
                        size="sm"
                        disabled={!isOnline}
                        leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                        onClick={() =>
                          navigate(`/tenancies/new?tenantId=${encodeURIComponent(tenant.id)}`)
                        }
                      >
                        Create tenancy
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="divide-y divide-outline-variant border-y border-outline-variant">
                  {tenancies.map((tenancy) => (
                    <button
                      key={tenancy.id}
                      type="button"
                      onClick={() => navigate(`/tenancies/${tenancy.id}`)}
                      className="flex w-full items-center justify-between gap-3 py-3 px-2 text-left transition-colors duration-state-change ease-state-change hover:bg-surface-container-low"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-title text-body-md font-semibold text-on-surface truncate">
                            {[getTenancyPropertyName(tenancy), getTenancyUnitName(tenancy)]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <StatusChip
                            status={getTenancyStatusTone(tenancy.status)}
                            label={TENANCY_STATUS_LABELS[tenancy.status]}
                          />
                        </div>
                        <p className="mt-1 font-body text-label-sm text-on-surface-variant">
                          {formatDate(tenancy.start_date)} –{' '}
                          {tenancy.end_date ? formatDate(tenancy.end_date) : 'Present'} ·{' '}
                          <MoneyText
                            paise={tenancy.current_rent_paise}
                            size="sm"
                            className="text-xs font-semibold text-on-surface"
                          />
                          /mo
                        </p>
                      </div>
                      <ChevronRight
                        className="h-4 w-4 text-outline shrink-0"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              )}
            </Card>

            {slots?.renderDocumentsSlot ? (
              slots.renderDocumentsSlot(tenant)
            ) : (
              <DefaultTenantDocumentsSlot tenant={tenant} />
            )}
          </div>
        </div>
      </div>

      <TenantFormSheet open={editOpen} onOpenChange={setEditOpen} tenant={tenant} />

      <ResponsiveSheet
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={
          isArchived
            ? `Restore ${tenant.full_name}?`
            : deleteBlockedMsg
              ? `Cannot permanently delete ${tenant.full_name}`
              : `Archive or delete ${tenant.full_name}?`
        }
        description={
          isArchived
            ? 'Brings this tenant profile back into active lists.'
            : 'Preserves tenancy and payment history.'
        }
        footer={
          isArchived ? (
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setArchiveOpen(false)}>
                Cancel
              </Button>
              <Button
                loading={unarchiveMutation.isPending}
                leftIcon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
                onClick={() => void handleUnarchive()}
              >
                Restore tenant
              </Button>
            </div>
          ) : (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              {!deleteBlockedMsg && (
                <Button
                  variant="destructive"
                  size="sm"
                  loading={deleteMutation.isPending}
                  disabled={archiveMutation.isPending}
                  leftIcon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => void handleDelete()}
                >
                  Delete permanently
                </Button>
              )}
              <div className="flex flex-1 justify-end gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setArchiveOpen(false)}
                  disabled={archiveMutation.isPending || deleteMutation.isPending}
                >
                  Cancel
                </Button>
                <Button
                  loading={archiveMutation.isPending}
                  disabled={deleteMutation.isPending}
                  leftIcon={<Archive className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => void handleArchive()}
                >
                  {deleteBlockedMsg ? 'Archive tenant instead' : 'Archive tenant'}
                </Button>
              </div>
            </div>
          )
        }
      >
        <div className="space-y-3 font-body text-body-md text-on-surface-variant leading-relaxed">
          {sheetError && (
            <div
              role="alert"
              className="rounded border border-error/30 bg-error-container px-3 py-2 font-body text-label-sm font-medium text-on-error-container"
            >
              {sheetError}
            </div>
          )}

          {deleteBlockedMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded border-l-4 border-l-due border border-outline-variant bg-surface-container-low p-3 text-label-sm text-on-surface"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 text-due shrink-0" aria-hidden="true" />
              <p className="leading-relaxed">{deleteBlockedMsg}</p>
            </div>
          )}

          {isArchived ? (
            <p>
              Restoring <strong className="text-on-surface">{tenant.full_name}</strong> makes them
              selectable when assigning new tenancies.
            </p>
          ) : (
            !deleteBlockedMsg && (
              <>
                <p>
                  <strong className="text-on-surface">Archive</strong> hides{' '}
                  <strong className="text-on-surface">{tenant.full_name}</strong> from active lists
                  while retaining past tenancy and rent history.
                </p>
                <p className="text-label-sm">
                  Permanent deletion is only allowed if this tenant has never been linked to any
                  tenancy.
                </p>
              </>
            )
          )}
        </div>
      </ResponsiveSheet>
    </>
  );
}
