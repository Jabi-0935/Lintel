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
          'grid grid-cols-3 gap-1 rounded bg-surface-container-low p-1 border border-outline-variant',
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
                'flex min-h-[40px] items-center justify-center gap-1.5 rounded px-3 py-1.5 font-label text-label-lg transition-colors duration-state-change ease-state-change',
                active
                  ? 'bg-surface-container-lowest text-primary border border-outline-variant/70 font-semibold'
                  : 'text-on-surface-variant hover:text-on-surface'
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
        'flex h-11 w-11 lg:h-9 lg:w-9 items-center justify-center rounded border border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors duration-state-change ease-state-change',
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
