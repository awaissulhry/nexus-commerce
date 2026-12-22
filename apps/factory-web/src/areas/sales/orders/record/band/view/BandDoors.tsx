'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { useFlowWords } from '../../flow-words'
import './band.css'

/**
 * owb-of-lm20 (LOOK MATCH; prototype ui.js bandHTML: the band holds Back · picture · title · customer · chips · Chat · People · the ONE
 * main button, and nothing else) — the band's former doors, each in the calm place where it fits on the page (never lost):
 *   live    the shell's Live state                             → the Overview's "Where it is now" head
 *   more    what is about the record's facts (address, priority, season, its links) → a menu in the Order facts card head; the acts of an
 *           order stand in the band's own ⋯ (band/menu.ts)
 * owr-s2-25 (the Owner 2026-11-30; research owr-b-print-research.md A3, A4, K2): no Print and no Keyboard line here — the design's Order
 * facts head holds only Restrict on the floor and its ⓘ (P/rec.js:117); key hints live in ONE ⓘ, the Keyboard window stays behind `?`.
 * The page provides them (BandDoorsContext); the cards draw them (BandDoorsRow, BandLive). Fetches nothing.
 */
export interface BandDoors {
  readonly live?: ReactNode
  readonly more?: readonly MenuItemDef[]
  readonly moreLabel?: string
  /** The button's words; absent: "More". */
  readonly label?: string
}

export const BandDoorsContext = createContext<BandDoors | null>(null)

export function useBandDoors(): BandDoors | null {
  return useContext(BandDoorsContext)
}

/** More ▾ (the band's ⋯ items: the order's moves) — drawn where the page puts it (the Order facts card head); nothing without items. */
export function BandDoorsRow() {
  const doors = useBandDoors()
  const f = useFlowWords()
  const items = [...(doors?.more ?? [])] // the DS Menu takes a mutable list
  if (items.length === 0) return null
  return (
    <span className="fw-flow-banddoors">
      <Menu align="right" label={<>{doors?.label ?? f('lm.band.more')} <ChevronDown size={14} aria-hidden /></>} items={items} triggerProps={{ 'aria-label': doors?.moreLabel ?? f('lm.band.more') }} />
    </span>
  )
}

/** The shell's Live state — drawn where the page puts it (the "Where it is now" head). */
export function BandLive() {
  const doors = useBandDoors()
  return doors?.live ? <span className="fw-flow-bandlive">{doors.live}</span> : null
}
