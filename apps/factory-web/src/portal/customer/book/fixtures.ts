import type { Book, BookCustomer, CustomerOrder, OrderRef, Payment } from './api'

/**
 * owr-s3-2 — the book's made-up data for the tests (the prototype's seed: four customers of "Seed Racing"; invented people, phone
 * numbers that do not exist, e-mail on example.com). Money in minor units (EUR cents).
 */

const order = (recordId: string, yourNumber: number | null, subject: string, life: OrderRef['life'] = 'IN_PRODUCTION'): OrderRef => ({
  recordType: yourNumber === null ? 'PortalOrderRequest' : 'SalesOrder',
  recordId,
  yourNumber,
  number: yourNumber === null ? null : `SEED-SO-01${String(yourNumber).padStart(2, '0')}`,
  subject,
  life,
  lifeNote: null,
  promisedOn: '2026-12-18',
  shipped: life === 'SHIPPED' || life === 'DELIVERED',
})

const link = (id: string, ref: OrderRef, saleAmount: number | null): CustomerOrder => ({ id, version: 1, order: ref, saleAmount, deliverTo: null })
const pay = (id: string, amount: number, paidOn: string, note: string | null = null): Payment => ({ id, version: 1, amount, currency: 'EUR', paidOn, method: 'BANK_TRANSFER', note, byName: 'Bianca Brand', customerOrderId: null })

export const MARCO: BookCustomer = {
  id: '00000000-0000-4000-8000-0000000000k1',
  name: 'Marco Milano',
  kind: 'RIDER',
  note: null,
  archivedAt: null,
  erased: false,
  version: 3,
  archivesOnDelete: true,
  contacts: [{ id: 'c-k1', name: 'Marco Milano', role: 'Rider', phone: '+39 000 555 0101', email: 'marco@example.com', seq: 0, version: 1 }],
  addresses: [{ id: 'a-k1', label: 'Home', lines: 'Via Esempio 12', postcode: '20100', city: 'Milano', country: 'Italy', isDelivery: true, seq: 0, version: 1 }],
  links: [{ id: 'l-k1', label: 'Instagram', url: 'https://example.com/marco', seq: 0, version: 1 }],
  orders: [link('o-k1', order('so-0104', 13, 'Team suit — rider 19'), 145_000)],
  payments: [pay('p-k1', 50_000, '2026-11-24', 'Deposit')],
  money: { sold: 145_000, received: 50_000, open: 95_000, over: 0 },
}

export const ALFA: BookCustomer = {
  ...MARCO,
  id: '00000000-0000-4000-8000-0000000000k2',
  name: 'Team Alfa Racing',
  kind: 'TEAM',
  contacts: [
    { id: 'c-k2', name: 'Anna Alfa', role: 'Team manager', phone: '+39 000 555 0102', email: 'anna@example.com', seq: 0, version: 1 },
    { id: 'c-k2b', name: 'Aldo Accounts', role: 'Accounts', phone: null, email: 'accounts@example.com', seq: 1, version: 1 },
  ],
  addresses: [
    { id: 'a-k2', label: 'Workshop', lines: 'Strada Prova 5', postcode: '41100', city: 'Modena', country: 'Italy', isDelivery: true, seq: 0, version: 1 },
    { id: 'a-k2b', label: 'Invoice', lines: 'Piazza Modello 1', postcode: '41100', city: 'Modena', country: 'Italy', isDelivery: false, seq: 1, version: 1 },
  ],
  links: [],
  orders: [link('o-k2', order('so-0105', 14, 'Race suits 2027', 'CONFIRMED'), 420_000)],
  payments: [pay('p-k2', 200_000, '2026-11-20'), pay('p-k2b', 220_000, '2026-11-25')],
  money: { sold: 420_000, received: 420_000, open: 0, over: 0 },
}

export const TORINO: BookCustomer = {
  ...MARCO,
  id: '00000000-0000-4000-8000-0000000000k3',
  name: 'Torino Moto Shop',
  kind: 'SHOP',
  contacts: [{ id: 'c-k3', name: 'Tino Torino', role: 'Owner', phone: '+39 000 555 0103', email: 'tino@example.com', seq: 0, version: 1 }],
  addresses: [{ id: 'a-k3', label: 'Shop', lines: 'Corso Campione 88', postcode: '10100', city: 'Torino', country: 'Italy', isDelivery: true, seq: 0, version: 1 }],
  links: [],
  orders: [link('o-k3', order('so-0101', 11, 'Spring kit 2026', 'DELIVERED'), 130_000)],
  payments: [],
  money: { sold: 130_000, received: 0, open: 130_000, over: 0 },
}

export const RITA: BookCustomer = {
  ...MARCO,
  id: '00000000-0000-4000-8000-0000000000k4',
  name: 'Rita Roma',
  kind: 'RIDER',
  archivesOnDelete: false,
  contacts: [{ id: 'c-k4', name: 'Rita Roma', role: 'Rider', phone: '+39 000 555 0104', email: null, seq: 0, version: 1 }],
  addresses: [],
  links: [],
  orders: [],
  payments: [],
  money: { sold: 0, received: 0, open: 0, over: 0 },
}

export const FREE: OrderRef[] = [order('so-0107', 15, 'Race suit 3'), order('rq-0001', null, 'Rain covers', 'SENT')]

// N33 F2: what the server counts under no bar: two riders, a team, a shop; one paid in part, one in full, one not at all, one with no sale.
export const COUNTS: Book['counts'] = {
  kinds: { RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0 },
  pay: { customers: 4, NO_SALE: 1, NOT_PAID: 1, PART_PAID: 1, PAID: 1, sold: 695_000, received: 470_000, owed: 225_000, over: 0, owing: 2 },
}
export const BOOK: Book = { currency: 'EUR', archived: 0, customers: [MARCO, ALFA, TORINO, RITA], counts: COUNTS, free: FREE, may: { manage: true, money: true } }

/** The same book as a role without prices reads it: no amount anywhere (the server leaves the fields out). */
export function withoutMoney(customer: BookCustomer): BookCustomer {
  const { payments: _payments, money: _money, ...rest } = customer
  return { ...rest, orders: customer.orders.map(({ saleAmount: _sale, ...order }) => order) }
}
