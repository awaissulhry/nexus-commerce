import type { PriceLine, PriceOrder, PricesRead } from './schema'

/**
 * owr-s4-4 — design-only reads in the server's Shape (build/briefs/owr-s4-server-A.md § "Shape"), for the tests of both doors until
 * server A's owr-s4-2 lands. The prototype's seed (core.js): Seed Racing's order 14 (SEED-SO-0107) with Race suit 2 at € 480 against
 * € 520 (≠ € 40, yours is lower), Race suit 3 not priced yet; a draft; a sent order. Made-up names only.
 */

type Own = PriceLine['own']
type Factory = PriceLine['factory']

const own = (price: string | null, total: string | null, editable = true, version: number | null = 1): Own => ({ price, total, editable, why: editable ? null : 'Confirmed: an ask to the factory.', version })
const factory = (price: string | null, total: string | null, source: Factory['source'], agreed: string | null = price, step: string | null = '1 – 50', version: number | null = 3): Factory => ({ price, total, source, agreed, step, version })
/** A DRAFT / SENT line's factory part: the live price, no version (only an ORDER line has one). */
const live = (price: string, total: string, source: Factory['source'], step: string): Factory => ({ price, total, source, agreed: price, step, version: null })

const line = (lineId: string, seq: number, product: string, material: string | null, pieces: number, ownPart: Own, factoryPart: Factory, equal: PriceLine['equal'], diff: string | null): PriceLine => ({
  lineId,
  seq,
  product,
  material,
  pieces,
  own: ownPart,
  factory: factoryPart,
  equal,
  diff,
  picture: null,
  where: null,
})

/** Order 14: line 1 equal, line 2 ≠ € 40 (yours is lower), line 3 not priced yet. */
export const ORDER_14 = (number: string, customer: PriceOrder['customer']): PriceOrder => ({
  kind: 'ORDER',
  id: 'so-0107',
  number,
  subject: 'Team suits 2027',
  life: 'IN_PRODUCTION',
  version: 7,
  customer,
  picture: null,
  lines: [
    // The line rows as the design: the line's picture and where its work stands (asked of server A; optional in the read).
    { ...line('l1', 1, 'Race suit', 'Kangaroo', 1, own('520.00', '520.00'), factory('520.00', '520.00', 'AGREED'), 'EQUAL', '0.00'), picture: { url: '/api/files/example-suit-1/small' }, where: { stage: 'SEWING', department: 4 } },
    { ...line('l2', 2, 'Race suit', 'Kangaroo', 1, own('480.00', '480.00'), factory('520.00', '520.00', 'AGREED'), 'NOT_EQUAL', '-40.00'), picture: null, where: { stage: 'CUTTING', department: 2, problem: true } },
    line('l3', 3, 'Race suit', 'Cowhide', 1, own(null, null), factory(null, null, null, null, null), null, null),
  ],
  totals: { pieces: 3, own: '1000.00', factory: '1040.00', compared: 2, unequal: 1, open: 1, diff: '-40.00' },
})

/** A draft: one line, no own price yet, the factory's live agreed price (an OFFER: "offered"). */
export const DRAFT_21 = (number: string, customer: PriceOrder['customer']): PriceOrder => ({
  kind: 'DRAFT',
  id: 'req-21',
  number,
  subject: 'Gloves for the academy',
  life: 'DRAFT',
  version: 4,
  customer,
  picture: null,
  lines: [line('d1', 1, 'Gloves', 'Kangaroo', 12, own(null, null), live('45.00', '540.00', 'OFFER', '1 – 50'), null, null)],
  totals: { pieces: 12, own: null, factory: '540.00', compared: 0, unequal: 0, open: 1, diff: '0.00' },
})

/** An order the office typed a price on (by hand) — "Back to the agreed price (€ 300)". */
export const ORDER_15 = (number: string, customer: PriceOrder['customer']): PriceOrder => ({
  kind: 'ORDER',
  id: 'so-0110',
  number,
  subject: 'Jackets',
  life: 'CONFIRMED',
  version: 2,
  customer,
  picture: null,
  lines: [line('j1', 1, 'Jacket', 'Cowhide', 2, own('280.00', '560.00'), factory('280.00', '560.00', 'HAND', '300.00', '1 – 50'), 'EQUAL', '0.00')],
  totals: { pieces: 2, own: '560.00', factory: '560.00', compared: 1, unequal: 0, open: 0, diff: '0.00' },
})

const SEED = { id: 'party-c1', code: 'SEED', name: 'Seed Racing' }

/** The portal read of Seed Racing's Buyer (GET /portal/pricing/prices): the customer's own numbers; a draft has none (owr-s4-10). */
export const PORTAL_PRICES: PricesRead = {
  currency: 'EUR',
  orders: [ORDER_14('Your order 14', null), DRAFT_21('', null), ORDER_15('Your order 15', null)],
  kpis: { notEqual: 1, notPriced: 2, equal: 2, ownTotal: '1560.00', officialTotal: '2140.00' },
  tabs: { all: 3, neq: 1, open: 2, eq: 1 },
  lastChange: '2026-11-30T09:41:00Z',
}

/** The office read of every customer (GET /pricing/prices): the same orders with the office's numbers and the customer. */
export const OFFICE_PRICES: PricesRead = {
  currency: 'EUR',
  orders: [ORDER_14('SEED-SO-0107', SEED), DRAFT_21('SEED-REQ-0021', SEED), ORDER_15('SEED-SO-0110', SEED)],
  kpis: { notEqual: 1, notPriced: 2, equal: 2, ownTotal: '1560.00', officialTotal: '2140.00' },
  tabs: { all: 3, neq: 1, open: 2, eq: 1 },
  lastChange: '2026-11-30T09:41:00Z',
}

/** No line yet (look row P15): KPIs 0, tabs 0, the sheet's totals row only; no card on a phone. */
export const EMPTY_PRICES: PricesRead = {
  currency: 'EUR',
  orders: [],
  kpis: { notEqual: 0, notPriced: 0, equal: 0, ownTotal: '0.00', officialTotal: '0.00' },
  tabs: { all: 0, neq: 0, open: 0, eq: 0 },
  lastChange: null,
}
