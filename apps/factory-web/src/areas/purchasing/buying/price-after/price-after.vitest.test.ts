import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { orderedRow, priceFacts, priceWaits } from '../fixtures'
import { buyingRights } from '../model'
import { OrderedView, type OrderedModel } from '../view/OrderedView'
import { missing, priceRefusal, priceTyped, sumOf, total, typedFrom } from './model'
import { PriceAfterWindow } from './PriceAfterWindow'

// A window draws itself over the page only in a browser: here its name, its body and its button stand in the page, so their words are read.
vi.mock('../../../../lib/window-shell/view/WindowShell', () => ({
  WindowShell: ({ title, subtitle, act, more, children }: { title: string; subtitle?: string; act?: { words: string; held?: string | null } | null; more?: unknown; children: unknown }) => createElement('section', null, title, ' ', subtitle, children as never, more as never, act ? createElement('button', null, act.words, ' | ', act.held ?? 'goes') : null),
}))

const nothing = () => undefined
const render = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['buying-now']) }, node)).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'")
const BUYER = ['purchasing.view', 'purchasing.manage', 'purchasing.send', 'money.cost']
const page = (over: Partial<OrderedModel> = {}): OrderedModel => ({ prefix: '/w/SCA', permissions: BUYER, rights: buyingRights(BUYER), counts: null, list: { asOf: '2026-12-23T09:00:00.000Z', today: '2026-12-23', orders: [], more: false, came: [], cameMore: false }, failed: false, q: '', show: 'all', showCame: false, going: [], notice: null, price: { until: null, waiting: [], more: false }, ...over })

describe('a price typed for goods that are here', () => {
  it('is never 0, never a number that can be read in two ways, and every thing needs one', () => {
    const facts = priceFacts()
    expect(['', '0', '0,00', 'abc', '1.500', '-2'].map(priceTyped)).toEqual([null, null, null, null, null, null])
    expect([priceTyped('2,50'), priceTyped('0.045')]).toEqual(['2.50', '0.045'])
    const typed = typedFrom(facts, true)
    // What is on record stands there as a person writes it; three decimals get a fourth, so that nobody reads thousands.
    expect(typed).toEqual({ 'grl-1': '1,4850', 'grl-2': '' })
    expect(missing(facts, typed)).toBe(1)
    const all = { ...typed, 'grl-2': '2,5' }
    expect([missing(facts, all), sumOf(facts.lines[0]!, all, 'EUR'), total(facts, all)]).toEqual([0, 29_700, 39_700])
  })
  it('says in small words why it did not go', () => {
    const refused = (kind: 'conflict' | 'forbidden', path?: string) => new ApiError(kind, 409, kind, 'words of the server', null, path ? [{ path, message: 'x' }] : [])
    expect([priceRefusal(new Error('net')), priceRefusal(refused('conflict')), priceRefusal(refused('conflict', 'refusal/NO_APPROVER')), priceRefusal(refused('forbidden'))]).toEqual(['lost', 'changed', 'noApprover', 'forbidden'])
  })
})

describe('the page "Ordered"', () => {
  it('puts first what is here without a price, with one button; the long list stays below', () => {
    const html = render(createElement(OrderedView, { model: page({ price: { until: null, waiting: [priceWaits(), priceWaits({ why: 'NO_PRICE', order: { id: 'po-3', number: 'SEED-PO-0003', status: 'RECEIVED', version: 4 }, value: 'USUAL' })], more: false } }), onAction: nothing }))
    for (const text of ['Here, price not known yet · 2', 'no value yet', 'at your usual price for now', 'without an order', 'order SEED-PO-0003, price as agreed', 'Write the price…', '/w/SCA/warehouse/receipts/gr-7', '/w/SCA/purchasing/orders/po-3']) expect(html, text).toContain(text)
    expect(html).not.toContain('0.00')
    expect(render(createElement(OrderedView, { model: page(), onAction: nothing }))).not.toContain('price not known')
    const found = (q: string) => render(createElement(OrderedView, { model: page({ q, price: { until: null, waiting: [priceWaits()], more: false } }), onAction: nothing }))
    expect(found('lining')).toContain('SEED-GR-0007')
    expect(found('buttons')).not.toContain('SEED-GR-0007')
    // From the page that closes a month: only what came up to its last day, said so, with the way to all of them; also when none is left.
    const upTo = (waiting: OrderedModel['price']['waiting']) => render(createElement(OrderedView, { model: page({ price: { until: '2026-11-30', waiting, more: false } }), onAction: nothing }))
    for (const text of ['Came until 30/11/2026, price not known yet · 1', 'Show all goods without a price', '/w/SCA/purchasing/orders"']) expect(upTo([priceWaits()]), text).toContain(text)
    expect(upTo([])).toContain('price not known yet · 0')
  })
  it('prices that wait for a yes say whose, with one press to take them back; nobody types them twice', () => {
    const waits = (approver: string | null) => priceWaits({ why: 'NO_PRICE', order: { id: 'po-3', number: 'SEED-PO-0003', status: 'RECEIVED', version: 4 }, typed: { pressId: 'press-1', forYes: true, approver } })
    const html = render(createElement(OrderedView, { model: page({ price: { until: null, waiting: [waits('Finance')], more: false } }), onAction: nothing }))
    for (const text of ['its price waits for a yes from Finance', 'Take it back']) expect(html, text).toContain(text)
    expect(html).not.toContain('Write the price…')
    expect(render(createElement(OrderedView, { model: page({ price: { until: null, waiting: [waits(null)], more: false } }), onAction: nothing }))).toContain('its price waits for a yes')
  })
  it('an order written for goods that are here is never sent: its price is written again, or it is taken back', () => {
    const list = { ...page().list!, orders: [orderedRow({ state: 'NOT_SENT', goodsHere: true, sentAt: null })] }
    const html = render(createElement(OrderedView, { model: page({ list }), onAction: nothing }))
    expect(html).toContain('Write it again')
    expect(html).toContain('price not written')
    expect(html).not.toContain('Send…')
  })
  it('in the seconds after the press the order says that its price is being written, with no button to write it again', () => {
    const order = orderedRow({ state: 'NOT_SENT', goodsHere: true, sentAt: null })
    const html = render(createElement(OrderedView, { model: page({ list: { ...page().list!, orders: [order] }, going: [order.id] }), onAction: nothing }))
    expect(html).toContain('its price is being written')
    for (const text of ['price not written', 'Write it again', 'Send…', 'goes now']) expect(html, text).not.toContain(text)
    // The row of another order does not change with it.
    expect(render(createElement(OrderedView, { model: page({ list: { ...page().list!, orders: [order] }, going: ['po-other'] }), onAction: nothing }))).toContain('Write it again')
  })
})

describe('the window', () => {
  const model = (over = {}) => ({ of: { receiptId: 'gr-7' }, facts: priceFacts(), failed: false, typed: typedFrom(priceFacts(), false), busy: false, problem: null, ...over })
  const actions = { onType: nothing, onPress: nothing, onRetry: nothing, onClose: nothing }
  it('says what is missing, then the sum on the button; that nobody is told; and where the prices come from', () => {
    const open = render(createElement(PriceAfterWindow, { model: model(), ...actions }))
    for (const text of ['The price of these goods', 'Seed Zips · SEED-GR-0007', '1 price is missing.', 'Nothing is sent to Seed Zips', 'These are the prices of last time.', '/ pcs']) expect(open, text).toContain(text)
    const ready = render(createElement(PriceAfterWindow, { model: model({ typed: { 'grl-1': '1.4850', 'grl-2': '2.50' } }), ...actions }))
    expect(ready.replace(/\u00a0/g, ' ')).toContain('Write the price · € 397')
    expect(render(createElement(PriceAfterWindow, { model: model({ typed: { 'grl-1': '1.485', 'grl-2': '2.50' } }), ...actions }))).toContain('Write 1.4850 or 1485.')
    const it = render(createElement(PriceAfterWindow, { model: model(), ...actions }), 'it')
    for (const text of ['Il prezzo di questa merce', 'Manca 1 prezzo.', 'non si invia nulla']) expect(it, text).toContain(text)
  })
})
