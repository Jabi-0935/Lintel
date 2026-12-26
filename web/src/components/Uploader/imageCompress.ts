export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 2000;
export const DEFAULT_JPEG_QUALITY = 0.8;
export const CAMERA_COMPRESS_THRESHOLD_BYTES = 1.5 * 1024 * 1024;

export const ALLOWED_DOCUMENT_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;

export type AllowedDocumentMimeType = (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number];

export type DocumentValidationErrorCode = 'file_type_not_allowed' | 'file_too_large';

export class DocumentValidationError extends Error {
  readonly code: DocumentValidationErrorCode;

  constructor(code: DocumentValidationErrorCode, message: string) {
    super(message);
    this.name = 'DocumentValidationError';
    this.code = code;
  }
}

export function isDocumentValidationError(err: unknown): err is DocumentValidationError {
  return err instanceof DocumentValidationError;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
}

export function normalizeDocumentMimeType(
  file: Pick<File, 'type' | 'name'>
): AllowedDocumentMimeType | null {
  const rawType = (file.type ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (rawType === 'image/jpeg' || rawType === 'image/jpg') return 'image/jpeg';
  if (rawType === 'image/png') return 'image/png';
  if (rawType === 'application/pdf') return 'application/pdf';

  if (rawType === '' || rawType === 'application/octet-stream') {
    const lowerName = file.name.trim().toLowerCase();
    if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
    if (lowerName.endsWith('.png')) return 'image/png';
    if (lowerName.endsWith('.pdf')) return 'application/pdf';
  }

  return null;
}

export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
  maxBytes?: number;
  compressThresholdBytes?: number;
}

export interface PreparedDocumentFile {
  file: File;
  contentType: AllowedDocumentMimeType;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  wasCompressed: boolean;
  width?: number;
  height?: number;
}

function replaceExtensionWithJpg(fileName: string): string {
  const trimmed = fileName.trim() || 'photo.jpg';
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx <= 0) return `${trimmed}.jpg`;
  return `${trimmed.slice(0, dotIdx)}.jpg`;
}

interface LoadedImageSource {
  width: number;
  height: number;
  drawToCanvas: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  cleanup: () => void;
}

async function loadImageSource(file: File): Promise<LoadedImageSource | null> {
  if (typeof document === 'undefined') return null;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawToCanvas: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => {
          if (typeof bitmap.close === 'function') bitmap.close();
        },
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  if (typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }

  return new Promise<LoadedImageSource | null>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    let settled = false;

    const finish = (result: LoadedImageSource | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (!result) URL.revokeObjectURL(objectUrl);
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), 2000);

    img.onload = () => {
      finish({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        drawToCanvas: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => finish(null);
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Validates file type (JPG/PNG/PDF) and client-side size limit (<= 5 MB),
 * downscaling large camera/gallery photos via <canvas> to <= 2000px & ~80% JPEG quality.
 */
export async function prepareDocumentForUpload(
  file: File,
  options: CompressImageOptions = {}
): Promise<PreparedDocumentFile> {
  const maxDimension = options.maxDimension ?? MAX_IMAGE_DIMENSION;
  const initialQuality = options.quality ?? DEFAULT_JPEG_QUALITY;
  const maxBytes = options.maxBytes ?? MAX_DOCUMENT_BYTES;
  const compressThresholdBytes = options.compressThresholdBytes ?? CAMERA_COMPRESS_THRESHOLD_BYTES;

  const mimeType = normalizeDocumentMimeType(file);
  if (!mimeType) {
    throw new DocumentValidationError(
      'file_type_not_allowed',
      'Only JPG, PNG, and PDF files are accepted.'
    );
  }

  if (file.size <= 0) {
    throw new DocumentValidationError(
      'file_type_not_allowed',
      'Selected file appears to be empty.'
    );
  }

  if (mimeType === 'application/pdf') {
    if (file.size > maxBytes) {
      throw new DocumentValidationError(
        'file_too_large',
        `PDF is ${formatFileSize(file.size)} — maximum allowed is 5 MB.`
      );
    }
    return {
      file,
      contentType: 'application/pdf',
      originalSizeBytes: file.size,
      compressedSizeBytes: file.size,
      wasCompressed: false,
    };
  }

  const imageSource = await loadImageSource(file);
  if (!imageSource || imageSource.width <= 0 || imageSource.height <= 0) {
    imageSource?.cleanup();
    if (file.size > maxBytes) {
      throw new DocumentValidationError(
        'file_too_large',
        `Image is ${formatFileSize(file.size)} — maximum allowed is 5 MB.`
      );
    }
    return {
      file,
      contentType: mimeType,
      originalSizeBytes: file.size,
      compressedSizeBytes: file.size,
      wasCompressed: false,
    };
  }

  try {
    const { width, height } = imageSource;
    const needsResize = width > maxDimension || height > maxDimension;
    const needsCompression = file.size > maxBytes || file.size > compressThresholdBytes;

    if (!needsResize && !needsCompression) {
      return {
        file,
        contentType: mimeType,
        originalSizeBytes: file.size,
        compressedSizeBytes: file.size,
        wasCompressed: false,
        width,
        height,
      };
    }

    const scale = needsResize ? Math.min(maxDimension / width, maxDimension / height) : 1;
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (file.size > maxBytes) {
        throw new DocumentValidationError(
          'file_too_large',
          `Image is ${formatFileSize(file.size)} — maximum allowed is 5 MB.`
        );
      }
      return {
        file,
        contentType: mimeType,
        originalSizeBytes: file.size,
        compressedSizeBytes: file.size,
        wasCompressed: false,
        width,
        height,
      };
    }

    // White background so transparent PNGs flatten cleanly into JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    imageSource.drawToCanvas(ctx, targetWidth, targetHeight);

    const qualities = Array.from(
      new Set([initialQuality, Math.min(initialQuality, 0.7), 0.6, 0.5, 0.4])
    );

    let bestBlob: Blob | null = null;
    for (const q of qualities) {
      const blob = await canvasToBlob(canvas, 'image/jpeg', q);
      if (!blob) break;
      bestBlob = blob;
      if (blob.size <= maxBytes) break;
    }

    if (!bestBlob) {
      if (file.size > maxBytes) {
        throw new DocumentValidationError(
          'file_too_large',
          `Image is ${formatFileSize(file.size)} — maximum allowed is 5 MB.`
        );
      }
      return {
        file,
        contentType: mimeType,
        originalSizeBytes: file.size,
        compressedSizeBytes: file.size,
        wasCompressed: false,
        width,
        height,
      };
    }

    if (bestBlob.size > maxBytes) {
      throw new DocumentValidationError(
        'file_too_large',
        `Image is ${formatFileSize(bestBlob.size)} even after compression — maximum allowed is 5 MB.`
      );
    }

    // Keep original if compression made a small file larger and original was already compliant
    if (bestBlob.size >= file.size && file.size <= maxBytes && !needsResize) {
      return {
        file,
        contentType: mimeType,
        originalSizeBytes: file.size,
        compressedSizeBytes: file.size,
        wasCompressed: false,
        width,
        height,
      };
    }

    const compressedFile = new File([bestBlob], replaceExtensionWithJpg(file.name), {
      type: 'image/jpeg',
      lastModified: file.lastModified || Date.now(),
    });

    return {
      file: compressedFile,
      contentType: 'image/jpeg',
      originalSizeBytes: file.size,
      compressedSizeBytes: compressedFile.size,
      wasCompressed: true,
      width: targetWidth,
      height: targetHeight,
    };
  } finally {
    imageSource.cleanup();
  }
}
