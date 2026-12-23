import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { BRAND_ALPHA, BRAND_BETA } from '../../../../lib/testing/two-brands'
import { scanText } from '../../../../lib/testing/brand-scan'
import { portalModel, PREFIX, WAITS } from './demo'
import type { PortalAccessModel } from './model'
import { PortalAccessView } from './view/PortalAccessView'
import { CUSTOMER_WAIT_KINDS, customerWaitsSchema, ordersOfParty, thingWordsOf, waitsCountOf, waitsHrefOf, type CustomerWaitOrder } from './waits'

/**
 * owr-s2-19 step 1 (O9; prototype rec.js:252 "Asks that wait for the customer") — the customer's Portal settings card on owr-s2-9c's read
 * GET /sales/customers/:partyId/customer-waits: one row per open order (its picture, its number, "n things", the things in words), a row
 * opens the order's Changes tab; the card yellow with the things' count, slate with "Nothing waits for the customer."; the brand wall:
 * only the answer for THIS party is drawn. Written, not run (Owner rule: checks only at the end).
 */

const draw = (model: PortalAccessModel, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal-access']) }, createElement(PortalAccessView, { model, parts: ['settings', 'preview', 'limits', 'requests'], face: 'design' })))

const asksOf = (html: string) => {
  const start = html.indexOf('id="portal-asks"')
  return html.slice(start, html.indexOf('<details', start) === -1 ? undefined : html.indexOf('<details', start))
}
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')

const order = (over: Partial<CustomerWaitOrder> = {}): CustomerWaitOrder => ({ orderId: 'o-1', number: 'SO-2026-0001', things: [{ kind: 'DEPOSIT', words: { en: 'The deposit is open', it: "L'acconto è aperto" } }], ...over })

describe('owr-s2-19 step 1 — the read and its pure helpers', () => {
  it('parses the contract (every kind, words en + it); an unknown kind is refused', () => {
    const answer = customerWaitsSchema.parse({ partyId: 'p-1', orders: [{ orderId: 'o-1', number: 'SO-1', things: CUSTOMER_WAIT_KINDS.map((kind) => ({ kind, words: { en: kind, it: kind } })) }] })
    expect(answer.orders[0]!.things.map((thing) => thing.kind)).toEqual(['DESIGN', 'ACCEPT', 'LABEL', 'FILE', 'FILE_CHECK', 'DEPOSIT', 'REST'])
    expect(() => customerWaitsSchema.parse({ partyId: 'p-1', orders: [{ orderId: 'o-1', number: 'SO-1', things: [{ kind: 'PRICE', words: { en: 'x', it: 'x' } }] }] })).toThrow()
  })

  it('the count is every thing over all orders (the design’s n); nothing: null (no count in the head)', () => {
    expect(waitsCountOf(WAITS)).toBe(3)
    expect(waitsCountOf([])).toBeNull()
    expect(waitsCountOf([order({ things: [] })])).toBeNull()
  })

  it('a row’s things in the reader’s words, " · " between them; the door is the order’s Changes tab', () => {
    expect(thingWordsOf(WAITS[0]!, 'en')).toBe("The design waits for the customer's approval · The deposit is open")
    expect(thingWordsOf(WAITS[0]!, 'it')).toBe("Il disegno attende l'approvazione del cliente · L'acconto è aperto")
    expect(waitsHrefOf('/w/DEMO', 'a b')).toBe('/w/DEMO/sales/orders/a%20b?tab=changes')
  })

  it('BRAND WALL: only the answer for THIS party is drawn (a late answer for another customer shows nothing); an order with no thing is left out', () => {
    const answer = { partyId: BRAND_BETA.ids.order, offer: 'LISTED' as const, orders: [order({ orderId: BRAND_BETA.ids.order, number: BRAND_BETA.numbers.order }), order({ orderId: 'o-2', things: [] })] }
    expect(ordersOfParty(answer, BRAND_BETA.ids.order).map((row) => row.number)).toEqual([BRAND_BETA.numbers.order])
    expect(ordersOfParty({ ...answer, partyId: BRAND_ALPHA.ids.order }, BRAND_BETA.ids.order)).toEqual([])
  })
})

describe('owr-s2-19 step 1 — the card as the design (rec.js:252)', () => {
  it('one row per order: its picture, <b>number</b> · n things, the things in words, the chevron; the door to the Changes tab', () => {
    const html = asksOf(draw(portalModel('customers')))
    const text = textOf(html)
    expect(text).toContain('SO-2026-0042 · 2 things')
    expect(text).toContain("The design waits for the customer's approval · The deposit is open")
    expect(text).toContain('SO-2026-0047 · 1 thing')
    expect(html).toContain(`href="${PREFIX}/sales/orders/${WAITS[0]!.orderId}?tab=changes"`)
    expect(html).toContain('aria-label="Open SO-2026-0042"')
    expect(html.match(/class="fw-rpic /g)?.length).toBe(2) // the ONE record picture part, one per row
    expect(html.indexOf('SO-2026-0042')).toBeLessThan(html.indexOf('SO-2026-0047')) // the read's order (oldest first)
  })

  it('the head: the things’ count, yellow while something waits; nothing waits: slate, no count, the design’s calm line', () => {
    const busy = draw(portalModel('customers'))
    expect(busy).toContain('Asks that wait for the customer')
    const calm = draw(portalModel('customers', { waits: { orders: [], problem: null, pictures: null } }))
    expect(textOf(asksOf(calm))).toContain('Nothing waits for the customer.')
    expect(textOf(asksOf(draw(portalModel('customers', { waits: { orders: [], problem: null, pictures: null } }), 'it')))).toContain('Niente aspetta il cliente.')
    const view = readFileSync(new URL('./view/PortalDesignCards.tsx', import.meta.url), 'utf8')
    expect(view).toContain("tone={count ? 'yellow' : 'slate'}")
    // owr-s4-f3 (pin moved; design rec.js:249 `n:(nWaits + offers) || null`): the offers waiting for the customer's yes count too.
    expect(view).toContain('const count = orders ? (waitsCountOf(orders) ?? 0) + offers || null : offers || null')
  })
  it('a company without a price list: one line says what the customer sees, with the door to the price lists for who may open them', () => {
    const waits = { orders: [], problem: null, pictures: null, offer: 'OWN' as const }
    const html = draw(portalModel('customers', { waits: { ...waits, priceListsHref: '/w/DEMO/sales/price-lists' } }))
    expect(textOf(html)).toContain('No price list yet: they see only their own products.')
    expect(html).toContain('href="/w/DEMO/sales/price-lists"')
    const shut = draw(portalModel('customers', { waits: { ...waits, priceListsHref: null } }), 'it')
    expect(textOf(shut)).toContain('Ancora nessun listino: vedono solo i propri prodotti.')
    expect(shut).not.toContain('price-lists')
    expect(textOf(draw(portalModel('customers')))).not.toContain('No price list yet')
    // Others have a list and this customer none: said too, with the same door.
    const none = draw(portalModel('customers', { waits: { ...waits, offer: 'NOTHING', priceListsHref: '/w/DEMO/sales/price-lists' } }))
    expect(textOf(none)).toContain('No price list for this customer: none of our products is offered to them.')
    expect(none).toContain('href="/w/DEMO/sales/price-lists"')
    expect(textOf(draw(portalModel('customers', { waits: { ...waits, offer: 'LISTED' } })))).not.toContain('No price list')
  })
  // owr-s4-f3 (PRODUCTS row 14; design rec.js:245, :249): "n new prices wait for the customer to accept" — the agreed-price offers, a price
  // holder's count only (null / absent: no row, never 0); counted in the head; the calm line only when nothing waits at all.
  it('owr-s4-f3 — the offers row: "n new prices wait for the customer to accept", in the head count; none without the price grain', () => {
    const calm = { waits: { orders: [] as CustomerWaitOrder[], problem: null, pictures: null } }
    const two = textOf(asksOf(draw(portalModel('customers', { ...calm, offers: 2 }))))
    expect(two).toContain('2 new prices wait for the customer to accept')
    expect(two).not.toContain('Nothing waits for the customer.')
    expect(textOf(asksOf(draw(portalModel('customers', { ...calm, offers: 1 }))))).toContain('1 new price waits for the customer to accept')
    expect(textOf(asksOf(draw(portalModel('customers', { ...calm, offers: 1 }), 'it')))).toContain('1 nuovo prezzo attende che il cliente lo accetti')
    for (const offers of [null, 0, undefined]) {
      const none = textOf(asksOf(draw(portalModel('customers', { ...calm, ...(offers === undefined ? {} : { offers }) }))))
      expect(none, String(offers)).not.toContain('wait for the customer to accept')
      expect(none, String(offers)).toContain('Nothing waits for the customer.')
    }
    const container = readFileSync(new URL('./PortalAccess.tsx', import.meta.url), 'utf8')
    expect(container).toContain('setOffers((await readBeforeOrderCounts(api, party.id, null)).priceOffers ?? null)')
  })

  it('while read: the skeleton rows; a failed read: its own Try again (onRetryWaits), the rest of the tab draws', () => {
    const reading = asksOf(draw(portalModel('customers', { waits: { orders: null, problem: null, pictures: null } })))
    expect(reading).not.toContain('Nothing waits for the customer.')
    expect(reading).not.toContain('SO-2026-0042')
    const failed = draw(portalModel('customers', { waits: { orders: null, problem: 'problem.unavailable', pictures: null } }))
    expect(failed).toContain('What they see')
    expect(readFileSync(new URL('./view/PortalDesignCards.tsx', import.meta.url), 'utf8')).toContain('onRetry={() => actions?.onRetryWaits?.()}')
  })

  it('BRAND WALL: Brand Beta’s card holds nothing of Brand Alpha (its own orders only, made-up names)', () => {
    const beta = draw(portalModel('customers', { partyName: BRAND_BETA.tradeName, waits: { orders: [order({ orderId: BRAND_BETA.ids.order, number: BRAND_BETA.numbers.order })], problem: null, pictures: null } }))
    expect(asksOf(beta)).toContain(BRAND_BETA.numbers.order)
    expect(scanText(textOf(asksOf(beta)), BRAND_ALPHA)).toEqual([])
  })

  it('MONEY + WORKERS: the card draws words only — no amount, no price, no person', () => {
    const text = textOf(asksOf(draw(portalModel('customers'))))
    expect(text).not.toMatch(/€|\d+[.,]\d{2}\b/)
  })
})

describe('owr-s2-19 step 1 — the container reads it for the design face only', () => {
  it('PortalAccess asks the waits for the customer’s design face; the hook reads them only then, and again on its retry and reconnect', () => {
    const container = readFileSync(new URL('./PortalAccess.tsx', import.meta.url), 'utf8')
    expect(container).toContain("waits: face === 'design' && side === 'customers'")
    expect(container).toContain('if (!readsWaits || !on) return')
    expect(container).toContain('setWaits({ orders: ordersOfParty(answer, party.id), problem: null,')
    expect(container).toContain('...(readsWaits ? { waits: { ...waits, pictures, ') // owr-s4-f3 (pin moved): + offers
    expect(container.match(/void loadWaits\(\)/g)?.length).toBeGreaterThanOrEqual(4)
  })

  it('the read’s path names THIS customer (the server walls the rest)', () => {
    expect(readFileSync(new URL('./waits.ts', import.meta.url), 'utf8')).toContain('`/sales/customers/${encodeURIComponent(partyId)}/customer-waits`')
  })
})

describe('owr-s2-19 step 1 — the words in en and it, no "⋯"', () => {
  it('design.asks.* says the design’s words', () => {
    const en = CATALOGUE.en['portal-access'] as Record<string, string>
    const it = CATALOGUE.it['portal-access'] as Record<string, string>
    expect(en['design.asks.none']).toBe('Nothing waits for the customer.')
    expect(en['design.asks.info']).toBe('Things the customer must answer or send. The same list as “Waiting on the customer” on each order.')
    for (const key of ['design.asks.none', 'design.asks.info', 'design.asks.title', 'design.asks.open', 'design.asks.things_one', 'design.asks.things_other']) {
      expect(en[key], `en ${key}`).toBeTruthy()
      expect(it[key], `it ${key}`).toBeTruthy()
      expect(en[key]).not.toContain('⋯')
      expect(it[key]).not.toContain('⋯')
    }
  })
})
