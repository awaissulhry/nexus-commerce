'use client'

import { Check, Lock, Pause, Wrench } from 'lucide-react'
import { useFloorWords } from '../../lib/floor-words/FloorWords'
import { BASKET_NS, ToneFlag } from './parts'

/**
 * owr-s5-6 step 4 (F5; P/floor.js fbRow + floorBasket head `restrictedW`, fState → fHold; P/fsteps.js lbRow) — two chips every basket
 * row and the basket's head draw the same way, in the flags' size and the ten group tones (an icon and a word always):
 *   Restricted   slate, the lock — its order is restricted on the floor; shown only to who may see the basket (the team leader, the
 *                people given it: the others get the locked page)
 *   On hold      yellow, the pause — its work is on hold: ONE chip in the place of the state (Waiting / Working / Paused). The chip only
 *                says it: a held basket still cannot be worked (design plan.md § 2 Safety)
 * Views only. owr-s5-40 step 2: their word on an Urdu floor is the Urdu word above its small English word (lib/floor-words).
 */

export function RestrictedFlag() {
  const fw = useFloorWords(BASKET_NS)
  return (
    <ToneFlag tone="slate" icon={<Lock />}>
      {fw('flag.restricted')}
    </ToneFlag>
  )
}

/** A garment that came back and is mended; `done`: it is, and goes back with its repair, never with an order. */
export function RepairFlag({ done = false }: { readonly done?: boolean }) {
  const fw = useFloorWords(BASKET_NS)
  return (
    <ToneFlag tone={done ? 'emerald' : 'orange'} icon={done ? <Check /> : <Wrench />}>
      {fw(done ? 'flag.repairDone' : 'flag.repair')}
    </ToneFlag>
  )
}

export function HoldFlag() {
  const fw = useFloorWords(BASKET_NS)
  return (
    <ToneFlag tone="yellow" icon={<Pause />}>
      {fw('flag.onHold')}
    </ToneFlag>
  )
}
