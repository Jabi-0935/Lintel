import { TenancyLedgerPage } from '@/features/ledger/TenancyLedgerPage';
import { PaymentDetailProofCard, PaymentProofAttachment } from './PaymentProofAttachment';

export function TenancyLedgerWithDocumentsPage() {
  return (
    <TenancyLedgerPage
      renderPaymentProofSlot={(ctx) => <PaymentProofAttachment {...ctx} />}
      renderPaymentDetailProofSlot={(payment) => <PaymentDetailProofCard payment={payment} />}
    />
  );
}
