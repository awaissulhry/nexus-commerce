'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { ChevronDown, Keyboard } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { useRecordFrame } from '../../../../../_shared/record-frame/RecordFrame'
import { useFlowWords } from '../../flow-words'
import './band.css'

/**
 * owb-of-lm20 (LOOK MATCH; prototype ui.js bandHTML: the band holds Back · picture · title · customer · chips · Chat · People · the ONE
 * main button, and nothing else) — the band's former doors, each in the calm place where it fits on the page (never lost):
 *   print   the shell's Print (the page's print view)          → the Overview's Order facts card head
 *   live    the shell's Live state                             → the Overview's "Where it is now" head
 *   more    the band's ⋯ items (the order's moves, copies …)    → "More ▾" in the Order facts card head, with the Keyboard window
 * The page provides them (BandDoorsContext); the cards draw them (BandDoorsRow, BandLive). Fetches nothing.
 */
export interface BandDoors {
  readonly print?: ReactNode
  readonly live?: ReactNode
  readonly more?: readonly MenuItemDef[]
  readonly moreLabel?: string
}

export const BandDoorsContext = createContext<BandDoors | null>(null)

export function useBandDoors(): BandDoors | null {
  return useContext(BandDoorsContext)
}

/** Print and More ▾ (the band's ⋯ items, then the Keyboard window) — drawn where the page puts it (the Order facts card head). */
export function BandDoorsRow() {
  const doors = useBandDoors()
  const frame = useRecordFrame()
  const f = useFlowWords()
  if (!doors) return null
  const more = doors.more ?? []
  const keys: MenuItemDef[] = frame?.openKeys ? [...(more.length > 0 ? [{ id: 'sep-keys', separator: true } as MenuItemDef] : []), { id: 'keys', label: f('lm.band.keys'), icon: <Keyboard size={15} aria-hidden />, onSelect: () => frame.openKeys?.() }] : []
  const items = [...more, ...keys]
  if (!doors.print && items.length === 0) return null
  return (
    <span className="fw-flow-banddoors">
      {doors.print}
      {items.length > 0 ? <Menu align="right" label={<>{f('lm.band.more')} <ChevronDown size={14} aria-hidden /></>} items={items} triggerProps={{ 'aria-label': doors.moreLabel ?? f('lm.band.more') }} /> : null}
    </span>
  )
}

/** The shell's Live state — drawn where the page puts it (the "Where it is now" head). */
export function BandLive() {
  const doors = useBandDoors()
  return doors?.live ? <span className="fw-flow-bandlive">{doors.live}</span> : null
}
