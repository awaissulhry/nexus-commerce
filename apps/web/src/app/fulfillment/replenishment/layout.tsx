import type { ReactNode } from 'react'
import { ReplShell } from './_shell/ReplShell'

/**
 * Every /fulfillment/replenishment page sits in the Replenishment frame (ISR v2 RE-1, board R00): the DS AreaFrame with
 * the area's band (the menu button right before the page title) and the buying-flow strip. Pages hand their header to
 * the frame with `ReplFrame`. The old page, not yet rebuilt, keeps its own header until RE-2 replaces it (`REPL_FRAMED`).
 */
export default function ReplenishmentLayout({ children }: { children: ReactNode }) {
  return <ReplShell>{children}</ReplShell>
}
