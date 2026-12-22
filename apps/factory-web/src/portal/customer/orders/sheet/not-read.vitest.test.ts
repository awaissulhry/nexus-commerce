import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../../../../lib/i18n/messages'
import { orderRowSchema, type OrderRow } from '../api'
import { sheetOrderOf, type SheetOrdersContext } from './adapter'

/**
 * N14, N15, N32 (owner round 2026-12-17, Session 3 PR 2; contract § 9.2; pictures 12, 13) — the customer's list: the same part as the office's, in its
 * own words; what the factory did since they last opened it; a mark of their own, never in the office's preview of the portal. Made-up data.
 */

const row = (kind: 'ORDER' | 'REQUEST' | 'DRAFT', over: Record<string, unknown> = {}): OrderRow =>
  orderRowSchema.parse({
    kind,
    id: `${kind.toLowerCase()}-1`,
    customerRef: 'PO-EX-1',
    subject: 'Race suits 2027',
    number: null,
    yourNumber: kind === 'ORDER' ? { seq: 12, words: { it: 'Il vostro ordine 12', en: 'Your order 12' } } : null,
    orderedOn: null,
    status: kind === 'DRAFT' ? 'DRAFT' : 'CONFIRMED',
    words: { it: 'Confermato', en: 'Confirmed' },
    promiseDate: null,
    originalPromiseDate: null,
    promiseMoved: false,
    movedLately: false,
    requestedDate: null,
    pieces: { ordered: 2, shipped: 0, open: 2 },
    currency: 'EUR',
    nextShipment: null,
    progressPercent: null,
    values: {},
    life: kind === 'DRAFT' ? 'DRAFT' : kind === 'REQUEST' ? 'SENT' : 'CONFIRMED',
    page: { kind: kind === 'ORDER' ? 'order' : 'request', id: `${kind.toLowerCase()}-1` },
    waits: [],
    lines: [],
    ...over,
  })
const ctx = (over: Partial<SheetOrdersContext> = {}): SheetOrdersContext => ({ locale: 'en' as const, t: createTranslator('en', catalogueFor('en', 'portal-ordering', 'outside')), ownColumns: [], mayAsk: true, mayMark: true, ...over })
const NEWS = { unread: true, snippet: 'Made-up: 12 jackets.', waitCounts: { forYou: 2, onOther: 1 }, news: { newOrder: true, newFiles: 1, newMessages: 4 }, waits: [{ kind: 'ASKED', count: 1 }, { kind: 'NEW_MESSAGES', count: 9 }] }

describe('N14, N15, N32: the customer’s row', () => {
  it('"2 for you" first (its window), "1 asked by you" apart, then what the factory did; the message’s words; bold', () => {
    const order = sheetOrderOf(row('ORDER', NEWS), ctx())
    expect(order).toMatchObject({ unread: true, snippet: 'Made-up: 12 jackets.', may: { mark: true } })
    expect(order.chips[0]).toMatchObject({ words: '2 for you', mark: 'you', door: { kind: 'page', target: `waits:${order.key}` } })
    expect(order.chips[1]!.words).toContain('1')
    expect(order.chips.slice(2).map((chip) => chip.words)).toEqual(['Order confirmed', '1 new file', '4 new'])
    expect(order.chips.slice(2).map((chip) => chip.door?.target)).toEqual([`open:${order.key}`, `files:${order.key}`, `chat:${order.key}`])
  })
  it('in Italian the chip says "voi"', () => {
    const it = sheetOrderOf(row('ORDER', NEWS), ctx({ locale: 'it', t: createTranslator('it', catalogueFor('it', 'portal-ordering', 'outside')) }))
    expect(it.chips[0]!.words).toBe('2 per voi')
  })
  it('a draft nobody sent has no mark; the office’s preview of the portal marks nothing', () => {
    expect(sheetOrderOf(row('DRAFT'), ctx()).may.mark).toBeUndefined()
    expect(sheetOrderOf(row('REQUEST'), ctx()).may.mark).toBe(true)
    expect(sheetOrderOf(row('ORDER'), ctx({ mayMark: false })).may.mark).toBeUndefined()
  })
  it('an older answer: not bold, no words, the chat’s unread as before', () => {
    const order = sheetOrderOf(row('ORDER', { waits: [{ kind: 'NEW_MESSAGES', count: 2 }] }), ctx())
    expect(order).toMatchObject({ unread: false, snippet: null })
    expect(order.chips).toHaveLength(1)
  })
})
