/**
 * Nexus Advertising — a platform of its own beside Commerce (2026-12-24): its own top bar and main menu (`_frame/`), the
 * choice of channels and markets for every page (`_where/`), and the pages. `AppShell` gives it only the window.
 */
// W6 (2026-08-20) — the DS token + primitive sheets load tree-wide, BEFORE ads.css, so the
// promoted InfoTip's `.h10-tip` styles (now in primitives.css) reach every ads page exactly as
// they did when ads.css carried them — and page styles keep the last word (source order).
// primitives.css is fully `.nds-*`-namespaced (checked before this import), so pages that
// never opted into the DS sheets are visually untouched by this.
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/primitives.css'
// The neutral shell (rail/brand/nav/user/main) used to open ads.css; it now lives in
// _shared/shared-shell.css so /products/next can have it without the cockpit. It must load
// BEFORE ads.css — the position it held inside it — because this codebase resolves
// conflicts by source order.
import '@/app/_shared/shared-shell.css'
import './ads.css'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { AdsFrame } from './_frame/AdsFrame'
import { AdsMarketplaceProvider } from './_shell/MarketplaceContext'
import { SendAnywayHost } from './_shared/SendAnywayHost'

/** The two platforms stand in tabs beside each other: the tab says which one it is. */
export const metadata: Metadata = { title: 'Nexus Advertising' }

export default function AdsLayout({ children }: { children: ReactNode }) {
  return (
    // APS.2a — the marketplace lives at the layout so it survives navigation
    // between builders and pages, and so there is exactly one answer to
    // "which market am I in" for the whole console.
    <AdsMarketplaceProvider>
      <AdsFrame>{children}</AdsFrame>
      {/* 3A — the one "Send anyway" dialog for a person's write past his own limits. */}
      <SendAnywayHost />
    </AdsMarketplaceProvider>
  )
}
