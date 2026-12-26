import { useState } from 'react';
import { CheckCircle2, Eye, ShieldAlert, Upload } from 'lucide-react';
import { ErrorState } from '@/components/ErrorState';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { Skeleton } from '@/components/Skeletons';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { mapDocumentApiError, useTenantDocumentChecklistQuery } from './api';
import { DocumentViewerSheet } from './DocumentViewerSheet';
import {
  DOC_CATEGORY_LABELS,
  KYC_CATEGORY_HINTS,
  getFileTypeLabel,
  type DocCategory,
  type DocumentOut,
} from './schemas';
import { UploadDocumentSheet } from './UploadDocumentSheet';

export interface KycChecklistCardProps {
  tenantId: string;
  tenantName?: string;
}

export function KycChecklistCard({ tenantId, tenantName }: KycChecklistCardProps) {
  const isOnline = useOnlineStatus();
  const checklistQuery = useTenantDocumentChecklistQuery(tenantId);

  const [uploadCategory, setUploadCategory] = useState<DocCategory | null>(null);
  const [viewerDoc, setViewerDoc] = useState<DocumentOut | null>(null);

  if (checklistQuery.isPending) {
    return (
      <Card className="space-y-3" data-testid="kyc-checklist-loading">
        <Skeleton className="h-5 w-44" />
        <Skeleton className="h-2 w-full rounded-full" />
        <Skeleton className="h-14 w-full rounded-lg" />
        <Skeleton className="h-14 w-full rounded-lg" />
      </Card>
    );
  }

  if (checklistQuery.isError || !checklistQuery.data) {
    return (
      <ErrorState
        title="Could not load KYC checklist"
        message={mapDocumentApiError(checklistQuery.error).message}
        onRetry={() => {
          void checklistQuery.refetch();
        }}
      />
    );
  }

  const checklist = checklistQuery.data;
  const totalCount = checklist.recommended.length;
  const presentCount = checklist.recommended.filter((item) => item.present).length;
  const pct = totalCount > 0 ? Math.round((presentCount / totalCount) * 100) : 0;

  return (
    <>
      <Card className="space-y-3.5" data-slot="tenant-kyc-checklist">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-text">
              KYC Completeness{tenantName ? ` · ${tenantName}` : ''}
            </h2>
            <p className="mt-0.5 text-xs text-text-muted">
              {presentCount} of {totalCount} recommended documents uploaded
            </p>
          </div>
          <span
            className={cn(
              'text-base font-bold tabular-nums shrink-0',
              checklist.complete ? 'text-status-paid-fg' : 'text-primary'
            )}
          >
            {pct}%
          </span>
        </div>

        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="KYC document completeness"
        >
          <div
            className={cn(
              'h-full rounded-full transition-[width] duration-200',
              checklist.complete ? 'bg-success' : 'bg-primary'
            )}
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {checklist.recommended.map((item) => {
            const latestDoc = item.documents[0];
            const label = DOC_CATEGORY_LABELS[item.category];
            return (
              <div
                key={item.category}
                className={cn(
                  'flex items-center justify-between gap-3 px-3.5 py-3',
                  !item.present && 'bg-status-due-bg/25'
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-text">{label}</span>
                    {item.present ? (
                      <Badge tone="success">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Present
                      </Badge>
                    ) : (
                      <Badge tone="warning">
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        Missing
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-text-muted truncate">
                    {latestDoc
                      ? `Uploaded ${formatDate(latestDoc.created_at, { style: 'short' })} · ${getFileTypeLabel(latestDoc.content_type)}`
                      : (KYC_CATEGORY_HINTS[item.category] ?? 'Recommended document')}
                  </p>
                </div>

                {latestDoc ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    leftIcon={<Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => setViewerDoc(latestDoc)}
                  >
                    View
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!isOnline}
                    leftIcon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => setUploadCategory(item.category)}
                  >
                    Upload
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <UploadDocumentSheet
        open={Boolean(uploadCategory)}
        onOpenChange={(open) => {
          if (!open) setUploadCategory(null);
        }}
        refKind="tenant"
        refId={tenantId}
        refLabel={tenantName}
        defaultCategory={uploadCategory ?? 'aadhaar'}
      />

      <DocumentViewerSheet
        open={Boolean(viewerDoc)}
        onOpenChange={(open) => {
          if (!open) setViewerDoc(null);
        }}
        document={viewerDoc}
      />
    </>
  );
}
