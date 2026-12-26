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
    <div className="flex min-h-dvh items-center justify-center bg-bg p-4">
      <div className="w-full max-w-md">
        <EmptyState
          title="Page not found"
          description="The page you're looking for doesn't exist or may have moved."
          action={
            <Link to="/">
              <Button>Go to Home</Button>
            </Link>
          }
        />
      </div>
    </div>
  );
}
