import { Droplets, Landmark, Zap } from 'lucide-react';
import {
  useWatch,
  type Control,
  type FieldErrors,
  type FieldValues,
  type Path,
  type UseFormRegister,
} from 'react-hook-form';
import { Input } from '@/components/ui/Input';
import {
  UTILITY_TYPES,
  UTILITY_TYPE_LABELS,
  type UtilityConnectionFormRow,
  type UtilityType,
} from './schemas';

const UTILITY_ICONS: Record<UtilityType, typeof Zap> = {
  electricity: Zap,
  water: Droplets,
  municipal: Landmark,
};

const UTILITY_HINTS: Record<UtilityType, { provider: string; consumer: string; meter: string }> = {
  electricity: {
    provider: 'e.g. BESCOM, MSEDCL',
    consumer: 'Consumer / CA number',
    meter: 'Meter serial no.',
  },
  water: {
    provider: 'e.g. BWSSB, Sub-meter',
    consumer: 'Consumer / RR number',
    meter: 'Water meter no.',
  },
  municipal: {
    provider: 'e.g. BBMP, BMC',
    consumer: 'Property Tax / PID no.',
    meter: 'Reference no. (optional)',
  },
};

export interface UtilityConnectionsEditorProps<
  TFieldValues extends FieldValues & { utility_connections: UtilityConnectionFormRow[] },
> {
  control: Control<TFieldValues>;
  register: UseFormRegister<TFieldValues>;
  errors?: FieldErrors<{ utility_connections: UtilityConnectionFormRow[] }>;
  title?: string;
  description?: string;
}

export function UtilityConnectionsEditor<
  TFieldValues extends FieldValues & { utility_connections: UtilityConnectionFormRow[] },
>({
  control,
  register,
  errors,
  title = 'Utility Connections',
  description = 'Fixed meter & consumer numbers (at most one per type).',
}: UtilityConnectionsEditorProps<TFieldValues>) {
  const watched = useWatch({
    control,
    name: 'utility_connections' as Path<TFieldValues>,
  }) as UtilityConnectionFormRow[] | undefined;

  return (
    <div className="space-y-3">
      <div>
        <h3 className="font-title text-body-md font-semibold text-on-surface">{title}</h3>
        <p className="font-body text-label-sm text-on-surface-variant">{description}</p>
      </div>

      <div className="space-y-3">
        {UTILITY_TYPES.map((type, idx) => {
          const Icon = UTILITY_ICONS[type];
          const hint = UTILITY_HINTS[type];
          const rowErrors = errors?.utility_connections?.[idx];
          const rowValue = watched?.[idx];
          const hasAnyValue = Boolean(
            rowValue?.provider || rowValue?.consumer_number || rowValue?.meter_number
          );

          return (
            <div
              key={type}
              className="rounded border border-outline-variant bg-surface-container-low p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded bg-surface-variant text-primary dark:bg-primary-container dark:text-on-primary-container">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="font-title text-body-md font-semibold text-on-surface">
                    {UTILITY_TYPE_LABELS[type]}
                  </span>
                </div>
                {hasAnyValue && (
                  <span className="rounded bg-paid-container px-2 py-0.5 font-label text-[11px] font-medium text-paid-on-container">
                    Configured
                  </span>
                )}
              </div>

              <input
                type="hidden"
                {...register(`utility_connections.${idx}.type` as Path<TFieldValues>)}
                value={type}
              />

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <Input
                  label="Provider"
                  placeholder={hint.provider}
                  error={rowErrors?.provider?.message}
                  {...register(`utility_connections.${idx}.provider` as Path<TFieldValues>)}
                />
                <Input
                  label="Consumer no."
                  placeholder={hint.consumer}
                  className="font-mono text-xs sm:text-sm tabular-nums"
                  error={rowErrors?.consumer_number?.message}
                  {...register(`utility_connections.${idx}.consumer_number` as Path<TFieldValues>)}
                />
                <Input
                  label="Meter no."
                  placeholder={hint.meter}
                  className="font-mono text-xs sm:text-sm tabular-nums"
                  error={rowErrors?.meter_number?.message}
                  {...register(`utility_connections.${idx}.meter_number` as Path<TFieldValues>)}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
