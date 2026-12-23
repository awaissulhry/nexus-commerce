import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { DraftRecord } from '../../../lib/order-draft/schema'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { orderWords, PREFIX } from './design-data'
import { draftOf } from './request/fixtures'
import { requestDeliveryOf, requestLinesOf, requestMaterialsOf, requestStepsOf, requestWaitRowsOf } from './request-look'
import { requestFrameOf } from './request-record'
import { RequestMoney, RequestOverview, type RequestLook } from './view/RequestTabs'

/** The factory answered a sent order with an offer: its page says so, whose turn it is and until when, and leads to the order that came of it. Made-up data. */
type Offer = NonNullable<DraftRecord['request']['offer']>
const record = (offer: Offer | null, salesOrder: { id: string; number: string } | null = null): DraftRecord => {
  const base = draftOf({ lines: true })
  return { ...base, seesPrices: true, request: { ...base.request, status: 'ACCEPTED', salesOrder, offer } }
}
const frameOf = (one: DraftRecord, locale: 'en' | 'it' = 'en') => requestFrameOf(one, { orderName: 'Your order', locale }, { mayOrder: true, mayDraft: true, preview: false })
const offerOf = (state: Offer['state']): Offer => ({ id: 'q-1', state, number: state === 'PREPARED' ? null : '#5', validUntil: state === 'PREPARED' ? null : '2027-01-22' })
function page(state: Offer['state'], locale: 'en' | 'it' = 'en'): string {
  const one = record(offerOf(state)), frame = frameOf(one, locale), words = orderWords(locale), lines = requestLinesOf(one, locale)
  const look = {
    lines,
    steps: requestStepsOf(frame.status, frame.pieces, words),
    waiting: requestWaitRowsOf({ offer: frame.offer?.state === 'SENT' ? { number: frame.offer.number, href: `${PREFIX}/open/Quote/q-1` } : null, status: frame.status, asks: [], filesHref: 'files', waitingLines: 1 }, words),
    materials: requestMaterialsOf(lines, 'Not decided yet'),
    delivery: requestDeliveryOf(one),
    currency: 'EUR',
    remake: null,
    agreedHref: null,
    pricesHref: null,
    held: null,
  } as unknown as RequestLook
  return render(createElement(RequestOverview, { frame, look, href: 'r', prefix: PREFIX, page: null }), locale)
}

describe('a sent order that the factory answered with an offer', () => {
  it('the offer waits for the customer: said on top, among what waits for them with the way to it, and where the price stands', () => {
    const html = page('SENT')
    const text = textOf(html)
    for (const said of ['The factory sent you its offer.', 'It waits for your yes or no until', 'Offer #5 waits for your yes or no', 'The price stands in the offer.']) expect(text).toContain(said)
    expect(html).toContain(`href="${PREFIX}/open/Quote/q-1"`)
    // Not true any more.
    for (const old of ['The factory reads it and confirms it.', 'The factory answers with its price.', 'The factory reads your order and confirms it']) expect(text).not.toContain(old)
    expect(textOf(page('SENT', 'it'))).toContain('La fabbrica vi ha mandato la sua offerta.')
    // It is said as one thing that waits for them, never under "nothing presses"; and nothing is confirmed yet.
    expect(text).toMatch(/Waiting on you\s*1\s*Offer #5/i)
    expect(text).not.toMatch(/Nothing presses today|offer\.\./)
    expect(frameOf(record(offerOf('SENT'))).life).toBe('SENT')
  })
  it('every other state of it is said, and asks nothing of the customer', () => {
    const said: Record<Exclude<Offer['state'], 'SENT'>, string> = { PREPARED: 'The factory makes you an offer.', ACCEPTED: 'You said yes to the offer.', DECLINED: 'You said no to the offer.', EXPIRED: 'The offer has ended.', TAKEN_BACK: 'The factory took its offer back.' }
    for (const [state, words] of Object.entries(said)) {
      const text = textOf(page(state as Offer['state']))
      expect(text, state).toContain(words)
      expect(text, state).not.toContain('waits for your yes or no')
      expect(text, state).not.toContain('The factory reads it and confirms it.')
    }
  })
  it('its Money tab says where the price stands; the order that came of it opens instead of this page', () => {
    expect(textOf(render(createElement(RequestMoney, { pricesHref: null, offer: true })))).toContain('The price stands in the offer. The payment plan starts with your yes.')
    expect(textOf(render(createElement(RequestMoney, { pricesHref: null })))).toContain('The factory did not set its price yet.')
    const made = frameOf(record(offerOf('ACCEPTED'), { id: 'order-1', number: 'PO-1' }))
    expect([made.orderId, made.offer]).toEqual(['order-1', null])
    expect(frameOf(record(offerOf('ACCEPTED'))).orderId).toBeNull()
  })
})
