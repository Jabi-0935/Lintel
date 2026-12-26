import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProviders } from './app/providers';
import { AppRouter } from './app/router';
import { initSentry } from './lib/sentry';
import './styles/globals.css';

async function enableMocksIfRequested(): Promise<void> {
  if (import.meta.env.VITE_MOCK_API !== '1') return;
  const { worker } = await import('./mocks/browser');
  await worker.start({ onUnhandledRequest: 'bypass' });
}

void initSentry();

void enableMocksIfRequested().then(() => {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  createRoot(rootEl).render(
    <StrictMode>
      <AppProviders>
        <AppRouter />
      </AppProviders>
    </StrictMode>
  );
});
