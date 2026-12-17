'use client'

import { TriangleAlert } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import type { SendHold, StillOpenEntry } from '../model'
import { useDraftWords } from '../words'

export interface FootLineProps {
  /** The value that holds Send (null: none does) and why nothing goes at all now (offline, only looking), in words. */
  readonly hold: SendHold | null
  readonly sendHeld: string | null
  readonly onShow: (entry: StillOpenEntry) => void
  readonly onTakePrices?: () => void
  /** Why nothing can be written now (words), or null. */
  readonly writeHeld: string | null
}

/**
 * The foot's line while something holds Send (Session 2 PR 2; the Owner's rule: a stop is never silent): the value's own words, "+2 more",
 * and the way to it — "Show me" goes to its cell or field; prices that are no longer today's are taken here. Nothing holds it: nothing is
 * drawn, and the window says "Only a subject is needed. Nothing else is required." — never both.
 */
export function FootLine({ hold, sendHeld, onShow, onTakePrices, writeHeld }: FootLineProps) {
  const { t } = useDraftWords()
  if (!hold)
    return sendHeld ? (
      <span className="fw-od-quiet fw-odw-only" role="status">
        {sendHeld}
      </span>
    ) : null
  const prices = hold.prices && onTakePrices
  return (
    <span className="fw-od-quiet fw-odw-only fw-odw-hold" role="status">
      <TriangleAlert size={14} aria-hidden />
      <span>
        {hold.words}
        {hold.more > 0 ? ` ${t('window.holdMore', { count: hold.more })}` : ''}
      </span>
      <Button size="sm" variant="secondary" heldReason={prices ? writeHeld : null} onClick={() => (prices ? onTakePrices() : onShow(hold.entry))}>
        {t(prices ? 'window.holdPrices' : 'window.holdShow')}
      </Button>
    </span>
  )
}
