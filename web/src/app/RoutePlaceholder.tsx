import { Building2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/Button';

export function RoutePlaceholder({
  title,
  subtitle,
  description,
}: {
  title: string;
  subtitle: string;
  description: string;
}) {
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <div className="mx-auto max-w-[1200px] px-4 py-5 lg:px-7 lg:py-6">
        <EmptyState
          icon={<Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />}
          title={title}
          description={description}
          action={
            <Link to="/">
              <Button variant="secondary">Back to Home</Button>
            </Link>
          }
        />
      </div>
    </>
  );
}

export function NotFoundPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg p-4">
      <div className="w-full max-w-md rounded-lg border border-border bg-surface px-6 py-10 text-center shadow-sm">
        <div className="mx-auto flex h-[72px] w-[72px] items-center justify-center rounded-xl bg-primary-soft text-primary-soft-text">
          <Building2 className="h-7 w-7 stroke-[1.75]" aria-hidden="true" />
        </div>
        <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-text-subtle">
          404 · Not found
        </p>
        <h1 className="mt-1 text-lg font-semibold text-text">Page not found</h1>
        <p className="mt-1.5 text-sm text-text-muted leading-relaxed">
          The page you&apos;re looking for doesn&apos;t exist or may have moved.
        </p>
        <div className="mt-5">
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-text shadow-sm hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
          >
            Go to Home
          </Link>
        </div>
      </div>
    </main>
  );
}
