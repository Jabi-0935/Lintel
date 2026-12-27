import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useId, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  children,
  title,
  description,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const descId = useId();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-modal bg-on-surface/35 dark:bg-black/60 backdrop-blur-[1px] transition-opacity duration-surface-enter" />
      <DialogPrimitive.Content
        aria-describedby={description ? descId : undefined}
        className={cn(
          'fixed left-1/2 top-1/2 z-modal w-[calc(100%-2rem)] max-w-[520px] -translate-x-1/2 -translate-y-1/2',
          'rounded-md border border-outline-variant bg-surface-container-lowest p-6 shadow-lg',
          'max-h-[90dvh] overflow-y-auto focus:outline-none',
          className
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-4">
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
            aria-label="Close"
            className="flex h-10 w-10 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        </div>
        <div className="mt-4">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
