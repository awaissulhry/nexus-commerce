import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { designOnPieces, designRowsOf, type FreezePart } from './freeze'

/**
 * owr-b-77 (F17 W4; the lead's pick A, 2026-12-04; P rec.js:534-546 canChangeRows, :591 the section) — "Can it still change?" as the
 * design: ONE sentence ("Yes. You change it at once; a new design needs the customer's approval." + the freeze rules' true part), ONE
 * table "Each part · Now · Next" with the design's parts and three words — each word the server's verdict, never "Can change" where Save
 * would refuse or ask the customer's yes. No floor line, no rule words, no fold. Made-up data only.
 */

const part = (field: FreezePart['field'], word: FreezePart['word'], next: FreezePart['next'] = null): FreezePart => ({ field, word, of: null, words: null, next, customerRule: false })
// SEED-SO-0104 on the look copy (cutting started): sizes need the customer's yes, the colourway is cut, the price needs a yes.
const CUT: FreezePart[] = [
  part('SIZE_QUANTITY', 'needsYes', { stage: 'FINISHED', word: 'cantChange' }),
  part('COLOURWAY', 'cantChange'),
  part('DELIVERY_DATE', 'canChange', { stage: 'SHIPPED', word: 'cantChange' }),
  part('SHIP_TO', 'canChange', { stage: 'SHIPPED', word: 'cantChange' }),
  part('PRICE', 'needsYes'),
]
const OPEN: FreezePart[] = ['SIZE_QUANTITY', 'COLOURWAY', 'DELIVERY_DATE', 'SHIP_TO', 'PRICE'].map((field) => part(field as FreezePart['field'], 'canChange'))

describe('W4: the design\'s parts, each word the server\'s', () => {
  it('cutting started: Lines need the customer\'s yes, the colourway named under it; Design needs a yes until it is on the pieces', () => {
    const rows = designRowsOf({ parts: CUT, price: false, printed: false })
    expect(rows.map((row) => row.key)).toEqual(['lines', 'design', 'promise', 'delivery'])
    expect(rows[0]).toEqual({ key: 'lines', now: 'needsYes', also: { field: 'COLOURWAY', word: 'cantChange' }, next: { word: 'cantChange', stage: 'FINISHED', onPieces: false } })
    expect(rows[1]).toEqual({ key: 'design', now: 'needsYes', also: null, next: { word: 'cantChange', stage: null, onPieces: true } })
    expect(rows[2]).toEqual({ key: 'promise', now: 'canChange', also: null, next: { word: 'cantChange', stage: 'SHIPPED', onPieces: false } })
    expect(rows[3]).toEqual({ key: 'delivery', now: 'canChange', also: null, next: { word: 'cantChange', stage: 'SHIPPED', onPieces: false } })
  })

  it('Price only for a price reader; printed: the design can\'t change any more; all open: no name under Lines, the same word next', () => {
    expect(designRowsOf({ parts: CUT, price: true, printed: false }).map((row) => row.key)).toEqual(['lines', 'design', 'promise', 'price', 'delivery'])
    expect(designRowsOf({ parts: CUT, price: true, printed: false })[3]).toMatchObject({ key: 'price', now: 'needsYes' })
    expect(designRowsOf({ parts: CUT, price: false, printed: true })[1]).toEqual({ key: 'design', now: 'cantChange', also: null, next: { word: 'cantChange', stage: null, onPieces: false } })
    const open = designRowsOf({ parts: OPEN, price: false, printed: false })
    expect(open[0]).toEqual({ key: 'lines', now: 'canChange', also: null, next: { word: 'canChange', stage: null, onPieces: false } })
    // a frozen part "Change anyway…" may pass stays "Can't change any more" (no fourth word): the colourway alone frozen
    const frozen = designRowsOf({ parts: [part('SIZE_QUANTITY', 'cantChange'), part('COLOURWAY', 'cantChange')], price: false, printed: false })
    expect(frozen[0]).toMatchObject({ now: 'cantChange', also: null })
  })

  it('the design is on the pieces once every live work order is printed and started', () => {
    expect(designOnPieces([])).toBe(false)
    expect(designOnPieces([{ status: 'IN_PROGRESS' }, { status: 'COMPLETED' }])).toBe(true)
    expect(designOnPieces([{ status: 'IN_PROGRESS' }, { status: 'RELEASED' }])).toBe(false)
    expect(designOnPieces([{ status: 'CANCELLED' }, { status: 'CLOSED' }])).toBe(true)
    expect(designOnPieces([{ status: 'CANCELLED' }])).toBe(false)
    expect(designOnPieces([{ status: 'ON_HOLD' }])).toBe(false)
  })
})

describe('W4: the view and its words', () => {
  const view = readFileSync(new URL('./view/FreezeSection.tsx', import.meta.url), 'utf8')

  it('ONE sentence in the design\'s form, the rules\' true part after it; ONE table; no floor line, no fold', () => {
    expect(view).toContain("<strong>{t('changesTab.freeze.p.yes')}</strong> {t('changesTab.freeze.p.atOnce', { tail: t(printed ? 'changesTab.freeze.p.designFixed' : 'changesTab.freeze.p.designNeedsYes') })}")
    expect(view).toContain("{verdict.kind === 'locked' ? ` ${sentence(verdict)}` : null}")
    expect(view).toContain('const rows = freeze ? designRowsOf({ parts, price: model.can.price === true, printed }) : []')
    for (const gone of ['changesTab.freeze.floor', 'partsOpen', 'changesTab.freeze.noRules', 'customerRule', 'shipToChecked']) expect(view, gone).not.toContain(gone)
  })

  it('the words in en AND it; the first column is "Each part"', () => {
    const keys = ['p.yes', 'p.atOnce', 'p.designNeedsYes', 'p.designFixed', 'p.part.lines', 'p.part.design', 'p.part.promise', 'p.part.price', 'p.part.delivery', 'p.also', 'p.from', 'p.onPieces']
    for (const locale of ['en', 'it'] as const) for (const key of keys) expect(typeof CATALOGUE[locale]['orders']?.[`changesTab.freeze.${key}`], `${locale} ${key}`).toBe('string')
    expect(CATALOGUE.en['orders']?.['changesTab.freeze.col.part']).toBe('Each part')
    expect(CATALOGUE.en['orders']?.['changesTab.freeze.p.part.lines']).toBe('Lines: pieces, sizes, material')
    expect(CATALOGUE.en['orders']?.['changesTab.freeze.floor']).toBeUndefined()
  })
})
