import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, isApiError } from '@/lib/apiClient';
import type {
  ConfirmDocumentRequest,
  DocCategory,
  DocRefKind,
  DocumentOut,
  DocumentPage,
  DownloadUrlResponse,
  TenantDocumentChecklistResponse,
  UploadUrlRequest,
  UploadUrlResponse,
} from './schemas';

export interface DocumentsListParams {
  refKind?: DocRefKind | 'all';
  refId?: string;
  category?: DocCategory | 'all';
  includeArchived?: boolean;
  limit?: number;
  cursor?: string;
}

export const documentKeys = {
  all: ['documents'] as const,
  lists: () => [...documentKeys.all, 'list'] as const,
  list: (params: DocumentsListParams) => [...documentKeys.lists(), params] as const,
  checklists: () => [...documentKeys.all, 'checklist'] as const,
  checklist: (tenantId: string) => [...documentKeys.checklists(), tenantId] as const,
  downloadUrls: () => [...documentKeys.all, 'download-url'] as const,
  downloadUrl: (documentId: string) => [...documentKeys.downloadUrls(), documentId] as const,
};

function buildDocumentsQueryString(params: DocumentsListParams, cursorOverride?: string): string {
  const sp = new URLSearchParams();
  sp.set('limit', String(params.limit ?? 20));
  if (params.refKind && params.refKind !== 'all') sp.set('ref_kind', params.refKind);
  if (params.refId) sp.set('ref_id', params.refId);
  if (params.category && params.category !== 'all') sp.set('category', params.category);
  if (params.includeArchived) sp.set('include_archived', 'true');
  const cursor = cursorOverride ?? params.cursor;
  if (cursor) sp.set('cursor', cursor);
  return sp.toString();
}

export function fetchDocumentsList(params: DocumentsListParams = {}): Promise<DocumentPage> {
  const qs = buildDocumentsQueryString(params);
  return apiClient.get<DocumentPage>(`/documents?${qs}`);
}

export function fetchTenantDocumentChecklist(
  tenantId: string
): Promise<TenantDocumentChecklistResponse> {
  return apiClient.get<TenantDocumentChecklistResponse>(
    `/tenants/${encodeURIComponent(tenantId)}/document-checklist`
  );
}

export function fetchDocumentDownloadUrl(documentId: string): Promise<DownloadUrlResponse> {
  return apiClient.get<DownloadUrlResponse>(
    `/documents/${encodeURIComponent(documentId)}/download-url`
  );
}

export function requestDocumentUploadUrl(payload: UploadUrlRequest): Promise<UploadUrlResponse> {
  return apiClient.post<UploadUrlResponse>('/documents/upload-url', payload);
}

export function confirmDocumentUpload(payload: ConfirmDocumentRequest): Promise<DocumentOut> {
  return apiClient.post<DocumentOut>('/documents', payload);
}

export function useDocumentsListQuery(params: DocumentsListParams = {}, enabled = true) {
  return useQuery({
    queryKey: documentKeys.list(params),
    queryFn: () => fetchDocumentsList(params),
    enabled,
  });
}

export function useInfiniteDocumentsQuery(
  params: Omit<DocumentsListParams, 'cursor'> = {},
  enabled = true
) {
  return useInfiniteQuery({
    queryKey: documentKeys.list(params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.get<DocumentPage>(`/documents?${buildDocumentsQueryString(params, pageParam)}`),
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    enabled,
  });
}

export function useTenantDocumentChecklistQuery(tenantId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: documentKeys.checklist(tenantId ?? ''),
    queryFn: () => fetchTenantDocumentChecklist(tenantId!),
    enabled: Boolean(tenantId && enabled),
  });
}

export function useDocumentDownloadUrlQuery(documentId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: documentKeys.downloadUrl(documentId ?? ''),
    queryFn: () => fetchDocumentDownloadUrl(documentId!),
    enabled: Boolean(documentId && enabled),
    staleTime: 4 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
    retry: false,
  });
}

export function invalidateAfterDocumentChange(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: documentKeys.all });
}

export function useArchiveDocumentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      apiClient.post<DocumentOut>(`/documents/${encodeURIComponent(documentId)}/archive`, {}),
    onSuccess: () => {
      invalidateAfterDocumentChange(qc);
    },
  });
}

export function mapDocumentApiError(err: unknown): { code?: string; message: string } {
  if (!isApiError(err)) {
    return { message: 'Unable to complete document request. Please try again.' };
  }
  switch (err.code) {
    case 'file_type_not_allowed':
      return {
        code: err.code,
        message: 'Only JPG, PNG, and PDF files are allowed.',
      };
    case 'file_too_large':
      return {
        code: err.code,
        message: 'File exceeds the 5 MB size limit.',
      };
    case 'upload_not_found':
      return {
        code: err.code,
        message: 'Upload was not found in storage. Please try uploading again.',
      };
    case 'not_found':
      return {
        code: err.code,
        message: err.message || 'Document or linked record was not found.',
      };
    default:
      return { code: err.code, message: err.message };
  }
}
