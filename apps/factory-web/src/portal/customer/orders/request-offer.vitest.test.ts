import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { DraftRecord } from '../../../lib/order-draft/schema'
import { waitActOf } from '../../../lib/order-waits/model'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { orderWords, PREFIX } from './design-data'
import { draftOf } from './request/fixtures'
import { offerAskOf, quoteHrefOf, requestAgreedOf, requestDeliveryOf, requestLinesOf, requestMaterialsOf, requestStepsOf, requestWaitRowsOf } from './request-look'
import { requestFrameOf } from './request-record'
import { portalWaitDoorsOf, type PortalOrderPageModel } from './use-order-page'
import { RequestMoney, RequestOverview, type RequestLook } from './view/RequestTabs'

/** The factory answered a sent order with an offer: its page says so, whose turn it is and until when, and leads to the order that came of it. Made-up data. */
type Offer = NonNullable<DraftRecord['request']['offer']>
const record = (offer: Offer | null, salesOrder: { id: string; number: string } | null = null): DraftRecord => {
  const base = draftOf({ lines: true })
  return { ...base, seesPrices: true, request: { ...base.request, status: 'ACCEPTED', salesOrder, offer } }
}
const frameOf = (one: DraftRecord, locale: 'en' | 'it' = 'en') => requestFrameOf(one, { orderName: 'Your order', locale }, { mayOrder: true, mayDraft: true, preview: false })
const offerOf = (state: Offer['state']): Offer => ({ id: 'q-1', state, number: state === 'PREPARED' ? null : '#5', validUntil: state === 'PREPARED' ? null : '2027-01-22' })
function page(state: Offer['state'], locale: 'en' | 'it' = 'en', own: PortalOrderPageModel | null = null, sentTo: string | null = null): string {
  const one = record({ ...offerOf(state), sentTo }), frame = frameOf(one, locale), words = orderWords(locale), lines = requestLinesOf(one, locale)
  const look = {
    lines,
    steps: requestStepsOf(frame.status, frame.pieces, words),
    waiting: requestWaitRowsOf({ offer: offerAskOf(frame, PREFIX), status: frame.status, asks: [], filesHref: 'files', waitingLines: 1 }, words),
    materials: requestMaterialsOf(lines, 'Not decided yet'),
    delivery: requestDeliveryOf(one),
    currency: 'EUR',
    remake: null,
    agreedHref: null,
    pricesHref: null,
    held: null,
  } as unknown as RequestLook
  return render(createElement(RequestOverview, { frame, look, href: 'r', prefix: PREFIX, page: own }), locale)
}

describe('a sent order that the factory answered with an offer', () => {
  it('the offer waits for the customer: said on top, among what waits for them with the way to it, and where the price stands', () => {
    const html = page('SENT')
    const text = textOf(html)
    for (const said of ['The factory sent you its quote.', 'It waits for your yes or no until', 'Quote #5 waits for your yes or no', 'The price stands in the quote.']) expect(text).toContain(said)
    expect(html).toContain(`href="${PREFIX}/open/Quote/q-1"`)
    // Not true any more.
    for (const old of ['The factory reads it and confirms it.', 'The factory answers with its price.', 'The factory reads your order and confirms it']) expect(text).not.toContain(old)
    expect(textOf(page('SENT', 'it'))).toContain('La fabbrica vi ha mandato la sua offerta.')
    // It is said as one thing that waits for them, never under "nothing presses"; and nothing is confirmed yet.
    expect(text).toMatch(/Waiting on you\s*1\s*Quote #5/i)
    expect(text).not.toMatch(/Nothing presses today|(offer|quote)\.\./)
    expect(frameOf(record(offerOf('SENT'))).life).toBe('SENT')
  })
  it('says who of theirs has the link', () => {
    const said = (sentTo: string | null, locale: 'en' | 'it' = 'en') => textOf(page('SENT', locale, null, sentTo))
    expect(said('Anna Example')).toMatch(/It waits for your yes or no until .+: the link is in the e-mail to Anna Example\./)
    expect(said('Anna Example', 'it')).toMatch(/il link è nell’e-mail a Anna Example\./)
    expect(said(null)).toMatch(/the link is in the e-mail\./)
  })
  it('who sees no prices reads how it stands, and gets no door that is shut for them', () => {
    const blind = frameOf({ ...record(offerOf('SENT')), seesPrices: false })
    expect(offerAskOf(blind, PREFIX)).toBeNull()
    expect(blind.offer?.state).toBe('SENT')
    expect(offerAskOf(frameOf(record(offerOf('SENT'))), PREFIX)).toEqual({ number: '#5', href: `${PREFIX}/open/Quote/q-1` })
    expect(offerAskOf(frameOf(record(offerOf('ACCEPTED'))), PREFIX)).toBeNull()
  })
  it('every other state of it is said, and asks nothing of the customer', () => {
    const said: Record<Exclude<Offer['state'], 'SENT'>, string> = { PREPARED: 'The factory makes you a quote.', ACCEPTED: 'You said yes to the quote.', DECLINED: 'You said no to the quote.', EXPIRED: 'The quote has ended.', TAKEN_BACK: 'The factory took its quote back.' }
    for (const [state, words] of Object.entries(said)) {
      const text = textOf(page(state as Offer['state']))
      expect(text, state).toContain(words)
      expect(text, state).not.toContain('waits for your yes or no')
      expect(text, state).not.toContain('The factory reads it and confirms it.')
      if (state !== 'PREPARED') expect(text, state).not.toContain('The factory answers with its price.')
    }
  })
  it('the server\'s list of what waits names it too: still one thing, on the page as in the header', () => {
    const rows = { forYou: [{ kind: 'OFFER', label: { it: 'Dite sì o no all’offerta #5', en: 'Say yes or no to quote #5' }, since: '2026-12-20T10:00:00.000Z', late: false, door: { to: 'QUOTE', id: 'q-1' } }], onOther: [] }
    const doors = portalWaitDoorsOf({ tab: () => null, waitingHref: 'w', readsApprovals: true, design: { id: null, open: null }, accept: null, tasks: [], pay: () => null, chat: null, message: null, changes: () => undefined, quote: (id) => quoteHrefOf(PREFIX, id) })
    const text = textOf(page('SENT', 'en', { message: { model: null, actions: {} }, waits: { rows, open: false, onShow: () => undefined, onClose: () => undefined, doors, onAllChanges: () => undefined } } as unknown as PortalOrderPageModel))
    expect(text).toMatch(/Waiting on you\s*1\s*Quote #5 waits for your yes or no/i)
    expect(text.match(/#5/g)).toHaveLength(1)
    expect(waitActOf(doors, rows.forYou[0]!)).toEqual({ href: `${PREFIX}/open/Quote/q-1` })
  })
  it('the word beside its name is the list\'s: "Sent · A quote" while it stands, "Quote closed" when it is over', () => {
    for (const state of ['PREPARED', 'SENT', 'ACCEPTED'] as const) expect(frameOf(record(offerOf(state))), state).toMatchObject({ life: 'SENT', note: { kind: 'QUOTE' } })
    for (const state of ['DECLINED', 'EXPIRED', 'TAKEN_BACK'] as const) expect(frameOf(record(offerOf(state))), state).toMatchObject({ life: 'WITHDRAWN', note: { kind: 'QUOTE_OVER' } })
  })
  it('its Money tab says where the price stands; the order that came of it opens instead of this page', () => {
    expect(textOf(render(createElement(RequestMoney, { pricesHref: null, offer: 'SENT' })))).toContain('The price stands in the quote. The payment plan starts with your yes.')
    expect(textOf(render(createElement(RequestMoney, { pricesHref: null, offer: 'ACCEPTED' })))).toContain('The price stands in the quote. The payment plan starts with your order.')
    for (const over of ['DECLINED', 'EXPIRED', 'TAKEN_BACK'] as const) expect(textOf(render(createElement(RequestMoney, { pricesHref: null, offer: over })))).not.toMatch(/did not set its price|stands in the quote/)
    expect(textOf(render(createElement(RequestMoney, { pricesHref: null })))).toContain('The factory did not set its price yet.')
    const made = frameOf(record(offerOf('ACCEPTED'), { id: 'order-1', number: 'PO-1' }))
    expect([made.orderId, made.offer]).toEqual(['order-1', null])
    expect(frameOf(record(offerOf('ACCEPTED'))).orderId).toBeNull()
  })
})

describe('a sent order whose prices are agreed', () => {
  const priced = (prices: readonly (string | null)[], status: 'SENT' | 'ACCEPTED' = 'SENT'): DraftRecord => {
    const base = draftOf({ lines: true })
    return { ...base, seesPrices: true, request: { ...base.request, status, lines: base.request.lines.map((line, index) => ({ ...line, priceNow: prices[index % prices.length] ?? null })), customLines: [] } }
  }
  it('its page says what they make, as the window it was sent with; with no price it says that the factory sets it', () => {
    const one = priced(['100.00'])
    const pieces = one.request.lines.reduce((sum, line) => sum + line.pieces, 0)
    expect(requestAgreedOf(one)).toEqual({ kind: 'AGREED', cents: pieces * 10_000 })
    expect(requestAgreedOf(priced([null]))).toBeNull()
    expect(requestAgreedOf({ ...one, seesPrices: false })).toBeNull()
    expect(requestAgreedOf(priced(['100.00'], 'ACCEPTED'))).toBeNull()
    const text = textOf(render(createElement(RequestMoney, { pricesHref: null, agreed: { kind: 'AGREED', cents: 123_000 }, currency: 'EUR' })))
    expect(text).toMatch(/At your agreed prices: €\s?1,230 without VAT\. The payment plan starts when the factory confirms the order\./)
    expect(text).not.toContain('did not set its price')
    expect(textOf(render(createElement(RequestMoney, { pricesHref: null, agreed: { kind: 'PART', cents: 5_000 } }), 'it'))).toContain('La fabbrica fissa il resto.')
    expect(textOf(render(createElement(RequestMoney, { pricesHref: null })))).toContain('The factory did not set its price yet.')
  })
})
