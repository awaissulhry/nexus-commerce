import type { BookOrder, CustomerRecord, CustomerRow, Linkable, Money, OrderLink, PayRow } from './api'

/**
 * owr-s3-2 — the book's made-up data for the tests (the prototype's seed: four customers of "Seed Racing"; invented people, phone
 * numbers that do not exist, e-mail on example.com), in the shapes builder S's routes answer. Money in minor units (EUR cents).
 */

const order = (id: string, seq: number | null, subject: string, status = 'IN_PRODUCTION'): BookOrder => ({
  kind: seq === null ? 'REQUEST' : 'ORDER',
  salesOrderId: seq === null ? null : id,
  requestId: seq === null ? id : null,
  yourNumber: seq === null ? null : { seq },
  customerRef: null,
  subject,
  status,
  promiseDate: '2026-12-18',
  currency: 'EUR',
  beforeShipping: status !== 'DELIVERED',
  gone: false,
})

const link = (customerId: string, linkId: string, ref: BookOrder, saleAmount: number | null): OrderLink => ({
  linkId,
  customerId,
  recordType: ref.kind === 'ORDER' ? 'SalesOrder' : 'PortalOrderRequest',
  recordId: ref.salesOrderId ?? ref.requestId!,
  version: 1,
  order: ref,
  saleAmount,
  currency: 'EUR',
  deliverDirectly: { on: false, line: null, may: ref.beforeShipping },
})

const money = (sold: number, received: number): Money => {
  const open = sold - received
  return { sold, received, open, over: Math.max(0, -open), state: sold <= 0 ? 'NO_SALE' : received <= 0 ? 'NOT_PAID' : received < sold ? 'PART_PAID' : 'PAID' }
}

const K1 = '00000000-0000-4000-8000-000000000001'
const K2 = '00000000-0000-4000-8000-000000000002'
const K3 = '00000000-0000-4000-8000-000000000003'
const K4 = '00000000-0000-4000-8000-000000000004'

const MARCO_LINK = link(K1, 'l-k1', order('so-0104', 13, 'Team suit — rider 19'), 145_000)
const ALFA_LINK = link(K2, 'l-k2', order('so-0105', 14, 'Race suits 2027', 'CONFIRMED'), 420_000)
const TORINO_LINK = link(K3, 'l-k3', order('so-0101', 11, 'Spring kit 2026', 'DELIVERED'), 130_000)

/** Your customers: the four rows of the list. */
export const ROWS: CustomerRow[] = [
  { id: K1, name: 'Marco Milano', kind: 'RIDER', archived: false, erased: false, version: 3, contact: { id: 'c-k1', name: 'Marco Milano', phone: '+39 000 555 0101', email: 'marco@example.com', version: 1 }, delivery: { id: 'a-k1', line: 'Via Esempio 12, 20100 Milano, Italy', city: 'Milano', isDelivery: true }, orders: { count: 1, first: MARCO_LINK } },
  { id: K2, name: 'Team Alfa Racing', kind: 'TEAM', archived: false, erased: false, version: 1, contact: { id: 'c-k2', name: 'Anna Alfa', phone: '+39 000 555 0102', email: 'anna@example.com', version: 1 }, delivery: { id: 'a-k2', line: 'Strada Prova 5, 41100 Modena, Italy', city: 'Modena', isDelivery: true }, orders: { count: 1, first: ALFA_LINK } },
  { id: K3, name: 'Torino Moto Shop', kind: 'SHOP', archived: false, erased: false, version: 1, contact: { id: 'c-k3', name: 'Tino Torino', phone: '+39 000 555 0103', email: 'tino@example.com', version: 1 }, delivery: { id: 'a-k3', line: 'Corso Campione 88, 10100 Torino, Italy', city: 'Torino', isDelivery: true }, orders: { count: 1, first: TORINO_LINK } },
  { id: K4, name: 'Rita Roma', kind: 'RIDER', archived: false, erased: false, version: 1, contact: { id: 'c-k4', name: 'Rita Roma', phone: '+39 000 555 0104', email: null, version: 1 }, delivery: null, orders: { count: 0, first: null } },
]

/** Payments: the same customers with their money (a role that shows prices). */
export const PAY_ROWS: PayRow[] = [
  { id: K1, name: 'Marco Milano', kind: 'RIDER', version: 3, contact: ROWS[0]!.contact, orders: [MARCO_LINK], money: money(145_000, 50_000), lastPayment: { paidOn: '2026-11-24', amount: 50_000 } },
  { id: K2, name: 'Team Alfa Racing', kind: 'TEAM', version: 1, contact: ROWS[1]!.contact, orders: [ALFA_LINK], money: money(420_000, 420_000), lastPayment: { paidOn: '2026-11-25', amount: 220_000 } },
  { id: K3, name: 'Torino Moto Shop', kind: 'SHOP', version: 1, contact: ROWS[2]!.contact, orders: [TORINO_LINK], money: money(130_000, 0), lastPayment: null },
  { id: K4, name: 'Rita Roma', kind: 'RIDER', version: 1, contact: ROWS[3]!.contact, orders: [], money: money(0, 0), lastPayment: null },
]

/** "Link an order…": the brand's orders no customer has (an order, and a Sent order with no number yet). */
export const FREE: Linkable[] = [
  { recordType: 'SalesOrder', recordId: 'so-0107', order: order('so-0107', 15, 'Race suit 3') },
  { recordType: 'PortalOrderRequest', recordId: 'rq-0001', order: order('rq-0001', null, 'Rain covers', 'SENT') },
]

/** Marco Milano as its page and every write answer it (the record). */
export const MARCO_RECORD: CustomerRecord = {
  id: K1,
  name: 'Marco Milano',
  kind: 'RIDER',
  note: null,
  archived: false,
  erased: false,
  version: 4,
  contacts: [{ id: 'c-k1', name: 'Marco Milano', role: 'Rider', phone: '+39 000 555 0199', email: 'marco@example.com', seq: 0, version: 2 }],
  addresses: [{ id: 'a-k1', label: 'Home', lines: 'Via Esempio 12', postcode: '20100', city: 'Milano', country: 'Italy', isDelivery: true, seq: 0, version: 1, line: 'Via Esempio 12, 20100 Milano, Italy' }],
  links: [{ id: 'w-k1', label: 'Instagram', url: 'https://example.com/marco', seq: 0, version: 1 }],
  orders: [MARCO_LINK],
  delivery: { id: 'a-k1', line: 'Via Esempio 12, 20100 Milano, Italy', city: 'Milano', isDelivery: true },
  money: money(145_000, 70_000),
  payments: [
    { id: 'p-1', customerOrderId: null, amount: 50_000, currency: 'EUR', paidOn: '2026-11-24', method: 'BANK_TRANSFER', note: 'Deposit', by: { id: 'u-b', name: 'Bianca Brand' }, version: 1, at: '2026-11-24T09:00:00.000Z' },
    { id: 'p-2', customerOrderId: null, amount: 20_000, currency: 'EUR', paidOn: '2026-11-30', method: 'CASH', note: null, by: { id: 'u-b', name: 'Bianca Brand' }, version: 1, at: '2026-11-30T09:00:00.000Z' },
  ],
  changes: [],
  may: { manage: true, money: true },
}
