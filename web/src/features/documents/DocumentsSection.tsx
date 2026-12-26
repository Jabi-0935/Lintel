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
      <Card className={cn('space-y-3.5', className)} data-slot={`${refKind}-documents`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-text truncate">
              {title} ({allDocs.length})
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {showVaultLink && (
              <Link
                to={vaultUrl}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-2 text-xs font-semibold text-primary hover:bg-primary-soft transition-colors"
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
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter documents by category"
          >
            <button
              type="button"
              aria-pressed={categoryFilter === 'all'}
              onClick={() => setCategoryFilter('all')}
              className={cn(
                'min-h-[32px] rounded-full border px-2.5 text-xs font-semibold transition-colors',
                categoryFilter === 'all'
                  ? 'border-primary bg-primary-soft text-primary-soft-text'
                  : 'border-border bg-surface text-text-muted hover:text-text'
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
                    'min-h-[32px] rounded-full border px-2.5 text-xs font-semibold transition-colors',
                    active
                      ? 'border-primary bg-primary-soft text-primary-soft-text'
                      : 'border-border bg-surface text-text-muted hover:text-text'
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
            <Skeleton className="h-16 w-full rounded-lg" />
            <Skeleton className="h-16 w-full rounded-lg" />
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
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {visibleDocs.map((doc) => {
              const isImg = isImageContentType(doc.content_type);
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setViewerDoc(doc)}
                  className="flex items-start gap-3 rounded-lg border border-border bg-surface-subtle/60 p-3 text-left transition-colors hover:border-primary/40 hover:bg-surface-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                    {isImg ? (
                      <ImageIcon className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <FileText className="h-5 w-5" aria-hidden="true" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-semibold text-text truncate">{doc.file_name}</p>
                    <p className="text-xs text-text-muted truncate">
                      {getFileTypeLabel(doc.content_type)} · {formatFileSize(doc.size_bytes)} ·{' '}
                      {formatDate(doc.created_at, { style: 'short' })}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <Badge tone={getCategoryBadgeTone(doc.category)}>
                        {DOC_CATEGORY_LABELS[doc.category]}
                      </Badge>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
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
