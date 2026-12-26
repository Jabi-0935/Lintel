import { useEffect, useState, type InputHTMLAttributes } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SearchInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'onChange' | 'value'
> {
  value: string;
  onChange: (value: string) => void;
  onDebouncedChange?: (value: string) => void;
  debounceMs?: number;
  containerClassName?: string;
}

export function SearchInput({
  value,
  onChange,
  onDebouncedChange,
  debounceMs = 250,
  placeholder = 'Search...',
  className,
  containerClassName,
  'aria-label': ariaLabel = 'Search',
  ...props
}: SearchInputProps) {
  const [internal, setInternal] = useState(value);

  useEffect(() => {
    setInternal(value);
  }, [value]);

  useEffect(() => {
    if (!onDebouncedChange) return;
    const handle = window.setTimeout(() => {
      onDebouncedChange(internal);
    }, debounceMs);
    return () => window.clearTimeout(handle);
  }, [internal, debounceMs, onDebouncedChange]);

  return (
    <div
      className={cn(
        'relative flex items-center min-h-[44px] rounded-md border border-border-strong/80 hover:border-border-strong bg-surface transition-colors',
        'focus-within:border-primary focus-within:ring-2 focus-within:ring-focus-ring/25',
        containerClassName
      )}
    >
      <Search className="ml-3 h-4 w-4 text-text-muted shrink-0" aria-hidden="true" />
      <input
        type="search"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          setInternal(e.target.value);
          onChange(e.target.value);
        }}
        className={cn(
          'w-full min-h-[42px] bg-transparent px-2.5 text-base sm:text-sm text-text placeholder:text-text-subtle focus:outline-none',
          '[&::-webkit-search-cancel-button]:hidden',
          className
        )}
        {...props}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setInternal('');
            onChange('');
            onDebouncedChange?.('');
          }}
          className="flex h-11 w-11 items-center justify-center text-text-muted hover:text-text shrink-0"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
