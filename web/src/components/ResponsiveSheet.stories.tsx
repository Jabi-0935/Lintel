import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { ResponsiveSheet } from './ResponsiveSheet';
import { Button } from './ui/Button';
import { MoneyInput } from './ui/MoneyInput';

const meta: Meta<typeof ResponsiveSheet> = {
  title: 'Primitives/ResponsiveSheet',
  component: ResponsiveSheet,
};

export default meta;
type Story = StoryObj<typeof ResponsiveSheet>;

export const InteractiveSheet: Story = {
  render: function SheetStory() {
    const [open, setOpen] = useState(false);
    const [paise, setPaise] = useState<number | null>(1500000);

    return (
      <>
        <Button onClick={() => setOpen(true)}>Open ResponsiveSheet</Button>
        <ResponsiveSheet
          open={open}
          onOpenChange={setOpen}
          title="Record payment"
          description="Drawer on mobile (<1024px), modal Dialog on desktop."
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={() => setOpen(false)}>Save payment</Button>
            </div>
          }
        >
          <MoneyInput label="Amount received" valuePaise={paise} onChangePaise={setPaise} />
        </ResponsiveSheet>
      </>
    );
  },
};
