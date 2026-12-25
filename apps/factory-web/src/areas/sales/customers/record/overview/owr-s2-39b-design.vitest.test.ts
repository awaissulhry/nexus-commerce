import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES, type Locale } from '../../../../../lib/i18n/locales'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { BrandRequest } from '../../../../home/approvals/requests/api'
import type { WaitingRow } from '../../../inquiries/api'
import type { OrderRow } from '../../../orders/api'
import { LIST_ROWS } from '../../../orders/_demo/fixtures'
import type { TaskItem } from '../../../../../record-panels/tasks/model'
import type { CustomerWaitOrder } from '../../portal/waits'
import { facesOf, peopleCountOf, peopleFacesOf } from '../people/faces'
import { peopleCountOfFaces } from '../people/use-people-count'
import type { WorkReads } from '../use-customer-work'
import { AsksDesignCard, DatesDesignCard, FactsDesignCard, LinkedDesignCard, PeopleDesignCard, type DesignCardsModel } from '../view/overview-design/DesignCards'
import { asksCardOf, NEXT_DATES, nextDatesOf, sidesOf, sinceYearOf } from './design' // owr-s2-41 step 6: sidesOf (thingsOf went: no count of things)
import { OVERVIEW_NAMESPACES } from './model'

/**
 * owr-s2-39b step 6 (look round 7 C-O10b; the S2 lead's decision: the customer Overview's card bodies as the design draws them, on the
 * reads that exist; prototype rec.js:211-220) — the rules (design.ts) and the five cards' faces, in both languages. Made-up data only.
 * Written, not run here (the Owner's rule: the checks at the end).
 */

const request = (over: Partial<BrandRequest>): BrandRequest => ({ id: 'rq-1', orderId: 'o-1', orderNumber: 'SEED-SO-0101', waitingOn: 'US', may: { accept: true, refuse: true, counter: true }, ...over }) as unknown as BrandRequest
const reply = (over: Partial<WaitingRow>): WaitingRow => ({ recordType: 'SalesOrder', recordId: 'o-2', label: 'SEED-SO-0104', ...over }) as unknown as WaitingRow
const task = (over: Partial<TaskItem>): TaskItem => ({ id: 't-1', record: { type: 'SalesOrder', id: 'o-3', label: 'SEED-SO-0107' }, ...over }) as unknown as TaskItem
const ready = <T,>(value: T) => ({ status: 'ready' as const, value })
const reads = (over: Partial<Pick<WorkReads, 'requests' | 'replies' | 'tasks'>> = {}): Pick<WorkReads, 'requests' | 'replies' | 'tasks'> => ({
  requests: ready({ items: [request({}), request({ id: 'rq-2', waitingOn: 'CUSTOMER' }), request({ id: 'rq-3', orderId: 'o-3', orderNumber: 'SEED-SO-0107', may: { accept: false, refuse: false, counter: false } as BrandRequest['may'] })], open: 2, countered: 1 }),
  replies: ready({ rows: [reply({}), reply({ recordType: 'Party', recordId: 'p-1', label: 'Seed Racing' })], count: 2, complete: true }),
  tasks: ready({ items: [task({}), task({ id: 't-2', record: null })], total: 2, complete: true }),
  ...over,
})
const waits: CustomerWaitOrder[] = [{ orderId: 'o-1', number: 'SEED-SO-0101', things: [{ kind: 'DEPOSIT', words: { en: 'The deposit is open', it: "L'acconto è aperto" } }] }]

describe('owr-s2-39b step 6 — Asks & changes: ONE row per order where something waits (rec.js:215 `reqs`)', () => {
  it('on us, on the customer, still to do — by order; a reply on another record and a task on no order are no order\'s', () => {
    const card = asksCardOf(reads(), ready(waits))
    const by = Object.fromEntries(card.rows.map((row) => [row.number, row]))
    expect(by['SEED-SO-0101']).toMatchObject({ onUs: 1, onCustomer: 2, still: 0, mine: true }) // a request on us (mine), one countered, the deposit
    expect(by['SEED-SO-0104']).toMatchObject({ onUs: 1, onCustomer: 0, still: 0, mine: true }) // the reply waits on us
    expect(by['SEED-SO-0107']).toMatchObject({ onUs: 1, onCustomer: 0, still: 1, mine: false }) // a request another team answers, a task
    expect(card.rows).toHaveLength(3)
    // owr-s2-41 step 6 (pin moved, ONE count rule): no total of things — the card says who waits (the order's Changes badge counts)
    expect(card).not.toHaveProperty('total')
    expect(card.rows.map(sidesOf)).toEqual([['onUs', 'onCustomer'], ['onUs'], ['onUs', 'still']])
    expect(card.mine).toBe(true)
    // "your turn" first, then the most things
    expect(card.rows.map((row) => row.number)).toEqual(['SEED-SO-0101', 'SEED-SO-0104', 'SEED-SO-0107'])
  })
  it('a failed or refused part counts nothing (never a 0 in its place); every part still read: the card reads', () => {
    const none = asksCardOf(reads({ requests: { status: 'failed' }, replies: { status: 'off' }, tasks: { status: 'failed' } }), null)
    expect(none).toEqual({ reading: false, rows: [], mine: false }) // owr-s2-41 step 6 (pin moved): no total
    expect(asksCardOf(reads({ requests: { status: 'reading' }, replies: { status: 'reading' }, tasks: { status: 'reading' } }), { status: 'reading' }).reading).toBe(true)
    // the rows already read are drawn while another part still reads
    expect(asksCardOf(reads({ tasks: { status: 'reading' } }), ready(waits)).reading).toBe(false)
  })
})

describe('owr-s2-39b step 6 — Next dates: the next promised dates of the orders in work (rec.js:196 `next`)', () => {
  const base = LIST_ROWS[0]!
  const order = (over: Partial<OrderRow>): OrderRow => ({ ...base, production: undefined, daysLate: null, ...over })
  it('the nearest first, four at most; no promise, delivered, shipped, closed or cancelled: not a date', () => {
    const rows = nextDatesOf([
      order({ id: 'a', number: 'A', promiseDate: '2026-12-18', status: 'CONFIRMED' }),
      order({ id: 'b', number: 'B', promiseDate: '2026-11-24', status: 'IN_PRODUCTION', daysLate: 7, production: { held: true } as OrderRow['production'] }),
      order({ id: 'c', number: 'C', promiseDate: null, status: 'CONFIRMED' }),
      order({ id: 'd', number: 'D', promiseDate: '2026-12-09', status: 'DELIVERED' }),
      order({ id: 'e', number: 'E', promiseDate: '2026-12-09', status: 'READY', subject: 'Knee sliders 2027', lineCount: 2 }),
      order({ id: 'f', number: 'F', promiseDate: '2027-01-02', status: 'CONFIRMED' }),
      order({ id: 'g', number: 'G', promiseDate: '2027-02-02', status: 'CONFIRMED' }),
      order({ id: 'h', number: 'H', promiseDate: '2027-03-02', status: 'CANCELLED' }),
    ])!
    expect(rows.map((row) => row.number)).toEqual(['B', 'E', 'A', 'F'])
    expect(rows).toHaveLength(NEXT_DATES)
    expect(rows[0]).toMatchObject({ late: true, held: true })
    expect(rows[1]).toMatchObject({ subject: 'Knee sliders 2027', lines: 2, late: false, held: false })
    expect(nextDatesOf(null)).toBeNull()
    expect(nextDatesOf([])).toEqual([])
  })
  it('Customer since: the year the customer was made', () => {
    expect(sinceYearOf('2023-03-04T10:00:00.000Z')).toBe('2023')
  })
})

describe('owr-s2-39b step 6 — People: the faces of People & addresses (ONE join for the count and the chips)', () => {
  it('the count is the faces\' (a zero is not shown); still read: no count', () => {
    const input = { contacts: [], portal: null, factory: [{ userId: 'f1', name: 'Sam Example' }] } as unknown as Parameters<typeof peopleFacesOf>[0]
    expect(peopleFacesOf(input)).toEqual(facesOf([], input.factory))
    expect(peopleCountOfFaces(peopleFacesOf(input))).toBe(peopleCountOf(input))
    expect(peopleCountOfFaces([])).toBeNull()
    expect(peopleCountOfFaces(undefined)).toBeUndefined()
  })
})

const LEFT = /\bcustomers\.overview\.[a-zA-Z.]+|\b(?:faces|lm|owr|linked|changesTab|overview|part|office|incoterm)\.[a-zA-Z_.]+/
const draw = (node: ReactElement, locale: Locale) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(WithMessages, { namespaces: [...OVERVIEW_NAMESPACES] }, node)))
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const design = (over: Partial<DesignCardsModel> = {}): DesignCardsModel => ({
  customer: 'Seed Racing',
  prefix: '/w/SEEDA',
  asks: asksCardOf(reads(), ready(waits)),
  faces: [
    { key: 'c1', side: 'customer', name: 'Bianca Brand', role: 'Buyer', email: null, portal: null },
    { key: 'f-1', side: 'factory', name: 'Sam Sales', role: null, email: null, portal: null },
  ],
  byCustomerHref: null,
  dates: [{ id: 'o-2', number: 'SEED-SO-0104', promise: '2026-11-24', subject: 'Team suit — rider 19', lines: 1, late: true, held: false, order: { id: 'o-2', number: 'SEED-SO-0104', picture: null, styleCount: 0 } }],
  linked: { agreed: null, onChat: () => undefined, orders: 4, workHref: '/w/SEEDA/sales/customers/p-1?tab=work' },
  facts: { code: 'SEED-C1', country: 'Italy', since: '2023', incoterm: 'DAP' },
  pictures: null,
  ...over,
})

describe('owr-s2-39b step 6 — the five design cards drawn, in both languages, no key left', () => {
  // owr-s2-41 step 6 (pins moved to the new truth, the ONE count rule): who waits, never how many — "<b>Something waits</b> on 3 orders.",
  // "SEED-SO-0101" without "· 3 things", "on us · on Seed Racing", no count chip; the order's Changes badge is the ONE number.
  it('Asks & changes: "<b>Something waits</b> on 3 orders.", a row per order to its Changes tab, "your turn", "on us · on Seed Racing"', () => {
    for (const locale of LOCALES) {
      const html = draw(createElement(AsksDesignCard, { model: design() }), locale)
      expect(html.match(LEFT), locale).toBeNull()
      expect(html).toContain('href="/w/SEEDA/sales/orders/o-1?tab=changes"')
      expect(html.match(/class="fw-covd-row"/g)).toHaveLength(3)
      if (locale === 'en') {
        expect(text(html)).toContain('Something waits on 3 orders.')
        expect(text(html)).not.toMatch(/\d+ things?\b/)
        expect(text(html)).toContain('on us · on Seed Racing')
        expect(text(html)).not.toMatch(/(?<![\w-])\d+ on us/) // no count of things (an order number's own digits are not one)
        expect(text(html)).toContain('your turn')
        expect(html).toContain('<b>Something waits</b>')
      }
    }
    expect(text(draw(createElement(AsksDesignCard, { model: design({ asks: { reading: false, rows: [], mine: false } }) }), 'en'))).toContain('Nothing waits.')
  })
  it('People: the faces as chips — "role · customer", the factory\'s "Factory office"; none: "No person yet."', () => {
    for (const locale of LOCALES) expect(draw(createElement(PeopleDesignCard, { model: design() }), locale).match(LEFT), locale).toBeNull()
    const html = draw(createElement(PeopleDesignCard, { model: design({ byCustomerHref: '/w/SEEDA/people/by-customer' }) }), 'en')
    expect(text(html)).toContain('Bianca Brand Buyer · Seed Racing')
    expect(text(html)).toContain('Sam Sales Factory office')
    expect(html).toContain('href="/w/SEEDA/people/by-customer"')
    expect(text(draw(createElement(PeopleDesignCard, { model: design({ faces: [] }) }), 'en'))).toContain('No person yet.')
  })
  it('Next dates: "<b>24/11/2026</b> · SEED-SO-0104", "subject · 1 line", Late; none: "No promised date is open."', () => {
    for (const locale of LOCALES) expect(draw(createElement(DatesDesignCard, { model: design() }), locale).match(LEFT), locale).toBeNull()
    const html = draw(createElement(DatesDesignCard, { model: design() }), 'en')
    expect(html).toContain('href="/w/SEEDA/sales/orders/o-2?tab=overview"')
    expect(text(html)).toContain('24/11/2026 · SEED-SO-0104')
    expect(text(html)).toContain('Team suit — rider 19 · 1 line')
    expect(text(html)).toContain('Late')
    expect(text(draw(createElement(DatesDesignCard, { model: design({ dates: [] }) }), 'en'))).toContain('No promised date is open.')
  })
  it('Linked records: Agreed prices <year> only with the price grain, General chat, "4 orders" to the Work tab', () => {
    for (const locale of LOCALES) expect(draw(createElement(LinkedDesignCard, { model: design() }), locale).match(LEFT), locale).toBeNull()
    const html = text(draw(createElement(LinkedDesignCard, { model: design() }), 'en'))
    expect(html).toContain('General chat')
    expect(html).toContain('4 orders')
    expect(html).not.toContain('Agreed prices')
    expect(text(draw(createElement(LinkedDesignCard, { model: design({ linked: { ...design().linked, agreed: { href: '/w/SEEDA/finance/agreed-prices', year: '2026' } } }) }), 'en'))).toContain('Agreed prices 2026')
  })
  it('Customer facts: CODE · COUNTRY · CUSTOMER SINCE · DELIVERY, the Incoterm in the Terms tab\'s words; today\'s facts in "More facts"', () => {
    for (const locale of LOCALES) expect(draw(createElement(FactsDesignCard, { model: design(), more: createElement('p', { children: 'today' }) }), locale).match(LEFT), locale).toBeNull()
    const html = draw(createElement(FactsDesignCard, { model: design(), more: createElement('p', { children: 'today' }) }), 'en')
    expect(text(html)).toContain('Code SEED-C1 Country Italy Customer since 2023 Delivery DAP')
    expect(html).toContain('More facts')
    expect(text(draw(createElement(FactsDesignCard, { model: design({ facts: { ...design().facts, incoterm: null } }) }), 'en'))).toContain('Delivery —')
  })
})

describe('owr-s2-39b step 6 — the tab: the design\'s order, flowing in two columns; nothing dropped (each card\'s ONE More)', () => {
  const view = readFileSync(new URL('../view/overview/CustomerOverviewView.tsx', import.meta.url), 'utf8')
  const container = readFileSync(new URL('./CustomerOverview.tsx', import.meta.url), 'utf8')
  it('Asks & changes · People · Next dates · Linked records · Customer facts · Custom fields, in OverviewFlow', () => {
    const flow = view.slice(view.indexOf('<OverviewFlow>'), view.indexOf('</OverviewFlow>'))
    const order = ['<AsksDesignCard', '<PeopleDesignCard', '<DatesDesignCard', '<LinkedDesignCard', '<FactsDesignCard', '{fields}'].map((part) => flow.indexOf(part))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // today's bodies go into the cards' More (the requests by who waits, who looks after, the other dates, the links, every fact + Edit)
    for (const part of ['<RequestsBody card={requests}', 'people.rows.map', 'dates.rows.map', '<LinkedRows linked={linked}', 'facts.rows.map', '<DoorButton door={facts.edit}']) expect(flow, part).toContain(part)
    expect(container).toContain('design={design /* owr-s2-39b step 6 */}')
  })
  it('the design cards\' reads are existing ones of THIS customer, each under its right', () => {
    expect(container).toContain('useOneRead<readonly CustomerWaitOrder[]>(can.orders, `waits:${id}`')
    expect(container).toContain("listOrders(api, { partyId: id, open: true, sort: 'promise', production: true, limit: 12 }, signal)")
    expect(container).toContain("agreed: can.price ? { href: `${prefix}/finance/agreed-prices`, year: todayIn().slice(0, 4) } : null")
    const css = readFileSync(new URL('../view/overview-design/design-cards.css', import.meta.url), 'utf8')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
    expect(css).not.toMatch(/\.nds-|\.fw-ro-|\.fw-so-/)
  })
})
