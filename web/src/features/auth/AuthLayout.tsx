import type { ReactNode } from 'react';
import { LintelMark } from '@/app/DesktopShell';
import { ThemeToggle } from '@/components/ThemeToggle';

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg text-text lg:grid lg:grid-cols-[1.08fr_1fr]">
      {/* Desktop Architectural Folio Panel (Malabar Verdigris) */}
      <aside
        aria-label="Lintel overview"
        className="relative hidden lg:flex flex-col justify-between border-r border-border bg-[#00443D] p-12 text-[#F8FAF7] dark:bg-[#0D1F1D] dark:text-[#E1E3E0]"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-[4px] bg-[#135D54] text-[#F8FAF7] border border-white/15">
            <LintelMark size={20} />
          </span>
          <div className="flex flex-col">
            <span className="text-lg font-bold tracking-tight [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
              Lintel
            </span>
            <span className="text-[11px] font-medium tracking-[0.04em] text-[#91D3C8]">
              Residential stewardship
            </span>
          </div>
        </div>

        <div className="max-w-lg space-y-8">
          <div className="space-y-4">
            <h1 className="text-4xl font-bold leading-[1.12] tracking-[-0.02em] text-balance [font-family:var(--font-display,var(--font-family-display,'Syne',sans-serif))]">
              Every flat, tenant, and rupee — in calm order.
            </h1>
            <p className="text-base leading-relaxed text-[#D2E6E2]/90 text-pretty">
              Built for residential owners who want auditable rent ledgers, utility splits, and
              move-out settlements without spreadsheet drift.
            </p>
          </div>

          {/* Quiet Morning Ledger Folio Preview */}
          <div className="rounded-[4px] border border-white/15 bg-white/[0.06] p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-medium text-[#B8DBD4]">
                Banyan Court · December ledger
              </span>
              <span className="rounded-[4px] bg-[#7EF8D5]/15 px-2.5 py-1 text-xs font-medium text-[#7EF8D5]">
                76% collected
              </span>
            </div>
            <div className="text-3xl font-bold tabular-nums tracking-tight font-mono">
              ₹1,42,000
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-[2px] bg-white/15">
              <div className="h-full w-[76%] rounded-[2px] bg-[#90D3C7]" />
            </div>
            <div className="grid grid-cols-3 divide-x divide-white/15 pt-1">
              <div className="pr-3">
                <p className="text-[11px] text-[#B8DBD4]">Due soon</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums">₹38,500</p>
              </div>
              <div className="px-3">
                <p className="text-[11px] text-[#B8DBD4]">Overdue</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-[#FFB4A4] tabular-nums">
                  ₹4,500
                </p>
              </div>
              <div className="pl-3">
                <p className="text-[11px] text-[#B8DBD4]">Vacant</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums">1 flat</p>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-white/15 pt-4 text-xs text-[#91D3C8]/85">
          <span>Owner-only v1 · Argon2id authentication</span>
          <span className="font-mono">INR · Paise exact</span>
        </div>
      </aside>

      {/* Limestone Form Canvas */}
      <main className="relative flex min-h-dvh flex-col items-center justify-center bg-bg px-4 py-10 sm:px-6 lg:px-12">
        <div className="absolute right-4 top-4 lg:right-6 lg:top-6">
          <ThemeToggle variant="icon" className="rounded-[4px]" />
        </div>

        <div className="w-full max-w-[440px] rounded-[4px] border border-border bg-surface p-6 sm:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
