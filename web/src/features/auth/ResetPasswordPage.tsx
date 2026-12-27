import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, ChevronLeft } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { apiClient, isApiError } from '@/lib/apiClient';
import { AuthLayout } from './AuthLayout';

const resetSchema = z
  .object({
    token: z.string().trim().min(1, 'Reset token is missing or invalid'),
    newPassword: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string().min(8, 'Confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type ResetValues = z.infer<typeof resetSchema>;

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get('token') ?? '';
  const [completed, setCompleted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetValues>({
    resolver: zodResolver(resetSchema),
    defaultValues: {
      token: initialToken,
      newPassword: '',
      confirmPassword: '',
    },
  });

  const onSubmit = async (values: ResetValues) => {
    setFormError(null);
    try {
      await apiClient.post<{ message: string }>(
        '/auth/reset-password',
        { token: values.token, new_password: values.newPassword },
        { skipAuth: true }
      );
      setCompleted(true);
    } catch (err) {
      if (isApiError(err)) {
        setFormError(err.message);
      } else {
        setFormError('Unable to reset password. The link may have expired.');
      }
    }
  };

  return (
    <AuthLayout>
      <Link
        to="/login"
        className="inline-flex items-center gap-1 text-sm font-medium text-text-muted transition-colors duration-fast hover:text-text"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to sign in</span>
      </Link>

      {completed ? (
        <div className="mt-6 space-y-5">
          <div className="flex h-11 w-11 items-center justify-center rounded-[4px] bg-status-paid-bg text-status-paid-fg">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-[-0.015em] text-text [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
              Password updated
            </h1>
            <p className="mt-2 text-sm text-text-muted">
              Your password has been reset and all older sessions were signed out.
            </p>
          </div>
          <Link to="/login" className="block">
            <Button fullWidth>Sign in with new password</Button>
          </Link>
        </div>
      ) : (
        <>
          <div className="mt-6">
            <h1 className="text-2xl font-bold tracking-[-0.015em] text-text [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
              Set a new password
            </h1>
            <p className="mt-1.5 text-sm text-text-muted">
              Choose a strong password for your owner account.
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
            {!initialToken && (
              <Input
                label="Reset token"
                type="text"
                placeholder="Paste reset token"
                error={errors.token?.message}
                {...register('token')}
              />
            )}

            <Input
              label="New password"
              type="password"
              autoComplete="new-password"
              placeholder="At least 8 characters"
              error={errors.newPassword?.message}
              {...register('newPassword')}
            />

            <Input
              label="Confirm password"
              type="password"
              autoComplete="new-password"
              placeholder="Re-enter new password"
              error={errors.confirmPassword?.message}
              {...register('confirmPassword')}
            />

            <Button type="submit" fullWidth loading={isSubmitting}>
              Reset password
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
