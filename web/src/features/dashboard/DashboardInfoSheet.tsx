import { Info } from 'lucide-react';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { Button } from '@/components/ui/Button';

export interface DashboardInfoSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const METRIC_DEFINITIONS = [
  {
    term: 'Collected',
    definition:
      'Sum of confirmed, non-cancelled payments with a payment date (paid_on) inside the selected month.',
  },
  {
    term: 'Expected',
    definition:
      'Sum of all non-cancelled rent, utility, and manual charges whose due date falls inside the selected month.',
  },
  {
    term: 'Pending',
    definition:
      'Remaining unpaid balance across charges due in the selected month (always 0 or greater).',
  },
  {
    term: 'Overdue',
    definition:
      'Total unpaid balance across all non-cancelled charges that are past their due date plus tenancy grace days.',
  },
  {
    term: 'Credit',
    definition:
      'Unallocated advance payments across tenancies that will auto-apply FIFO to upcoming charges.',
  },
  {
    term: 'Occupancy',
    definition:
      'Occupied flats (with an active tenancy) out of total non-archived flats. Vacant and maintenance flats are counted separately.',
  },
  {
    term: 'Deposits Held & Owner-Absorbed Bills',
    definition:
      'Received security deposits across active unsettled tenancies, and utility bill amounts absorbed by the owner in the selected month.',
  },
] as const;

export function DashboardInfoSheet({ open, onOpenChange }: DashboardInfoSheetProps) {
  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="How dashboard numbers are calculated"
      description="All totals match your tenancy ledgers to the exact paisa."
      footer={
        <Button type="button" className="w-full" onClick={() => onOpenChange(false)}>
          Got it
        </Button>
      }
    >
      <div className="space-y-3" data-testid="dashboard-info-content">
        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-subtle p-3 text-xs text-text-muted">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <p>
            When you filter by a property, every metric and list updates for that property&apos;s
            units and tenancies. Business dates use Asia/Kolkata (IST).
          </p>
        </div>

        <dl className="divide-y divide-border rounded-lg border border-border bg-surface">
          {METRIC_DEFINITIONS.map((item) => (
            <div key={item.term} className="px-3.5 py-2.5">
              <dt className="text-xs font-semibold text-text">{item.term}</dt>
              <dd className="mt-0.5 text-xs leading-relaxed text-text-muted">{item.definition}</dd>
            </div>
          ))}
        </dl>
      </div>
    </ResponsiveSheet>
  );
}
