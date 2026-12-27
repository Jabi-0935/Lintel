import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Eye, FileText, Trash2, Upload } from 'lucide-react';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { useToast } from '@/components/Toast';
import { DocumentUploader, formatFileSize } from '@/components/Uploader';
import { Button } from '@/components/ui/Button';
import type { RecordPaymentProofSlotProps } from '@/features/payments/RecordPaymentSheet';
import { useUpdatePaymentMutation } from '@/features/payments/api';
import type { PaymentOut } from '@/features/payments/schemas';
import {
  invalidateAfterDocumentChange,
  useDocumentDownloadUrlQuery,
  useDocumentsListQuery,
} from './api';
import { DocumentViewerSheet } from './DocumentViewerSheet';
import { getFileTypeLabel, type DocumentOut } from './schemas';
import { UploadDocumentSheet } from './UploadDocumentSheet';

export function PaymentProofAttachment({
  documentId,
  onChange,
  tenancyId,
  disabled = false,
}: RecordPaymentProofSlotProps) {
  const qc = useQueryClient();
  const [uploadedDoc, setUploadedDoc] = useState<DocumentOut | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  const resolvedDoc: DocumentOut | null = useMemo(() => {
    if (!documentId) return null;
    if (uploadedDoc && uploadedDoc.id === documentId) return uploadedDoc;
    const now = new Date().toISOString();
    return {
      id: documentId,
      ref: { kind: 'tenancy', id: tenancyId },
      category: 'payment_proof',
      file_name: 'Payment proof',
      content_type: 'image/jpeg',
      size_bytes: 0,
      uploaded_by: '',
      note: null,
      created_at: now,
      updated_at: now,
      archived_at: null,
    };
  }, [documentId, uploadedDoc, tenancyId]);

  return (
    <>
      <div
        className="space-y-2.5 rounded border border-outline-variant bg-surface-container-low p-3.5"
        data-slot="payment-proof-upload"
      >
        <div>
          <p className="font-label text-label-sm font-semibold text-on-surface">
            Payment Proof (optional)
          </p>
          <p className="font-body text-label-sm text-on-surface-variant">
            Attach UPI screenshot, bank receipt, or PDF up to 5 MB
          </p>
        </div>

        {!tenancyId ? (
          <p className="font-body text-label-sm text-on-surface-variant">
            Select a flat &amp; tenant above first to attach payment proof.
          </p>
        ) : documentId && resolvedDoc ? (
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
                    : 'Proof attached'}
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
                aria-label="Remove payment proof"
                onClick={() => {
                  setUploadedDoc(null);
                  onChange(null);
                }}
                className="flex h-9 w-9 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container hover:text-overdue disabled:opacity-45 transition-colors duration-state-change"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : (
          <DocumentUploader
            compact
            refKind="tenancy"
            refId={tenancyId}
            category="payment_proof"
            disabled={disabled}
            onUploaded={(doc) => {
              invalidateAfterDocumentChange(qc);
              setUploadedDoc(doc);
              onChange(doc.id);
            }}
          />
        )}
      </div>

      <DocumentViewerSheet
        open={viewerOpen}
        onOpenChange={setViewerOpen}
        document={resolvedDoc}
        onArchived={() => {
          setUploadedDoc(null);
          onChange(null);
        }}
      />
    </>
  );
}

export function PaymentDetailProofCard({ payment }: { payment: PaymentOut }) {
  const isOnline = useOnlineStatus();
  const { toast } = useToast();
  const updatePaymentMutation = useUpdatePaymentMutation(payment.id);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewerDoc, setViewerDoc] = useState<DocumentOut | null>(null);

  const paymentDocsQuery = useDocumentsListQuery({
    refKind: 'payment',
    refId: payment.id,
    limit: 20,
  });

  const matchedFromList = useMemo(() => {
    const docs = paymentDocsQuery.data?.items ?? [];
    if (payment.proof_document_id) {
      return docs.find((d) => d.id === payment.proof_document_id) ?? null;
    }
    return docs[0] ?? null;
  }, [payment.proof_document_id, paymentDocsQuery.data]);

  const proofMetaQuery = useDocumentDownloadUrlQuery(
    payment.proof_document_id ?? undefined,
    Boolean(payment.proof_document_id && !matchedFromList)
  );

  const attachedDoc = useMemo(() => {
    if (matchedFromList) return matchedFromList;
    if (payment.proof_document_id) {
      return {
        id: payment.proof_document_id,
        ref: { kind: 'payment', id: payment.id },
        category: 'payment_proof',
        file_name: proofMetaQuery.data?.file_name ?? 'Payment proof',
        content_type: proofMetaQuery.data?.content_type ?? 'image/png',
        size_bytes: 0,
        uploaded_by: payment.owner_id,
        note: null,
        created_at: payment.created_at,
        updated_at: payment.updated_at,
        archived_at: null,
      } satisfies DocumentOut;
    }
    return null;
  }, [payment, matchedFromList, proofMetaQuery.data]);

  const isCancelled = Boolean(payment.cancelled_at);

  return (
    <>
      <div
        data-slot="payment-proof"
        className="flex flex-wrap items-center justify-between gap-3 rounded border border-outline-variant bg-surface-container-lowest p-4"
      >
        <div className="min-w-0 flex-1">
          <h4 className="font-headline text-title-md text-on-surface">Payment Proof</h4>
          <p className="mt-0.5 font-mono text-mono-sm tabular-nums text-on-surface-variant truncate">
            {attachedDoc
              ? attachedDoc.size_bytes > 0
                ? `${attachedDoc.file_name} · ${getFileTypeLabel(attachedDoc.content_type)} · ${formatFileSize(attachedDoc.size_bytes)}`
                : attachedDoc.file_name
              : 'No screenshot or receipt attached yet.'}
          </p>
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
              disabled={!isOnline || updatePaymentMutation.isPending}
              leftIcon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setUploadOpen(true)}
            >
              {attachedDoc ? 'Replace' : 'Attach'}
            </Button>
          )}
        </div>
      </div>

      <UploadDocumentSheet
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        refKind="payment"
        refId={payment.id}
        refLabel={payment.tenant_name ?? 'Payment'}
        defaultCategory="payment_proof"
        onUploaded={(doc) => {
          void updatePaymentMutation.mutateAsync({ proof_document_id: doc.id }).catch(() => {
            toast({
              title: 'Document saved, but payment proof link could not be updated',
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
