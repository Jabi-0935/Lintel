import type { Meta, StoryObj } from '@storybook/react';
import { PageHeader } from './PageHeader';
import { Stepper } from './Stepper';
import { StickyActionBar } from './StickyActionBar';
import { ThemeToggle } from './ThemeToggle';
import { useToast } from './Toast';
import { Button } from './ui/Button';

const meta: Meta = {
  title: 'Primitives/NavigationAndFeedback',
};

export default meta;
type Story = StoryObj;

export const HeaderStepperThemeToast: Story = {
  render: function NavigationStory() {
    const { toast } = useToast();
    return (
      <div className="space-y-6 pb-20">
        <PageHeader
          title="Create Tenancy"
          subtitle="Sunrise Apartments · Flat 2A"
          actions={<ThemeToggle variant="icon" />}
        />

        <Stepper
          currentStep={1}
          steps={[
            { id: 'flat', label: 'Flat' },
            { id: 'tenant', label: 'Tenant' },
            { id: 'terms', label: 'Terms' },
            { id: 'review', label: 'Review' },
          ]}
        />

        <ThemeToggle variant="segmented" />

        <Button
          onClick={() =>
            toast({
              title: 'Payment recorded',
              description: '₹15,000 allocated to March rent.',
              tone: 'success',
            })
          }
        >
          Trigger Toast
        </Button>

        <StickyActionBar withTabBarOffset={false}>
          <Button variant="secondary" className="flex-1">
            Back
          </Button>
          <Button className="flex-1">Continue</Button>
        </StickyActionBar>
      </div>
    );
  },
};
