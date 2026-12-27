import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { components } from '@/api';
import { Button } from '@/components/ui/Button';
import { apiClient, isApiError } from '@/lib/apiClient';
import { cn, usePrefersReducedMotion } from '@/lib/utils';
import {
  formatFileSize,
  isDocumentValidationError,
  prepareDocumentForUpload,
  type PreparedDocumentFile,
} from './imageCompress';

export type DocCategory = components['schemas']['DocumentRead']['category'];
export type DocRefKind = components['schemas']['DocRefSchema']['kind'];
export type DocumentRead = components['schemas']['DocumentRead'];
type UploadUrlRequest = components['schemas']['UploadUrlRequest'];
type UploadUrlResponse = components['schemas']['UploadUrlResponse'];
type ConfirmDocumentRequest = components['schemas']['ConfirmDocumentRequest'];

export type UploaderStatus = 'idle' | 'compressing' | 'uploading' | 'error' | 'complete';

export interface UploaderSnapshot {
  status: UploaderStatus;
  progress: number;
  fileName?: string;
  originalSizeBytes?: number;
  compressedSizeBytes?: number;
  wasCompressed?: boolean;
  errorCode?: string;
  errorMessage?: string;
  canRetry?: boolean;
  document?: DocumentRead;
}

export interface DocumentUploaderProps {
  refKind: DocRefKind;
  refId: string;
  category: DocCategory;
  note?: string | null;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  onUploaded?: (document: DocumentRead) => void;
  onError?: (error: { code?: string; message: string }) => void;
  onStateChange?: (state: UploaderSnapshot) => void;
  /**
   * Optional controlled/storybook preview state. When provided, renders that state directly
   * without triggering network requests until the user picks a new file.
   */
  initialState?: UploaderSnapshot;
}

function putFileWithProgress(
  url: string,
  file: File,
  headers: Record<string, string>,
  signal: AbortSignal,
  onProgress: (pct: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Upload cancelled', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);

    for (const [key, value] of Object.entries(headers)) {
      // Content-Length is controlled by the browser / XHR runtime
      if (key.toLowerCase() === 'content-length') continue;
      xhr.setRequestHeader(key, value);
    }

    const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
    if (!hasContentType && file.type) {
      xhr.setRequestHeader('Content-Type', file.type);
    }

    const onAbort = () => {
      xhr.abort();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(99, Math.max(5, Math.round((evt.loaded / evt.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Storage upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Network error while uploading file to storage.'));
    };

    xhr.onabort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };

    xhr.send(file);
  });
}

function ProgressRing({ progress, reducedMotion }: { progress: number; reducedMotion: boolean }) {
  const radius = 16;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, progress));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <svg className="h-10 w-10 shrink-0 -rotate-90" viewBox="0 0 40 40" aria-hidden="true">
      <circle
        cx="20"
        cy="20"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
        className="text-outline-variant"
      />
      <circle
        cx="20"
        cy="20"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className={cn(
          'text-primary',
          !reducedMotion && 'transition-[stroke-dashoffset] duration-state-change ease-state-change'
        )}
      />
    </svg>
  );
}

export function DocumentUploader({
  refKind,
  refId,
  category,
  note = null,
  disabled = false,
  compact = false,
  className,
  onUploaded,
  onError,
  onStateChange,
  initialState,
}: DocumentUploaderProps) {
  const baseId = useId();
  const reducedMotion = usePrefersReducedMotion();

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastPreparedRef = useRef<PreparedDocumentFile | null>(null);

  const [state, setState] = useState<UploaderSnapshot>(
    initialState ?? { status: 'idle', progress: 0 }
  );
  const [isDragOver, setIsDragOver] = useState(false);

  useEffect(() => {
    if (initialState) {
      setState(initialState);
    }
  }, [initialState]);

  const updateState = useCallback(
    (next: UploaderSnapshot) => {
      setState(next);
      onStateChange?.(next);
    },
    [onStateChange]
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const executeUpload = useCallback(
    async (prepared: PreparedDocumentFile) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      updateState({
        status: 'uploading',
        progress: 12,
        fileName: prepared.file.name,
        originalSizeBytes: prepared.originalSizeBytes,
        compressedSizeBytes: prepared.compressedSizeBytes,
        wasCompressed: prepared.wasCompressed,
      });

      try {
        const uploadReq: UploadUrlRequest = {
          ref: { kind: refKind, id: refId },
          category,
          file_name: prepared.file.name,
          content_type: prepared.contentType,
          size_bytes: prepared.file.size,
        };

        const uploadTarget = await apiClient.post<UploadUrlResponse>(
          '/documents/upload-url',
          uploadReq,
          { signal: controller.signal }
        );

        if (controller.signal.aborted) return;

        updateState({
          status: 'uploading',
          progress: 32,
          fileName: prepared.file.name,
          originalSizeBytes: prepared.originalSizeBytes,
          compressedSizeBytes: prepared.compressedSizeBytes,
          wasCompressed: prepared.wasCompressed,
        });

        await putFileWithProgress(
          uploadTarget.upload_url,
          prepared.file,
          uploadTarget.headers ?? {},
          controller.signal,
          (putPct) => {
            // Map PUT progress from 32% -> 90%
            const mapped = Math.min(90, 32 + Math.round((putPct / 100) * 58));
            setState((prev) =>
              prev.status === 'uploading'
                ? { ...prev, progress: Math.max(prev.progress, mapped) }
                : prev
            );
          }
        );

        if (controller.signal.aborted) return;

        updateState({
          status: 'uploading',
          progress: 94,
          fileName: prepared.file.name,
          originalSizeBytes: prepared.originalSizeBytes,
          compressedSizeBytes: prepared.compressedSizeBytes,
          wasCompressed: prepared.wasCompressed,
        });

        const confirmReq: ConfirmDocumentRequest = {
          storage_key: uploadTarget.storage_key,
          ref: { kind: refKind, id: refId },
          category,
          file_name: prepared.file.name,
          content_type: prepared.contentType,
          size_bytes: prepared.file.size,
          note: note?.trim() ? note.trim() : null,
        };

        const confirmed = await apiClient.post<DocumentRead>('/documents', confirmReq, {
          signal: controller.signal,
        });

        lastPreparedRef.current = null;
        updateState({
          status: 'complete',
          progress: 100,
          fileName: confirmed.file_name,
          originalSizeBytes: prepared.originalSizeBytes,
          compressedSizeBytes: confirmed.size_bytes,
          wasCompressed: prepared.wasCompressed,
          document: confirmed,
        });
        onUploaded?.(confirmed);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          updateState({ status: 'idle', progress: 0 });
          return;
        }

        const code = isApiError(err) ? err.code : 'upload_failed';
        const message = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Upload failed. Please check your connection and try again.';

        const isValidationRejection = code === 'file_type_not_allowed' || code === 'file_too_large';

        updateState({
          status: 'error',
          progress: 0,
          fileName: prepared.file.name,
          originalSizeBytes: prepared.originalSizeBytes,
          compressedSizeBytes: prepared.compressedSizeBytes,
          wasCompressed: prepared.wasCompressed,
          errorCode: code,
          errorMessage: message,
          canRetry: !isValidationRejection,
        });
        onError?.({ code, message });
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [refKind, refId, category, note, onUploaded, onError, updateState]
  );

  const handleSelectedFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file || disabled) return;

      lastPreparedRef.current = null;
      updateState({
        status: 'compressing',
        progress: 5,
        fileName: file.name,
        originalSizeBytes: file.size,
      });

      try {
        const prepared = await prepareDocumentForUpload(file);
        lastPreparedRef.current = prepared;
        await executeUpload(prepared);
      } catch (err) {
        const code = isDocumentValidationError(err) ? err.code : 'upload_failed';
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to prepare file. Only JPG, PNG, and PDF up to 5 MB are allowed.';

        updateState({
          status: 'error',
          progress: 0,
          fileName: file.name,
          originalSizeBytes: file.size,
          errorCode: code,
          errorMessage: message,
          canRetry: false,
        });
        onError?.({ code, message });
      }
    },
    [disabled, executeUpload, onError, updateState]
  );

  const handleCancelUpload = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    lastPreparedRef.current = null;
    updateState({ status: 'idle', progress: 0 });
  };

  const handleRetry = () => {
    if (disabled || !lastPreparedRef.current) return;
    void executeUpload(lastPreparedRef.current);
  };

  const handleReset = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    lastPreparedRef.current = null;
    updateState({ status: 'idle', progress: 0 });
  };

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    void handleSelectedFile(file);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (disabled || isBusy) return;
    e.preventDefault();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (disabled || isBusy) return;
    const file = e.dataTransfer.files?.[0];
    void handleSelectedFile(file);
  };

  const isBusy = state.status === 'compressing' || state.status === 'uploading';

  return (
    <div className={cn('space-y-3', className)} data-testid="document-uploader">
      {/* Hidden file inputs for Camera, Gallery, and PDF */}
      <input
        ref={cameraInputRef}
        id={`${baseId}-camera`}
        type="file"
        accept="image/*"
        capture="environment"
        disabled={disabled || isBusy}
        onChange={onInputChange}
        className="sr-only"
        aria-label="Take photo with camera"
      />
      <input
        ref={galleryInputRef}
        id={`${baseId}-gallery`}
        type="file"
        accept="image/jpeg,image/png,.jpg,.jpeg,.png"
        disabled={disabled || isBusy}
        onChange={onInputChange}
        className="sr-only"
        aria-label="Choose image from gallery"
      />
      <input
        ref={pdfInputRef}
        id={`${baseId}-pdf`}
        type="file"
        accept="application/pdf,.pdf"
        disabled={disabled || isBusy}
        onChange={onInputChange}
        className="sr-only"
        aria-label="Pick PDF document"
      />

      {/* Architectural Folio Dropzone & Source Picker Tiles */}
      {(state.status === 'idle' || state.status === 'error') && (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={cn(
            'rounded border border-dashed transition-colors duration-state-change ease-state-change',
            isDragOver
              ? 'border-primary bg-surface-variant/50'
              : 'border-outline bg-surface-container-low',
            compact ? 'p-2.5' : 'p-gutter-md space-y-3'
          )}
        >
          {!compact && (
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-primary">
                <Upload className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="font-title text-body-md font-semibold text-on-surface">
                  {isDragOver ? 'Drop file to upload' : 'Drop a file or choose a source'}
                </p>
                <p className="font-mono text-mono-sm text-on-surface-variant">
                  JPG · PNG · PDF · Max 5 MB
                </p>
              </div>
            </div>
          )}

          <div
            className={cn('grid gap-2', compact ? 'grid-cols-3' : 'grid-cols-3 gap-gutter-sm')}
            role="group"
            aria-label="Document upload source"
          >
            <button
              type="button"
              disabled={disabled}
              onClick={() => cameraInputRef.current?.click()}
              className={cn(
                'flex flex-col items-center justify-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest text-on-surface transition-colors duration-state-change ease-state-change hover:border-primary hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-45 disabled:cursor-not-allowed',
                compact ? 'min-h-[56px] px-2 py-2' : 'min-h-[72px] px-3 py-3'
              )}
            >
              <Camera
                className={cn('text-primary', compact ? 'h-4 w-4' : 'h-5 w-5')}
                aria-hidden="true"
              />
              <span className="font-label text-label-sm font-semibold">Camera</span>
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={() => galleryInputRef.current?.click()}
              className={cn(
                'flex flex-col items-center justify-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest text-on-surface transition-colors duration-state-change ease-state-change hover:border-primary hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-45 disabled:cursor-not-allowed',
                compact ? 'min-h-[56px] px-2 py-2' : 'min-h-[72px] px-3 py-3'
              )}
            >
              <ImageIcon
                className={cn('text-primary', compact ? 'h-4 w-4' : 'h-5 w-5')}
                aria-hidden="true"
              />
              <span className="font-label text-label-sm font-semibold">Gallery</span>
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={() => pdfInputRef.current?.click()}
              className={cn(
                'flex flex-col items-center justify-center gap-1.5 rounded border border-outline-variant bg-surface-container-lowest text-on-surface transition-colors duration-state-change ease-state-change hover:border-primary hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-45 disabled:cursor-not-allowed',
                compact ? 'min-h-[56px] px-2 py-2' : 'min-h-[72px] px-3 py-3'
              )}
            >
              <FileText
                className={cn('text-primary', compact ? 'h-4 w-4' : 'h-5 w-5')}
                aria-hidden="true"
              />
              <span className="font-label text-label-sm font-semibold">PDF</span>
            </button>
          </div>
        </div>
      )}

      {/* Compressing State */}
      {state.status === 'compressing' && (
        <div
          className="flex items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-low px-3.5 py-3"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-3 min-w-0">
            <Loader2
              className={cn('h-5 w-5 shrink-0 text-primary', !reducedMotion && 'animate-spin')}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="font-label text-label-sm font-semibold text-on-surface truncate">
                {state.fileName ?? 'Optimizing photo...'}
              </p>
              <p className="font-body text-label-sm text-on-surface-variant">
                Compressing image under 5 MB before upload...
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Uploading State with Progress Ring + Bar + Cancel */}
      {state.status === 'uploading' && (
        <div
          className="space-y-2.5 rounded border border-outline-variant bg-surface-container-low px-3.5 py-3"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <ProgressRing progress={state.progress} reducedMotion={reducedMotion} />
              <div className="min-w-0">
                <p className="font-label text-label-sm font-semibold text-on-surface truncate">
                  {state.fileName ?? 'Uploading document...'}
                </p>
                <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {state.wasCompressed && state.originalSizeBytes && state.compressedSizeBytes
                    ? `Compressed ${formatFileSize(state.originalSizeBytes)} → ${formatFileSize(state.compressedSizeBytes)} · `
                    : state.compressedSizeBytes
                      ? `${formatFileSize(state.compressedSizeBytes)} · `
                      : ''}
                  Uploading {state.progress}%
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCancelUpload}
              aria-label="Cancel upload"
              className="flex h-11 w-11 lg:h-10 lg:w-10 shrink-0 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div
            className="h-1.5 w-full overflow-hidden rounded-sm bg-surface-container-high"
            role="progressbar"
            aria-valuenow={state.progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Upload progress"
          >
            <div
              className={cn(
                'h-full rounded-sm bg-primary',
                !reducedMotion && 'transition-[width] duration-state-change ease-state-change'
              )}
              style={{ width: `${Math.min(100, Math.max(0, state.progress))}%` }}
            />
          </div>
        </div>
      )}

      {/* Error State with inline retry */}
      {state.status === 'error' && (
        <div
          role="alert"
          className="space-y-2.5 rounded border border-overdue/30 bg-overdue-container px-3.5 py-3 text-overdue-on-container"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-label text-label-sm font-semibold">
                {state.fileName ? `Could not upload ${state.fileName}` : 'Upload failed'}
              </p>
              <p className="mt-0.5 font-body text-label-sm leading-relaxed">
                {state.errorMessage ?? 'Only JPG, PNG, or PDF up to 5 MB are accepted.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {state.canRetry && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={handleRetry}
              >
                Retry upload
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" onClick={handleReset}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Complete State */}
      {state.status === 'complete' && (
        <div className="flex items-center justify-between gap-3 rounded border border-paid/30 bg-paid-container/40 px-3.5 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-paid" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-label text-label-sm font-semibold text-on-surface truncate">
                {state.document?.file_name ?? state.fileName ?? 'Document uploaded'}
              </p>
              <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {state.wasCompressed && state.originalSizeBytes && state.compressedSizeBytes
                  ? `Compressed from ${formatFileSize(state.originalSizeBytes)} to ${formatFileSize(state.compressedSizeBytes)}`
                  : state.compressedSizeBytes
                    ? `${formatFileSize(state.compressedSizeBytes)} · Saved privately`
                    : 'Saved to private vault'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled}
              leftIcon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={handleReset}
            >
              Upload another
            </Button>
            {compact && (
              <button
                type="button"
                aria-label="Clear uploaded file"
                disabled={disabled}
                onClick={handleReset}
                className="flex h-11 w-11 lg:h-9 lg:w-9 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-overdue transition-colors duration-state-change"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {!compact && state.status === 'idle' && (
        <p className="font-body text-label-sm text-on-surface-variant">
          Large camera photos auto-compress before upload to private storage.
        </p>
      )}
    </div>
  );
}
