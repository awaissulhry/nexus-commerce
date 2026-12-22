'use client'

/**
 * The place of the "Send 36 units" button on Today (easy send C1): the SKUs low at Amazon that can be sent now.
 * TO WIRE: a primary `Button` "Send {low.units} units" (held with `heldReason`) that posts `low.productIds` to
 * POST /api/fba/inbound/drafts/from-need and opens the send at `planHref(planId)`. Until then it links to the SKUs
 * screen, which shows the units to send per SKU; it never looks like a send button.
 */
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { FBA_HOME } from '../../../_lib/fbaLegacyRedirect'
import type { LowLine } from './todayModel'

export interface LowStockSendProps {
  low: NonNullable<LowLine['send']>
  phone: boolean
  /** Why this person may change nothing here, else null. */
  heldReason: string | null
}

export function LowStockSend({ low, phone }: LowStockSendProps) {
  return <Button size="sm" touch={phone} asChild><Link href={`${FBA_HOME}?view=skus`}>Show the SKUs · {low.units.toLocaleString('en-GB')} u to send</Link></Button>
}
