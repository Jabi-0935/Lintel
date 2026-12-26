import { forwardRef, type InputHTMLAttributes } from 'react';
import { Calendar } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from './Input';

export interface DatePickerProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string;
  helperText?: string;
  error?: string;
}

export const DatePicker = forwardRef<HTMLInputElement, DatePickerProps>(
  ({ className, ...props }, ref) => {
    return (
      <Input
        ref={ref}
        type="date"
        leftAdornment={<Calendar className="h-4 w-4 text-text-muted" aria-hidden="true" />}
        className={cn('tabular-nums', className)}
        {...props}
      />
    );
  }
);

DatePicker.displayName = 'DatePicker';
