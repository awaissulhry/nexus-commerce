import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { priceWaits } from '../../../purchasing/buying/fixtures'
import type { SupplierInvoice } from '../api'
import { GoodsWaiting } from './GoodsBesideInvoice'
import { asksForGoods } from './model'

const render = (node: ReactElement, locale: 'en' | 'it'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['buying-now']) }, node)).replace(/<!-- -->/g, '')
const invoice = (over: object): SupplierInvoice => ({ kind: 'INVOICE', status: 'RECEIVED', lines: [{ kind: 'GOODS', purchaseOrderLine: null, subcontractOrder: null }], matches: [], ...over }) as unknown as SupplierInvoice

describe('an invoice that is here before the price of its goods', () => {
  it('looks for goods while a line of goods has no order, or its order has no price; never once it is approved, nor for a credit note', () => {
    const ordered = [{ kind: 'GOODS', purchaseOrderLine: { id: 'pol-1' }, subcontractOrder: null }]
    expect(asksForGoods(invoice({}))).toBe(true)
    expect(asksForGoods(invoice({ lines: ordered }))).toBe(false)
    expect(asksForGoods(invoice({ lines: ordered, matches: [{ orderedUnitPrice: '0.000000' }] }))).toBe(true)
    // Without the right to costs no price is in the answer: nothing is asked.
    expect(asksForGoods(invoice({ lines: ordered, matches: [{}] }))).toBe(false)
    expect(asksForGoods(invoice({ lines: [{ kind: 'SERVICE', purchaseOrderLine: null, subcontractOrder: null }] }))).toBe(false)
    expect([asksForGoods(invoice({ status: 'APPROVED' })), asksForGoods(invoice({ kind: 'CREDIT_NOTE' }))]).toEqual([false, false])
  })
  it('says which delivery waits and gives the window that writes its price; at most three', () => {
    const rows = [1, 2, 3, 4].map((n) => priceWaits({ receipt: { id: `gr-${n}`, name: `SEED-GR-000${n}` } }))
    const html = render(createElement(GoodsWaiting, { rows, supplier: 'Seed Zips', onWrite: () => undefined }), 'en')
    for (const text of ['Goods of Seed Zips are here without an order: SEED-GR-0001.', 'Write the price…', 'Zip black, 60 cm, Lining, grey']) expect(html, text).toContain(text)
    expect(html).not.toContain('SEED-GR-0004')
    expect(render(createElement(GoodsWaiting, { rows: [priceWaits({ why: 'NO_PRICE', order: { id: 'po-3', number: 'SEED-PO-0003', status: 'RECEIVED', version: 2 } })], supplier: 'Seed Zips', onWrite: () => undefined }), 'it')).toContain('SEED-PO-0003 è partito')
    // What was said to be a present may be what this invoice is for.
    expect(render(createElement(GoodsWaiting, { rows: [priceWaits({ why: 'NO_PRICE', present: true, order: { id: 'po-3', number: 'SEED-PO-0003', status: 'RECEIVED', version: 2 } })], supplier: 'Seed Zips', onWrite: () => undefined }), 'en')).toContain('Order SEED-PO-0003 holds goods that were said to be a present, and no invoice was expected.')
  })
})
