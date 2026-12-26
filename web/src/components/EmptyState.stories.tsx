import type { Meta, StoryObj } from '@storybook/react';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { OfflineBanner } from './OfflineBanner';
import { PageSkeleton } from './Skeletons';
import { Button } from './ui/Button';

const meta: Meta = {
  title: 'Primitives/States',
};

export default meta;
type Story = StoryObj;

export const Empty: Story = {
  render: () => (
    <EmptyState
      title="Add your first property"
      description="Start by adding an apartment building, independent house, or villa, then add flats and tenants."
      action={<Button>+ Add property</Button>}
    />
  ),
};

export const Error: Story = {
  render: () => (
    <ErrorState
      title="Couldn't load properties"
      message="Network timeout while reaching server."
      requestId="req_94a1c"
      onRetry={() => undefined}
    />
  ),
};

export const Loading: Story = {
  render: () => <PageSkeleton />,
};

export const Offline: Story = {
  render: () => <OfflineBanner forceShow onRetry={() => undefined} />,
};
