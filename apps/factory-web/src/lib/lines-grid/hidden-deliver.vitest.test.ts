import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { lineShipToReadSchema } from '../order-draft/schema'
import { catalogueFor, createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import type { ModelStyle } from '../order-lines/model'
import { kindsRecord } from '../../portal/customer/neworder/design-data'
import type { LinesGridColumn } from './model'
import { copyOfRow, draftGridLinesOf, isHiddenShipTo, shipToWordsOf, shownShipTo } from './draft/model'
import { copiedCellsOf, nowWordsOf, ownWordsOf } from './order/cells'
import { orderGridLinesOf, type OrderLineIn } from './order/model'
import { gridLineShape } from './order/schema'
import { GridCell } from './view/cells'
import { HiddenCell } from './view/HiddenCell'
import { LineCards } from './view/LineCards'

/**
 * N22 (owner round 2026-12-17, session 6): a line's own delivery address the brand does not share with this reader (a designer) comes as
 * the marker `{ hidden: true }`; its Deliver-to cell says "Hidden by …" with a lock, is never edited there, and the address is never
 * copied or sent back. A line as the order stays "As the order". Made-up addresses only.
 */
const HIDDEN = { hidden: true } as const
const ADDRESS = { name: 'Made-up Hotel', line1: 'Via Esempio 1', postalCode: '00000', city: 'Seedville', country: 'IT' }
const t = (key: string) => key

describe('the read', () => {
  it('a line reads its address, the marker, as the order (null) or nothing; another shape reads as nothing', () => {
    const lineOf = z.object(gridLineShape)
    expect(lineOf.parse({ shipTo: HIDDEN }).shipTo).toEqual(HIDDEN)
    expect(lineOf.parse({ shipTo: ADDRESS }).shipTo).toEqual(ADDRESS)
    expect(lineOf.parse({ shipTo: null }).shipTo).toBeNull()
    expect(lineOf.parse({ shipTo: { hidden: false } }).shipTo).toBeUndefined()
    expect(lineShipToReadSchema.safeParse({ hidden: true, line1: 'x' }).success).toBe(false)
  })

  it('the hidden marker is no address here: no words, nothing to use', () => {
    expect(isHiddenShipTo(HIDDEN)).toBe(true)
    expect(isHiddenShipTo(ADDRESS)).toBe(false)
    expect(shownShipTo(HIDDEN)).toBeUndefined()
    expect(shownShipTo(null)).toBeNull()
    expect(shipToWordsOf(HIDDEN)).toBeNull()
    expect(shipToWordsOf(ADDRESS)).toBe('Made-up Hotel')
  })
})

describe("an order's lines", () => {
  const facts = { product: { id: 'st-1', name: 'Race suit No. 27', code: 'RS27', own: true }, words: null, kind: null, kindName: null, picture: null, colour: { id: 'c-red', name: 'Red' }, colourText: null, material: 'Kangaroo', madeToMeasure: false, person: null, note: 'Logo back', shipTo: null, shipToAddressId: null, filesCount: 1 }
  const line = (over: Partial<OrderLineIn> = {}): OrderLineIn => ({ ...facts, id: 'L1', seq: 1, sizes: [{ size: '48', pieces: 2 }], pieces: 2, sizeText: null, status: undefined, takenOut: false, ...over }) as OrderLineIn
  const rowOf = (over: Partial<OrderLineIn>) => ({ ...orderGridLinesOf({ lines: [line(over)], asks: [] }).rows[0]!, typed: {} })

  it('a hidden address says no address words, and is never in what a copy or an editor starts from', () => {
    const hidden = rowOf({ shipTo: HIDDEN })
    expect(hidden.shipTo).toEqual(HIDDEN)
    expect(ownWordsOf(hidden, 'deliver', t)).toBe('')
    expect(nowWordsOf(hidden, 'deliver', 'portal', t)).toBe('')
    expect(copiedCellsOf(hidden, t)).not.toHaveProperty('deliver')
  })

  it('a line as the order stays "As the order"; a seen address stays its words', () => {
    expect(ownWordsOf(rowOf({ shipTo: null }), 'deliver', t)).toBe('deliver.asOrder')
    expect(ownWordsOf(rowOf({ shipTo: ADDRESS }), 'deliver', t)).toBe('Made-up Hotel')
    expect(nowWordsOf(rowOf({ shipTo: ADDRESS }), 'deliver', 'office', t)).toBe('Made-up Hotel')
    expect(copiedCellsOf(rowOf({ shipTo: ADDRESS }), t)).toMatchObject({ deliver: { kind: 'pick', label: 'Made-up Hotel', data: ADDRESS } })
  })
})

describe("a draft's lines", () => {
  const request = kindsRecord().request
  const styles: ModelStyle[] = request.lines.map((line) => ({ id: line.style.id, code: line.style.code, name: line.style.name, ownLabel: true, productType: 'SUIT', sizes: line.offered }))
  const firstRow = (shipTo: unknown) => draftGridLinesOf({ ...request, lines: [{ ...request.lines[0]!, shipTo } as never], customLines: [] }, styles, 'en')[0]!

  it('a copy of a line whose address is hidden never sends the marker back; a seen address is copied', () => {
    expect(copyOfRow(firstRow(HIDDEN), 'r-copy', { door: 'portal', price: null })).not.toHaveProperty('shipTo')
    expect(copyOfRow(firstRow(ADDRESS), 'r-copy', { door: 'portal', price: null })).toMatchObject({ shipTo: ADDRESS })
  })
})

describe('the cell', () => {
  type Line = { readonly shipTo: typeof HIDDEN | null }
  const column: LinesGridColumn<Line> = {
    colId: 'deliver',
    band: 'filesDelivery',
    label: 'Deliver to',
    text: (line) => (line && line.shipTo === null ? 'As the order' : ''),
    editable: (line) => !line?.shipTo,
    heldWhy: (line) => (line?.shipTo ? 'Hidden by your Admin' : null),
    renderer: ({ row: { line } }) => (line?.shipTo ? createElement(HiddenCell, { words: 'Hidden by your Admin' }) : undefined),
    edit: { kind: 'list', options: () => [] },
  }
  const context = { firstChoice: 'product', placeholder: '', notSaved: (said: string) => said, changed: { was: (before: string) => before, spoken: () => '' }, unsaved: new Map(), shown: new Set(['deliver']), writes: true }
  const cell = (line: Line) => renderToStaticMarkup(createElement(GridCell<Line>, { data: { key: 'L1', line }, gridColumn: column, context } as never))

  it('a hidden address: the lock and the words; a line as the order: its words, as any cell (the renderer said nothing)', () => {
    const hidden = cell({ shipTo: HIDDEN })
    expect(hidden).toContain('fw-lg-hidden')
    expect(hidden).toContain('<svg')
    expect(hidden).toContain('Hidden by your Admin')
    const asOrder = cell({ shipTo: null })
    expect(asOrder).toContain('As the order')
    expect(asOrder).not.toContain('fw-lg-hidden')
  })

  it("on a phone's card: the same, and the hidden field is no button", () => {
    const cards = renderToStaticMarkup(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['lines-grid', 'ds-words']) }, createElement(LineCards<Line>, {
        rows: [{ key: 'L1', line: { shipTo: HIDDEN } }, { key: 'L2', line: { shipTo: null } }], columns: [column], labels: {}, writes: true,
        context, onInput: () => undefined, onNew: () => undefined, wordsOfList: () => ({}) as never,
      } as never)),
    )
    expect(cards).toContain('Hidden by your Admin')
    expect(cards).toContain('As the order')
    expect(cards.match(/<button[^>]*class="fw-lg-cardpick/g) ?? []).toHaveLength(1)
  })

  it('the words, in English and Italian, for each door', () => {
    const en = createTranslator('en', catalogueFor('en', 'lines-grid', 'outside'))
    const italian = createTranslator('it', catalogueFor('it', 'lines-grid', 'outside'))
    expect([en('deliver.hiddenByAdmin'), en('deliver.hiddenByCustomer')]).toEqual(['Hidden by your Admin', 'Hidden by the customer'])
    expect([italian('deliver.hiddenByAdmin'), italian('deliver.hiddenByCustomer')]).toEqual(['Nascosto dal vostro Admin', 'Nascosto dal cliente'])
  })
})
