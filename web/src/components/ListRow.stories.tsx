import type { Meta, StoryObj } from '@storybook/react';
import { ListRow } from './ListRow';
import { MoneyText } from './MoneyText';
import { StatusChip } from './StatusChip';
import { Avatar } from './ui/Avatar';

const meta: Meta<typeof ListRow> = {
  title: 'Primitives/ListRow',
  component: ListRow,
};

export default meta;
type Story = StoryObj<typeof ListRow>;

export const SwipeableTenantRows: Story = {
  render: () => (
    <div className="max-w-md overflow-hidden rounded-lg border border-border divide-y divide-border">
      <ListRow
        leading={<Avatar name="Ananya Sharma" />}
        title="Flat 2A · Ananya Sharma"
        subtitle="Due 05 Mar · Sunrise Apartments"
        trailing={
          <div className="flex flex-col items-end gap-1">
            <MoneyText paise={1850000} size="sm" />
            <StatusChip status="overdue" />
          </div>
        }
        swipeActions={[
          { label: 'Pay', tone: 'success', onClick: () => undefined },
          { label: 'Edit', tone: 'primary', onClick: () => undefined },
        ]}
        onClick={() => undefined}
      />
      <ListRow
        leading={<Avatar name="Rohan Mehta" />}
        title="Flat 3B · Rohan Mehta"
        subtitle="Paid 02 Mar · UPI"
        trailing={
          <div className="flex flex-col items-end gap-1">
            <MoneyText paise={2200000} size="sm" tone="positive" />
            <StatusChip status="paid" />
          </div>
        }
        showChevron
        onClick={() => undefined}
      />
    </div>
  ),
};
