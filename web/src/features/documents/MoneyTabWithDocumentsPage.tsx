import { MoneyTabWithBills } from '@/features/bills/MoneyTabWithBills';
import { BillDocumentAttachment } from './BillDocumentAttachment';
import { PaymentProofAttachment } from './PaymentProofAttachment';

export function MoneyTabWithDocumentsPage() {
  return (
    <MoneyTabWithBills
      renderBillDocumentSlot={(ctx) => <BillDocumentAttachment {...ctx} />}
      renderPaymentProofSlot={(ctx) => <PaymentProofAttachment {...ctx} />}
    />
  );
}
