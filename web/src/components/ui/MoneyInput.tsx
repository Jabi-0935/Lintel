import { forwardRef, useEffect, useState, type InputHTMLAttributes } from 'react';
import { paiseToRupeeInput, parseRupeesToPaise } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Input } from './Input';

export interface MoneyInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type'
> {
  label?: string;
  helperText?: string;
  error?: string;
  valuePaise: number | null;
  onChangePaise: (paise: number | null) => void;
}

export const MoneyInput = forwardRef<HTMLInputElement, MoneyInputProps>(
  ({ valuePaise, onChangePaise, className, placeholder = '0', ...props }, ref) => {
    const [text, setText] = useState<string>(() =>
      valuePaise !== null && valuePaise > 0 ? paiseToRupeeInput(valuePaise) : ''
    );
    const [focused, setFocused] = useState(false);

    useEffect(() => {
      if (!focused) {
        setText(valuePaise !== null && valuePaise > 0 ? paiseToRupeeInput(valuePaise) : '');
      }
    }, [valuePaise, focused]);

    return (
      <Input
        ref={ref}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        leftAdornment={<span className="font-mono text-sm font-semibold text-on-surface-variant">₹</span>}
        className={cn('font-mono tabular-nums font-semibold', className)}
        onFocus={(e) => {
          setFocused(true);
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          const parsed = parseRupeesToPaise(text);
          if (parsed !== null) {
            setText(paiseToRupeeInput(parsed));
          }
          props.onBlur?.(e);
        }}
        onChange={(e) => {
          const next = e.target.value;
          if (/^[0-9,]*\.?[0-9]{0,2}$/.test(next)) {
            setText(next);
            onChangePaise(parseRupeesToPaise(next));
          }
        }}
        {...props}
      />
    );
  }
);

MoneyInput.displayName = 'MoneyInput';
