import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Drawer } from 'vaul';
import { cn, useIsDesktop } from '@/lib/utils';

export interface ResponsiveSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

export function ResponsiveSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: ResponsiveSheetProps) {
  const isDesktop = useIsDesktop();
  const descId = useId();

  if (isDesktop) {
    return (
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-modal bg-neutral-950/55 backdrop-blur-[2px]" />
          <DialogPrimitive.Content
            aria-describedby={description ? descId : undefined}
            className={cn(
              'fixed left-1/2 top-1/2 z-modal w-[calc(100%-2rem)] max-w-[520px] -translate-x-1/2 -translate-y-1/2',
              'rounded-xl border border-border bg-surface shadow-lg focus:outline-none',
              'flex max-h-[90dvh] flex-col',
              className
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
              <div className="min-w-0">
                <DialogPrimitive.Title className="text-lg font-semibold text-text">
                  {title}
                </DialogPrimitive.Title>
                {description && (
                  <DialogPrimitive.Description id={descId} className="mt-1 text-sm text-text-muted">
                    {description}
                  </DialogPrimitive.Description>
                )}
              </div>
              <DialogPrimitive.Close
                aria-label="Close sheet"
                className="flex h-11 w-11 lg:h-10 lg:w-10 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </DialogPrimitive.Close>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-4">{children}</div>
            {footer && (
              <div className="border-t border-border bg-surface px-6 py-4 rounded-b-xl">
                {footer}
              </div>
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    );
  }

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-sheet bg-neutral-950/45" />
        <Drawer.Content
          aria-describedby={description ? descId : undefined}
          className={cn(
            'fixed inset-x-0 bottom-0 z-sheet flex max-h-[90dvh] flex-col rounded-t-xl border-t border-border bg-surface shadow-lg focus:outline-none',
            className
          )}
        >
          <div className="px-4 pt-3 pb-2 border-b border-border">
            <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-border-strong/50" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Drawer.Title className="text-base font-semibold text-text">{title}</Drawer.Title>
                {description && (
                  <Drawer.Description id={descId} className="mt-0.5 text-xs text-text-muted">
                    {description}
                  </Drawer.Description>
                )}
              </div>
              <button
                type="button"
                aria-label="Close sheet"
                onClick={() => onOpenChange(false)}
                className="flex h-11 w-11 -mr-2 -mt-2 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-4">{children}</div>
          {footer && (
            <div className="border-t border-border bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              {footer}
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
