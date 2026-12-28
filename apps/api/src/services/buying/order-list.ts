/**
 * Buying — the list of purchase orders: rows, views with their counts, and the numbers above them. READ ONLY.
 *
 * The state of every order is worked out in one place (order-state.ts) over light rows, so a view, its count, the strip of
 * Replenishment and the filters can never disagree; only the rows of the page are read in full (lines and photos).
 * Money stands in each currency apart; the value in euro stands beside it, and is null when no rate is stored.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { storedFxRate } from '../fx-rate.service.js'
import { ordersWithUnsureCost } from '../supply/goods-cost.js'
import { dayStart } from '../supply/inbound-arrivals-tiles.js'
import { userNames } from '../supply/inbound-user-names.js'
import { familyRows } from './order-lines.js'
import { countryWords } from './order-place.js'
import { inView, orderState, VIEWS, type OrderFacts, type OrderView, type StateInput } from './order-state.js'
import { addressOf } from './send-order.js'

export const LIGHT = {
  id: true, poNumber: true, status: true, version: true, poKind: true, deletedAt: true, createdAt: true, createdBy: true, source: true, supplierId: true, warehouseId: true, emailTo: true, currencyCode: true, totalCents: true,
  submittedAt: true, expectedDeliveryDate: true, supplierConfirmedAt: true, supplierConfirmedDeliveryDate: true, supplierAnsweredBy: true, supplierOpenedAt: true, supplierDeclinedAt: true, supplierDeclineReason: true,
  declineSettledAt: true, supplierLinkAskedAt: true, cancelledReason: true, invoiceCents: true, invoiceNumber: true, invoiceCheckedAt: true,
  supplier: { select: { id: true, name: true, country: true, contactName: true, email: true, contacts: { where: { email: { not: null } }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 1, select: { email: true } } } },
  warehouse: { select: { id: true, name: true, city: true } },
  inboundShipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: { status: true, arrivedAt: true, expectedAt: true } },
  /** A change the supplier does not know yet (change-order.ts). */
  revisions: { where: { status: 'APPLIED' }, take: 1, select: { id: true } },
  mails: { where: { channel: 'EMAIL', direction: 'OUT', kind: { in: ['ORDER', 'CHANGE'] } }, orderBy: { createdAt: 'desc' }, take: 1, select: { mailState: true, mailError: true, createdAt: true, sentAt: true, emailTo: true } },
} satisfies Prisma.PurchaseOrderSelect
export type LightOrder = Prisma.PurchaseOrderGetPayload<{ select: typeof LIGHT }>
interface Pieces { pieces: number; received: number; closedShort: number; closedShortCents: number; /** Lines with pieces and without a price. */ unpricedLines: number }
const MOVING = new Set(['IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'])

export function factsOfOrder(po: LightOrder, pieces: Pieces, now: Date): OrderFacts {
  const arrivals = po.inboundShipments.flatMap((s) => (s.arrivedAt ? [s.arrivedAt.getTime()] : []))
  return orderState({
    ...po, ...pieces, hasAddress: !!addressOf(po), noMail: po.emailTo === '', changeOpen: po.revisions.length > 0, mail: po.mails[0] ?? null, moving: po.inboundShipments.some((s) => MOVING.has(s.status)),
    arrivedAt: arrivals.length ? new Date(Math.max(...arrivals)) : null, supplierCountry: po.supplier?.country ?? null,
  } satisfies StateInput, now)
}

export async function piecesOf(where: Prisma.PurchaseOrderItemWhereInput): Promise<Map<string, Pieces>> {
  const [sums, short, open] = await Promise.all([
    prisma.purchaseOrderItem.groupBy({ by: ['purchaseOrderId'], where, _sum: { quantityOrdered: true, quantityReceived: true, quantityCancelled: true } }),
    prisma.purchaseOrderItem.findMany({ where: { AND: [where, { quantityCancelled: { gt: 0 } }] }, select: { purchaseOrderId: true, quantityCancelled: true, unitCostCents: true } }),
    prisma.purchaseOrderItem.groupBy({ by: ['purchaseOrderId'], where: { AND: [where, { quantityOrdered: { gt: 0 }, unitCostCents: { lte: 0 }, freeOfCharge: false }] }, _count: { _all: true } }),
  ])
  const unpriced = new Map(open.map((o) => [o.purchaseOrderId, o._count._all]))
  const cents = new Map<string, number>()
  for (const s of short) cents.set(s.purchaseOrderId, (cents.get(s.purchaseOrderId) ?? 0) + s.quantityCancelled * s.unitCostCents)
  return new Map(sums.map((s) => [s.purchaseOrderId, { pieces: s._sum.quantityOrdered ?? 0, received: s._sum.quantityReceived ?? 0, closedShort: s._sum.quantityCancelled ?? 0, closedShortCents: cents.get(s.purchaseOrderId) ?? 0, unpricedLines: unpriced.get(s.purchaseOrderId) ?? 0 }]))
}
const NOTHING: Pieces = { pieces: 0, received: 0, closedShort: 0, closedShortCents: 0, unpricedLines: 0 }

/** The day Inbound expects the next pieces: a person may have moved it there. */
const arrivalOf = (po: LightOrder): Date | null => {
  const days = po.inboundShipments.flatMap((s) => (s.expectedAt && !['RECEIVED', 'RECONCILED', 'CLOSED'].includes(s.status) ? [s.expectedAt.getTime()] : []))
  return days.length ? new Date(Math.min(...days)) : null
}

/** Every order with where it stands. */
export async function allOrders(now = new Date(), where: Prisma.PurchaseOrderWhereInput = {}) {
  const [rows, pieces] = await Promise.all([prisma.purchaseOrder.findMany({ where, select: LIGHT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }), piecesOf(Object.keys(where).length ? { purchaseOrder: where } : {})])
  return rows.map((po) => { const p = pieces.get(po.id) ?? NOTHING; return { po, pieces: p, facts: factsOfOrder(po, p, now), arrives: arrivalOf(po) } })
}
type Entry = Awaited<ReturnType<typeof allOrders>>[number]

/** One euro in each currency; null: no rate is stored. */
export async function ratesFor(currencies: Iterable<string>): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>()
  for (const code of new Set([...currencies].map((c) => c.toUpperCase()))) out.set(code, await storedFxRate(prisma as never, 'EUR', code))
  return out
}
export const inEuro = (cents: number, code: string, rates: ReadonlyMap<string, number | null>): number | null => { const rate = rates.get(code.toUpperCase()); return rate && rate > 0 ? Math.round(cents / rate) : null }

export function countViews(entries: readonly Entry[]): Record<OrderView, number> {
  return Object.fromEntries(VIEWS.map((view) => [view, entries.filter((e) => inView(view, e.facts, !!e.po.deletedAt)).length])) as Record<OrderView, number>
}

/** The boxes above the list. */
function numbers(entries: readonly Entry[], rates: ReadonlyMap<string, number | null>, now: Date) {
  const live = entries.filter((e) => !e.po.deletedAt)
  const byCurrency = (rows: readonly Entry[], centsOf = (e: Entry) => e.po.totalCents) => {
    const by = new Map<string, { currency: string; orders: number; cents: number }>()
    for (const e of rows) { const own = by.get(e.po.currencyCode) ?? { currency: e.po.currencyCode, orders: 0, cents: 0 }; by.set(e.po.currencyCode, { ...own, orders: own.orders + 1, cents: own.cents + centsOf(e) }) }
    return [...by.values()].map((c) => ({ ...c, euroCents: inEuro(c.cents, c.currency, rates) })).sort((a, b) => Number(b.currency === 'EUR') - Number(a.currency === 'EUR') || (b.euroCents ?? 0) - (a.euroCents ?? 0))
  }
  const open = live.filter((e) => e.facts.group === 'to-send' || (e.facts.group === 'with-supplier' && e.facts.state !== 'declined') || e.facts.group === 'on-the-way')
  const way = live.filter((e) => e.facts.group === 'on-the-way')
  const late = live.filter((e) => e.facts.due.lateDays > 0).sort((a, b) => b.facts.due.lateDays - a.facts.due.lateDays)
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit' }).format(now).split('-').map(Number)
  const monthStart = dayStart(new Date(Date.UTC(year, month - 1, 1, 12))); const lastMonth = dayStart(new Date(Date.UTC(year, month - 2, 1, 12)))
  const came = (from: Date, to?: Date) => live.filter((e) => e.facts.state === 'received' && e.facts.due.cameAt && e.facts.due.cameAt >= from && (!to || e.facts.due.cameAt < to))
  const invoices = live.filter((e) => e.facts.invoice)
  const days = way.flatMap((e) => { const at = e.arrives ?? e.facts.due.date; return at && dayStart(at) >= dayStart(now) ? [at.getTime()] : [] })
  return {
    open: byCurrency(open), /** Orders of that sum with a price nobody knows. */ openNotPriced: open.filter((e) => e.pieces.unpricedLines > 0).length,
    onTheWay: { orders: way.length, pieces: way.reduce((n, e) => n + Math.max(0, e.pieces.pieces - e.pieces.received - e.pieces.closedShort), 0), next: days.length ? new Date(Math.min(...days)) : null },
    late: { orders: late.length, longestDays: late[0]?.facts.due.lateDays ?? 0, longest: late[0] ? { id: late[0].po.id, number: late[0].po.poNumber } : null },
    receivedThisMonth: { orders: came(monthStart).length, byCurrency: byCurrency(came(monthStart)), lastMonth: came(lastMonth, monthStart).length },
    invoices: { missing: invoices.filter((e) => e.facts.invoice!.state === 'missing').length, differ: invoices.filter((e) => e.facts.invoice!.state === 'differs').length },
  }
}

export interface ListQuery {
  /** Where an order stands, by the words of `facts.state`: "waits_for_yes,not_sent". */
  state?: string
  /** `not_sure`: goods came in while the rate or the price was not known. */
  cost?: string
  view?: string; q?: string; supplier?: string; warehouse?: string; currency?: string; mail?: string; dueFrom?: string; dueTo?: string; minCents?: string; maxCents?: string
  sort?: string; page?: string; pageSize?: string
}
const list = (v: unknown) => String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const SORTS: Record<string, (rates: ReadonlyMap<string, number | null>) => (a: Entry, b: Entry) => number> = {
  due: () => (a, b) => b.facts.due.lateDays - a.facts.due.lateDays || (a.facts.due.date?.getTime() ?? Infinity) - (b.facts.due.date?.getTime() ?? Infinity),
  new: () => (a, b) => b.po.createdAt.getTime() - a.po.createdAt.getTime(),
  old: () => (a, b) => a.po.createdAt.getTime() - b.po.createdAt.getTime(),
  // By value in euro; a currency without a rate stands last, never in between with a made-up value.
  value: (rates) => (a, b) => (inEuro(b.po.totalCents, b.po.currencyCode, rates) ?? -1) - (inEuro(a.po.totalCents, a.po.currencyCode, rates) ?? -1),
  supplier: () => (a, b) => (a.po.supplier?.name ?? '').localeCompare(b.po.supplier?.name ?? ''),
  number: () => (a, b) => a.po.poNumber.localeCompare(b.po.poNumber),
}
export const MAIL_FILTERS: Record<string, (f: OrderFacts) => boolean> = {
  failed: (f) => ['failed', 'no_address', 'off', 'no_mail', 'change_not_told', 'change_failed'].includes(f.mail.word), not_opened: (f) => f.mail.word === 'not_opened', opened: (f) => f.mail.word === 'opened',
}

/** Orders with a line of this product: by SKU, the supplier's number, or the product's name. */
async function byProduct(q: string): Promise<Set<string>> {
  const named = await prisma.product.findMany({ where: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { parent: { is: { name: { contains: q, mode: 'insensitive' } } } }] }, select: { id: true }, take: 2000 })
  const lines = await prisma.purchaseOrderItem.findMany({
    where: { OR: [{ sku: { contains: q, mode: 'insensitive' } }, { supplierSku: { contains: q, mode: 'insensitive' } }, { factoryName: { contains: q, mode: 'insensitive' } }, ...(named.length ? [{ productId: { in: named.map((p) => p.id) } }] : [])] },
    select: { purchaseOrderId: true }, distinct: ['purchaseOrderId'],
  })
  return new Set(lines.map((l) => l.purchaseOrderId))
}

/** The orders a view and its filters show, in the order of the page. */
async function findOrders(query: ListQuery, options: { mayMoney: boolean }, now: Date) {
  const view = (VIEWS as readonly string[]).includes(query.view ?? '') ? (query.view as OrderView) : 'all'
  const entries = await allOrders(now)
  const rates = await ratesFor(entries.map((e) => e.po.currencyCode))
  const q = query.q?.trim().toLowerCase() ?? ''
  const hits = q ? await byProduct(q) : null
  const [suppliers, warehouses, currencies] = [list(query.supplier), list(query.warehouse), list(query.currency).map((c) => c.toUpperCase())]
  const [from, to] = [query.dueFrom ? new Date(query.dueFrom) : null, query.dueTo ? new Date(`${query.dueTo.slice(0, 10)}T23:59:59Z`) : null]
  // Without the money right neither a filter nor the order of the rows may tell a total.
  const [min, max] = options.mayMoney ? [Number(query.minCents) || null, Number(query.maxCents) || null] : [null, null]
  // In euro: 5,000 dollars and 5,000 euro are not the same. A total nobody can turn into euro fits no limit.
  const worth = (po: { totalCents: number; currencyCode: string }) => inEuro(po.totalCents, po.currencyCode, rates) ?? NaN
  const sort = SORTS[query.sort === 'value' && !options.mayMoney ? 'due' : query.sort ?? ''] ?? SORTS.due
  const mail = MAIL_FILTERS[query.mail ?? '']
  const notSure = await ordersWithUnsureCost()
  const states = list(query.state)
  const found = entries.filter(({ po, facts }) => inView(view, facts, !!po.deletedAt)
    && (!suppliers.length || suppliers.includes(po.supplierId ?? '')) && (!warehouses.length || warehouses.includes(po.warehouseId ?? '')) && (!currencies.length || currencies.includes(po.currencyCode)) && (!mail || mail(facts)) && (!states.length || states.includes(facts.state)) && (query.cost !== 'not_sure' || notSure.has(po.id))
    && (!from || (facts.due.date != null && facts.due.date >= from)) && (!to || (facts.due.date != null && facts.due.date <= to)) && (min == null || worth(po) >= min) && (max == null || worth(po) <= max)
    && (!q || po.poNumber.toLowerCase().includes(q) || !!po.supplier?.name.toLowerCase().includes(q) || !!po.supplier?.contactName?.toLowerCase().includes(q) || hits!.has(po.id)))
    .sort(sort(rates))
  return { view, entries, rates, found, notSure }
}
/** The same orders, all pages: for the export. */
export const listedIds = async (query: ListQuery, options: { mayMoney: boolean }) => (await findOrders(query, options, new Date())).found.map((e) => e.po.id)

export async function listOrders(query: ListQuery, options: { mayMoney: boolean; now?: Date }) {
  const now = options.now ?? new Date()
  const { view, entries, rates, found, notSure } = await findOrders(query, options, now)
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize)) || 50))
  const page = Math.min(Math.max(1, Math.floor(Number(query.page)) || 1), Math.max(1, Math.ceil(found.length / pageSize)))
  return {
    rows: await rowsOf(found.slice((page - 1) * pageSize, page * pageSize), rates, notSure),
    total: found.length, page, pageSize, view, counts: { ...countViews(entries), repeat: await prisma.poTemplate.count({ where: { deletedAt: null } }) }, numbers: { ...numbers(entries, rates, now), costNotSure: notSureNumbers(entries, notSure) },
    rates: [...rates].filter(([code]) => code !== 'EUR').map(([currency, perEuro]) => ({ currency, perEuro })), readAt: now,
  }
}

type NotSure = Awaited<ReturnType<typeof ordersWithUnsureCost>>
/** `earlier`: of these pieces, those that came in before Nexus could say so. Only a person's press sets their cost. An order in the trash does not count: the list behind the button does not show it, and nobody can set a cost there. */
const notSureNumbers = (entries: readonly Entry[], notSure: NotSure) => {
  const mine = entries.flatMap((e) => (e.po.deletedAt ? [] : notSure.get(e.po.id) ?? []))
  return { orders: mine.length, pieces: mine.reduce((n, x) => n + x.pieces, 0), earlier: mine.reduce((n, x) => n + x.earlier, 0) }
}

/** The rows of one page, with products and photos. */
export async function rowsOf(entries: readonly Entry[], rates: ReadonlyMap<string, number | null>, known?: NotSure) {
  const ids = entries.map((e) => e.po.id)
  const [items, deleted, names, notSure] = await Promise.all([
    prisma.purchaseOrderItem.findMany({ where: { purchaseOrderId: { in: ids } }, orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }], select: { purchaseOrderId: true, productId: true, sku: true } }),
    entries.some((e) => e.po.deletedAt) ? prisma.auditLog.findMany({ where: { entityType: 'PurchaseOrder', entityId: { in: ids }, action: 'soft-delete' }, orderBy: { createdAt: 'desc' }, select: { entityId: true, userId: true } }) : [],
    userNames(entries.map((e) => e.po.createdBy)), known ?? ordersWithUnsureCost(),
  ])
  const [families, binners] = await Promise.all([familyRows(items.flatMap((i) => (i.productId ? [i.productId] : []))), userNames(deleted.map((d) => d.userId))])
  const rowOf = new Map(families.flatMap((f) => f.sizes.map((s) => [s.productId, f] as const)))
  return entries.map(({ po, pieces, facts, arrives }) => {
    const mine = items.filter((i) => i.purchaseOrderId === po.id)
    const products = new Map(mine.map((i) => { const f = i.productId ? rowOf.get(i.productId) : undefined; return [f?.key ?? i.sku, { name: f?.name ?? i.sku, colour: f?.colour ?? null, photoUrl: f?.photoUrl ?? null }] as const }))
    const who = deleted.find((d) => d.entityId === po.id)?.userId
    return {
      id: po.id, number: po.poNumber, version: po.version, kind: po.poKind,
      supplier: po.supplier ? { id: po.supplier.id, name: po.supplier.name, country: countryWords(po.supplier.country), contact: po.supplier.contactName, email: addressOf(po) } : null,
      warehouse: po.warehouse ? { id: po.warehouse.id, name: po.warehouse.name, city: po.warehouse.city } : null,
      ...facts, arrives, products: [...products.values()].slice(0, 3), productCount: products.size, pieces: pieces.pieces, received: pieces.received, closedShort: pieces.closedShort,
      /** null: a price is not known, so nobody knows the total. */
      totalCents: pieces.unpricedLines ? null : po.totalCents, currency: po.currencyCode, euroCents: pieces.unpricedLines ? null : inEuro(po.totalCents, po.currencyCode, rates), unpricedLines: pieces.unpricedLines,
      /** Pieces that are here and count at an estimate: put the rate or the price in. */
      costNotSure: notSure.get(po.id)?.pieces ?? 0,
      made: { at: po.createdAt, source: po.source ?? (po.createdBy === 'auto-replenishment' ? 'ROBOT' : po.createdBy?.startsWith('automation:') ? 'RULE' : null), by: po.createdBy ? names.get(po.createdBy) ?? null : null },
      deleted: po.deletedAt ? { at: po.deletedAt, by: who ? binners.get(who) ?? null : null } : null,
    }
  })
}
export type OrderRow = Awaited<ReturnType<typeof rowsOf>>[number]
