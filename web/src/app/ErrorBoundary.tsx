import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { reportError } from '@/lib/sentry';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportError(error, { componentStack: info.componentStack });
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main className="flex min-h-dvh items-center justify-center bg-bg p-4">
          <div
            role="alert"
            className="w-full max-w-md rounded-lg border border-border bg-surface px-6 py-8 text-center shadow-sm"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-status-overdue-bg text-status-overdue-fg">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-text-subtle">
              500 · Unexpected error
            </p>
            <h1 className="mt-1 text-lg font-semibold text-text">Something went wrong</h1>
            <p className="mt-1.5 text-sm text-text-muted leading-relaxed">
              {this.state.message || 'Please reload the page or return to the dashboard.'}
            </p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <Button variant="secondary" onClick={() => window.location.reload()}>
                Reload app
              </Button>
              <a
                href="/"
                className="inline-flex min-h-[44px] items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-text shadow-sm hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
              >
                Go to Home
              </a>
            </div>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
