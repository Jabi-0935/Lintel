import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ErrorState } from '@/components/ErrorState';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { Skeleton } from '@/components/Skeletons';
import { StatusChip } from '@/components/StatusChip';
import { useToast } from '@/components/Toast';
import { formatFileSize } from '@/components/Uploader';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { formatDate } from '@/lib/format';
import { cn, usePrefersReducedMotion } from '@/lib/utils';
import {
  mapDocumentApiError,
  useArchiveDocumentMutation,
  useDocumentDownloadUrlQuery,
} from './api';
import {
  DOC_CATEGORY_LABELS,
  DOC_REF_KIND_LABELS,
  getCategoryBadgeTone,
  getFileTypeLabel,
  isImageContentType,
  isPdfContentType,
  type DocumentOut,
} from './schemas';

export interface DocumentViewerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: DocumentOut | null | undefined;
  onArchived?: (document: DocumentOut) => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;
const MAX_AUTO_REFRESH_ATTEMPTS = 2;

export function DocumentViewerSheet({
  open,
  onOpenChange,
  document: doc,
  onArchived,
}: DocumentViewerSheetProps) {
  const isOnline = useOnlineStatus();
  const reducedMotion = usePrefersReducedMotion();
  const { toast } = useToast();

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);

  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [refreshCount, setRefreshCount] = useState(0);
  const refreshCountRef = useRef(0);

  const [confirmArchive, setConfirmArchive] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const downloadUrlQuery = useDocumentDownloadUrlQuery(doc?.id, open && Boolean(doc));
  const archiveMutation = useArchiveDocumentMutation();

  const signedUrl = downloadUrlQuery.data?.download_url;
  const effectiveFileName = downloadUrlQuery.data?.file_name ?? doc?.file_name ?? '';
  const effectiveContentType = downloadUrlQuery.data?.content_type ?? doc?.content_type ?? '';

  useEffect(() => {
    if (!open) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setConfirmArchive(false);
      setArchiveError(null);
      setPreviewError(null);
      setRefreshCount(0);
      refreshCountRef.current = 0;
      setPreviewSrc(null);
    }
  }, [open, doc?.id]);

  // Fetch preview blob so 403 signed-URL expiry is caught reliably and auto-refetched
  useEffect(() => {
    if (!open || !signedUrl || !doc) return;

    let active = true;
    let objectUrlToRevoke: string | null = null;
    const controller = new AbortController();

    const loadPreview = async () => {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const res = await fetch(signedUrl, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });

        if (res.status === 403) {
          if (refreshCountRef.current < MAX_AUTO_REFRESH_ATTEMPTS) {
            refreshCountRef.current += 1;
            if (active) setRefreshCount(refreshCountRef.current);
            await downloadUrlQuery.refetch();
            return;
          }
          throw new Error('Signed download link expired. Please refresh to generate a new link.');
        }

        if (!res.ok) {
          throw new Error(`Could not load document preview (${res.status}).`);
        }

        const blob = await res.blob();
        if (!active) return;
        objectUrlToRevoke = URL.createObjectURL(blob);
        setPreviewSrc(objectUrlToRevoke);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        // If cross-origin fetch without CORS fails in a live browser, fall back to direct signed URL
        if (err instanceof TypeError) {
          setPreviewSrc(signedUrl);
        } else {
          setPreviewError(err instanceof Error ? err.message : 'Unable to load document preview.');
        }
      } finally {
        if (active) {
          setPreviewLoading(false);
        }
      }
    };

    void loadPreview();

    return () => {
      active = false;
      controller.abort();
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, signedUrl, doc?.id]);

  const handleImageFallbackError = () => {
    if (refreshCountRef.current < MAX_AUTO_REFRESH_ATTEMPTS) {
      refreshCountRef.current += 1;
      setRefreshCount(refreshCountRef.current);
      void downloadUrlQuery.refetch();
    } else {
      setPreviewError('Preview could not be displayed. Try downloading or opening in a new tab.');
    }
  };

  const handleZoomIn = () => setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))));
  const handleZoomOut = () =>
    setZoom((z) => {
      const next = Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2)));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  const handleZoomReset = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleConfirmArchive = async () => {
    if (!doc) return;
    setArchiveError(null);
    try {
      const archived = await archiveMutation.mutateAsync(doc.id);
      toast({
        title: 'Document archived',
        description: `${effectiveFileName} moved to archive.`,
        tone: 'success',
      });
      setConfirmArchive(false);
      onArchived?.(archived);
      onOpenChange(false);
    } catch (err) {
      setArchiveError(mapDocumentApiError(err).message);
    }
  };

  const handleManualRefreshUrl = () => {
    refreshCountRef.current = 0;
    setRefreshCount(0);
    setPreviewError(null);
    void downloadUrlQuery.refetch();
  };

  const isImage = doc ? isImageContentType(effectiveContentType) : false;
  const isPdf = doc ? isPdfContentType(effectiveContentType) : false;
  const isArchived = Boolean(doc?.archived_at);
  const subtitle = doc
    ? `${DOC_REF_KIND_LABELS[doc.ref.kind]} · ${DOC_CATEGORY_LABELS[doc.category]} · ${getFileTypeLabel(effectiveContentType)} · ${formatFileSize(doc.size_bytes)}`
    : undefined;

  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={effectiveFileName || 'Document Viewer'}
      description={subtitle}
      className="lg:max-w-[760px]"
      footer={
        doc && (
          <div className="space-y-2.5">
            {confirmArchive ? (
              <div className="flex flex-col gap-2 rounded border border-overdue/30 bg-overdue-container px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <p className="font-body text-label-sm font-medium text-overdue-on-container">
                  Archive {effectiveFileName}? Archived documents are hidden from active lists and
                  purged after 30 days.
                </p>
                <div className="flex shrink-0 justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirmArchive(false)}
                  >
                    Keep
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    loading={archiveMutation.isPending}
                    disabled={!isOnline}
                    onClick={() => void handleConfirmArchive()}
                  >
                    Confirm archive
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {signedUrl && (
                    <>
                      <a
                        href={signedUrl}
                        download={effectiveFileName}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 font-label text-label-sm font-semibold text-on-surface hover:bg-surface-container-low transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Download
                      </a>
                      <a
                        href={signedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 font-label text-label-sm font-semibold text-on-surface hover:bg-surface-container-low transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Open in new tab
                      </a>
                    </>
                  )}
                </div>

                {!isArchived && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={!isOnline}
                    leftIcon={<Archive className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => {
                      setArchiveError(null);
                      setConfirmArchive(true);
                    }}
                  >
                    Archive
                  </Button>
                )}
              </div>
            )}

            {archiveError && (
              <div
                role="alert"
                className="rounded border border-overdue/30 bg-overdue-container px-3 py-2 font-body text-label-sm font-medium text-overdue-on-container"
              >
                {archiveError}
              </div>
            )}
          </div>
        )
      }
    >
      {!doc ? null : (
        <div className="space-y-3">
          {/* Meta strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-outline-variant bg-surface-container-low px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={getCategoryBadgeTone(doc.category)}>
                {DOC_CATEGORY_LABELS[doc.category]}
              </Badge>
              <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                Uploaded {formatDate(doc.created_at)}
              </span>
              {refreshCount > 0 && (
                <span className="font-label text-label-sm font-medium text-primary">
                  Signed URL refreshed
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {isArchived ? (
                <StatusChip status="vacant" label="Archived" />
              ) : (
                <StatusChip status="occupied" label="Signed URL (5 min)" />
              )}
              <button
                type="button"
                aria-label="Refresh signed URL"
                onClick={handleManualRefreshUrl}
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {doc.note && (
            <p className="rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 font-body text-label-sm text-on-surface-variant">
              Note: <span className="text-on-surface">{doc.note}</span>
            </p>
          )}

          {/* Preview Canvas */}
          {downloadUrlQuery.isPending || previewLoading ? (
            <div className="space-y-2 py-2" data-testid="viewer-loading">
              <Skeleton className="h-[340px] w-full rounded" />
            </div>
          ) : downloadUrlQuery.isError || previewError ? (
            <ErrorState
              title="Could not load document preview"
              message={
                previewError ||
                mapDocumentApiError(downloadUrlQuery.error).message ||
                'Signed URL could not be loaded.'
              }
              onRetry={handleManualRefreshUrl}
            />
          ) : isImage && previewSrc ? (
            <div className="space-y-2.5">
              <div
                className="relative flex h-[340px] sm:h-[400px] w-full items-center justify-center overflow-hidden rounded border border-outline-variant bg-surface-container select-none touch-none"
                data-testid="image-preview-stage"
                onPointerDown={(e) => {
                  if (zoom <= 1) return;
                  setIsDragging(true);
                  dragStartRef.current = {
                    x: e.clientX,
                    y: e.clientY,
                    panX: pan.x,
                    panY: pan.y,
                  };
                }}
                onPointerMove={(e) => {
                  if (!isDragging || !dragStartRef.current) return;
                  setPan({
                    x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
                    y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
                  });
                }}
                onPointerUp={() => {
                  setIsDragging(false);
                  dragStartRef.current = null;
                }}
                onPointerCancel={() => {
                  setIsDragging(false);
                  dragStartRef.current = null;
                }}
                onTouchStart={(e) => {
                  if (e.touches.length === 2) {
                    const [t1, t2] = [e.touches[0]!, e.touches[1]!];
                    const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
                    pinchStartRef.current = { dist, zoom };
                  }
                }}
                onTouchMove={(e) => {
                  if (e.touches.length === 2 && pinchStartRef.current) {
                    const [t1, t2] = [e.touches[0]!, e.touches[1]!];
                    const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
                    const ratio = dist / Math.max(1, pinchStartRef.current.dist);
                    const nextZoom = Math.min(
                      MAX_ZOOM,
                      Math.max(MIN_ZOOM, Number((pinchStartRef.current.zoom * ratio).toFixed(2)))
                    );
                    setZoom(nextZoom);
                  }
                }}
                onTouchEnd={() => {
                  pinchStartRef.current = null;
                }}
              >
                <img
                  src={previewSrc}
                  alt={effectiveFileName}
                  draggable={false}
                  onError={handleImageFallbackError}
                  style={{
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  }}
                  className={cn(
                    'max-h-full max-w-full object-contain',
                    zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-default',
                    !isDragging && !reducedMotion && 'transition-transform duration-state-change ease-state-change'
                  )}
                />
              </div>

              {/* Zoom Toolbar */}
              <div className="flex items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-label="Zoom out"
                  disabled={zoom <= MIN_ZOOM}
                  leftIcon={<ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={handleZoomOut}
                >
                  Zoom
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-label="Reset zoom"
                  onClick={handleZoomReset}
                  className="min-w-[74px] font-mono text-mono-sm tabular-nums"
                >
                  {Math.round(zoom * 100)}%
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-label="Zoom in"
                  disabled={zoom >= MAX_ZOOM}
                  leftIcon={<ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={handleZoomIn}
                >
                  Zoom
                </Button>
                {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label="Reset view"
                    onClick={handleZoomReset}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>
          ) : isPdf && (previewSrc || signedUrl) ? (
            <div className="space-y-2.5">
              <div className="overflow-hidden rounded border border-outline-variant bg-surface-container">
                <iframe
                  src={previewSrc ?? signedUrl}
                  title={effectiveFileName}
                  className="h-[380px] sm:h-[440px] w-full bg-white"
                />
              </div>
              <p className="text-center font-body text-label-sm text-on-surface-variant">
                If your mobile browser does not render embedded PDFs inline, tap{' '}
                <strong className="text-on-surface">Open in new tab</strong> or{' '}
                <strong className="text-on-surface">Download</strong> below.
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 rounded border border-outline-variant bg-surface-container-low py-12 text-center">
              <FileText className="h-10 w-10 text-on-surface-variant" aria-hidden="true" />
              <p className="font-title text-body-md font-semibold text-on-surface">
                {effectiveFileName}
              </p>
              <p className="font-body text-label-sm text-on-surface-variant">
                Preview unavailable for this file format.
              </p>
            </div>
          )}
        </div>
      )}
    </ResponsiveSheet>
  );
}
