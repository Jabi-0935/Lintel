import { useId, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Drawer } from 'vaul';
import { cn, useIsDesktop } from '@/lib/utils';
import * as DialogPrimitive from '@radix-ui/react-dialog';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

export interface SelectProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  error?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function Select({
  label,
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  error,
  disabled = false,
  id,
  className,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const isDesktop = useIsDesktop();
  const selected = options.find((o) => o.value === value);

  const optionList = (
    <div role="listbox" aria-labelledby={selectId} className="flex flex-col gap-1">
      {options.map((opt) => {
        const isSelected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="option"
            aria-selected={isSelected}
            onClick={() => {
              onChange(opt.value);
              setOpen(false);
            }}
            className={cn(
              'flex min-h-[44px] w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left transition-colors',
              isSelected
                ? 'bg-primary-soft text-primary-soft-text font-semibold'
                : 'text-text hover:bg-surface-muted'
            )}
          >
            <div className="min-w-0">
              <div className="text-sm truncate">{opt.label}</div>
              {opt.description && (
                <div className="text-xs text-text-muted truncate">{opt.description}</div>
              )}
            </div>
            {isSelected && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );

  const trigger = (
    <button
      id={selectId}
      type="button"
      disabled={disabled}
      aria-expanded={open}
      aria-haspopup="listbox"
      onClick={() => setOpen(true)}
      className={cn(
        'flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md border bg-surface px-3 py-2 text-left text-base sm:text-sm transition-colors',
        error
          ? 'border-danger focus-visible:ring-2 focus-visible:ring-danger/30'
          : 'border-border-strong/80 hover:border-border-strong focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-focus-ring/25',
        disabled && 'opacity-50 bg-surface-muted cursor-not-allowed',
        className
      )}
    >
      <span className={cn('truncate', !selected && 'text-text-subtle')}>
        {selected ? selected.label : placeholder}
      </span>
      <ChevronDown className="h-4 w-4 text-text-muted shrink-0" aria-hidden="true" />
    </button>
  );

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={selectId} className="text-sm font-medium text-text">
          {label}
        </label>
      )}
      {trigger}
      {error && (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      )}

      {isDesktop ? (
        <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-modal bg-neutral-950/50" />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              className="fixed left-1/2 top-1/2 z-modal w-[calc(100%-2rem)] max-w-[400px] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-surface p-4 shadow-lg focus:outline-none"
            >
              <DialogPrimitive.Title className="mb-3 text-sm font-semibold text-text">
                {label ?? placeholder}
              </DialogPrimitive.Title>
              <div className="max-h-[60dvh] overflow-y-auto">{optionList}</div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      ) : (
        <Drawer.Root open={open} onOpenChange={setOpen}>
          <Drawer.Portal>
            <Drawer.Overlay className="fixed inset-0 z-sheet bg-neutral-950/45" />
            <Drawer.Content
              aria-describedby={undefined}
              className="fixed inset-x-0 bottom-0 z-sheet rounded-t-xl border-t border-border bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg focus:outline-none"
            >
              <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-border-strong/50" />
              <Drawer.Title className="mb-3 text-base font-semibold text-text">
                {label ?? placeholder}
              </Drawer.Title>
              <div className="max-h-[60dvh] overflow-y-auto">{optionList}</div>
            </Drawer.Content>
          </Drawer.Portal>
        </Drawer.Root>
      )}
    </div>
  );
}
