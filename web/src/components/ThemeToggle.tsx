import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePreference } from '@/lib/theme';
import { cn } from '@/lib/utils';

export interface ThemeToggleProps {
  variant?: 'icon' | 'segmented';
  className?: string;
}

const SEGMENTS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function ThemeToggle({ variant = 'icon', className }: ThemeToggleProps) {
  const { theme, resolvedTheme, setTheme } = useTheme();

  if (variant === 'segmented') {
    return (
      <div
        role="radiogroup"
        aria-label="Appearance theme"
        className={cn(
          'grid grid-cols-3 gap-1 rounded-lg bg-surface-muted p-1 border border-border',
          className
        )}
      >
        {SEGMENTS.map((seg) => {
          const active = theme === seg.value;
          const Icon = seg.icon;
          return (
            <button
              key={seg.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setTheme(seg.value)}
              className={cn(
                'flex min-h-[40px] items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-all duration-fast',
                active
                  ? 'bg-surface text-text shadow-sm font-semibold'
                  : 'text-text-muted hover:text-text'
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{seg.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const nextTheme: ThemePreference = resolvedTheme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      aria-label={`Switch to ${nextTheme} theme`}
      title={`Switch to ${nextTheme} theme`}
      onClick={() => setTheme(nextTheme)}
      className={cn(
        'flex h-11 w-11 lg:h-9 lg:w-9 items-center justify-center rounded-md border border-border bg-surface text-text-muted hover:bg-surface-muted hover:text-text transition-colors',
        className
      )}
    >
      {resolvedTheme === 'dark' ? (
        <Sun className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4" aria-hidden="true" />
      )}
    </button>
  );
}
