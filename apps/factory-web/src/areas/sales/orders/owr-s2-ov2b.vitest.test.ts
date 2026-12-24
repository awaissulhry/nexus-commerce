import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ProductRow } from '../../../lib/order-draft/model'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { piecesOf, type DraftLine } from './daily-model'
import { linesStartOf, needsOf } from './confirm-row/model'
import { confirmBodyOf, confirmHeldOf, linesAskedOf } from './draft/confirm-model'

/**
 * owr-s2-ov2b (design/finish-audit-2026-12-03 BLOCKS A11, A13 "Sizes to follow"; P office.js:149 "Line N: sizes come later") — an order
 * line may keep its count with only the sizes known so far. The office Confirm window no longer holds a row with its count (its people
 * or its total) for its pieces by size: the server asks "Line N: sizes come later" in the ONE "Do it anyway…" window. The typed New
 * order's line says "Sizes to follow" with its pieces. Make work orders names the pieces whose sizes follow.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const row = (over: Partial<ProductRow> & Pick<ProductRow, 'id' | 'seq' | 'pieces'>): ProductRow => ({
  catalogue: false,
  words: 'Made-up team jackets',
  style: { id: 's1', code: 'JKT-1', name: 'Team jacket' },
  sizing: 'STANDARD',
  colour: 'Black',
  colourwayId: 'c1',
  colours: null,
  offered: [],
  choices: [],
  files: [],
  problems: [],
  ...over,
})
const FACTS = { mayMake: false, details: {}, kinds: [] }
const opened = (...rows: ProductRow[]) => {
  const asks = linesAskedOf(rows, { mayMake: false, rows: [] })
  return { asks, entries: linesStartOf(asks, false) }
}
const needs = (one: ProductRow) => needsOf(opened(one).asks[0]!, opened(one).entries, FACTS)
const held = (...rows: ProductRow[]) => confirmHeldOf(opened(...rows).asks, opened(...rows).entries, FACTS)

describe('the Confirm window: a row with its count is never held for its pieces by size', () => {
  const total = row({ id: 't', seq: 1, pieces: { mode: 'TOTAL', total: 6 } })
  const none = row({ id: 'n', seq: 2, pieces: { mode: 'NONE' } })
  const people = row({ id: 'p', seq: 3, pieces: { mode: 'PEOPLE', people: 3, inSheet: false } })

  it('a total or people need no sizes here; a row with no count still needs its pieces', () => {
    expect(needs(total)).toEqual([])
    expect(needs(people)).toEqual([])
    expect(needs(none)).toEqual(['size', 'pieces'])
    expect(needs(row({ id: 'z', seq: 4, pieces: { mode: 'TOTAL', total: 0 } }))).toEqual(['size', 'pieces'])
    expect(held(total, people)).toBeNull()
    expect(held(total, none)).toEqual({ seq: 2, needs: ['size', 'pieces'], count: 1 })
  })

  it('the body maps the row without sizes (the server makes its line of the count); the field says the sizes may come later', () => {
    expect(confirmBodyOf(opened(total).asks, opened(total).entries, FACTS, false).body).toEqual({ as: 'ORDER', map: [{ lineId: 't', into: [{ styleId: 's1', colourwayId: 'c1' }] }] })
    expect(read('./confirm-row/view/ConfirmLines.tsx')).toContain("f('cr.sizesLater', { count: ask.pieces })")
    for (const locale of ['en', 'it'] as const) expect(createTranslator(locale, CATALOGUE[locale]['order-record-flow'] ?? {})('cr.sizesLater', { count: 6 }), locale).toMatch(/6/)
  })
})

describe('"Sizes to follow" with the line’s pieces', () => {
  const line: DraftLine = { key: 'a', lineId: null, styleId: 's1', colourwayId: 'c1', sizes: { '48': 2 }, price: '', locked: false }

  it('its pieces count when more than its sizes’, off, nothing changes', () => {
    expect(piecesOf(line)).toBe(2)
    expect(piecesOf({ ...line, pieces: 10 })).toBe(10)
    expect(piecesOf({ ...line, sizes: {}, pieces: 6 })).toBe(6)
  })
})

describe('Make work orders names the pieces whose sizes follow', () => {
  it('on the line (and as the reason a line with no size yet makes none)', () => {
    const dialog = read('../../production/work-orders/view/NewWorkOrderDialog.tsx')
    expect(dialog).toContain("const toFollow = line.sizesToFollow ? t('new.sizesToFollow', { count: line.sizesToFollow }) : null")
    expect(dialog).toContain("const reason = open === 0 ? (toFollow ?? t('new.lineFull')) : null")
    for (const locale of ['en', 'it'] as const) expect(createTranslator(locale, CATALOGUE[locale].production ?? {})('new.sizesToFollow', { count: 15 }), locale).toContain('15')
  })
})
