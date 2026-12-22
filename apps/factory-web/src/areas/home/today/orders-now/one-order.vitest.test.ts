import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { catalogueFor, createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { SheetRowRead } from '../../../sales/orders/list/office-sheet/api'
import type { PriceWaiting } from '../../../sales/orders/price/api'
import type { TodayItem } from '../model'
import type { PrintNeedRow } from '../print-needs/api'
import { needKeyOf, needsOf, type BasketProblem } from './model'
import { onePerOrder, orderKey, pointsOf, type Point } from './one-order'
import { OneOrder } from './OneOrder'

/** "Needs you": one row for one order, with everything that waits on it one press away. Made-up orders. */
const row = (id: string, life: SheetRowRead['life'], over: object = {}) =>
  ({ kind: life === 'SENT' ? 'REQUEST' : 'ORDER', id, number: `SEED-${id}`, life, news: { design: null, problems: 0, label: null }, party: { name: 'Seed Racing' }, ...over }) as unknown as SheetRowRead
const item = (kind: string, record: TodayItem['record'], params: Record<string, string> = {}) => ({ key: `${kind}:${record.id}`, kind, category: 'APPROVAL', record, words: { sentence: { key: kind, params } } }) as unknown as TodayItem
const price = (kind: PriceWaiting['kind'], recordId: string) => ({ kind, recordId, number: `SEED-${recordId}`, subject: '', state: 'MISSING' }) as unknown as PriceWaiting
const lack = (id: string, ...orders: string[]): PrintNeedRow => ({ kind: 'CERTIFICATE', on: { id, name: 'Seed suit' }, amount: null, orders: orders.map((order) => ({ id: order, number: `SEED-${order}` })), count: orders.length })
const show = (over: { rows?: SheetRowRead[]; baskets?: BasketProblem[]; prices?: PriceWaiting[]; lacks?: PrintNeedRow[]; items?: TodayItem[] }) => {
  const rows = over.rows ?? []
  const numbers = new Map(rows.map((entry) => [entry.number!, orderKey(entry.kind === 'ORDER' ? 'ORDER' : 'REQUEST', entry.id)] as const))
  return onePerOrder(pointsOf({ prices: over.prices ?? [], lacks: over.lacks ?? [], needs: needsOf(rows, over.baskets ?? []), needKey: needKeyOf, items: over.items ?? [], numbers }))
}
const said = (point: Point) => (point.of === 'need' ? point.need.kind : point.of === 'item' ? point.item.kind : point.of)

describe('one order, one row', () => {
  const sent = row('R1', 'SENT')
  const request = item('PORTAL_ORDER_REQUEST', { type: 'PortalOrderRequest', id: 'R1', label: 'SEED-R1' })

  it('a new order is one row: Confirm for Sales; for the Owner the price waits one press behind it; the same question is not asked twice', () => {
    expect(show({ rows: [sent], items: [request] }).map((entry) => [said(entry.first), entry.more.map(said)])).toEqual([['confirm', []]])
    expect(show({ rows: [sent], items: [request], prices: [price('REQUEST', 'R1')] }).map((entry) => [said(entry.first), entry.more.map(said)])).toEqual([['confirm', ['price']]])
    // Who may not confirm keeps the question: it is the only thing that says it.
    expect(onePerOrder(pointsOf({ prices: [], lacks: [], needs: [], needKey: needKeyOf, items: [request], numbers: new Map() })).map((entry) => said(entry.first))).toEqual(['PORTAL_ORDER_REQUEST'])
  })

  it('an order with fifteen problems is one row; each of the fifteen is there, one press away; the others keep their own row', () => {
    const baskets = Array.from({ length: 15 }, (_, n): BasketProblem => ({ bundleId: `b${n}`, code: `B-${n}`, typeCode: 'MATERIAL', salesOrderId: 'O7', customer: 'Seed Racing' }))
    const rows = show({ rows: [row('O7', 'IN_PRODUCTION'), row('O8', 'CONFIRMED')], baskets })
    expect(rows.map((entry) => [said(entry.first), entry.more.length])).toEqual([['print', 0], ['problem', 14]])
    expect(new Set(rows.flatMap((entry) => [entry.first, ...entry.more]).map((point) => point.key)).size).toBe(16)
  })

  it('what an order lacks, a wish of the customer and an approval that only says its number stand with it; its next act is what it shows', () => {
    const rows = show({
      rows: [row('O4', 'CONFIRMED'), row('O5', 'CONFIRMED')],
      lacks: [lack('s1', 'O4'), lack('s2', 'O4', 'O5')],
      items: [
        item('ORDER_CHANGE_REQUEST', { type: 'SalesOrder', id: 'O4', label: 'SEED-O4' }),
        item('APPROVAL_TASK', { type: 'ApprovalTask', id: 't1', label: 'SEED-O5 · revision 1' }),
        item('WORK_ORDER_CHANGE', { type: 'WorkOrder', id: 'w1', label: 'SEED-WO-1' }, { order: 'SEED-O4' }),
        item('SCAN_CORRECTION', { type: 'ScanCorrectionRequest', id: 'c1', label: 'SEED-WO-1' }),
      ],
    })
    expect(rows.map((entry) => [said(entry.first), entry.more.map(said)])).toEqual([
      ['print', ['lack', 'ORDER_CHANGE_REQUEST', 'WORK_ORDER_CHANGE']],
      // Two orders wait for the same certificate: that is a row of its own.
      ['lack', []],
      ['print', ['APPROVAL_TASK']],
      ['SCAN_CORRECTION', []],
    ])
  })

  it('a row that names two orders belongs to none of them', () => {
    const two = item('WORK_ORDER_CHANGE', { type: 'WorkOrder', id: 'w1', label: 'SEED-WO-1' }, { from: 'SEED-O4', to: 'SEED-O5' })
    expect(show({ rows: [row('O4', 'CONFIRMED'), row('O5', 'CONFIRMED')], items: [two] })).toHaveLength(3)
  })
})

describe('the row opens in place', () => {
  const points = show({ rows: [row('O4', 'CONFIRMED')], lacks: [lack('s1', 'O4')], items: [item('ORDER_CHANGE_REQUEST', { type: 'SalesOrder', id: 'O4', label: 'SEED-O4' })] })[0]!
  const card = (point: Point, more?: ReactNode) => createElement('p', { key: point.key }, `[${said(point)}]`, more)
  const draw = (locale: 'en' | 'it', opened: boolean) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'today']) }, createElement(OneOrder, { row: points, card, opened })))
  it('says how many more, in both languages, to the ear too; opened, all of them stand under it', () => {
    expect(draw('en', false)).toContain('+ 2 more on this order')
    expect(draw('it', false)).toContain('+ 2 altre cose su questo ordine')
    expect(draw('en', false)).toMatch(/aria-expanded="false"/)
    expect(draw('en', false)).not.toContain('[lack]')
    const open = draw('en', true)
    expect(open).toMatch(/aria-expanded="true"/)
    for (const word of ['[print]', '[lack]', '[ORDER_CHANGE_REQUEST]']) expect(open).toContain(word)
    for (const locale of LOCALES) expect(createTranslator(locale, catalogueFor(locale, 'today', 'office'))('orders.moreOnOrder', { count: 1 })).toContain('1')
  })
  it('the number of the card is the number of its rows', () => {
    expect(readFileSync(new URL('./OrdersNow.tsx', import.meta.url), 'utf8')).toContain('const waiting = orderRows.length +')
  })
})
