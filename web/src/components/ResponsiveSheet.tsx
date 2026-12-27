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
          <DialogPrimitive.Overlay className="fixed inset-0 z-modal bg-on-surface/35 dark:bg-black/60 backdrop-blur-[1px]" />
          <DialogPrimitive.Content
            aria-describedby={description ? descId : undefined}
            className={cn(
              'fixed left-1/2 top-1/2 z-modal w-[calc(100%-2rem)] max-w-[520px] -translate-x-1/2 -translate-y-1/2',
              'rounded-md border border-outline-variant bg-surface-container-lowest shadow-lg focus:outline-none',
              'flex max-h-[90dvh] flex-col',
              className
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-outline-variant px-6 py-4">
              <div className="min-w-0">
                <DialogPrimitive.Title className="font-headline text-headline-md text-on-surface">
                  {title}
                </DialogPrimitive.Title>
                {description && (
                  <DialogPrimitive.Description
                    id={descId}
                    className="mt-1 font-body text-body-md text-on-surface-variant"
                  >
                    {description}
                  </DialogPrimitive.Description>
                )}
              </div>
              <DialogPrimitive.Close
                aria-label="Close sheet"
                className="flex h-10 w-10 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </DialogPrimitive.Close>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-4">{children}</div>
            {footer && (
              <div className="border-t border-outline-variant bg-surface-container-low px-6 py-4 rounded-b-md">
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
        <Drawer.Overlay className="fixed inset-0 z-sheet bg-on-surface/35 dark:bg-black/60" />
        <Drawer.Content
          aria-describedby={description ? descId : undefined}
          className={cn(
            'fixed inset-x-0 bottom-0 z-sheet flex max-h-[90dvh] flex-col rounded-t-lg border-t border-outline-variant bg-surface-container-lowest shadow-lg focus:outline-none',
            className
          )}
        >
          <div className="px-4 pt-3 pb-2 border-b border-outline-variant">
            <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-outline-variant" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Drawer.Title className="font-headline text-title-lg text-on-surface">
                  {title}
                </Drawer.Title>
                {description && (
                  <Drawer.Description
                    id={descId}
                    className="mt-0.5 font-body text-label-sm text-on-surface-variant"
                  >
                    {description}
                  </Drawer.Description>
                )}
              </div>
              <button
                type="button"
                aria-label="Close sheet"
                onClick={() => onOpenChange(false)}
                className="flex h-11 w-11 -mr-2 -mt-2 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-4">{children}</div>
          {footer && (
            <div className="border-t border-outline-variant bg-surface-container-low px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              {footer}
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
