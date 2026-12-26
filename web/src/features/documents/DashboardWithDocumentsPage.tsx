import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { PaymentProofAttachment } from './PaymentProofAttachment';

export function DashboardWithDocumentsPage() {
  return <DashboardPage renderPaymentProofSlot={(ctx) => <PaymentProofAttachment {...ctx} />} />;
}
