import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, ChevronLeft, KeyRound } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { apiClient, isApiError } from '@/lib/apiClient';
import { AuthLayout } from './AuthLayout';

const forgotSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
});

type ForgotValues = z.infer<typeof forgotSchema>;

export function ForgotPasswordPage() {
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotValues) => {
    setFormError(null);
    try {
      await apiClient.post<{ message: string }>(
        '/auth/forgot-password',
        { email: values.email },
        { skipAuth: true }
      );
      setSubmittedEmail(values.email);
    } catch (err) {
      if (isApiError(err)) {
        setFormError(err.message);
      } else {
        setFormError('Unable to send reset link right now. Please try again.');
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

      {submittedEmail ? (
        <div className="mt-6 space-y-5">
          <div className="flex h-11 w-11 items-center justify-center rounded-[4px] bg-status-paid-bg text-status-paid-fg">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-[-0.015em] text-text [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
              Check your inbox
            </h1>
            <p className="mt-2 text-sm text-text-muted leading-relaxed">
              If an owner account exists for{' '}
              <span className="font-medium text-text">{submittedEmail}</span>, we sent a 30-minute
              single-use password reset link.
            </p>
          </div>
          <Link to="/login" className="block">
            <Button variant="secondary" fullWidth>
              Return to sign in
            </Button>
          </Link>
        </div>
      ) : (
        <>
          <div className="mt-6 flex h-11 w-11 items-center justify-center rounded-[4px] bg-primary-soft text-primary">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
          </div>

          <div className="mt-4">
            <h1 className="text-2xl font-bold tracking-[-0.015em] text-text [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
              Reset password
            </h1>
            <p className="mt-1.5 text-sm text-text-muted">
              Enter your registered email and we&apos;ll send a 30-minute single-use reset link.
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

            <Button type="submit" fullWidth loading={isSubmitting}>
              Send reset link
            </Button>
          </form>

          <div className="mt-5 rounded-[4px] border border-border bg-surface-muted px-3.5 py-3 text-xs text-text-muted leading-relaxed">
            For security, we&apos;ll confirm if an account exists only by sending the link.
            Resetting revokes all active sessions.
          </div>
        </>
      )}
    </AuthLayout>
  );
}
