'use client'

import { Hourglass } from 'lucide-react'
import { Button, Pill } from '@nexus/ui/primitives'
import { waitCountsOf, type WaitsSide } from '../model'
import type { OrderWaits } from '../schema'
import { useWaitsWords } from '../words'
import '../order-waits.css'

/**
 * N14 (pictures 01, 03–06) — the order's header: the amber "⏳ N things wait for you" (hidden at 0: nothing to do, no button) and the quiet
 * "N wait on <other side>"; both open the ONE window. On a phone the button takes the whole row. `other`: the customer's name for the
 * office; the portal says "the factory".
 */
export function WaitsButton({ waits, side, other, onOpen }: { readonly waits: OrderWaits | null | undefined; readonly side: WaitsSide; readonly other: string | null; readonly onOpen: () => void }) {
  const t = useWaitsWords()
  const count = waitCountsOf(waits)
  if (count.forYou === 0 && count.onOther === 0) return null
  return (
    <span className="fw-ow-head">
      {count.forYou > 0 ? (
        <Button variant="secondary" size="sm" className="fw-ow-btn" aria-haspopup="dialog" onClick={onOpen}>
          <Hourglass size={16} aria-hidden /> {t('button', { count: count.forYou })}
        </Button>
      ) : null}
      {count.onOther > 0 ? (
        <Pill tone="neutral" size="md" className="fw-ow-other" onClick={onOpen}>
          {side === 'portal' ? t('onFactory', { count: count.onOther }) : other ? t('on', { count: count.onOther, name: other }) : t('onCustomer', { count: count.onOther })}
        </Pill>
      ) : null}
    </span>
  )
}
