import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { NS as ORDERS_NS } from './model'
import { ORDER_PAGE_NS } from './page-words'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { renderToStaticMarkup } from 'react-dom/server'
import { changeRequestSchema } from './api'
import type { AskChoice } from './ask-model'
import { requestsOf } from './design-data'
import { impactViewOf } from './ask-model'
import { daysMoved, EMPTY_WHOLE, mayAskAddress, mayAskDay, nothingNew, ownAddressLines, leftAlready, TYPED_ID, wholeAskOf } from './whole-ask'
import { WholeAskBody, type WholeAskModel } from './view/WholeAskWindow'

/** Another day and another address for a whole order: one window, one ask. Made-up orders. */
const choice = (kind: AskChoice['kind'], possible = true, waiting: AskChoice['waiting'] = null): AskChoice => ({ kind, possible, held: null, waiting })
const lines = [{ id: 'a', seq: 1, shipTo: null }, { id: 'b', seq: 2, shipTo: { line1: 'Seed street 1', postalCode: '1', city: 'Seedtown', country: 'IT' } }] as never
const facts = { today: '2026-12-22', promise: '2027-02-10', choices: [choice('CHANGE'), choice('RUSH')], lines }
const typed = { name: 'Seed shop', line1: 'Seed road 9', postalCode: '00000', city: 'Seedville', country: 'DE' }
const OPEN = { state: 'OPEN' as const, words: { it: '', en: '' } }

describe('another day', () => {
  it('sooner is a rush, later a change; the customer picks only a day', () => {
    expect(wholeAskOf('DAY', { ...EMPTY_WHOLE, day: '2027-01-20', note: ' For the fair ' }, facts)).toEqual({ kind: 'RUSH', body: { kind: 'RUSH', requestedDate: '2027-01-20', note: 'For the fair' } })
    expect(wholeAskOf('DAY', { ...EMPTY_WHOLE, day: '2027-03-01' }, facts)).toEqual({ kind: 'CHANGE', body: { kind: 'CHANGE', requestedDate: '2027-03-01' } })
    // No rush for this customer: a sooner day is a change too. No promised day: every day is "needed by".
    expect(wholeAskOf('DAY', { ...EMPTY_WHOLE, day: '2027-01-20' }, { ...facts, choices: [choice('CHANGE')] })).toMatchObject({ kind: 'CHANGE' })
    expect(wholeAskOf('DAY', { ...EMPTY_WHOLE, day: '2027-01-20' }, { ...facts, promise: null })).toMatchObject({ kind: 'RUSH' })
  })
  it('says what is missing: no day, a day that is over, the promised day itself, a later day when nothing can be changed', () => {
    const missing = (day: string, over: object = {}) => (wholeAskOf('DAY', { ...EMPTY_WHOLE, day }, { ...facts, ...over }) as { missing: string }).missing
    expect([missing(''), missing('2026-12-22'), missing('2027-02-10'), missing('2027-03-01', { choices: [choice('RUSH')] })]).toEqual(['wholeAsk.missing.day', 'wholeAsk.missing.past', 'wholeAsk.missing.same', 'wholeAsk.missing.onlySooner'])
  })
  it('how far it is from the promised day', () => {
    expect([daysMoved('2027-02-13', '2027-02-10'), daysMoved('2027-02-09', '2027-02-10'), daysMoved('', '2027-02-10'), daysMoved('2027-02-13', null)]).toEqual([3, -1, null, null])
  })
})

describe('another address for the whole order', () => {
  it('one of the own addresses is the order’s; a typed one is asked for the order as a whole', () => {
    expect(wholeAskOf('ADDRESS', { ...EMPTY_WHOLE, addressId: 'x1' }, facts)).toEqual({ kind: 'CHANGE', body: { kind: 'CHANGE', shipToAddressId: 'x1' } })
    expect(wholeAskOf('ADDRESS', { ...EMPTY_WHOLE, addressId: TYPED_ID, typed }, facts)).toEqual({ kind: 'CHANGE', body: { kind: 'CHANGE', shipTo: typed } })
    expect(wholeAskOf('ADDRESS', EMPTY_WHOLE, facts)).toEqual({ missing: 'wholeAsk.missing.address' })
    expect(ownAddressLines(lines).map((line) => line.seq)).toEqual([2])
    const sizes = (shipped: number) => ({ sizes: [{ size: '50', ordered: 5, shipped, open: 5 - shipped, closedShort: 0 }] }) as never
    expect([leftAlready([sizes(3), sizes(0)]), leftAlready([sizes(0)])]).toEqual([3, 0])
  })
})

describe('what it means stands there only when it says something', () => {
  const view = (over: object = {}) => ({ headline: { key: 'x', tone: 'success' }, frozen: [], cost: { key: 'ask.impact.noPrice' }, earliest: { key: 'ask.impact.earliest', date: '2027-01-22', partial: false }, notes: [], lines: [], afterRelease: false, blocked: false, ...over }) as never
  it('a day that can be met and an address go at once; a cost, a fixed thing or a later day are read first', () => {
    expect([nothingNew('DAY', view()), nothingNew('ADDRESS', view())]).toEqual([true, true])
    const later = { earliest: { key: 'ask.impact.earliestLater', date: '2027-01-22', partial: false } }
    expect([nothingNew('DAY', view(later)), nothingNew('ADDRESS', view(later))]).toEqual([false, true])
    for (const over of [{ cost: { key: 'ask.impact.fee' } }, { blocked: true }, { headline: { key: 'x', tone: 'warning' } }]) expect(nothingNew('ADDRESS', view(over))).toBe(false)
  })
})

describe('when the doors are there', () => {
  it('while the order takes changes, also beside one that waits; not when the day or the address is fixed', () => {
    const waits = [choice('CHANGE', false, { requestId: 'r', status: 'OPEN', day: null, version: 1 })]
    expect([mayAskDay({}, waits), mayAskAddress({}, waits)]).toEqual([true, true])
    expect([mayAskDay({}, [choice('CHANGE', false)]), mayAskAddress({}, [choice('CHANGE', false)])]).toEqual([false, false])
    const fixed = { frozen: { deliveryDate: { ...OPEN, state: 'BLOCKED' as const }, shipTo: { ...OPEN, state: 'BLOCKED' as const } } }
    expect([mayAskDay(fixed, [choice('CHANGE')]), mayAskAddress(fixed, [choice('CHANGE')]), mayAskDay(fixed, [choice('RUSH')])]).toEqual([false, false, false]) // a fixed day cannot be asked as a rush either: Send refuses it
  })
})

describe('the window', () => {
  const model: WholeAskModel = { id: 'ADDRESS', number: 'Your order 14', state: 'ready', draft: { ...EMPTY_WHOLE, typed, addressId: TYPED_ID }, impact: null, busy: false, held: null, problem: null, today: '2026-12-22', promise: '2027-02-10', moved: null, addresses: [{ id: 'x1', label: 'Seed depot' }], ownLines: '2', left: 3 }
  const draw = (over: Partial<WholeAskModel>, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words', 'lines-grid', ORDERS_NS, ORDER_PAGE_NS]) }, createElement(WholeAskBody, { model: { ...model, ...over } })))
  it('names the addresses, the typed one, and the lines that keep their own; no raw key in either language', () => {
    for (const words of ['Seed depot', 'Seed shop', 'Seed road 9, 00000 Seedville, DE', 'These lines keep their own address: 2.', '3 pieces have left already, to the old address.']) expect(draw({}), words).toContain(words)
    for (const locale of ['en', 'it'] as const) for (const id of ['DAY', 'ADDRESS'] as const) expect(draw({ id, moved: 3 }, locale)).not.toMatch(/wholeAsk\.|askFactory\./)
    expect(draw({ id: 'DAY', moved: 3 })).toContain('3 days later than')
  })
  it('is one page: what it means stands under the answer, never on a second page with the same button', () => {
    const later = impactViewOf('CHANGE', { kind: 'CHANGE', frozen: [], blocked: false, priced: false, earliest: { date: '2027-02-20', partial: false, meetsWanted: false }, notes: [] }, { seesPrices: false, fee: null, money: String, sizesAsked: false })
    const text = draw({ id: 'DAY', moved: -3, impact: { state: 'ready', view: later } })
    for (const words of ['Which day?', 'A word to the factory', 'What it means', 'later than the date you asked']) expect(text, words).toContain(words)
    // "All you ask can still be changed" says nothing about a day: it is not there.
    expect(text).not.toContain('still be changed')
  })
})

describe('the answer to a typed address', () => {
  it('is read, though the address is in no address book: it was sent, so nothing says that it was not', () => {
    const typedAsk = { ...requestsOf()[0]!, shipTo: { id: null, label: 'Seed shop, Seed road 9, 00000 Seedville (DE)' } }
    expect(changeRequestSchema.parse(typedAsk).shipTo).toEqual(typedAsk.shipTo)
    expect(changeRequestSchema.parse({ ...typedAsk, shipTo: { id: 'address-1', label: 'Seed Racing workshop' } }).shipTo?.id).toBe('address-1')
  })
})
