import type { Meta, StoryObj } from '@storybook/react';
import { StatCard } from './StatCard';

const meta: Meta<typeof StatCard> = {
  title: 'Primitives/StatCard',
  component: StatCard,
};

export default meta;
type Story = StoryObj<typeof StatCard>;

export const DashboardMetrics: Story = {
  render: () => (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <StatCard label="Collected this month" moneyPaise={14850000} sublabel="10 of 12 flats" />
      <StatCard label="Overdue" moneyPaise={2400000} tone="danger" sublabel="2 tenancies" />
      <StatCard label="Occupancy" value="10 / 12" sublabel="3 properties" />
    </div>
  ),
};
