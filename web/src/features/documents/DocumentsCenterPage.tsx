import { useMemo, useState } from 'react';
import { FileText, Image as ImageIcon, Plus, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { PageSkeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { formatFileSize } from '@/components/Uploader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SearchInput } from '@/components/ui/SearchInput';
import { Select } from '@/components/ui/Select';
import { isApiError } from '@/lib/apiClient';
import { formatDate } from '@/lib/format';
import { cn, useIsDesktop } from '@/lib/utils';
import { mapDocumentApiError, useInfiniteDocumentsQuery } from './api';
import { DocumentViewerSheet } from './DocumentViewerSheet';
import {
  DOC_CATEGORIES,
  DOC_CATEGORY_LABELS,
  DOC_REF_KINDS,
  DOC_REF_KIND_LABELS,
  getCategoryBadgeTone,
  getFileTypeLabel,
  isImageContentType,
  type DocCategory,
  type DocRefKind,
  type DocumentOut,
} from './schemas';
import { UploadDocumentSheet } from './UploadDocumentSheet';

function isValidRefKind(raw: string | null): raw is DocRefKind {
  return raw !== null && (DOC_REF_KINDS as readonly string[]).includes(raw);
}

function isValidCategory(raw: string | null): raw is DocCategory {
  return raw !== null && (DOC_CATEGORIES as readonly string[]).includes(raw);
}

export function DocumentsCenterPage() {
  const isDesktop = useIsDesktop();
  const isOnline = useOnlineStatus();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlRefKind = searchParams.get('ref_kind');
  const urlRefId = searchParams.get('ref_id') || undefined;
  const urlCategory = searchParams.get('category');

  const [refKindFilter, setRefKindFilter] = useState<DocRefKind | 'all'>(() =>
    isValidRefKind(urlRefKind) ? urlRefKind : 'all'
  );
  const [refIdFilter, setRefIdFilter] = useState<string | undefined>(urlRefId);
  const [categoryFilter, setCategoryFilter] = useState<DocCategory | 'all'>(() =>
    isValidCategory(urlCategory) ? urlCategory : 'all'
  );
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewerDoc, setViewerDoc] = useState<DocumentOut | null>(null);

  const docsQuery = useInfiniteDocumentsQuery({
    refKind: refKindFilter,
    refId: refIdFilter,
    category: categoryFilter,
    includeArchived: showArchived,
    limit: 20,
  });

  const allDocs = useMemo(
    () => docsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [docsQuery.data]
  );

  const visibleDocs = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return allDocs;
    return allDocs.filter((doc) => {
      const catLabel = DOC_CATEGORY_LABELS[doc.category].toLowerCase();
      return (
        doc.file_name.toLowerCase().includes(q) ||
        catLabel.includes(q) ||
        (doc.note ? doc.note.toLowerCase().includes(q) : false)
      );
    });
  }, [allDocs, debouncedSearch]);

  const categoryOptions = useMemo(
    () => [
      { value: 'all', label: 'All categories' },
      ...DOC_CATEGORIES.map((c) => ({
        value: c,
        label: DOC_CATEGORY_LABELS[c],
      })),
    ],
    []
  );

  const handleSelectRefKind = (next: DocRefKind | 'all') => {
    setRefKindFilter(next);
    if (refIdFilter) {
      setRefIdFilter(undefined);
    }
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete('ref_id');
        if (next === 'all') {
          p.delete('ref_kind');
        } else {
          p.set('ref_kind', next);
        }
        return p;
      },
      { replace: true }
    );
  };

  const clearAllFilters = () => {
    setRefKindFilter('all');
    setRefIdFilter(undefined);
    setCategoryFilter('all');
    setShowArchived(false);
    setSearch('');
    setDebouncedSearch('');
    setSearchParams({}, { replace: true });
  };

  const hasActiveFilters =
    refKindFilter !== 'all' ||
    Boolean(refIdFilter) ||
    categoryFilter !== 'all' ||
    showArchived ||
    debouncedSearch.trim().length > 0;

  return (
    <>
      <PageHeader
        title={isDesktop ? 'Documents Vault' : 'Documents'}
        subtitle={
          isDesktop ? 'Private S3/R2 storage · 5-min signed URLs' : 'Private encrypted vault'
        }
        actions={
          <Button
            type="button"
            size="sm"
            disabled={!isOnline}
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => setUploadOpen(true)}
          >
            {isDesktop ? 'Upload document' : 'Upload'}
          </Button>
        }
      />

      <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-4 pb-24 lg:px-7 lg:py-6 lg:pb-8">
        {/* Search, Category & Archived Filter Row */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput
            value={search}
            onChange={setSearch}
            onDebouncedChange={setDebouncedSearch}
            placeholder="Search documents by file name or note..."
            aria-label="Search documents"
            containerClassName="flex-1"
          />

          <div className="flex items-center gap-2">
            <div className="w-48">
              <label htmlFor="documents-category-filter" className="sr-only">
                Filter by category
              </label>
              <Select
                id="documents-category-filter"
                value={categoryFilter}
                onChange={(val) => setCategoryFilter(val as DocCategory | 'all')}
                options={categoryOptions}
              />
            </div>

            <Button
              type="button"
              size="sm"
              variant={showArchived ? 'primary' : 'secondary'}
              aria-pressed={showArchived}
              onClick={() => setShowArchived((v) => !v)}
            >
              {showArchived ? 'Showing archived' : 'Archived'}
            </Button>
          </div>
        </div>

        {/* Ref Kind Filter Chips */}
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter by record type"
        >
          <button
            type="button"
            aria-pressed={refKindFilter === 'all'}
            onClick={() => handleSelectRefKind('all')}
            className={cn(
              'min-h-[44px] lg:min-h-[36px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
              refKindFilter === 'all'
                ? 'border-primary bg-primary-soft text-primary-soft-text'
                : 'border-border bg-surface text-text-muted hover:text-text'
            )}
          >
            All
          </button>
          {DOC_REF_KINDS.map((kind) => {
            const active = refKindFilter === kind;
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectRefKind(kind)}
                className={cn(
                  'min-h-[44px] lg:min-h-[36px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                  active
                    ? 'border-primary bg-primary-soft text-primary-soft-text'
                    : 'border-border bg-surface text-text-muted hover:text-text'
                )}
              >
                {DOC_REF_KIND_LABELS[kind]}
              </button>
            );
          })}

          {refIdFilter && (
            <button
              type="button"
              onClick={() => handleSelectRefKind(refKindFilter)}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-primary/40 bg-primary-soft px-2.5 text-xs font-semibold text-primary-soft-text"
            >
              <span>Scoped to record</span>
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Content */}
        {docsQuery.isPending ? (
          <PageSkeleton />
        ) : docsQuery.isError ? (
          <ErrorState
            title="Could not load documents"
            message={mapDocumentApiError(docsQuery.error).message}
            requestId={isApiError(docsQuery.error) ? docsQuery.error.requestId : undefined}
            onRetry={() => {
              void docsQuery.refetch();
            }}
          />
        ) : visibleDocs.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-7 w-7" aria-hidden="true" />}
            title={hasActiveFilters ? 'No matching documents' : 'No documents uploaded yet'}
            description={
              hasActiveFilters
                ? 'Try clearing your filters or search query to see all documents.'
                : 'Upload tenant KYC IDs, rental agreements, utility bill copies, and payment receipts.'
            }
            action={
              hasActiveFilters ? (
                <Button type="button" variant="secondary" onClick={clearAllFilters}>
                  Clear filters
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={!isOnline}
                  leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setUploadOpen(true)}
                >
                  Upload document
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {visibleDocs.map((doc) => {
                const isImg = isImageContentType(doc.content_type);
                const isArchived = Boolean(doc.archived_at);
                return (
                  <Card
                    key={doc.id}
                    padding="none"
                    className={cn(
                      'overflow-hidden transition-colors hover:border-primary/40',
                      isArchived && 'opacity-75'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setViewerDoc(doc)}
                      className="flex w-full items-center justify-between gap-3 p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
                          {isImg ? (
                            <ImageIcon className="h-5 w-5" aria-hidden="true" />
                          ) : (
                            <FileText className="h-5 w-5" aria-hidden="true" />
                          )}
                        </span>

                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-text truncate">
                            {doc.file_name}
                          </p>
                          <p className="mt-0.5 text-xs text-text-muted truncate">
                            {DOC_CATEGORY_LABELS[doc.category]} ·{' '}
                            {DOC_REF_KIND_LABELS[doc.ref.kind]} ·{' '}
                            {getFileTypeLabel(doc.content_type)} · {formatFileSize(doc.size_bytes)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-text-subtle truncate">
                            {doc.note ? `${doc.note} · ` : ''}
                            {formatDate(doc.created_at, { style: 'short' })}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {isArchived ? (
                          <StatusChip status="vacant" label="Archived" />
                        ) : (
                          <Badge tone={getCategoryBadgeTone(doc.category)}>
                            {DOC_REF_KIND_LABELS[doc.ref.kind]}
                          </Badge>
                        )}
                      </div>
                    </button>
                  </Card>
                );
              })}
            </div>

            {docsQuery.hasNextPage && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  loading={docsQuery.isFetchingNextPage}
                  onClick={() => {
                    void docsQuery.fetchNextPage();
                  }}
                >
                  Load more documents
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Mobile FAB */}
      <button
        type="button"
        aria-label="Upload document"
        disabled={!isOnline}
        onClick={() => setUploadOpen(true)}
        className={cn(
          'fixed right-4 bottom-[calc(76px+env(safe-area-inset-bottom))] z-sticky flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-white shadow-lg transition-transform active:scale-95 lg:hidden',
          !isOnline && 'opacity-50 cursor-not-allowed'
        )}
      >
        <Plus className="h-6 w-6" aria-hidden="true" />
      </button>

      <UploadDocumentSheet
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        refKind={refIdFilter && refKindFilter !== 'all' ? refKindFilter : undefined}
        refId={refIdFilter}
        defaultCategory={categoryFilter !== 'all' ? categoryFilter : undefined}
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
