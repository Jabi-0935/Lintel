import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { LintelMark } from '@/app/DesktopShell';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { isApiError } from '@/lib/apiClient';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { AuthLayout } from './AuthLayout';

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name (at least 2 characters)'),
  email: z.string().trim().email('Enter a valid email address'),
  phone: z.string().trim().optional(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type RegisterValues = z.infer<typeof registerSchema>;

function evaluatePasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  barClass: string;
  textClass: string;
} {
  if (!password) {
    return {
      score: 0,
      label: 'Use 8+ characters',
      barClass: 'bg-border',
      textClass: 'text-text-muted',
    };
  }
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password) || /[^A-Za-z0-9]/.test(password)) score += 1;

  const clamped = Math.max(1, Math.min(4, score)) as 1 | 2 | 3 | 4;
  if (clamped === 1) {
    return {
      score: 1,
      label: `Weak password · ${password.length} characters`,
      barClass: 'bg-danger',
      textClass: 'text-danger',
    };
  }
  if (clamped === 2) {
    return {
      score: 2,
      label: `Fair password · ${password.length} characters`,
      barClass: 'bg-warning',
      textClass: 'text-warning',
    };
  }
  if (clamped === 3) {
    return {
      score: 3,
      label: `Good password · ${password.length} characters`,
      barClass: 'bg-info',
      textClass: 'text-info',
    };
  }
  return {
    score: 4,
    label: `Strong password · ${password.length} characters`,
    barClass: 'bg-success',
    textClass: 'text-success',
  };
}

export function RegisterPage() {
  const { register: registerOwner } = useAuth();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    watch,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', phone: '', password: '' },
  });

  const passwordValue = watch('password');
  const strength = evaluatePasswordStrength(passwordValue);

  const onSubmit = async (values: RegisterValues) => {
    setFormError(null);
    try {
      await registerOwner({
        name: values.name,
        email: values.email,
        phone: values.phone ? values.phone : null,
        password: values.password,
      });
      void navigate('/', { replace: true });
    } catch (err) {
      if (isApiError(err)) {
        if (err.code === 'email_taken') {
          setError('email', { message: err.message });
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('Could not create your account right now. Please try again.');
      }
    }
  };

  return (
    <AuthLayout>
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-primary text-primary-text">
          <LintelMark size={18} />
        </span>
        <span className="text-lg font-bold tracking-tight text-text [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
          Lintel
        </span>
      </div>

      <div className="mt-6">
        <h1 className="text-2xl font-bold tracking-[-0.015em] text-text [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
          Create your owner account
        </h1>
        <p className="mt-1.5 text-sm text-text-muted">
          Set up your properties, flats, and rent ledger in minutes.
        </p>
      </div>

      {formError && (
        <div
          role="alert"
          className="mt-5 rounded-[4px] border border-danger/30 bg-status-overdue-bg px-3.5 py-2.5 text-xs font-medium text-status-overdue-fg"
        >
          {formError}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
        <Input
          label="Full name"
          type="text"
          autoComplete="name"
          placeholder="Vikram Rao"
          error={errors.name?.message}
          {...register('name')}
        />

        <Input
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="vikram.rao@example.com"
          error={errors.email?.message}
          {...register('email')}
        />

        <Input
          label="Phone (optional)"
          type="tel"
          autoComplete="tel"
          placeholder="+91 98450 12345"
          error={errors.phone?.message}
          {...register('phone')}
        />

        <div>
          <Input
            label="Password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="At least 8 characters"
            error={errors.password?.message}
            rightAdornment={
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((s) => !s)}
                className="inline-flex min-h-[36px] min-w-[44px] items-center justify-center rounded-[4px] px-2 text-xs font-medium text-text-muted transition-colors duration-fast hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            }
            {...register('password')}
          />

          <div className="mt-2" aria-live="polite">
            <div className="grid grid-cols-4 gap-1.5">
              {[1, 2, 3, 4].map((seg) => (
                <div
                  key={seg}
                  className={cn(
                    'h-1 rounded-[2px] transition-colors duration-fast',
                    strength.score >= seg ? strength.barClass : 'bg-border'
                  )}
                />
              ))}
            </div>
            <p className={cn('mt-1.5 text-xs font-medium', strength.textClass)}>{strength.label}</p>
          </div>
        </div>

        <Button type="submit" fullWidth loading={isSubmitting}>
          Create account
        </Button>
      </form>

      <p className="mt-6 border-t border-border pt-5 text-center text-sm text-text-muted">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-link hover:underline">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
