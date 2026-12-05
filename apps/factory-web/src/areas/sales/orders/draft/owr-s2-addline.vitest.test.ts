import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { BRN, STYLE, STYLE_ID } from '../_demo/fixtures'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { ADD_LINE_EMPTY, requestLineHeldOf, requestLineOf, type AddLineRequest, type AddLineState } from '../record/add-line'
import { AddLineDialog } from '../record/view/lines/AddLineDialog'
import { addLinePageOf, linesPageOf } from '../list/office-sheet/map' // owr-s2-fx17: the "+" door vs the plain view link
import { CONFIRMED_ROW, DRAFT_ROW } from '../list/office-sheet/fixtures'

// The DS Modal draws into a portal once hydrated, never on the server: here it draws in place.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, children, footer }: { open: boolean; title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) => (open ? createElement('section', { role: 'dialog', 'data-modal': '' }, createElement('h2', null, title as never), createElement('p', { 'data-sub': '' }, subtitle as never), children as never, footer as never) : null)
  return { ...actual, Modal }
})

/**
 * owr-s2-addline (plan-S2-addline; prototype core.js:705 `sheetAddLine`, oplus.js:112-118 `laddModal`, :140-143 `lineAdd`) — the Draft / Sent
 * order's "Add a line" opens THE window of the confirmed order, in its request mode: P's four groups (Your designs · The factory's range · A
 * new design "New: <kind>" · As in my message), Material by the model, Pieces, "Sizes — they can come later"; "Add the line" writes ONE
 * custom line at once (writeRow(null, …)). Every name and number is made up.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const KANGAROO = { valueId: '0190f0e2-7a7a-7000-8000-0000000000a1', name: 'Kangaroo (made up)' }
const COWHIDE = { valueId: '0190f0e2-7a7a-7000-8000-0000000000a2', name: 'Cowhide (made up)' }
const REQUEST: AddLineRequest = { kinds: [{ code: 'RACE_SUIT', words: 'Race suit (made up)' }], materials: [KANGAROO, COWHIDE] }
const STYLES = [
  { id: STYLE_ID, code: STYLE.code, name: STYLE.name, brand: { id: '0190f0e2-7a7a-7000-8000-0000000000b1' } },
  { id: '0190f0e2-7a7a-7000-8000-0000000000b2', code: 'DEMO-PNT-02', name: 'Pantalone demo', brand: null },
]
const style = (over: Partial<AddLineState> = {}): AddLineState => ({ ...ADD_LINE_EMPTY, styles: STYLES, model: `style:${STYLE_ID}`, style: STYLE, leathers: [KANGAROO, COWHIDE], leatherId: KANGAROO.valueId, colourwayId: BRN.id, pieces: '4', sizes: '2 × 50, 2 × 52', ...over })
const other = (model: string, over: Partial<AddLineState> = {}): AddLineState => ({ ...ADD_LINE_EMPTY, styles: STYLES, model, pieces: '3', ...over })

describe('owr-s2-addline: what "Add the line" writes on a Draft / Sent order (P lineAdd: at once, ONE custom line)', () => {
  it('a style: its id, the colour picked, its Material choice (the leather picked) and the pieces with their sizes', () => {
    expect(requestLineOf(style(), REQUEST)).toEqual({
      styleId: STYLE_ID,
      colourwayId: BRN.id,
      choices: [{ topic: 'Material', options: ['Kangaroo (made up)', 'Cowhide (made up)'], picked: 'Kangaroo (made up)' }],
      quantity: 4,
      sizes: [
        { size: '50', quantity: 2 },
        { size: '52', quantity: 2 },
      ],
    })
  })

  it('"Not decided yet": the choice with no pick; one leather: no choice (a choice is between two); no colour picked: none sent', () => {
    expect(requestLineOf(style({ leatherId: '' }), REQUEST)?.choices).toEqual([{ topic: 'Material', options: ['Kangaroo (made up)', 'Cowhide (made up)'], picked: null }])
    expect(requestLineOf(style({ leathers: [KANGAROO] }), REQUEST)).not.toHaveProperty('choices')
    const open = requestLineOf(style({ colourwayId: null, sizes: '' }), REQUEST)!
    expect(open).not.toHaveProperty('colourwayId')
    expect(open).not.toHaveProperty('sizes')
    expect(open.quantity).toBe(4)
  })

  it('"New: <kind>": its garment type and the Material choice from the record\'s materials; one material only: no choice', () => {
    expect(requestLineOf(other('new:RACE_SUIT', { leatherId: COWHIDE.valueId, sizes: '1 × XXL, 2 × 3XL' }), REQUEST)).toEqual({
      garmentType: 'RACE_SUIT',
      choices: [{ topic: 'Material', options: ['Kangaroo (made up)', 'Cowhide (made up)'], picked: 'Cowhide (made up)' }],
      quantity: 3,
      sizes: [
        { size: 'XXL', quantity: 1 },
        { size: '3XL', quantity: 2 },
      ],
    })
    expect(requestLineOf(other('new:RACE_SUIT'), { materials: [KANGAROO] })).toEqual({ garmentType: 'RACE_SUIT', quantity: 3 })
  })

  it('"As in my message": the pieces only (and the sizes when typed: any size words)', () => {
    expect(requestLineOf(other('text'), REQUEST)).toEqual({ quantity: 3 })
    expect(requestLineOf(other('text', { sizes: '3 × M' }), REQUEST)).toEqual({ quantity: 3, sizes: [{ size: 'M', quantity: 3 }] })
  })

  it('more than six leathers: six options, the picked one kept', () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ valueId: `v${index}`, name: `Leather ${index} (made up)` }))
    const choice = requestLineOf(style({ leathers: many, leatherId: 'v7' }), REQUEST)!.choices![0]!
    expect(choice.options).toHaveLength(6)
    expect(choice.options).toContain('Leather 7 (made up)')
    expect(choice.picked).toBe('Leather 7 (made up)')
  })
})

describe('owr-s2-addline: what holds "Add the line" on a request — and what never does', () => {
  const held = (state: AddLineState) => requestLineHeldOf(state)?.key
  it('the model, a style still read, the pieces, the sizes (bad · not offered · their sum)', () => {
    expect(held(style({ model: '' }))).toBe('lm.addLine.held.model')
    expect(held(style({ style: null }))).toBe('lm.addLine.held.reading')
    expect(held(style({ leathers: null }))).toBe('lm.addLine.held.reading')
    expect(held(style({ pieces: '0' }))).toBe('lm.addLine.held.pieces')
    expect(held(style({ pieces: '2.5' }))).toBe('lm.addLine.held.pieces')
    expect(held(style({ sizes: 'fifty' }))).toBe('lm.addLine.held.sizesBad')
    // brown makes 48–54: "not made in this colour"; no colour picked: the style's run — "not made in this model"
    expect(requestLineHeldOf(style({ sizes: '2 × 46, 2 × 50' }))).toEqual({ key: 'lm.addLine.held.sizesNotOffered', params: { size: '46' } })
    expect(requestLineHeldOf(style({ colourwayId: null, sizes: '4 × 60' }))).toEqual({ key: 'lm.addLine.held.sizesNotInModel', params: { size: '60' } })
    expect(requestLineHeldOf(style({ sizes: '1 × 50' }))).toEqual({ key: 'lm.addLine.held.sizesSum', params: { sum: 1, pieces: 4 } })
    expect(requestLineOf(style({ sizes: '1 × 50' }), REQUEST)).toBeNull()
  })

  it('never the colour (the Confirm window asks it), an equal line or a list price; "New" and "As in my message" read nothing', () => {
    expect(held(style())).toBeUndefined()
    expect(held(style({ colourwayId: null, sizes: '2 × 46, 2 × 56' }))).toBeUndefined()
    const unpriced = STYLES.map((entry) => ({ ...entry, colourways: STYLE.colourways.map((colourway) => ({ id: colourway.id, listPriced: false })) }))
    expect(held(style({ styles: unpriced }))).toBeUndefined()
    expect(held(other('new:RACE_SUIT'))).toBeUndefined()
    expect(held(other('text'))).toBeUndefined()
  })
})

describe('owr-s2-addline: THE window in its request mode (P laddModal), and the confirmed order\'s as before', () => {
  const draw = (state: AddLineState, request: AddLineRequest | null, locale: (typeof LOCALES)[number] = 'en') =>
    render(createElement(AddLineDialog, { subtitle: 'SEED-RQ-0001 · Made-up race kit 2027', state, held: null, refused: null, request }), locale)

  it('four groups: Your designs · The factory\'s range · A new design ("New: <kind>") · As in my message; P\'s subtitle', () => {
    const html = draw(style(), REQUEST)
    const text = textOf(html)
    expect(html).toContain('label="Your designs"')
    expect(html).toContain('label="The factory’s range"')
    expect(html).toContain('label="A new design"')
    expect(text).toContain('New: Race suit (made up)')
    expect(html).toMatch(/<option value="text">As in my message<\/option>/)
    expect(text).toContain('SEED-RQ-0001 · Made-up race kit 2027')
    for (const words of ['Add a line', 'The model', 'Colour', 'Material', 'Pieces', 'Sizes — they can come later', 'Add the line']) expect(text, words).toContain(words)
    // the colour is optional on a request: "Not decided yet", never "Choose the colour…"
    expect(text).not.toContain('Choose the colour…')
  })

  it('Material: a style its leathers, "New" the record\'s materials, "As in my message" "—"', () => {
    expect(textOf(draw(style(), REQUEST))).toContain('Kangaroo (made up)')
    expect(textOf(draw(other('new:RACE_SUIT'), REQUEST))).toContain('Cowhide (made up)')
    const text = draw(other('text'), REQUEST)
    expect(text).toContain('value="—"')
    expect(text).not.toContain('Kangaroo (made up)')
  })

  it('the confirmed order (no request): no "A new design", no "As in my message", the colour asked', () => {
    const text = textOf(draw(style(), null))
    expect(text).not.toMatch(/A new design|As in my message|New: /)
    expect(text).toContain('Choose the colour…')
  })

  it('Italian', () => {
    const html = draw(style(), REQUEST, 'it')
    const text = textOf(html)
    for (const words of ['Aggiungi una riga', 'Il modello', 'Nuovo: Race suit (made up)', 'Taglie — possono arrivare dopo']) expect(text, words).toContain(words)
    expect(html).toContain('label="Un nuovo modello"')
  })
})

describe('owr-s2-addline: the doors open THE window; the save is writeRow(null, …); the empty row is gone', () => {
  const page = read('./OfficeDraftPage.tsx')
  it('the Draft / Sent table\'s "Add a line" and `?add=1` open it; nothing sets a pending row any more', () => {
    expect(page).toContain('onAdd: () => addLine.open(), // owr-s2-addline')
    expect(page).toContain("if (door === 'open') addLine.open()")
    expect(page).toContain('save: (fields, onError) => writeRow(null, fields, onError)')
    expect(page).toContain('<AddLineDialog subtitle={addTitle} state={addLine.window.state} held={addLine.window.held} refused={addLine.window.refused} request={addRequest} actions={addLine.actions} />')
    expect(page).not.toMatch(/setPending|onDropPending/)
    for (const file of ['./view/OfficeDraftView.tsx', './view/SentLines.tsx', '../../../../lib/order-draft/view/DraftPage.tsx']) expect(read(file), file).not.toContain('pending: model.pending')
  })

  it('the hook: ACTIVE styles only (P), a style\'s colours and leathers read, the line from requestLineOf', () => {
    const hook = read('./use-request-add-line.ts')
    expect(hook).toContain("style.status === 'ACTIVE'")
    expect(hook).toContain('Promise.all([getStyle(api, styleId), getLeathers(api, styleId)])')
    expect(hook).toContain('const fields = requestLineOf(shown, request)')
  })

  it('the confirmed order\'s window: P\'s "number · subject" (the ONE rule), F2b\'s acts mapped onto the neutral props', () => {
    const tab = read('../record/view/LinesTab.tsx')
    expect(tab).toContain("subtitle={orderTitleWith(order.number, subject, f('owr.band.newOrder'))}")
    expect(tab).toContain('onPick: (model) => actions?.onAddLinePick?.(styleIdOf(model))')
  })

  it('the orders sheet\'s "+" asks the window (`&add=1`); a plain view link of the Lines never does (owr-s2-fx17)', () => {
    expect(addLinePageOf('/w/demo', DRAFT_ROW)).toBe('/w/demo/sales/orders/new?draft=req-draft&tab=lines&add=1')
    expect(addLinePageOf('/w/demo', CONFIRMED_ROW)).toBe('/w/demo/sales/orders/order-1?tab=lines&add=1')
    expect(linesPageOf('/w/demo', DRAFT_ROW)).toBe('/w/demo/sales/orders/new?draft=req-draft&tab=lines')
    expect(linesPageOf('/w/demo', CONFIRMED_ROW)).toBe('/w/demo/sales/orders/order-1?tab=lines')
  })

  it('words: the new one in English and Italian; the empty row\'s "Choose the model of the new line first." is gone', () => {
    for (const locale of LOCALES) {
      expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['lm.addLine.held.sizesNotInModel'], locale).toContain('{size}')
      expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['owr.sentLines.pending'], locale).toBeUndefined()
    }
  })
})
