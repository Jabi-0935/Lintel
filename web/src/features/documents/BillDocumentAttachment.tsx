import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Eye, FileText, Trash2, Upload } from 'lucide-react';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { useToast } from '@/components/Toast';
import { DocumentUploader, formatFileSize } from '@/components/Uploader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { BillDocumentSlotContext } from '@/features/bills/AddBillSheet';
import { useUpdateBillMutation } from '@/features/bills/api';
import type { BillOut } from '@/features/bills/schemas';
import { useInfinitePropertiesQuery } from '@/features/properties/api';
import {
  invalidateAfterDocumentChange,
  useDocumentDownloadUrlQuery,
  useDocumentsListQuery,
} from './api';
import { DocumentViewerSheet } from './DocumentViewerSheet';
import { getFileTypeLabel, type DocumentOut } from './schemas';
import { UploadDocumentSheet } from './UploadDocumentSheet';

export function BillDocumentAttachment({
  billId,
  propertyId,
  documentId,
  onChangeDocumentId,
  disabled = false,
}: BillDocumentSlotContext) {
  const qc = useQueryClient();
  const [uploadedDoc, setUploadedDoc] = useState<DocumentOut | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  const propertiesQuery = useInfinitePropertiesQuery({ limit: 100 });
  const firstPropertyId = useMemo(
    () => propertiesQuery.data?.pages.flatMap((p) => p.items)[0]?.id ?? '',
    [propertiesQuery.data]
  );
  const resolvedPropertyId = propertyId || firstPropertyId;

  const billDocsQuery = useDocumentsListQuery(
    { refKind: 'bill', refId: billId, limit: 20 },
    Boolean(billId && documentId && !uploadedDoc)
  );

  const resolvedDoc: DocumentOut | null = useMemo(() => {
    if (!documentId) return null;
    if (uploadedDoc && uploadedDoc.id === documentId) return uploadedDoc;
    const fromList = (billDocsQuery.data?.items ?? []).find((d) => d.id === documentId);
    if (fromList) return fromList;
    const now = new Date().toISOString();
    return {
      id: documentId,
      ref: { kind: billId ? 'bill' : 'property', id: billId ?? resolvedPropertyId },
      category: 'bill',
      file_name: 'Attached bill copy',
      content_type: 'application/pdf',
      size_bytes: 0,
      uploaded_by: '',
      note: null,
      created_at: now,
      updated_at: now,
      archived_at: null,
    };
  }, [documentId, uploadedDoc, billDocsQuery.data, billId, resolvedPropertyId]);

  const targetRef = billId
    ? ({ kind: 'bill', id: billId } as const)
    : resolvedPropertyId
      ? ({ kind: 'property', id: resolvedPropertyId } as const)
      : null;

  return (
    <>
      <div
        className="space-y-2.5 rounded border border-outline-variant bg-surface-container-low p-3.5"
        data-testid="bill-document-attachment"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="font-label text-label-sm font-semibold text-on-surface">
              Bill Copy (optional)
            </p>
            <p className="font-body text-label-sm text-on-surface-variant">
              Camera photo, gallery image, or PDF up to 5 MB
            </p>
          </div>
        </div>

        {documentId && resolvedDoc ? (
          <div className="flex items-center justify-between gap-3 rounded border border-paid/30 bg-paid-container/40 px-3 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="h-4 w-4 shrink-0 text-paid" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-label text-label-sm font-semibold text-on-surface truncate">
                  {resolvedDoc.file_name}
                </p>
                <p className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                  {resolvedDoc.size_bytes > 0
                    ? `${getFileTypeLabel(resolvedDoc.content_type)} · ${formatFileSize(resolvedDoc.size_bytes)}`
                    : 'Document attached'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                leftIcon={<Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => setViewerOpen(true)}
              >
                View
              </Button>
              <button
                type="button"
                disabled={disabled}
                aria-label="Remove attached bill copy"
                onClick={() => {
                  setUploadedDoc(null);
                  onChangeDocumentId(null);
                }}
                className="flex h-9 w-9 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-overdue disabled:opacity-45 transition-colors duration-state-change"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : targetRef ? (
          <DocumentUploader
            compact
            refKind={targetRef.kind}
            refId={targetRef.id}
            category="bill"
            disabled={disabled}
            onUploaded={(doc) => {
              invalidateAfterDocumentChange(qc);
              setUploadedDoc(doc);
              onChangeDocumentId(doc.id);
            }}
          />
        ) : (
          <p className="font-body text-label-sm text-on-surface-variant">
            Select or create a property first to attach a bill copy.
          </p>
        )}
      </div>

      <DocumentViewerSheet
        open={viewerOpen}
        onOpenChange={setViewerOpen}
        document={resolvedDoc}
        onArchived={() => {
          setUploadedDoc(null);
          onChangeDocumentId(null);
        }}
      />
    </>
  );
}

export function BillDetailDocumentCard({ bill }: { bill: BillOut }) {
  const isOnline = useOnlineStatus();
  const { toast } = useToast();
  const updateBillMutation = useUpdateBillMutation(bill.id);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewerDoc, setViewerDoc] = useState<DocumentOut | null>(null);

  const billDocsQuery = useDocumentsListQuery({
    refKind: 'bill',
    refId: bill.id,
    limit: 20,
  });

  const matchedFromList = useMemo(() => {
    const docs = billDocsQuery.data?.items ?? [];
    if (bill.bill_document_id) {
      return docs.find((d) => d.id === bill.bill_document_id) ?? null;
    }
    return docs[0] ?? null;
  }, [bill.bill_document_id, billDocsQuery.data]);

  const billDocMetaQuery = useDocumentDownloadUrlQuery(
    bill.bill_document_id ?? undefined,
    Boolean(bill.bill_document_id && !matchedFromList)
  );

  const attachedDoc = useMemo(() => {
    if (matchedFromList) return matchedFromList;
    if (bill.bill_document_id) {
      const now = bill.updated_at || new Date().toISOString();
      return {
        id: bill.bill_document_id,
        ref: { kind: 'bill', id: bill.id },
        category: 'bill',
        file_name: billDocMetaQuery.data?.file_name ?? `${bill.type} bill copy`,
        content_type: billDocMetaQuery.data?.content_type ?? 'application/pdf',
        size_bytes: 0,
        uploaded_by: bill.owner_id,
        note: null,
        created_at: bill.created_at,
        updated_at: now,
        archived_at: null,
      } satisfies DocumentOut;
    }
    return null;
  }, [bill, matchedFromList, billDocMetaQuery.data]);

  const isCancelled = Boolean(bill.cancelled_at);

  return (
    <>
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container-low text-primary">
            <FileText className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="font-headline text-title-md text-on-surface">Bill Copy</h2>
            <p className="font-mono text-mono-sm tabular-nums text-on-surface-variant truncate">
              {attachedDoc
                ? attachedDoc.size_bytes > 0
                  ? `${attachedDoc.file_name} · ${getFileTypeLabel(attachedDoc.content_type)} · ${formatFileSize(attachedDoc.size_bytes)}`
                  : attachedDoc.file_name
                : 'No bill copy attached yet.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {attachedDoc && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              leftIcon={<Eye className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setViewerDoc(attachedDoc)}
            >
              View
            </Button>
          )}
          {!isCancelled && (
            <Button
              type="button"
              size="sm"
              variant={attachedDoc ? 'ghost' : 'secondary'}
              disabled={!isOnline || updateBillMutation.isPending}
              leftIcon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setUploadOpen(true)}
            >
              {attachedDoc ? 'Replace' : 'Upload copy'}
            </Button>
          )}
        </div>
      </Card>

      <UploadDocumentSheet
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        refKind="bill"
        refId={bill.id}
        refLabel={bill.property_name ?? 'Utility Bill'}
        defaultCategory="bill"
        onUploaded={(doc) => {
          void updateBillMutation.mutateAsync({ bill_document_id: doc.id }).catch(() => {
            toast({
              title: 'Document saved, but bill link could not be updated',
              tone: 'error',
            });
          });
        }}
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
