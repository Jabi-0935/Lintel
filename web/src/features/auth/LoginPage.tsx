import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { LintelMark } from '@/app/DesktopShell';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { isApiError } from '@/lib/apiClient';
import { useAuth } from '@/lib/auth';
import { AuthLayout } from './AuthLayout';

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});

type LoginValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const fromPath =
    (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/';

  const onSubmit = async (values: LoginValues) => {
    setFormError(null);
    try {
      await login({ email: values.email, password: values.password });
      void navigate(fromPath, { replace: true });
    } catch (err) {
      if (isApiError(err)) {
        if (err.code === 'rate_limited') {
          setFormError('Too many sign-in attempts. Please wait a minute and try again.');
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('Unable to sign in right now. Please try again.');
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
          Welcome back
        </h1>
        <p className="mt-1.5 text-sm text-text-muted">
          Sign in to manage your properties and rent ledger.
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
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="vikram.rao@example.com"
          error={errors.email?.message}
          {...register('email')}
        />

        <Input
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          placeholder="Enter your password"
          error={errors.password?.message}
          labelRight={
            <Link to="/forgot-password" className="text-xs font-medium text-link hover:underline">
              Forgot password?
            </Link>
          }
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

        <Button type="submit" fullWidth loading={isSubmitting}>
          Sign in
        </Button>
      </form>

      <p className="mt-6 border-t border-border pt-5 text-center text-sm text-text-muted">
        New to Lintel?{' '}
        <Link to="/register" className="font-semibold text-link hover:underline">
          Create owner account
        </Link>
      </p>
    </AuthLayout>
  );
}
