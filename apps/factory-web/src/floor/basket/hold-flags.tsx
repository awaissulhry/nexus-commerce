'use client'

import { Lock, Pause } from 'lucide-react'
import { useT } from '../../lib/i18n/provider'
import { BASKET_NS, ToneFlag } from './parts'

/**
 * owr-s5-6 step 4 (F5; P/floor.js fbRow + floorBasket head `restrictedW`, fState → fHold; P/fsteps.js lbRow) — two chips every basket
 * row and the basket's head draw the same way, in the flags' size and the ten group tones (an icon and a word always):
 *   Restricted   slate, the lock — its order is restricted on the floor; shown only to who may see the basket (the team leader, the
 *                people given it: the others get the locked page)
 *   On hold      yellow, the pause — its work is on hold: ONE chip in the place of the state (Waiting / Working / Paused). The chip only
 *                says it: a held basket still cannot be worked (design plan.md § 2 Safety)
 * Views only.
 */

export function RestrictedFlag() {
  const tb = useT(BASKET_NS)
  return (
    <ToneFlag tone="slate" icon={<Lock />}>
      {tb('flag.restricted')}
    </ToneFlag>
  )
}

export function HoldFlag() {
  const tb = useT(BASKET_NS)
  return (
    <ToneFlag tone="yellow" icon={<Pause />}>
      {tb('flag.onHold')}
    </ToneFlag>
  )
}
