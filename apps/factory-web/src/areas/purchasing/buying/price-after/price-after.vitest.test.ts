import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { orderedRow, priceFacts, priceWaits } from '../fixtures'
import { buyingRights } from '../model'
import { OrderedView, type OrderedModel } from '../view/OrderedView'
import { missing, priceRefusal, priceTyped, saidOf, sumOf, total, typedFrom, type Typed, unpaidFrom } from './model'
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
    expect(missing(facts, typed, {})).toBe(1)
    const all = { ...typed, 'grl-2': '2,5' }
    expect([missing(facts, all, {}), sumOf(facts.lines[0]!, all, {}, 'EUR'), total(facts, all, {})]).toEqual([0, 29_700, 39_700])
  })
  it('says in small words why it did not go', () => {
    const refused = (kind: 'conflict' | 'forbidden', path?: string) => new ApiError(kind, 409, kind, 'words of the server', null, path ? [{ path, message: 'x' }] : [])
    const keyOf = (error: unknown) => priceRefusal(error, 'it').key.replace('price.problem.', '')
    expect([new Error('net'), refused('conflict'), refused('conflict', 'refusal/NO_APPROVER'), refused('conflict', 'companyId'), refused('forbidden')].map(keyOf)).toEqual(['lost', 'changed', 'noApprover', 'letterhead', 'forbidden'])
  })
  it('never says that somebody changed it when the server names a reason: the reason, in the language of the reader', () => {
    const words = { en: 'Seed Hides is blocked.', it: 'Seed Hides è bloccato.' }
    const refused = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'partyId', message: words.en, words }, { path: 'lines/10', message: 'Only in English.' }])
    expect(priceRefusal(refused, 'it')).toEqual({ key: 'price.problem.why', params: { why: 'Seed Hides è bloccato. Only in English.' } })
    expect(priceRefusal(refused, 'en')).toEqual({ key: 'price.problem.why', params: { why: 'Seed Hides is blocked. Only in English.' } })
    const html = render(createElement(PriceAfterWindow, { model: { of: { receiptId: 'gr-7' }, facts: priceFacts(), failed: false, typed: {}, unpaid: {}, busy: false, problem: priceRefusal(refused, 'en') }, onType: nothing, onUnpaid: nothing, onPress: nothing, onRetry: nothing, onClose: nothing }))
    expect(html).toContain('Seed Hides is blocked.')
  })
})

describe('the page "Ordered"', () => {
  it('puts first what is here without a price, with one button; the long list stays below', () => {
    const html = render(createElement(OrderedView, { model: page({ price: { until: null, waiting: [priceWaits(), priceWaits({ why: 'NO_PRICE', order: { id: 'po-3', number: 'SEED-PO-0003', status: 'RECEIVED', version: 4 } })], more: false } }), onAction: nothing }))
    for (const text of ['Here, price not known yet · 2', 'no value yet', 'without an order', 'order SEED-PO-0003, price as agreed', 'Write the price…', '/w/SCA/warehouse/receipts/gr-7', '/w/SCA/purchasing/orders/po-3']) expect(html, text).toContain(text)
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
  const model = (over = {}) => ({ of: { receiptId: 'gr-7' }, facts: priceFacts(), failed: false, typed: typedFrom(priceFacts(), false), unpaid: {}, busy: false, problem: null, ...over })
  const actions = { onType: nothing, onUnpaid: nothing, onPress: nothing, onRetry: nothing, onClose: nothing }
  const claim = { id: 'sc-1', number: 'SEED-SC-0012' }
  const lineOf = (over: object) => priceFacts({ lines: [{ ...priceFacts().lines[1]!, ...over }] })
  const draw = (facts: ReturnType<typeof priceFacts>, over = {}, locale: 'en' | 'it' = 'en') => render(createElement(PriceAfterWindow, { model: model({ facts, typed: typedFrom(facts, false), unpaid: unpaidFrom(facts, false), ...over }), ...actions }), locale)

  it('"It cost nothing" is one press beside the price; then nothing is to pay and the button says so', () => {
    const facts = lineOf({})
    const open = draw(facts)
    expect(open).toContain('It cost nothing')
    expect(open).not.toContain('New goods for claim')
    const free = draw(facts, { unpaid: { 'grl-2': 'GIFT' } })
    for (const text of ['It costs nothing.', 'It has a price', 'nothing to pay', 'Write it down', 'No invoice is expected']) expect(free, text).toContain(text)
    expect(free).not.toContain('inputMode="decimal"')
    expect(draw(facts, { unpaid: { 'grl-2': 'GIFT' } }, 'it')).toContain('Non costa niente.')
    expect([missing(facts, {}, { 'grl-2': 'GIFT' }), saidOf(facts, {}, { 'grl-2': 'GIFT' })]).toEqual([0, [{ id: 'grl-2', noInvoice: 'GIFT' }]])
  })

  it('new goods for bad ones are known by their claim: chosen already, at the old price; an invoice that is here says the opposite', () => {
    const facts = lineOf({ replaces: { claim, owed: '40.0000', owedUom: 'M', not: null, worth: '3.000000' } })
    const html = draw(facts).replace(/\u00a0/g, ' ')
    for (const text of ['New goods for claim SEED-SC-0012. No invoice comes.', 'In the stock at the old price: € 120', 'It has a price']) expect(html, text).toContain(text)
    expect(saidOf(facts, {}, unpaidFrom(facts, false))).toEqual([{ id: 'grl-2', noInvoice: 'REPLACEMENT', claimId: 'sc-1' }])
    expect(unpaidFrom(facts, true)).toEqual({})
    // More came than the claim asks: it says so, and a price is typed.
    const more = lineOf({ replaces: { claim, owed: '4.0000', owedUom: 'M', not: 'MORE', worth: null } })
    expect(draw(more)).toContain('Claim SEED-SC-0012 still waits for 4 m: more came. Write a price.')
    expect(unpaidFrom(more, false)).toEqual({})
  })

  it('goods that stand as new ones get a price only when somebody types it: nothing is guessed, and nothing sent without it', () => {
    const facts = lineOf({ stands: 'REPLACEMENT', unitPrice: '2.500000', priceFrom: 'LAST' })
    expect(typedFrom(facts, false)).toEqual({ 'grl-2': '' })
    expect([missing(facts, { 'grl-2': '' }, {}), missing(facts, { 'grl-2': '3.10' }, {})]).toEqual([1, 0])
    expect(draw(facts)).toContain('Write a price only if you pay for them after all.')
    expect(draw(facts)).not.toContain('It cost nothing')
    expect(typedFrom(lineOf({ stands: 'REPLACEMENT', unitPrice: '3.100000', priceFrom: 'INVOICE' }), false)).toEqual({ 'grl-2': '3.10' })
  })

  it('said to be a present by mistake: the invoice asks a price, and the window says that the stock keeps its nothing, and what else one can do', () => {
    const facts = lineOf({ stands: 'GIFT', unitPrice: '2.000000', priceFrom: 'INVOICE' })
    expect(typedFrom(facts, false)).toEqual({ 'grl-2': '2' + '.00' })
    const plain = (html: string) => html.replace(/\u00a0/g, ' ')
    const typedIn = (typed: Typed, locale: 'en' | 'it' = 'en') => plain(render(createElement(PriceAfterWindow, { model: model({ facts, typed }), ...actions }), locale))
    expect(typedIn({ 'grl-2': '' })).toContain('They were said to be a present, and stand at 0 in the stock. Write a price only if you pay for them after all.')
    expect(typedIn({ 'grl-2': '2' })).toMatch(/They stand at 0 in the stock and stay so: € [\d.,]+ will not be in its value\. Nothing used yet\? Take the delivery back and take it in again: then they get the price\./)
    expect(typedIn({ 'grl-2': '2' }, 'it')).toMatch(/In magazzino vale 0 e resta così: [\d.,]+ € non entreranno nel suo valore\./)
    expect(typedIn({ 'grl-2': '2' })).not.toContain('It cost nothing')
  })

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
