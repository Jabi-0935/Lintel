import type { Meta, StoryObj } from '@storybook/react';
import { MoneyText } from './MoneyText';

const meta: Meta<typeof MoneyText> = {
  title: 'Primitives/MoneyText',
  component: MoneyText,
};

export default meta;
type Story = StoryObj<typeof MoneyText>;

export const ScalesAndTones: Story = {
  render: () => (
    <div className="space-y-3">
      <div className="flex items-center gap-4">
        <MoneyText paise={14850000} size="hero" />
        <MoneyText paise={1250050} size="lg" tone="positive" showSign />
      </div>
      <div className="flex items-center gap-4">
        <MoneyText paise={850000} size="md" tone="danger" />
        <MoneyText paise={125000} size="sm" tone="muted" />
      </div>
    </div>
  ),
};
