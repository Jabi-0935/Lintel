import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leftAdornment?: ReactNode;
  rightAdornment?: ReactNode;
  labelRight?: ReactNode;
  containerClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      containerClassName,
      label,
      helperText,
      error,
      leftAdornment,
      rightAdornment,
      labelRight,
      id,
      disabled,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const errorId = `${inputId}-error`;
    const helperId = `${inputId}-helper`;

    return (
      <div className={cn('flex flex-col gap-1.5', containerClassName)}>
        {(label || labelRight) && (
          <div className="flex items-center justify-between gap-2">
            {label && (
              <label htmlFor={inputId} className="text-sm font-medium text-text">
                {label}
              </label>
            )}
            {labelRight}
          </div>
        )}

        <div
          className={cn(
            'relative flex items-center rounded-md border bg-surface transition-colors duration-fast',
            'min-h-[44px]',
            error
              ? 'border-danger focus-within:ring-2 focus-within:ring-danger/30'
              : 'border-border-strong/80 hover:border-border-strong focus-within:border-primary focus-within:ring-2 focus-within:ring-focus-ring/25',
            disabled && 'opacity-50 bg-surface-muted'
          )}
        >
          {leftAdornment && (
            <span className="pl-3 text-text-muted shrink-0 select-none">{leftAdornment}</span>
          )}
          <input
            ref={ref}
            id={inputId}
            disabled={disabled}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? errorId : helperText ? helperId : undefined}
            className={cn(
              'w-full min-h-[42px] bg-transparent px-3 py-2 text-base sm:text-sm text-text placeholder:text-text-subtle',
              'focus:outline-none disabled:cursor-not-allowed',
              leftAdornment && 'pl-2',
              rightAdornment && 'pr-2',
              className
            )}
            {...props}
          />
          {rightAdornment && (
            <span className="pr-2 flex items-center shrink-0">{rightAdornment}</span>
          )}
        </div>

        {error ? (
          <p id={errorId} role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        ) : helperText ? (
          <p id={helperId} className="text-xs text-text-muted">
            {helperText}
          </p>
        ) : null}
      </div>
    );
  }
);

Input.displayName = 'Input';
