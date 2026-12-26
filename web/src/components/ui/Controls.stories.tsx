import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Avatar } from './Avatar';
import { Badge } from './Badge';
import { Button } from './Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './Card';
import { DatePicker } from './DatePicker';
import { Input } from './Input';
import { MoneyInput } from './MoneyInput';
import { SearchInput } from './SearchInput';
import { Select } from './Select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './Tabs';
import { TimelineRow } from './TimelineRow';

const meta: Meta = {
  title: 'UI/Controls & Inputs',
};

export default meta;
type Story = StoryObj;

export const Buttons: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      <Button variant="primary">Primary</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="destructive">Destructive</Button>
      <Button variant="primary" loading>
        Saving
      </Button>
      <Button variant="primary" disabled>
        Disabled
      </Button>
      <Button variant="primary" size="lg">
        Large CTA
      </Button>
    </div>
  ),
};

export const InputsAndMoney: Story = {
  render: function InputsStory() {
    const [paise, setPaise] = useState<number | null>(1250000);
    const [unit, setUnit] = useState('2a');
    const [query, setQuery] = useState('');
    const [date, setDate] = useState('2026-03-05');

    return (
      <div className="max-w-md space-y-4">
        <Input label="Property name" placeholder="Sunrise Apartments" />
        <Input label="Email" defaultValue="invalid-email" error="Enter a valid email address" />
        <MoneyInput
          label="Monthly rent"
          valuePaise={paise}
          onChangePaise={setPaise}
          helperText={`Stored value: ${paise ?? 0} paise`}
        />
        <Select
          label="Select flat"
          value={unit}
          onChange={setUnit}
          options={[
            { value: '1a', label: 'Flat 1A', description: '2BHK · Occupied' },
            { value: '2a', label: 'Flat 2A', description: '2BHK · Vacant' },
            { value: '3b', label: 'Flat 3B', description: '3BHK · Maintenance' },
          ]}
        />
        <DatePicker label="Move-in date" value={date} onChange={(e) => setDate(e.target.value)} />
        <SearchInput value={query} onChange={setQuery} placeholder="Search tenants or flats..." />
      </div>
    );
  },
};

export const DataDisplay: Story = {
  render: () => (
    <div className="max-w-md space-y-4">
      <div className="flex items-center gap-3">
        <Avatar name="Vikram Rao" size="sm" />
        <Avatar name="Ananya Sharma" size="md" />
        <Avatar name="Rohan Mehta" size="lg" />
        <Badge tone="danger">3 Overdue</Badge>
        <Badge tone="primary">12 Flats</Badge>
      </div>

      <Tabs defaultValue="overdue">
        <TabsList>
          <TabsTrigger value="overdue">Overdue</TabsTrigger>
          <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
          <TabsTrigger value="paid">Paid</TabsTrigger>
        </TabsList>
        <TabsContent value="overdue">
          <Card>
            <CardHeader>
              <CardTitle>Rent Ledger</CardTitle>
              <CardDescription>Audit timeline for Flat 2A</CardDescription>
            </CardHeader>
            <CardContent>
              <TimelineRow
                date="2026-03-01"
                title="March Rent Generated"
                subtitle="Period 01 Mar – 31 Mar"
                tone="primary"
              />
              <TimelineRow
                date="2026-03-04"
                title="UPI Payment Recorded"
                subtitle="Ref: UPI-48291"
                tone="success"
                isEdited
                isLast
              />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="upcoming">
          <Card>Upcoming dues appear here.</Card>
        </TabsContent>
        <TabsContent value="paid">
          <Card>Settled charges appear here.</Card>
        </TabsContent>
      </Tabs>
    </div>
  ),
};
