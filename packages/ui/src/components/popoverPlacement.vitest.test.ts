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
  if (v.pin === 'top') return { top: v.top, bottom: v.top + height }
  const bottom = vh - v.bottom
  return { top: bottom - height, bottom }
}
/** A panel as the hook measures it: drawn at `min(content, cap)`, where a `.nds-menu`'s cap is the room it was given. */
const measure = (panel: { content: number; ownCap?: number; readsRoom: boolean }, room: number | null) => {
  const cap = panel.readsRoom ? room : (panel.ownCap ?? null)
  const height = cap == null ? panel.content : Math.min(panel.content, cap)
  return { height, scrollHeight: panel.content - 2, frameY: 2, maxHeight: cap, room, readsRoom: panel.readsRoom }
}

describe('placeVertical — the side, the pinned edge and the room', () => {
  it('1. it fits below: below, its top at the trigger’s bottom + the offset, the room below (unchanged)', () => {
    const v = placeVertical(at(100, 200))
    expect(v).toEqual({ side: 'below', pin: 'top', top: 100 + 32 + OFFSET, room: VH - POPOVER_EDGE - (132 + OFFSET) })
  })

  it('2. it fits only above: above, its top edge pinned as before FR-9 (its foot at the trigger), the room above', () => {
    const v = placeVertical(at(600, 300))
    expect(v).toEqual({ side: 'above', pin: 'top', top: 600 - OFFSET - 300, room: 600 - OFFSET - POPOVER_EDGE })
    expect(box(v, 300).bottom).toBe(600 - OFFSET)
    expect(v).not.toHaveProperty('bottom')
  })

  it('2b. a DateField opened above: a month with a week row more or less keeps the top edge, so ‹ › stay under the pointer (review S2)', () => {
    // A 5-row month is ~280 px; the next month has 6 rows (+32 px) or 4 (−32 px). Placement does not run again on that.
    const v = placeVertical(at(600, 280))
    expect(v.pin).toBe('top')
    for (const next of [248, 312]) expect(box(v, next).top).toBe(box(v, 280).top)
    // The fix: never a bottom pin for a panel that fits above (its top edge would move by 32 px).
    expect(v).not.toHaveProperty('bottom')
  })

  it('3. the office "More ▾" (a .nds-menu): 716 px, 322 below, 428 above in 810 → above, capped at 428, its foot on the trigger', () => {
    // below = 810 − 8 − (476 + 4) = 322; above = 440 − 4 − 8 = 428.
    const office = { anchorTop: 440, anchorBottom: 476, need: 716, viewportHeight: VH, offset: OFFSET }
    const menu = placeVertical({ ...office, readsRoom: true })
    expect(menu).toEqual({ side: 'above', pin: 'top', top: 440 - OFFSET - 428, room: 428 })
    expect(box(menu, 716)).toEqual({ top: POPOVER_EDGE, bottom: 440 - OFFSET })
    // Any other panel capped above (a DateField on a short screen): its drawn height is not the room, so its bottom edge.
    const other = placeVertical(office)
    expect(other).toEqual({ side: 'above', pin: 'bottom', bottom: VH - 440 + OFFSET, room: 428 })
    expect(box(other, 716)).toEqual({ top: POPOVER_EDGE, bottom: 440 - OFFSET })
  })

  it('3b. a .nds-menu capped above: top = anchorTop − offset − room, with no screen height in it (review N9)', () => {
    // A phone whose address bar slid away: the fixed layer is 866 px tall, `clientHeight` still says 810. A `bottom`
    // from 810 would land the menu 56 px low, over its trigger; the top pin lands it in the same place either way.
    for (const viewportHeight of [810, 866]) {
      const v = placeVertical({ anchorTop: 440, anchorBottom: 476, need: 716, viewportHeight, offset: OFFSET, readsRoom: true })
      expect(v.side).toBe('above')
      expect(v.pin).toBe('top')
      if (v.pin !== 'top') return
      expect(v.top).toBe(440 - OFFSET - v.room)
      expect(v.top + v.room).toBe(440 - OFFSET)
    }
  })

  it('4. it fits neither side and there is more room below: below; a tie goes below too', () => {
    const v = placeVertical(at(300, 716))
    expect(v).toEqual({ side: 'below', pin: 'top', top: 336, room: VH - POPOVER_EDGE - 336 })
    // A tie: below = 810 − 8 − (anchorBottom + 4) = anchorTop − 4 − 8 = above.
    const tie = placeVertical({ anchorTop: 405, anchorBottom: 405, need: 900, viewportHeight: VH, offset: OFFSET })
    expect(tie.side).toBe('below')
  })

  it('5. a trigger 40 px from the foot, a need of 300: above, and no edge outside 8 … vh − 8', () => {
    const top = VH - 40 - 32
    for (const [need, readsRoom, pin] of [[300, false, 'top'], [716, false, 'top'], [2000, false, 'bottom'], [300, true, 'top'], [2000, true, 'top']] as const) {
      const v = placeVertical(at(top, need, { readsRoom }))
      expect(v.side).toBe('above')
      expect(v.pin, `${need} ${readsRoom}`).toBe(pin)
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
    expect(panelNeed({ height: 428, scrollHeight: 714, frameY: 2, maxHeight: 428, room: 428, readsRoom: true })).toBe(716)
    // The same menu, short enough to fit: its drawn height.
    expect(panelNeed({ height: 200, scrollHeight: 198, frameY: 2, maxHeight: 428, room: 428, readsRoom: true })).toBe(200)
  })

  it('7b. a panel with its OWN cap (a Listbox at 298 px, 322 px of room): its drawn height, never its whole list', () => {
    expect(panelNeed({ height: 298, scrollHeight: 1810, frameY: 2, maxHeight: 298, room: 322, readsRoom: false })).toBe(298)
  })

  it('7c. before the first placement (no room yet, no cap): its drawn height', () => {
    expect(panelNeed({ height: 716, scrollHeight: 714, frameY: 2, maxHeight: null, room: null, readsRoom: true })).toBe(716)
    expect(panelNeed({ height: 716, scrollHeight: 714, frameY: 2, maxHeight: null, room: 428, readsRoom: true })).toBe(716)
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

  it('7e. a room that EQUALS a panel’s own cap: its drawn height, and the same side on every call (review S1)', () => {
    // A Listbox (own cap 8 × 36 + 10 = 298 px) of 20 options (732 px) whose trigger leaves exactly 298 px below and
    // 456 px above in 810: it was taken for capped by the room, measured its whole list, went above, then came back
    // below, on every scroll event (its own list's included).
    expect(panelNeed({ height: 298, scrollHeight: 730, frameY: 2, maxHeight: 298, room: 298, readsRoom: false })).toBe(298)
    // The same at a MultiSelect's 260 px.
    expect(panelNeed({ height: 260, scrollHeight: 900, frameY: 2, maxHeight: 260, room: 260, readsRoom: false })).toBe(260)

    // Every `place()` (open, then each scroll) measures the panel as the last placement left it.
    const trigger = { anchorTop: 468, anchorBottom: 500, viewportHeight: VH, offset: OFFSET } // 298 below, 456 above
    const sides = (panel: { content: number; ownCap?: number; readsRoom: boolean }) => {
      let room: number | null = null
      const seen: string[] = []
      for (let call = 0; call < 6; call += 1) {
        const v = placeVertical({ ...trigger, need: panelNeed(measure(panel, room)), readsRoom: panel.readsRoom })
        seen.push(`${v.side}/${v.pin}`)
        room = v.room
      }
      return seen
    }
    expect(new Set(sides({ content: 732, ownCap: 298, readsRoom: false }))).toEqual(new Set(['below/top']))
    // A long `.nds-menu` with the same trigger: the larger side, capped there (top-pinned, N9), on every call.
    expect(new Set(sides({ content: 732, readsRoom: true }))).toEqual(new Set(['above/top']))
  })
})

describe('8. guards', () => {
  const css = read('../styles/components.css')
  /** The `.nds-menu` panel rule (the one that places it), comments stripped; '' when it is not found. */
  const start = css.search(/\n\.nds-menu\s*\{\s*position:\s*fixed;/)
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

  it('the hook places by the pure maths: no 120 px floor, clientHeight, the content need for .nds-menu only, `top: auto` with a bottom pin', () => {
    const hook = read('./usePopoverPosition.ts')
    expect(hook.startsWith("'use client'")).toBe(true)
    expect(hook).toContain("from './popoverPlacement'")
    expect(hook).toMatch(/placeVertical\(/)
    expect(hook).toMatch(/panelNeed\(/)
    expect(hook).not.toMatch(/Math\.max\(\s*120/)
    expect(hook).toMatch(/const readsRoom = !!panel\?\.classList\.contains\(\s*'nds-menu'\s*\)/)
    expect(hook).toMatch(/placeVertical\(\{[^}]*readsRoom[^}]*\}\)/)
    expect(hook).toMatch(/const vh = document\.documentElement\.clientHeight/)
    expect(hook).toMatch(/vertical\.pin === 'top'\s*\?\s*\{\s*top:\s*vertical\.top\s*\}\s*:\s*\{\s*top:\s*'auto',\s*bottom:\s*vertical\.bottom\s*\}/)
  })

  it('the placement maths stays out of the components barrel and has no hooks (#3143: Server Components import the barrel)', () => {
    expect(read('./index.ts')).not.toContain('popoverPlacement')
    const own = read('./popoverPlacement.ts')
    expect(own.trimStart().startsWith("'use client'")).toBe(false)
    expect(own).not.toMatch(/from 'react'/)
  })
})
