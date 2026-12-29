/**
 * Orders › All orders: any order, found by its number, buyer, SKU, product, tracking or return number; its views with their
 * counts; its file. The list, the counts and the file read the question once (order-scope.ts `orderFilters` + `viewWhere`), so a
 * file holds exactly the rows of the screen, in their order. The state of a row is the one word of @nexus/shared/order-needs.
 *
 * No read per row: one set for the page (order-facts.ts), one for the money when it is asked for. READ ONLY.
 */
import { orderOnChannel } from '@nexus/shared/channel-links'
import { needsOf } from '@nexus/shared/order-needs'
import { ORDER_COLUMNS, ORDER_SORTS, ORDER_VIEW_LABELS, ORDER_VIEWS, type AllOrdersRow, type AllOrdersView, type OrderChoices, type OrderColumn, type OrderMoney, type OrderSort, type OrderView } from '@nexus/shared/orders'
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import type { Viewer } from '../../lib/auth/viewer.js'
import { csvDocument, leftOut, textCell } from '../../lib/csv.js'
import { AMAZON_SHIPS_WHERE } from '../fulfillment/amazon-fulfilled-order.js'
import { BLOCKED, hiddenWhere, notHiddenWhere, SHIP_BY_MARGIN_HOURS } from '../fulfillment/order-wait.js'
import { WAITING_FOR_STOCK } from '../fulfillment/part-shipment.service.js'
import { businessPlace, dayOf } from '../numbers/period.js'
import { countryName } from '../numbers/vat.js'
import { lineProducts } from '../supply/inbound-line-product.js'
import { channelWords, readFacts, type OrderFact } from './order-facts.js'
import { ordersMoney } from './order-money.js'
import { NO_INVOICE_WHERE, orderFilters, safeNum, csvParam } from './order-scope.js'
import { linesOfOrder, orderRow, ROW_LINES } from './needs-you.js'
import { shipToOf } from './ship-to.js'
import { notPaidIds } from './unpaid.js'

type Where = Prisma.OrderWhereInput
type Query = Record<string, unknown>
export const PAGE_SIZE = 50
export const PAGE_MAX = 200
export const EXPORT_MAX = 10_000
const EXPORT_STEP = 1_000

const LEFT_PARCEL = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED'] as const
const LIVE = { deletedAt: null, status: { not: 'CANCELLED' as const } }
/** Every parcel of it has left. The opposite of "still here". */
const GONE: Where = { shipments: { some: { ...LIVE, status: { in: [...LEFT_PARCEL] } }, none: { deletedAt: null, status: { notIn: [...LEFT_PARCEL, 'CANCELLED'] } } } }
const HERE: Where = { status: { in: ['PENDING', 'PROCESSING'] }, NOT: [AMAZON_SHIPS_WHERE, GONE] }
const HELD: Where = { shipments: { some: { deletedAt: null, status: 'ON_HOLD' } } }
const HELD_BY_A_PERSON: Where = { shipments: { some: { deletedAt: null, status: 'ON_HOLD', OR: [{ heldReason: null }, { heldReason: { not: WAITING_FOR_STOCK } }] } } }

/** A label is printed, and the parcel is still here: somebody decided that it goes, paid or not. */
const LABELLED: Where = { shipments: { some: { ...LIVE, status: 'LABEL_PRINTED' } } }

/** The orders of a view. The words of the state column say the same (order-needs.ts `orderStateOf`). `notPaid` = the ids of unpaid.ts. */
export function viewWhere(view: OrderView, now: Date, notPaid: string[]): Where {
  const margin = new Date(now.getTime() + SHIP_BY_MARGIN_HOURS * 3_600_000)
  const size: Where = { shipSnoozeKind: 'SIZE_CHECK', cancelOpen: null, changeOpen: null, shipSnoozedUntil: { gt: now }, OR: [{ shipByDate: null }, { shipByDate: { gt: margin } }] }
  // Its opposite written out: a NOT is "unknown" for an empty column, and the order would stand in no view.
  const notSize: Where = { OR: [{ shipSnoozeKind: null }, { shipSnoozeKind: { not: 'SIZE_CHECK' } }, { cancelOpen: { not: null } }, { changeOpen: { not: null } }, { shipSnoozedUntil: null }, { shipSnoozedUntil: { lte: now } }, { shipByDate: { lte: margin } }] }
  switch (view) {
    case 'all': case 'trash': return {}
    case 'to_ship': return { AND: [HERE, notHiddenWhere(now), { NOT: HELD_BY_A_PERSON }, { OR: [{ id: { notIn: notPaid } }, LABELLED] }] }
    // Also what Amazon ships: it waits for the same money.
    case 'not_paid': return { AND: [{ id: { in: notPaid } }, notHiddenWhere(now), { NOT: HELD_BY_A_PERSON }, { NOT: LABELLED }, { NOT: GONE }] }
    case 'size': return { AND: [HERE, size] }
    case 'hold': return { OR: [{ status: 'ON_HOLD' }, { AND: [HERE, notSize, { OR: [hiddenWhere(now), HELD_BY_A_PERSON, { shipSnoozeKind: BLOCKED }] }] }, { AND: [{ status: 'PARTIALLY_SHIPPED' }, HELD] }] }
    case 'shipped': return { OR: [{ status: { in: ['SHIPPED', 'PARTIALLY_SHIPPED', 'DELIVERED'] } }, { AND: [{ status: { in: ['PENDING', 'PROCESSING'] } }, GONE] }] }
    case 'returned': return { OR: [{ status: { in: ['RETURNED', 'REFUNDED'] } }, { returns: { some: {} } }] }
    case 'no_invoice': return NO_INVOICE_WHERE
    case 'cancelled': return { status: 'CANCELLED' }
  }
}

const COUNTRY_KEYS = ['countryCode', 'CountryCode', 'country_code', 'country', 'Country']
/** Ships to one of these countries: the address a person changed, else the one of the channel (ship-to.ts). */
export function shipsToWhere(codes: readonly string[]): Where {
  const spelled = [...new Set(codes.flatMap((code) => { const names = code.toUpperCase() === 'UK' ? ['UK', 'GB'] : [code.toUpperCase()]; return [...names, ...names.map((n) => n.toLowerCase())] }))]
  const at = (keys: string[], column: 'shippingAddress' | 'shippingAddressOverride'): Where[] => keys.flatMap((key) => spelled.map((value): Where => ({ [column]: { path: [key], equals: value } })))
  return { OR: [...at(['countryCode'], 'shippingAddressOverride'), { AND: [{ OR: [{ shippingAddressOverride: { equals: Prisma.DbNull } }, { shippingAddressOverride: { equals: {} } }] }, { OR: at(COUNTRY_KEYS, 'shippingAddress') }] }] }
}

function listFilters(q: Query, view: OrderView, timeZone: string, now: Date): Where[] {
  const all = orderFilters({ ...q, deleted: view === 'trash' ? 'true' : undefined }, timeZone, now)
  const countries = csvParam(q.country)
  if (countries?.length) all.push(shipsToWhere(countries))
  if (q.ships === 'US') all.push({ NOT: AMAZON_SHIPS_WHERE })
  if (q.ships === 'AMAZON') all.push(AMAZON_SHIPS_WHERE)
  const [from, to] = [safeNum(q.totalFrom || undefined), safeNum(q.totalTo || undefined)]
  if (from !== undefined || to !== undefined) all.push({ totalPrice: { ...(from !== undefined ? { gte: from } : {}), ...(to !== undefined ? { lte: to } : {}) } })
  return all
}
const SORTS: Record<OrderSort, Prisma.OrderOrderByWithRelationInput[]> = {
  newest: [{ purchaseDate: { sort: 'desc', nulls: 'last' } }], oldest: [{ purchaseDate: { sort: 'asc', nulls: 'last' } }], ship_by: [{ shipByDate: { sort: 'asc', nulls: 'last' } }],
  total_high: [{ totalPrice: 'desc' }], total_low: [{ totalPrice: 'asc' }], buyer: [{ customerName: 'asc' }],
}
const pick = <T extends string>(list: readonly T[], value: unknown, other: T): T => list.find((x) => x === value) ?? other

/** The one question of the list and of its file. */
export function listQuestion(q: Query, timeZone: string, now: Date, notPaid: string[]): { view: OrderView; where: Where; filtersFor: (view: OrderView) => Where; orderBy: Prisma.OrderOrderByWithRelationInput[] } {
  const view = pick(ORDER_VIEWS, q.view, 'all')
  const filtersFor = (v: OrderView): Where => ({ AND: [...listFilters(q, v, timeZone, now), viewWhere(v, now, notPaid)] })
  // The id last: rows with the same value keep their place, so no order stands on two pages.
  return { view, where: filtersFor(view), filtersFor, orderBy: [...SORTS[pick(ORDER_SORTS, q.sort, 'newest')], { id: 'desc' }] }
}

const MORE_SELECT = {
  id: true, channelConnection: { select: { displayName: true } },
  shipments: { where: LIVE, orderBy: { createdAt: 'asc' as const }, select: { trackingNumber: true, trackingUrl: true, trackingCarrier: true, carrierCode: true, warehouse: { select: { code: true } } } },
} as const

/** The rows of these orders, in this order. */
export async function rowsOf(ids: readonly string[], viewer: Viewer, options: { now: Date; money: boolean }): Promise<{ rows: AllOrdersRow[]; facts: OrderFact[]; notRead: string[]; timeZone: string }> {
  if (!ids.length) return { rows: [], facts: [], notRead: [], timeZone: 'Europe/Rome' }
  const [read, more, money] = await Promise.all([
    readFacts({ id: { in: [...ids] } }, { now: options.now, chats: viewer.can('messages.view') }), prisma.order.findMany({ where: { id: { in: [...ids] } }, select: MORE_SELECT }),
    options.money && viewer.seesMoney ? ordersMoney(ids, options.now) : null,
  ])
  const facts = ids.flatMap((id) => read.facts.get(id) ?? [])
  const photos = await lineProducts(facts.flatMap(({ order }) => order.items.slice(0, ROW_LINES).map((i) => i.productId)))
  const extra = new Map(more.map((m) => [m.id, m]))
  return {
    facts, notRead: read.notRead, timeZone: read.timeZone,
    rows: facts.map((fact) => ({
      ...orderRow(fact, needsOf(fact.facts, options.now, read.timeZone), photos, { now: options.now, timeZone: read.timeZone, viewer }),
      ...columnsOf(fact, extra.get(fact.order.id)), ...(money ? { money: money.get(fact.order.id) ?? null } : {}),
    })),
  }
}
type More = Prisma.OrderGetPayload<{ select: typeof MORE_SELECT }>
const SOLD_BY: Record<string, string | null> = { SENDCLOUD: 'Sendcloud', AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping', MANUAL: null }
/** Who carries the parcel, as people say it; before the carrier is known, who sold the label. null = a parcel by hand, and nobody said. */
export const carrierOf = (parcel: { trackingCarrier: string | null; carrierCode: unknown }): string | null => {
  const code = String(parcel.carrierCode)
  return parcel.trackingCarrier ?? (code in SOLD_BY ? SOLD_BY[code] : code)
}
function columnsOf({ order }: OrderFact, more: More | undefined): Omit<AllOrdersRow, keyof ReturnType<typeof orderRow>> {
  const parcel = more?.shipments.find((s) => s.trackingNumber)
  return {
    tracking: parcel ? { number: parcel.trackingNumber!, url: parcel.trackingUrl, carrier: carrierOf(parcel) } : null, invoice: order.fiscalInvoice?.invoiceNumber ?? null, account: more?.channelConnection?.displayName ?? null,
    warehouse: more?.shipments.find((s) => s.warehouse)?.warehouse?.code ?? null, shippedAt: order.shippedAt?.toISOString() ?? null, deliveredAt: order.deliveredAt?.toISOString() ?? null, link: orderOnChannel({ channel: order.channel, marketplace: order.marketplace, number: order.channelOrderId }),
  }
}

/** GET /api/orders/all — one page, with the count of every view under the same filters. */
export async function allOrders(viewer: Viewer, q: Query, now = new Date()): Promise<AllOrdersView> {
  const [{ timeZone }, notPaid] = await Promise.all([businessPlace(), notPaidIds()])
  const ask = listQuestion(q, timeZone, now, notPaid)
  const pageSize = Math.min(PAGE_MAX, Math.max(1, Math.floor(safeNum(q.pageSize, PAGE_SIZE) ?? PAGE_SIZE)))
  const page = Math.max(1, Math.floor(safeNum(q.page, 1) ?? 1))
  const [ids, ...counts] = await Promise.all([
    prisma.order.findMany({ where: ask.where, orderBy: ask.orderBy, skip: (page - 1) * pageSize, take: pageSize, select: { id: true } }),
    ...ORDER_VIEWS.map((view) => prisma.order.count({ where: ask.filtersFor(view) })),
  ])
  const { rows, notRead } = await rowsOf(ids.map((o) => o.id), viewer, { now, money: q.money === '1' })
  return { readAt: now.toISOString(), rows, total: counts[ORDER_VIEWS.indexOf(ask.view)], page, pageSize, views: ORDER_VIEWS.map((id, i) => ({ id, label: ORDER_VIEW_LABELS[id], count: counts[i] })), seesMoney: viewer.seesMoney, notRead }
}

/** GET /api/orders/all/choices — what the filters offer. */
export async function orderChoices(): Promise<OrderChoices> {
  const [channels, countries, tags] = await Promise.all([
    prisma.order.groupBy({ by: ['channel'], where: { deletedAt: null }, _count: true }),
    prisma.$queryRaw<Array<{ code: string; count: number }>>`
      SELECT code, count(*)::int AS count FROM (
        SELECT upper(COALESCE(NULLIF(o."shippingAddressOverride"->>'countryCode', ''), o."shippingAddress"->>'countryCode', o."shippingAddress"->>'CountryCode', o."shippingAddress"->>'country_code', o."shippingAddress"->>'country')) AS code
          FROM "Order" o WHERE o."deletedAt" IS NULL) c
       WHERE code ~ '^[A-Z]{2}$' GROUP BY 1 ORDER BY 2 DESC, 1`,
    prisma.tag.findMany({ where: { orders: { some: { order: { deletedAt: null } } } }, orderBy: { name: 'asc' }, select: { id: true, name: true, color: true, _count: { select: { orders: true } } } }),
  ])
  const byCode = new Map<string, number>()
  for (const { code, count } of countries) { const id = code === 'GB' ? 'UK' : code; byCode.set(id, (byCode.get(id) ?? 0) + count) }
  return {
    channels: channels.map((c) => ({ id: c.channel, label: channelWords(c.channel), count: c._count })).sort((a, b) => b.count - a.count), countries: [...byCode].map(([id, count]) => ({ id, label: countryName(id), count })),
    tags: tags.map((t) => ({ id: t.id, label: t.name, colour: t.color, count: t._count.orders })),
  }
}

const euro = (cents: number | null | undefined) => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2))
const moment = (at: string | Date | null | undefined, timeZone: string) => (at ? new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(at)) : '')
type Cell = (row: AllOrdersRow, timeZone: string, order: OrderFact['order']) => string | string[]
const NO_PHOTOS = new Map()
/** All its lines: the row of the page carries only the first three. */
const itemsWords = (order: OrderFact['order']) => linesOfOrder(order, NO_PHOTOS).map((l) => `${l.quantity} × ${l.name}${l.size ? ` ${l.size}` : ''} (${l.sku})`).join('; ')
// A file is for work outside Nexus (a courier, the accountant): the whole name and where the parcel goes, not "Marco F.".
const CELLS: Record<OrderColumn, Cell> = {
  number: (r) => r.number, channel: (r) => r.channelName, market: (r) => r.market ?? '', buyer: (_r, _zone, order) => shipToOf(order).name ?? order.customerName, country: (r) => r.country ?? '', items: (_r, _zone, order) => itemsWords(order),
  email: (_r, _zone, order) => order.customerEmail, city: (_r, _zone, order) => shipToOf(order).city ?? '', postcode: (_r, _zone, order) => shipToOf(order).postalCode ?? '',
  state: (r) => r.stateWords, boughtAt: (r, zone) => moment(r.boughtAt, zone), shipBy: (r, zone) => moment(r.shipBy?.at, zone), paidAt: (_r, zone, order) => moment(order.paidAt, zone), shippedAt: (_r, zone, order) => moment(order.shippedAt, zone), deliveredAt: (_r, zone, order) => moment(order.deliveredAt, zone), cancelledAt: (_r, zone, order) => moment(order.cancelledAt, zone),
  // Amazon holds the price of a new order back: nobody knows it yet, and 0.00 would be a price.
  total: (r) => [r.channel === 'AMAZON' && r.total.amount === 0 ? '' : r.total.amount.toFixed(2), r.total.currency],
  ships: (r) => (r.ships === 'US' ? 'We ship' : 'Amazon ships'), prime: (_r, _zone, order) => (order.isPrime ? 'yes' : ''), tags: (r) => r.tags.map((t) => t.name).join(', '),
  tracking: (r) => r.tracking?.number ?? '', invoice: (r) => r.invoice ?? '', account: (r) => r.account ?? '', warehouse: (r) => r.warehouse ?? '', fees: (r) => euro(r.money?.fees), vat: (r) => euro(r.money?.vat), profit: (r) => euro(r.money?.profit),
}
const isMoney = (id: OrderColumn) => ORDER_COLUMNS.some((c) => c.id === id && 'money' in c)
const isPerson = (id: OrderColumn) => ORDER_COLUMNS.some((c) => c.id === id && 'person' in c)

/**
 * GET /api/orders/all/export.csv — the rows of the screen, all pages of them, with the columns asked for (`columns`; `ids` = the
 * ticked ones). A column stands where it was asked: what this person may not have of a buyer stays as an empty column.
 */
export async function exportAllOrders(viewer: Viewer, q: Query, now = new Date()): Promise<{ filename: string; body: string; rows: number; cut: boolean }> {
  const [{ timeZone }, notPaid] = await Promise.all([businessPlace(), notPaidIds()])
  const ask = listQuestion(q, timeZone, now, notPaid)
  const ticked = csvParam(q.ids)
  const wanted = csvParam(q.columns)
  const columns = (wanted?.length ? wanted.flatMap((id) => ORDER_COLUMNS.find((c) => c.id === id) ?? []) : [...ORDER_COLUMNS]).filter((c) => viewer.seesMoney || !isMoney(c.id))
  const people = viewer.can('customers.export')
  const found = await prisma.order.findMany({ where: ticked?.length ? { AND: [ask.where, { id: { in: ticked } }] } : ask.where, orderBy: ask.orderBy, take: EXPORT_MAX + 1, select: { id: true } })
  const ids = found.slice(0, EXPORT_MAX).map((o) => o.id)
  const lines: string[][] = []
  for (let i = 0; i < ids.length; i += EXPORT_STEP) {
    const { rows, facts } = await rowsOf(ids.slice(i, i + EXPORT_STEP), viewer, { now, money: columns.some((c) => isMoney(c.id)) })
    lines.push(...rows.map((row, at) => columns.flatMap((c) => (isPerson(c.id) && !people ? '' : CELLS[c.id](row, timeZone, facts[at].order))).map(textCell)))
  }
  const headers = columns.flatMap((c) => (c.id === 'total' ? ['Total', 'Currency'] : isMoney(c.id) ? [`${c.label} (EUR)`] : isPerson(c.id) && !people ? [leftOut(c.label)] : [c.label]))
  return { filename: `orders-${dayOf(now, timeZone)}.csv`, body: csvDocument(headers, lines), rows: ids.length, cut: found.length > EXPORT_MAX }
}
