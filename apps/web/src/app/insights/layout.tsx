import { Suspense, type ReactNode } from 'react'
import { InsightsShell } from './_shell/InsightsShell'

/** Insights sits in one frame: the low band with the four tabs, one choice for all of them, and the small messages. */
export default function InsightsLayout({ children }: { children: ReactNode }) {
  return <Suspense><InsightsShell>{children}</InsightsShell></Suspense>
}
