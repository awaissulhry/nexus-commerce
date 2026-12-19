import type { FastifyInstance, FastifyRequest } from 'fastify'
import { BRAND_CUSTOMER_KINDS, type BookPaymentState, type BrandCustomerKind } from '@nexus/factory-domain/brand-book/rules'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { PORTAL_CUSTOMERS_FILTERS, PORTAL_PAYMENTS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { dayPasses, rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../platform/list-filters/where'
import type { FilterChoice } from '../../platform/list-filters/source'
import { openBook, type BookReader } from './access'
import { customerViewOf, factsOf, readCustomers, type CustomerRow, type CustomerView, type OrderRefView } from './views'

/**
 * N33 F2 (next round 2026-12-18, PR-9) — the filter bars of the brand's own book: Your customers (`GET /portal/brand-book?f=`,
 * PORTAL_CUSTOMERS_FILTERS) and Payments (`?f2=`, PORTAL_PAYMENTS_FILTERS), and the book's Export (`GET /portal/brand-book/export?f=&f2=`).
 * The book is read whole (one brand's customers), so the bars keep its rows here, in code, over the VIEWS (views.ts customerViewOf): every
 * wall is applied before a row is tested — the partner scope (the brand's own book only), the price grain (no money → no `owes`, no `pay`,
 * and both fields need `money.price` besides, so the term is refused 403 first), the contact details (N22: no address → a `city` term finds
 * nothing). The chips are the bar's `kind` / `pay` field (one value IS its chip): they, the Payments tiles and its Totals row count under
 * the bar WITHOUT the chip's own field, as the office's tiles do — a chip never changes them, every other field does.
 */

/** What the bar reads of one customer: its view, as the screen gets it. */
export type BookBarRow = Pick<CustomerView, 'id' | 'kind' | 'money' | 'orders' | 'addresses' | 'payments'>

/** An order of the book still on its way (not delivered, not withdrawn): "Open order". */
const DONE_LIVES: ReadonlySet<OrderLife> = new Set(['DELIVERED', 'WITHDRAWN'])
export const isOpenOrder = (order: Pick<OrderRefView, 'life'>): boolean => !DONE_LIVES.has(order.life)

/** What a term asks (400: a field the list does not have; 403: a field the person may not use — every money field without the grain). */
export const customersAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_CUSTOMERS_FILTERS, term)
export const paymentsAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_PAYMENTS_FILTERS, term)

/** Both terms of the book, read before any row is (Your customers sends `f`, Payments `f2`). */
export interface BookTerms {
  readonly customers: ReadonlyMap<string, Ask>
  readonly payments: ReadonlyMap<string, Ask>
}
export const bookTerms = (actor: Actor, query: { readonly f?: string | undefined; readonly f2?: string | undefined }): BookTerms => ({
  customers: customersAsks(actor, query.f),
  payments: paymentsAsks(actor, query.f2),
})
export const asksAnything = (terms: BookTerms): boolean => terms.customers.size + terms.payments.size > 0

// ---- the city: an address's id stands for its city (no address text in a link) ------------------------------------------------------

/** A city as the bar compares it: trimmed, one space, any case. */
export const cityKeyOf = (city: string | null | undefined): string | null => {
  const key = (city ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
  return key === '' ? null : key
}

/**
 * The city each address of the book stands for, by the address's id — of every customer read (the archive too: a city picked on one
 * list finds its customers on the other). Who does not see the contact details (N22) gets none: a `city` term finds nothing.
 */
export function cityIndex(rows: readonly Pick<CustomerRow, 'addresses'>[], seesEndCustomers: boolean): ReadonlyMap<string, string> {
  if (!seesEndCustomers) return new Map()
  return new Map(rows.flatMap((row) => row.addresses.flatMap((address) => (cityKeyOf(address.city) ? [[address.id, cityKeyOf(address.city)!] as const] : []))))
}

// ---- the keeps ------------------------------------------------------------------------------------------------------------------------

/** Every ask but one field's. */
const without = (asks: ReadonlyMap<string, Ask>, key: string): ReadonlyMap<string, Ask> => new Map([...asks].filter(([field]) => field !== key))

/** Your customers' test of a row: true when it meets every ask. `cities`: cityIndex of the book. */
export function customersKeeps(asks: ReadonlyMap<string, Ask>, today: BusinessDate, cities: ReadonlyMap<string, string>): (row: BookBarRow) => boolean {
  const city = asks.get('city')
  const rest = rowTest<typeof PORTAL_CUSTOMERS_FILTERS, BookBarRow>(
    PORTAL_CUSTOMERS_FILTERS,
    without(asks, 'city'),
    {
      kind: (row) => row.kind,
      owes: (row) => ((row.money?.open ?? 0) > 0 ? 'yes' : null),
      openOrder: (row) => (row.orders.some((link) => isOpenOrder(link.order)) ? 'yes' : null),
      city: () => null,
    },
    today,
  )
  if (city?.kind !== 'choice') return rest
  // An address's id picked stands for its city (an id the book does not know stands for none): the row's addresses in those cities —
  // none on the view of a person who does not see the contact details.
  const picked = new Set(city.values.flatMap((value) => cities.get(value) ?? []))
  return (row) => rest(row) && row.addresses.some((address) => picked.has(cityKeyOf(address.city) ?? ''))
}

/** Payments' test of a row: true when it meets every ask. A payment's day: any payment of the customer that came in that day. */
export function paymentsKeeps(asks: ReadonlyMap<string, Ask>, today: BusinessDate): (row: BookBarRow) => boolean {
  const paidOn = asks.get('paidOn')
  const rest = rowTest<typeof PORTAL_PAYMENTS_FILTERS, BookBarRow>(
    PORTAL_PAYMENTS_FILTERS,
    without(asks, 'paidOn'),
    {
      // The book's ONE state (moneyOf): NO_SALE is no chip, so it is never asked.
      pay: (row) => row.money?.state ?? null,
      endCustomer: (row) => row.id,
      order: (row) => row.orders.map((link) => link.order.recordId),
      paidOn: () => null,
    },
    today,
  )
  if (paidOn?.kind !== 'day') return rest
  return (row) => rest(row) && (row.payments ?? []).some((payment) => dayPasses(paidOn, payment.paidOn, today))
}

/** What the chips count (`kinds`), and — with the price grain — Payments' chips, tiles and Totals row (`pay`). */
export interface BookCounts {
  readonly kinds: Readonly<Record<BrandCustomerKind, number>>
  readonly pay?: PayCounts
}
export interface PayCounts {
  readonly customers: number
  readonly NO_SALE: number
  readonly NOT_PAID: number
  readonly PART_PAID: number
  readonly PAID: number
  /** Minor units: what was sold, what came in, what the customers who owe still owe (one's overpayment never hides another's debt), paid too much. */
  readonly sold: number
  readonly received: number
  readonly owed: number
  readonly over: number
  /** How many customers owe. */
  readonly owing: number
}

export function kindCountsOf(rows: readonly BookBarRow[]): Readonly<Record<BrandCustomerKind, number>> {
  const counts = Object.fromEntries(BRAND_CUSTOMER_KINDS.map((kind) => [kind, 0])) as Record<BrandCustomerKind, number>
  for (const row of rows) if (row.kind in counts) counts[row.kind] += 1
  return counts
}

export function payCountsOf(rows: readonly BookBarRow[]): PayCounts {
  const states: Record<BookPaymentState, number> = { NO_SALE: 0, NOT_PAID: 0, PART_PAID: 0, PAID: 0 }
  let sold = 0
  let received = 0
  let owed = 0
  let over = 0
  let owing = 0
  for (const { money } of rows) {
    if (!money) continue
    states[money.state] += 1
    sold += money.sold
    received += money.received
    over += money.over
    if (money.open > 0) {
      owed += money.open
      owing += 1
    }
  }
  return { customers: rows.length, ...states, sold, received, owed, over, owing }
}

/**
 * The rows of the screen under both terms, and what the chips (and Payments' tiles and Totals row) stand under: each list's term without
 * its chip's field, beside the other list's term. `seesPrices`: Payments' counts only with the price grain.
 */
export function bookShown<Row extends BookBarRow>(rows: readonly Row[], terms: BookTerms, today: BusinessDate, cities: ReadonlyMap<string, string>, seesPrices: boolean): { readonly rows: Row[]; readonly counts: BookCounts } {
  const customersKeep = customersKeeps(terms.customers, today, cities)
  const paymentsKeep = paymentsKeeps(terms.payments, today)
  const anyKind = customersKeeps(without(terms.customers, 'kind'), today, cities)
  const anyPay = paymentsKeeps(without(terms.payments, 'pay'), today)
  return {
    rows: rows.filter((row) => customersKeep(row) && paymentsKeep(row)),
    counts: {
      kinds: kindCountsOf(rows.filter((row) => anyKind(row) && paymentsKeep(row))),
      ...(seesPrices ? { pay: payCountsOf(rows.filter((row) => customersKeep(row) && anyPay(row))) } : {}),
    },
  }
}

/** The rows the bars keep of those listed (the Export's file = the screen's rows): their views tested, every wall first. */
export async function keptRows(
  client: Parameters<typeof factsOf>[0],
  reader: Pick<BookReader, 'seesPrices' | 'seesEndCustomers'>,
  rows: { readonly listed: readonly CustomerRow[]; readonly all: readonly CustomerRow[] },
  terms: BookTerms,
  today: BusinessDate,
): Promise<CustomerRow[]> {
  const facts = await factsOf(client, rows.listed)
  const views = rows.listed.map((row) => customerViewOf(row, facts, reader))
  const kept = new Set(bookShown(views, terms, today, cityIndex(rows.all, reader.seesEndCustomers), reader.seesPrices).rows.map((view) => view.id))
  return rows.listed.filter((row) => kept.has(row.id))
}

// ---- the choices ----------------------------------------------------------------------------------------------------------------------

/** An order of the book as its brand names it: its own number and PO ("#12 · PO-77"), a Sent order its subject; never the office's series. */
export const bookOrderLabel = (order: Pick<OrderRefView, 'yourNumber' | 'number' | 'subject'>): string =>
  [customerRefOf('ORDER', order.yourNumber), order.number?.trim() || null, order.yourNumber === null ? order.subject?.trim() || null : null].filter((part) => part !== null).join(' · ') || '—'

export interface BookChoiceFacts {
  /** One per city of the book (the archive too), by one of its addresses' ids; none without the contact details. */
  readonly cities: readonly FilterChoice[]
  /** The customers Payments shows (in use), by name. */
  readonly customers: readonly FilterChoice[]
  /** Their linked orders, by the brand's own number. */
  readonly orders: readonly FilterChoice[]
}

const byLabel = (a: FilterChoice, b: FilterChoice): number => a.label.localeCompare(b.label)

/** The choices of both bars, from the book's views (pure: the views carry every wall). */
export function bookChoicesOf(views: readonly (BookBarRow & Pick<CustomerView, 'name' | 'archivedAt'>)[]): BookChoiceFacts {
  const cities = new Map<string, FilterChoice>()
  for (const view of views)
    for (const address of view.addresses) {
      const key = cityKeyOf(address.city)
      if (key && !cities.has(key)) cities.set(key, { value: address.id, label: address.city!.trim() })
    }
  const inUse = views.filter((view) => view.archivedAt === null)
  const orders = new Map<string, FilterChoice>()
  for (const view of inUse) for (const link of view.orders) if (!orders.has(link.order.recordId)) orders.set(link.order.recordId, { value: link.order.recordId, label: bookOrderLabel(link.order) })
  return {
    cities: [...cities.values()].sort(byLabel),
    customers: inUse.map((view) => ({ value: view.id, label: view.name })).sort(byLabel),
    orders: [...orders.values()].sort(byLabel),
  }
}

/**
 * The choices of both bars, read as the book's pages read it: openBook's walls first (the agreement, 409; the office preview, 403; the
 * partner scope: the brand's own book only, its party the session's), then the views (no address without the contact details).
 */
export async function bookChoiceFacts(app: FastifyInstance, request: FastifyRequest): Promise<BookChoiceFacts> {
  const reader = await openBook(app, request)
  return reader.scoped(async (client) => {
    const rows = await readCustomers(client)
    const facts = await factsOf(client, rows)
    return bookChoicesOf(rows.map((row) => customerViewOf(row, facts, reader)))
  })
}
