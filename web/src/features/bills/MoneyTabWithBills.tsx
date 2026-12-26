import { useState } from 'react';
import { Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { Button } from '@/components/ui/Button';
import { MoneyTabPage, type MoneyTabPageProps } from '@/features/ledger/MoneyTabPage';
import { AddBillSheet, type AddBillSheetProps } from './AddBillSheet';

export interface MoneyTabWithBillsProps {
  renderBillDocumentSlot?: AddBillSheetProps['renderBillDocumentSlot'];
  renderPaymentProofSlot?: MoneyTabPageProps['renderPaymentProofSlot'];
}

export function MoneyTabWithBills({
  renderBillDocumentSlot,
  renderPaymentProofSlot,
}: MoneyTabWithBillsProps = {}) {
  const isOnline = useOnlineStatus();
  const [addBillOpen, setAddBillOpen] = useState(false);

  return (
    <>
      <MoneyTabPage
        renderPaymentProofSlot={renderPaymentProofSlot}
        renderBillsAction={() => (
          <>
            <Link
              to="/bills"
              className="inline-flex min-h-[44px] lg:min-h-[36px] items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text hover:bg-surface-muted transition-colors"
            >
              <Zap className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Utility bills
            </Link>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!isOnline}
              leftIcon={<Zap className="h-3.5 w-3.5 text-warning" aria-hidden="true" />}
              onClick={() => setAddBillOpen(true)}
            >
              Add bill
            </Button>
          </>
        )}
      />
      <AddBillSheet
        open={addBillOpen}
        onOpenChange={setAddBillOpen}
        renderBillDocumentSlot={renderBillDocumentSlot}
      />
    </>
  );
}
