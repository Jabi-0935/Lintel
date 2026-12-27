import { useMemo, useState } from 'react';
import { ExternalLink, FileText, Image as ImageIcon, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { Skeleton } from '@/components/Skeletons';
import { formatFileSize } from '@/components/Uploader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { mapDocumentApiError, useDocumentsListQuery } from './api';
import { DocumentViewerSheet } from './DocumentViewerSheet';
import {
  DEFAULT_CATEGORY_BY_REF_KIND,
  DOC_CATEGORY_LABELS,
  getCategoryBadgeTone,
  getFileTypeLabel,
  isImageContentType,
  type DocCategory,
  type DocRefKind,
  type DocumentOut,
} from './schemas';
import { UploadDocumentSheet } from './UploadDocumentSheet';

export interface DocumentsSectionProps {
  refKind: DocRefKind;
  refId: string;
  refLabel?: string;
  title?: string;
  defaultCategory?: DocCategory;
  showCategoryFilter?: boolean;
  showVaultLink?: boolean;
  className?: string;
}

export function DocumentsSection({
  refKind,
  refId,
  refLabel,
  title = 'Documents',
  defaultCategory,
  showCategoryFilter = true,
  showVaultLink = true,
  className,
}: DocumentsSectionProps) {
  const isOnline = useOnlineStatus();
  const [categoryFilter, setCategoryFilter] = useState<DocCategory | 'all'>('all');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewerDoc, setViewerDoc] = useState<DocumentOut | null>(null);

  const docsQuery = useDocumentsListQuery({
    refKind,
    refId,
    limit: 50,
  });

  const allDocs = useMemo(() => docsQuery.data?.items ?? [], [docsQuery.data]);

  const availableCategories = useMemo(() => {
    const set = new Set<DocCategory>();
    for (const d of allDocs) set.add(d.category);
    return Array.from(set);
  }, [allDocs]);

  const visibleDocs = useMemo(() => {
    if (categoryFilter === 'all') return allDocs;
    return allDocs.filter((d) => d.category === categoryFilter);
  }, [allDocs, categoryFilter]);

  const effectiveDefaultCategory = defaultCategory ?? DEFAULT_CATEGORY_BY_REF_KIND[refKind];
  const vaultUrl = `/documents?ref_kind=${encodeURIComponent(refKind)}&ref_id=${encodeURIComponent(refId)}`;

  return (
    <>
      <Card className={cn('space-y-gutter-md', className)} data-slot={`${refKind}-documents`}>
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <FileText className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="font-headline text-title-md text-on-surface truncate">
              {title}{' '}
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                ({allDocs.length})
              </span>
            </h2>
          </div>

          <div className="flex items-center gap-gutter-sm">
            {showVaultLink && (
              <Link
                to={vaultUrl}
                className="inline-flex min-h-[34px] items-center gap-1 rounded px-2 font-label text-label-sm font-semibold text-primary hover:bg-surface-container-low transition-colors duration-state-change"
              >
                Vault
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </Link>
            )}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!isOnline}
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setUploadOpen(true)}
            >
              Upload
            </Button>
          </div>
        </div>

        {showCategoryFilter && availableCategories.length > 1 && (
          <div
            className="flex flex-wrap items-center gap-gutter-xs"
            role="group"
            aria-label="Filter documents by category"
          >
            <button
              type="button"
              aria-pressed={categoryFilter === 'all'}
              onClick={() => setCategoryFilter('all')}
              className={cn(
                'min-h-[32px] rounded border px-2.5 font-label text-label-sm transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                categoryFilter === 'all'
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
              )}
            >
              All
            </button>
            {availableCategories.map((cat) => {
              const active = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategoryFilter(cat)}
                  className={cn(
                    'min-h-[32px] rounded border px-2.5 font-label text-label-sm transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                    active
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
                  )}
                >
                  {DOC_CATEGORY_LABELS[cat]}
                </button>
              );
            })}
          </div>
        )}

        {docsQuery.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full rounded" />
            <Skeleton className="h-16 w-full rounded" />
          </div>
        ) : docsQuery.isError ? (
          <ErrorState
            title="Could not load documents"
            message={mapDocumentApiError(docsQuery.error).message}
            onRetry={() => {
              void docsQuery.refetch();
            }}
          />
        ) : visibleDocs.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-6 w-6" aria-hidden="true" />}
            title="No documents attached"
            description="Upload JPG, PNG, or PDF files up to 5 MB. Files are stored privately."
            action={
              <Button
                type="button"
                size="sm"
                disabled={!isOnline}
                leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setUploadOpen(true)}
              >
                Upload document
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-outline-variant border-y border-outline-variant">
            {visibleDocs.map((doc) => {
              const isImg = isImageContentType(doc.content_type);
              return (
                <li key={doc.id}>
                  <button
                    type="button"
                    onClick={() => setViewerDoc(doc)}
                    className="flex w-full items-center justify-between gap-gutter-md py-3 px-2 text-left transition-colors duration-state-change ease-state-change hover:bg-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container-low text-primary">
                        {isImg ? (
                          <ImageIcon className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <FileText className="h-4 w-4" aria-hidden="true" />
                        )}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="font-title text-body-md font-semibold text-on-surface truncate">
                          {doc.file_name}
                        </p>
                        <p className="mt-0.5 font-mono text-mono-sm tabular-nums text-on-surface-variant truncate">
                          {getFileTypeLabel(doc.content_type)} · {formatFileSize(doc.size_bytes)} ·{' '}
                          {formatDate(doc.created_at, { style: 'short' })}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0">
                      <Badge tone={getCategoryBadgeTone(doc.category)}>
                        {DOC_CATEGORY_LABELS[doc.category]}
                      </Badge>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <UploadDocumentSheet
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        refKind={refKind}
        refId={refId}
        refLabel={refLabel}
        defaultCategory={effectiveDefaultCategory}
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
