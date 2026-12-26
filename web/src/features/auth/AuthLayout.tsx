import type { ReactNode } from 'react';
import { ThemeToggle } from '@/components/ThemeToggle';

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg text-text lg:grid lg:grid-cols-[1.1fr_1fr]">
      {/* Desktop brand showcase */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-gradient-to-br from-brand-950 via-brand-900 to-brand-700 p-10 text-white">
        <div className="flex items-center gap-3">
          <img src="/mark.svg" alt="" className="h-9 w-9 rounded-lg" />
          <span className="text-xl font-bold tracking-tight">House</span>
        </div>

        <div className="max-w-lg space-y-6">
          <div className="space-y-3">
            <h1 className="text-4xl font-bold leading-tight tracking-tight">
              Every flat, tenant, and paisa — crystal clear.
            </h1>
            <p className="text-base text-brand-100/90 leading-relaxed">
              Built for residential owners who want calm, auditable rent ledgers, utility splits,
              and move-out settlements without spreadsheet drift.
            </p>
          </div>

          <div className="rounded-xl border border-white/15 bg-white/10 p-5 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-medium text-brand-100">Sunrise Apartments · March</span>
              <span className="rounded-full bg-emerald-500/20 px-2.5 py-1 text-xs font-semibold text-emerald-200">
                94% Collected
              </span>
            </div>
            <div className="mt-3 text-3xl font-bold tabular-nums">₹1,48,500</div>
          </div>
        </div>

        <p className="text-xs text-brand-200/80">
          Owner-only v1 · Bank-grade Argon2id auth · INR ledger
        </p>
      </div>

      {/* Form panel */}
      <main className="relative flex min-h-dvh flex-col items-center justify-center px-4 py-8 sm:px-6 lg:px-10">
        <div className="absolute right-4 top-4 lg:right-6 lg:top-6">
          <ThemeToggle variant="icon" />
        </div>

        <div className="w-full max-w-[440px] rounded-lg border border-border bg-surface p-6 sm:p-7 shadow-md">
          {children}
        </div>
      </main>
    </div>
  );
}
