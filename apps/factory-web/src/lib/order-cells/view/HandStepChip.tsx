'use client'

import { Hand } from 'lucide-react'
import { Pill } from '@nexus/ui/primitives'
import '../order-cells.css'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3; picture 10): the ONE chip of an order whose step was set by hand, in a list — a
 * hand and the step, outlined in blue; its tip says what the facts say ("Set by hand. The facts say: Ready to ship."), a screen reader
 * hears "set by hand" after the step. The office's lists only: the customer's door never knows a step was set by hand.
 */
export function HandStepChip({ words, byHand, tip, size }: { readonly words: string; /** "set by hand", for a screen reader. */ readonly byHand: string; readonly tip: string; readonly size?: 'md' }) {
  return (
    <Pill tone="neutral" size={size} className="fw-sheet-st fw-oc-hand" icon={<Hand size={size === 'md' ? 13 : 12} aria-hidden />} title={tip} data-by-hand="">
      {words}
      <span className="nds-vh"> · {byHand}</span>
    </Pill>
  )
}
