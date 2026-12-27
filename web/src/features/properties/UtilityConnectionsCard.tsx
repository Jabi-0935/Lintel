import { useState } from 'react';
import { Check, Copy, Droplets, Landmark, Plus, Zap } from 'lucide-react';
import { useToast } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/utils';
import {
  UTILITY_TYPES,
  UTILITY_TYPE_LABELS,
  type UtilityConnection,
  type UtilityType,
} from './schemas';

const UTILITY_ICONS: Record<UtilityType, typeof Zap> = {
  electricity: Zap,
  water: Droplets,
  municipal: Landmark,
};

const ICON_TONE: Record<UtilityType, string> = {
  electricity: 'bg-due-container text-due-on-container',
  water: 'bg-tertiary-container/15 text-tertiary dark:bg-tertiary-container dark:text-on-tertiary-container',
  municipal: 'bg-secondary-container/60 text-on-secondary-container',
};

export interface UtilityConnectionsCardProps {
  title?: string;
  connections: UtilityConnection[];
  inheritedLabel?: string;
  showMissingTypes?: boolean;
  onEdit?: () => void;
  onAddType?: (type: UtilityType) => void;
  className?: string;
}

export function UtilityConnectionsCard({
  title = 'Utility Connections',
  connections,
  inheritedLabel,
  showMissingTypes = false,
  onEdit,
  onAddType,
  className,
}: UtilityConnectionsCardProps) {
  const { toast } = useToast();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (value: string, label: string, key: string) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
      }
      setCopiedKey(key);
      toast({ title: `Copied ${label}`, description: value, tone: 'success' });
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2200);
    } catch {
      toast({ title: 'Unable to copy', description: value, tone: 'error' });
    }
  };

  const rowsToRender = showMissingTypes
    ? UTILITY_TYPES.map((type) => ({
        type,
        conn: connections.find((c) => c.type === type) ?? null,
      }))
    : connections.map((conn) => ({ type: conn.type, conn }));

  return (
    <Card className={cn('space-y-3', className)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-headline text-title-md text-on-surface">{title}</h2>
        {onEdit && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onEdit}
            className="min-h-[44px] lg:min-h-[32px] h-auto py-1.5 px-2.5 text-primary"
          >
            {connections.length > 0 ? 'Edit' : 'Add meter'}
          </Button>
        )}
      </div>

      {rowsToRender.length === 0 ? (
        <div className="rounded border border-dashed border-outline-variant bg-surface-container-low px-4 py-4 text-center">
          <p className="font-body text-label-sm text-on-surface-variant">
            No utility meters or consumer numbers added yet.
          </p>
          {onEdit && (
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onEdit}
            >
              Add meter number
            </Button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-outline-variant border-y border-outline-variant">
          {rowsToRender.map(({ type, conn }) => {
            const Icon = UTILITY_ICONS[type];
            const copyableValue = conn?.meter_number || conn?.consumer_number || '';
            const copyLabel = conn?.meter_number ? 'meter number' : 'consumer number';
            const key = `${type}:${copyableValue}`;

            if (!conn) {
              return (
                <div
                  key={type}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded shrink-0',
                        ICON_TONE[type]
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="font-title text-body-md font-medium text-on-surface">
                        {UTILITY_TYPE_LABELS[type]}
                      </p>
                      <p className="font-body text-label-sm text-on-surface-variant truncate">
                        {inheritedLabel ?? 'Not configured'}
                      </p>
                    </div>
                  </div>
                  {(onAddType || onEdit) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0 text-primary"
                      onClick={() => (onAddType ? onAddType(type) : onEdit?.())}
                    >
                      Add
                    </Button>
                  )}
                </div>
              );
            }

            const titleParts = [UTILITY_TYPE_LABELS[type], conn.provider].filter(Boolean);

            return (
              <div
                key={type}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded shrink-0',
                      ICON_TONE[type]
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-title text-body-md font-medium text-on-surface truncate">
                      {titleParts.join(' · ')}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-body text-label-sm text-on-surface-variant">
                      {conn.consumer_number && (
                        <span>
                          Consumer:{' '}
                          <span className="font-mono text-mono-sm font-medium text-on-surface tabular-nums">
                            {conn.consumer_number}
                          </span>
                        </span>
                      )}
                      {conn.meter_number && (
                        <span>
                          Meter:{' '}
                          <span className="font-mono text-mono-sm font-medium text-on-surface tabular-nums">
                            {conn.meter_number}
                          </span>
                        </span>
                      )}
                      {!conn.consumer_number && !conn.meter_number && conn.notes && (
                        <span className="truncate">{conn.notes}</span>
                      )}
                    </div>
                  </div>
                </div>

                {copyableValue && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Copy ${UTILITY_TYPE_LABELS[type]} ${copyLabel}`}
                    onClick={() => void handleCopy(copyableValue, copyLabel, key)}
                    leftIcon={
                      copiedKey === key ? (
                        <Check className="h-3.5 w-3.5 text-paid" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )
                    }
                    className="shrink-0 text-primary"
                  >
                    {copiedKey === key ? 'Copied' : 'Copy'}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
