import type { ReactNode } from 'react'
import { PricingShell } from './_shell/PricingShell'

/** Prices, Sales and offers and Auto-pricing stand in one frame: the low band with the three tabs. */
export default function PricingLayout({ children }: { children: ReactNode }) {
  return <PricingShell>{children}</PricingShell>
}
