import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BRN, canOf, order, STYLE, STYLE_ID, STYLE_ROWS } from '../_demo/fixtures'
import { ADD_LINE_EMPTY, addLineHeldOf, addLineShown, newLineOf, piecesOf, sizesOfText, type AddLineState } from './add-line'
import { addLines, EMPTY_HISTORY, haveLinesOf, lineIdentity, newLineKey } from './lines-draft'

/**
 * owr-s2-f2b (finish audit OFFICE-ORDERS row 6 + W7; prototype oplus.js:112-118 `laddModal`, :143-146 `lineAdd`, rec.js:323 `lineMay`,
 * core.js:570): "Add a line" — the model, Material, Pieces, "Sizes — they can come later" (pieces × size), the app's Colour only
 * with several colours; ONE new row, written by Review and save; the door only while the order is CONFIRMED and not printed yet.
 * Every name and number is made up.
 */

const LEATHER = '0190f0e2-7a7a-7000-8000-000000000001'
const filled = (over: Partial<AddLineState> = {}): AddLineState => ({
  ...ADD_LINE_EMPTY,
  styles: [{ ...STYLE_ROWS[0]!, brand: { id: 'p' }, colourways: STYLE.colourways.map((colourway) => ({ id: colourway.id, listPriced: colourway.id !== BRN.id })) }],
  model: `style:${STYLE_ID}`, // owr-s2-addline (pin moved: the state holds the Model select's value, was `styleId`)
  style: STYLE,
  leathers: [{ valueId: LEATHER, name: 'Kangaroo (made up)' }],
  leatherId: LEATHER,
  colourwayId: BRN.id,
  pieces: '4',
  sizes: '2 × 50, 2 × 52',
  ...over,
})
const none = new Set<string>()

describe('owr-s2-f2b: P\'s pieces and sizes', () => {
  it('pieces: a whole number from 1 to 99,999, never rounded', () => {
    expect(['1', '12', '99999'].map(piecesOf)).toEqual([1, 12, 99999])
    expect(['0', '100000', '2.5', '-1', 'a', ''].map(piecesOf)).toEqual([null, null, null, null, null, null])
  })

  it('sizes: pieces × size (P\'s order), only the sizes the colour offers; empty: they come later', () => {
    expect(sizesOfText('2 × 50, 1 × 52', ['48', '50', '52'])).toEqual({ kind: 'read', sizes: { '50': 2, '52': 1 }, sum: 3 })
    expect(sizesOfText('2x50; 2 x 50 · 1*52', ['50', '52'])).toEqual({ kind: 'read', sizes: { '50': 4, '52': 1 }, sum: 5 })
    expect(sizesOfText('  ', ['50'])).toEqual({ kind: 'empty' })
    expect(sizesOfText('2 × 46', ['48', '50'])).toEqual({ kind: 'notOffered', size: '46' })
    expect(sizesOfText('fifty', ['50'])).toEqual({ kind: 'bad', token: 'fifty' })
  })
})

describe('owr-s2-f2b: what holds "Add the line"', () => {
  it('nothing, when the model, colour, pieces and sizes agree', () => {
    expect(addLineHeldOf(filled(), { have: none, seesPrices: true, customer: 'Moto' })).toBeNull()
  })

  it('the model, the colour (the app\'s one extra, only with several), the pieces, the sizes — each in its own words', () => {
    const held = (over: Partial<AddLineState>) => addLineHeldOf(filled(over), { have: none, seesPrices: true, customer: 'Moto' })?.key
    expect(held({ model: '' })).toBe('lm.addLine.held.model') // owr-s2-addline: was `styleId: null`
    expect(held({ style: null })).toBe('lm.addLine.held.reading')
    expect(held({ colourwayId: null })).toBe('lm.addLine.held.colour')
    expect(held({ pieces: '0' })).toBe('lm.addLine.held.pieces')
    expect(held({ sizes: '2 × 46' })).toBe('lm.addLine.held.sizesNotOffered')
    expect(held({ sizes: 'fifty' })).toBe('lm.addLine.held.sizesBad')
    expect(addLineHeldOf(filled({ sizes: '1 × 50' }), { have: none, seesPrices: true, customer: 'Moto' })).toEqual({ key: 'lm.addLine.held.sizesSum', params: { sum: 1, pieces: 4 } })
    // One ACTIVE colour: taken silently (no Colour field, nothing held).
    const one = { ...STYLE, colourways: [STYLE.colourways[2]!] }
    expect(addLineHeldOf(filled({ style: one, colourwayId: null }), { have: none, seesPrices: true, customer: 'Moto' })).toBeNull()
  })

  it('the same model, colour and leather on the order already: held; in another leather: a line of its own (P adds the same model again)', () => {
    const have = new Set([lineIdentity(STYLE_ID, BRN.id, LEATHER)])
    expect(addLineHeldOf(filled(), { have, seesPrices: true, customer: 'Moto' })?.key).toBe('lm.addLine.held.already')
    expect(addLineHeldOf(filled({ leatherId: '' }), { have, seesPrices: true, customer: 'Moto' })).toBeNull()
  })

  it('who sees no prices never adds a colour no price list prices for the customer (someone who sees prices adds it)', () => {
    expect(addLineHeldOf(filled(), { have: none, seesPrices: false, customer: 'Moto' })).toEqual({ key: 'lm.addLine.held.noList', params: { customer: 'Moto' } })
    expect(addLineHeldOf(filled({ colourwayId: STYLE.colourways[0]!.id }), { have: none, seesPrices: false, customer: 'Moto' })).toBeNull()
  })
})

describe('owr-s2-f2b: the ONE new row', () => {
  it('its cells from the sizes, its leather as the line\'s option, its key by style, colour and leather', () => {
    const row = newLineOf(filled())!
    expect(row).toMatchObject({ styleId: STYLE_ID, colourwayId: BRN.id, sizes: { '50': 2, '52': 2 }, options: [{ valueId: LEATHER }], price: '' })
    expect(row.key).toBe(newLineKey(STYLE_ID, BRN.id, LEATHER))
    // "Not decided yet": no option; sizes later: no cells (the row waits in the table for them).
    const later = newLineOf(filled({ leatherId: '', sizes: '' }))!
    expect(later.options).toBeUndefined()
    expect(later.sizes).toEqual({})
    // One offered size takes all the pieces.
    const oneSize = { ...STYLE, colourways: [{ ...STYLE.colourways[2]!, offeredSizes: ['50'] }] }
    expect(newLineOf(filled({ style: oneSize, colourwayId: null, sizes: '' }))!.sizes).toEqual({ '50': 4 })
  })

  it('the draft keeps a second line of the same model and colour in another leather; the same one again is dropped', () => {
    const value = order('CONFIRMED')
    const first = newLineOf(filled())!
    const other = newLineOf(filled({ leatherId: '' }))!
    const once = addLines(EMPTY_HISTORY, value, [first])
    expect(addLines(once, value, [other]).draft.added).toHaveLength(2)
    expect(addLines(once, value, [first]).draft.added).toHaveLength(1)
    expect(haveLinesOf(value, once.draft).has(lineIdentity(STYLE_ID, BRN.id, LEATHER))).toBe(true)
  })
})

describe('owr-s2-f2b W7: the door only while CONFIRMED and not printed yet (P rec.js:323 + core.js:570), hidden outside it', () => {
  it('who changes the order, on a confirmed order not printed yet', () => {
    expect(addLineShown(order('CONFIRMED'), canOf('owner'))).toBe(true)
    expect(addLineShown(order('CONFIRMED', { chain: { ...order('CONFIRMED').chain, printedAt: '2026-11-20T09:00:00.000Z' } }), canOf('owner'))).toBe(false)
    for (const status of ['IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'CLOSED', 'CANCELLED'] as const) expect(addLineShown(order(status), canOf('owner')), status).toBe(false)
    expect(addLineShown(order('CONFIRMED'), canOf('manager'))).toBe(false)
  })

  it('every door reads the ONE rule', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('./view/lines/LinesHead.tsx').match(/addLineShown\(order, model\.can\)/g)?.length).toBe(2)
    expect(read('./view/LinesTab.tsx')).toContain('boxes && addLineShown(order, model.can)')
    expect(read('./lines-add-door.ts')).toContain('!addLineShown(order, can)')
  })
})

describe('owr-s2-f2b (the lead\'s fold): the Draft / Sent page says which styles are the customer\'s', () => {
  it('a style with the customer\'s brand is "Your designs", one without is "The factory\'s range"', () => {
    const page = readFileSync(new URL('../draft/OfficeDraftPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('ownLabel: !!style.brand')
  })
})
