import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator, messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider, ReaderProvider } from '../../../../../lib/i18n/provider'
import { kindWordsFor } from '../../../../../lib/order-lines/line-label'
import type { OrdersSheetOrder } from '../../../../../lib/orders-sheet/model'
import { ValueCell, type SheetContext } from '../../../../../lib/orders-sheet/view/SheetCells'
import { readLine, readRow } from './fixtures'
import { sheetLineSchema, sheetRowSchema } from './api'
import { sheetOrderOf } from './map'

/**
 * owr-a-f15b (F15 W10; prototype sheet.js:97 `${KIND_WORD[it.kind]} ${row.i + 1}`) — the office orders sheet's piece rows say the piece's
 * name: its kind (the read's `product.productType`) and its place among the row's lines ("Race suit 1"). A line in the customer's words (no
 * product) keeps its words and the "As text" chip; a read without the kind, as before (the code · name). The portal's door gives no label:
 * its rows stay as they were.
 */

const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
const PREFIX = '/w/demo'
const SUIT = { styleId: 'style-1', code: 'RS-01', name: 'Made-up race suit No. 27', productType: 'SUIT' as const }
const JACKET = { styleId: 'style-2', code: 'JK-02', name: 'Made-up touring jacket', productType: 'JACKET' as const }
const noop = () => undefined
const ctx = (kind: 'office' | 'portal'): SheetContext => ({ kind, withNew: false, shut: new Set(), totals: { orders: 0, lines: 0, pieces: 0, selected: false }, t, locale: 'en', department: () => null, onToggle: noop, onOpen: noop, onNewOrder: noop })
const draw = (element: ReactElement, reader: 'office' | 'outside' = 'office') => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture', 'order-life']) }, createElement(ReaderProvider, { reader }, element)))
const what = (of: OrdersSheetOrder, index: number, kind: 'office' | 'portal' = 'office') =>
  draw(createElement(ValueCell, { data: { key: of.lines[index]!.key, kind: 'C', order: of, line: of.lines[index]!, index }, context: ctx(kind), sheetColumn: 'what' } as never), kind === 'portal' ? 'outside' : 'office')

describe('owr-a-f15b: the sheet read\'s piece line carries its style\'s kind', () => {
  it('product.productType parsed; a kind this web does not know reads as none; an older answer parses as before', () => {
    expect(sheetLineSchema.parse({ ...readLine(1), product: SUIT }).product).toEqual(SUIT)
    expect(sheetLineSchema.parse({ ...readLine(1), product: { ...SUIT, productType: 'CAPE' } }).product?.productType).toBeNull()
    expect(sheetLineSchema.parse(readLine(1)).product?.productType ?? null).toBeNull()
  })
})

describe('owr-a-f15b: the office sheet names each piece "<kind> <n>"', () => {
  const row = sheetRowSchema.parse(
    readRow({
      kind: 'REQUEST',
      id: 'req-mixed',
      number: 'RQ-0050',
      life: 'SENT',
      lines: [readLine(1, { product: SUIT }), readLine(2, { kind: 'DESCRIBED', product: null, text: 'A rain cover, as in my message' }), readLine(3, { product: JACKET })],
    }),
  )

  it('with the products\' words: Race suit 1 · (the words line keeps its words, and its place) · Jacket 3; in Italian Tuta 1 · Giacca 3', () => {
    const order = sheetOrderOf(row, PREFIX, t, kindWordsFor('en', 'office'))
    expect(order.lines.map((line) => line.label ?? null)).toEqual(['Race suit 1', null, 'Jacket 3'])
    expect(sheetOrderOf(row, PREFIX, t, kindWordsFor('it', 'office')).lines.map((line) => line.label ?? null)).toEqual(['Tuta 1', null, 'Giacca 3'])
    // no words given (a caller that names none): no label, the row as before
    expect(sheetOrderOf(row, PREFIX, t).lines.every((line) => !('label' in line))).toBe(true)
  })

  it('the piece row\'s Product cell: the name, never the code · name; the words line keeps its words and "As text"', () => {
    const order = sheetOrderOf(row, PREFIX, t, kindWordsFor('en', 'office'))
    const first = what(order, 0)
    expect(first).toContain('Race suit 1')
    expect(first).not.toContain('RS-01')
    expect(what(order, 2)).toContain('Jacket 3')
    const words = what(order, 1)
    expect(words).toContain('A rain cover, as in my message')
    expect(words).toContain('As text')
    // a read without the kind: the code · name, as before
    const before = sheetOrderOf(sheetRowSchema.parse(readRow({ lines: [readLine(1)] })), PREFIX, t, kindWordsFor('en', 'office'))
    expect(what(before, 0)).toContain('RS-01 · Race suit')
  })

  it('no label given (the portal\'s door names none): the same cell draws the product as before, in both doors', () => {
    const order = sheetOrderOf(row, PREFIX, t)
    expect(what(order, 0, 'portal')).toContain('RS-01 · Made-up race suit No. 27')
    expect(what(order, 0, 'office')).toContain('RS-01 · Made-up race suit No. 27')
  })
})
