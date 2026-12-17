import { describe, expect, it } from 'vitest'
import { LINE_BLK, LINE_RED, order } from '../_demo/fixtures'
import type { Order } from '../api'
import { askDefaultOf, baseSizesOf, bodyLinesOf, goodsLines, movedSizesOf, reasonOf } from './lines-draft'

/**
 * F-OL-01 (a, b) (Order LINES lane), session 2 PR 4: one line's typed sizes as the amendment takes them (the orders sheet's typed cell) —
 * every other line goes as `{ id }`, so another person's change is never put back — and the choices of the Review window. Made-up data.
 */

const production = order('IN_PRODUCTION')
const black = production.lines.find((line) => line.id === LINE_BLK)!

describe('one line typed, as the amendment takes it', () => {
  it('only the typed line carries sizes; the other goes as it is; a charge is no line of the body', () => {
    const typed = { ...baseSizesOf(black), '50': 3 }
    expect(bodyLinesOf(production, LINE_BLK, typed)).toEqual([{ id: LINE_BLK, sizes: Object.entries(typed).map(([size, quantity]) => ({ size, quantity })) }, { id: LINE_RED }])
    const fee: Order = { ...production, lines: [...production.lines, { ...black, id: 'fee', seq: 90, kind: 'FEE', sizes: [], quantity: 1 }] }
    expect(goodsLines(fee)).toHaveLength(2)
    expect(bodyLinesOf(fee, LINE_BLK, typed)).toHaveLength(2)
  })

  it('typed back to what it says: nothing is sent of it; no piece left: the line goes out of the body', () => {
    expect(bodyLinesOf(production, LINE_BLK, baseSizesOf(black))).toEqual([{ id: LINE_BLK }, { id: LINE_RED }])
    expect(bodyLinesOf(production, LINE_BLK, {})).toEqual([{ id: LINE_RED }])
  })

  it('a line closed with fewer pieces, or made to measure, is named and never changed', () => {
    const closed: Order = { ...production, lines: production.lines.map((line) => (line.id === LINE_BLK ? { ...line, closedShort: { quantity: 1, at: null, byId: null, reason: null, reasonCode: null } } : line)) }
    expect(bodyLinesOf(closed, LINE_BLK, {})[0]).toEqual({ id: LINE_BLK })
    const measured: Order = { ...production, lines: production.lines.map((line) => (line.id === LINE_BLK ? { ...line, kind: 'MADE_TO_MEASURE' as const } : line)) }
    expect(bodyLinesOf(measured, LINE_BLK, {})[0]).toEqual({ id: LINE_BLK })
  })

  it('the sizes that move, before and after: a new size from 0, a size not named to 0', () => {
    expect(movedSizesOf(black, { ...baseSizesOf(black), '50': 3, '60': 1 })).toEqual([{ size: '50', before: 2, after: 3 }, { size: '60', before: 0, after: 1 }])
    expect(movedSizesOf(black, baseSizesOf(black))).toEqual([])
    expect(movedSizesOf(black, {}).every((size) => size.after === 0)).toBe(true)
  })
})

describe('F-OL-01: the Why and the one tick', () => {
  // owr-s2-fl1 (full list row 17): ONE free box, as the design (rec.js:397) — the quick picks are gone (the design has none).
  it('Why (if you want): the typed words, trimmed, at most 1000; nothing typed → no reason (the server writes its automatic words)', async () => {
    expect(reasonOf('   ')).toBeUndefined()
    expect(reasonOf('  due in più nella 52 ')).toBe('due in più nella 52')
    expect(reasonOf('x'.repeat(1200))).toHaveLength(1000)
    expect(Object.keys(await import('./lines-draft'))).not.toContain('WHY_PICKS')
  })

  it('the ONE tick: a price reader — on only when the total goes up; Sales — whenever the amount changes (never which way)', () => {
    expect(askDefaultOf({ totalUp: true, amountChanges: true }, true)).toBe(true)
    expect(askDefaultOf({ totalUp: false, amountChanges: true }, true)).toBe(false)
    expect(askDefaultOf({ amountChanges: true }, false)).toBe(true)
    expect(askDefaultOf({ amountChanges: false }, false)).toBe(false)
    // Only the preview's own answers decide (the net changing — reacceptanceNeeded — is never the default); no preview: unticked.
    expect(askDefaultOf({}, true)).toBe(false)
    expect(askDefaultOf({ totalUp: true }, false)).toBe(false)
    expect(askDefaultOf(null, true)).toBe(false)
  })
})
