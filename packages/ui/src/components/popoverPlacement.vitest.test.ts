import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { POPOVER_EDGE, panelNeed, placeVertical, pxOrNull, type VerticalInput, type VerticalPlacement } from './popoverPlacement'

/**
 * FR-9 (fix round 2026-12-21, R5 a1–a4) — a menu opens on the larger side, never runs past the foot of the screen, and is
 * placed on what it NEEDS, not on the height it was capped at. Measured on the Factory office order's "More ▾" (~22 rows,
 * ~716 px) at 1440 × 810: 322 px below its trigger, 428 px above; it opened below, on the smaller side.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A `background` value's layers: its commas outside any brackets. */
const splitLayers = (value: string): string[] => {
  const layers: string[] = []
  let depth = 0
  let layer = ''
  for (const ch of value) {
    if (ch === '(') depth += 1
    if (ch === ')') depth -= 1
    if (ch === ',' && depth === 0) {
      layers.push(layer.trim())
      layer = ''
      continue
    }
    layer += ch
  }
  layers.push(layer.trim())
  return layers
}

const VH = 810
const OFFSET = 4
/** A 32 px tall trigger whose top edge is at `top`. */
const at = (top: number, need: number, over: Partial<VerticalInput> = {}): VerticalInput => ({
  anchorTop: top, anchorBottom: top + 32, need, viewportHeight: VH, offset: OFFSET, ...over,
})
/** The panel's drawn box: it fills `min(need, room)` from its pinned edge. */
const box = (v: VerticalPlacement, need: number, vh = VH) => {
  const height = Math.min(need, v.room)
  if (v.side === 'below') return { top: v.top, bottom: v.top + height }
  const bottom = vh - v.bottom
  return { top: bottom - height, bottom }
}

describe('placeVertical — the side, the near edge and the room', () => {
  it('1. it fits below: below, its top at the trigger’s bottom + the offset, the room below (unchanged)', () => {
    const v = placeVertical(at(100, 200))
    expect(v).toEqual({ side: 'below', top: 100 + 32 + OFFSET, room: VH - POPOVER_EDGE - (132 + OFFSET) })
  })

  it('2. it fits only above: above, its BOTTOM edge pinned at the trigger, the room above', () => {
    const v = placeVertical(at(600, 300))
    expect(v.side).toBe('above')
    if (v.side !== 'above') return
    expect(VH - v.bottom).toBe(600 - OFFSET)
    expect(v.room).toBe(600 - OFFSET - POPOVER_EDGE)
    expect(v).not.toHaveProperty('top')
  })

  it('3. the office "More ▾": 716 px, 322 below, 428 above in 810 → above, with a room of 428', () => {
    // below = 810 − 8 − (476 + 4) = 322; above = 440 − 4 − 8 = 428.
    const office = { anchorTop: 440, anchorBottom: 476, need: 716, viewportHeight: VH, offset: OFFSET }
    const v = placeVertical(office)
    expect(v.side).toBe('above')
    expect(v.room).toBe(428)
    const b = box(v, 716)
    expect(b.bottom).toBe(440 - OFFSET)
    expect(b.top).toBe(POPOVER_EDGE)
  })

  it('4. it fits neither side and there is more room below: below; a tie goes below too', () => {
    const v = placeVertical(at(300, 716))
    expect(v).toEqual({ side: 'below', top: 336, room: VH - POPOVER_EDGE - 336 })
    // A tie: below = 810 − 8 − (anchorBottom + 4) = anchorTop − 4 − 8 = above.
    const tie = placeVertical({ anchorTop: 405, anchorBottom: 405, need: 900, viewportHeight: VH, offset: OFFSET })
    expect(tie.side).toBe('below')
  })

  it('5. a trigger 40 px from the foot, a need of 300: above, and no edge outside 8 … vh − 8', () => {
    const top = VH - 40 - 32
    for (const need of [300, 716, 2000]) {
      const v = placeVertical(at(top, need))
      expect(v.side).toBe('above')
      const b = box(v, need)
      expect(b.top).toBeGreaterThanOrEqual(POPOVER_EDGE)
      expect(b.bottom).toBeLessThanOrEqual(VH - POPOVER_EDGE)
      expect(b.bottom).toBe(top - OFFSET)
    }
    // The room is what is there: 28 px below, not the 120 px it was floored at (up to ~92 px past the foot).
    expect(placeVertical(at(top, 20)).room).toBe(28)
  })

  it('6. a trigger off the screen: the room is 0 or more, never negative', () => {
    const cases: VerticalInput[] = [
      at(VH + 100, 300), // below the foot
      at(-300, 300), // above the top
      { anchorTop: 2, anchorBottom: 40, need: 100, viewportHeight: 30, offset: OFFSET }, // a screen shorter than the trigger
    ]
    for (const input of cases) expect(placeVertical(input).room).toBeGreaterThanOrEqual(0)
    expect(placeVertical(cases[2]).room).toBe(0)
  })
})

describe('panelNeed — what the panel needs, not what it was capped at', () => {
  it('7a. a panel capped BY THE ROOM (.nds-menu): its content’s height plus its frame', () => {
    // Placed before at 428 px; drawn 428 px tall; its rows are 714 px (padding included) + 2 px of border.
    expect(panelNeed({ height: 428, scrollHeight: 714, frameY: 2, maxHeight: 428, room: 428 })).toBe(716)
    // The same menu, short enough to fit: its drawn height.
    expect(panelNeed({ height: 200, scrollHeight: 198, frameY: 2, maxHeight: 428, room: 428 })).toBe(200)
  })

  it('7b. a panel with its OWN cap (a Listbox at 298 px, 322 px of room): its drawn height, never its whole list', () => {
    expect(panelNeed({ height: 298, scrollHeight: 1810, frameY: 2, maxHeight: 298, room: 322 })).toBe(298)
  })

  it('7c. before the first placement (no room yet, no cap): its drawn height', () => {
    expect(panelNeed({ height: 716, scrollHeight: 714, frameY: 2, maxHeight: null, room: null })).toBe(716)
    expect(panelNeed({ height: 716, scrollHeight: 714, frameY: 2, maxHeight: null, room: 428 })).toBe(716)
  })

  it('7d. reads px values and nothing else', () => {
    expect(pxOrNull('428px')).toBe(428)
    expect(pxOrNull(' 12.5px ')).toBe(12.5)
    expect(pxOrNull('none')).toBeNull()
    expect(pxOrNull('auto')).toBeNull()
    expect(pxOrNull('')).toBeNull()
    expect(pxOrNull(null)).toBeNull()
    expect(pxOrNull(undefined)).toBeNull()
  })
})

describe('8. guards', () => {
  const css = read('../styles/components.css')
  /** The `.nds-menu` panel rule (the one that places it), comments stripped; '' when it is not found. */
  const start = css.indexOf('\n.nds-menu {\n  position: fixed;')
  const menuRule = start < 0 ? '' : css.slice(start, css.indexOf('\n}', start)).replace(/\/\*[\s\S]*?\*\//g, '')

  it('a menu that scrolls shows it: surface covers that move with the list, shades that stay at the edges, tokens only', () => {
    expect(start).toBeGreaterThan(-1)
    const background = /background:([^;]+);/.exec(menuRule)?.[1] ?? ''
    const layers = splitLayers(background)
    expect(layers).toHaveLength(5)
    expect(layers.filter((layer) => layer.endsWith(' local') && layer.includes('var(--nds-surface)'))).toHaveLength(2)
    expect(layers.filter((layer) => layer.endsWith(' scroll') && layer.includes('var(--nds-border-strong)'))).toHaveLength(2)
    expect(layers[4]).toBe('var(--nds-surface)')
    expect(menuRule).toContain('max-height: var(--nds-popover-room, none)')
    expect(menuRule).toContain('overflow-y: auto')
    expect(menuRule).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('the hook places by the pure maths: no 120 px floor, the bottom edge pinned above with `top: auto`', () => {
    const hook = read('./usePopoverPosition.ts')
    expect(hook.startsWith("'use client'")).toBe(true)
    expect(hook).toContain("from './popoverPlacement'")
    expect(hook).toContain('placeVertical(')
    expect(hook).toContain('panelNeed(')
    expect(hook).not.toContain('Math.max(120')
    expect(hook).toContain("top: 'auto', bottom: vertical.bottom")
  })

  it('the placement maths stays out of the components barrel and has no hooks (#3143: Server Components import the barrel)', () => {
    expect(read('./index.ts')).not.toContain('popoverPlacement')
    const own = read('./popoverPlacement.ts')
    expect(own.trimStart().startsWith("'use client'")).toBe(false)
    expect(own).not.toMatch(/from 'react'/)
  })
})
