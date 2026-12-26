import type { Meta, StoryObj } from '@storybook/react';
import { StatusChip } from './StatusChip';

const meta: Meta<typeof StatusChip> = {
  title: 'Primitives/StatusChip',
  component: StatusChip,
};

export default meta;
type Story = StoryObj<typeof StatusChip>;

export const AllStatuses: Story = {
  render: () => (
    <div className="flex flex-wrap gap-2">
      <StatusChip status="paid" />
      <StatusChip status="partial" />
      <StatusChip status="due" />
      <StatusChip status="overdue" />
      <StatusChip status="vacant" />
      <StatusChip status="occupied" />
      <StatusChip status="maintenance" />
    </div>
  ),
};
