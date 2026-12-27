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
              <label htmlFor={inputId} className="font-label text-sm font-medium text-on-surface">
                {label}
              </label>
            )}
            {labelRight}
          </div>
        )}

        <div
          className={cn(
            'relative flex items-center rounded border bg-surface-container-lowest transition-colors duration-state-change ease-state-change',
            'min-h-[44px]',
            error
              ? 'border-error focus-within:ring-2 focus-within:ring-error/25'
              : 'border-outline-variant hover:border-outline focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20',
            disabled && 'opacity-55 bg-surface-container-low'
          )}
        >
          {leftAdornment && (
            <span className="pl-3 text-on-surface-variant shrink-0 select-none">{leftAdornment}</span>
          )}
          <input
            ref={ref}
            id={inputId}
            disabled={disabled}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? errorId : helperText ? helperId : undefined}
            className={cn(
              'w-full min-h-[42px] bg-transparent px-3 py-2 font-body text-base sm:text-body-md text-on-surface placeholder:text-outline',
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
          <p id={errorId} role="alert" className="font-label text-label-sm text-error">
            {error}
          </p>
        ) : helperText ? (
          <p id={helperId} className="font-body text-label-sm text-on-surface-variant">
            {helperText}
          </p>
        ) : null}
      </div>
    );
  }
);

Input.displayName = 'Input';
