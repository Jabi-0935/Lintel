import {
  TenancyDetailWithLedgerPage,
  type TenancyDetailWithLedgerPageProps,
} from '@/features/ledger/TenancyDetailWithLedgerPage';
import type { TenancyDetailSlots } from '@/features/tenancies/TenancyDetailPage';
import { DepositCard } from './DepositCard';

export type { TenancyDetailSlots };

export interface TenancyDetailWithSettlementPageProps {
  slots?: TenancyDetailWithLedgerPageProps['slots'];
}

/**
 * Wraps `TenancyDetailWithLedgerPage` with the Phase 6 `DepositCard` (`renderDepositSlot`)
 * while forwarding `renderLedgerSlot` and `renderDocumentsSlot` (for `M7-FE`).
 */
export function TenancyDetailWithSettlementPage({
  slots,
}: TenancyDetailWithSettlementPageProps = {}) {
  return (
    <TenancyDetailWithLedgerPage
      slots={{
        renderLedgerSlot: slots?.renderLedgerSlot,
        renderDocumentsSlot: slots?.renderDocumentsSlot,
        renderDepositSlot:
          slots?.renderDepositSlot ?? ((tenancy) => <DepositCard tenancy={tenancy} />),
      }}
    />
  );
}
