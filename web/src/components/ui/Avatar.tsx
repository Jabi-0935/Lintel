import { getInitials, cn } from '@/lib/utils';

export type AvatarSize = 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<AvatarSize, string> = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-14 w-14 text-base',
};

const TINTS = [
  'bg-surface-variant text-primary dark:bg-primary-container dark:text-on-primary-container',
  'bg-secondary-container/75 text-on-secondary-container',
  'bg-tertiary-container/15 text-tertiary dark:bg-tertiary-container dark:text-on-tertiary-container',
] as const;

function pickTint(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return TINTS[Math.abs(hash) % TINTS.length] ?? TINTS[0];
}

export interface AvatarProps {
  name: string;
  size?: AvatarSize;
  className?: string;
}

export function Avatar({ name, size = 'md', className }: AvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex items-center justify-center rounded-full font-label font-semibold shrink-0 select-none border border-outline-variant/40',
        SIZE_CLASSES[size],
        pickTint(name),
        className
      )}
    >
      {getInitials(name)}
    </span>
  );
}
