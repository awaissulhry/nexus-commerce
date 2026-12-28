/**
 * Orders › Buyers: the list with its views, one buyer, and the file. (Joining two into one: join-buyers.ts.)
 *
 *   one buyer    a `Customer` (one e-mail address) with everybody a person joined into it (`joinedIntoId`)
 *   certain      the same e-mail on two channels is one buyer by itself. Everything else (the same VAT number or tax code) is
 *                only shown as "maybe the same": a wrong join would show one person the orders of another
 *   Amazon       hides its buyers behind an address per order: counted, never listed
 *
 * Sums stand on the customer rows (customer-cache.service.ts, in euro); a joined group adds its rows up here. No read per row.
 */
import { BUYER_SORTS, BUYER_VIEW_LABELS, BUYER_VIEWS, RETURNS_A_LOT, type BuyerDetail, type BuyerRow, type BuyerSort, type BuyersView, type BuyerView, type DecisionView } from '@nexus/shared/buyers'
import type { Tone } from '@nexus/shared/messages'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import type { Viewer } from '../../lib/auth/viewer.js'
import { csvDocument, textCell } from '../../lib/csv.js'
import { likeEscaped } from '../../lib/like-pattern.js'
import { marketOf, shownName } from '../messages/thread-rules.js'
import { businessPlace, dayOf } from '../numbers/period.js'
import { shipsToWhere } from '../orders/all-orders.js'
import { orderRow, ROW_LINES } from '../orders/needs-you.js'
import { readFacts } from '../orders/order-facts.js'
import { csvParam, safeNum } from '../orders/order-scope.js'
import { shipToOf } from '../orders/ship-to.js'
import { channelLabel } from '../pim/matrix-cells.js'
import { sizeOfVariant } from '../reviews/review-fit.js'
import { lineProducts } from '../supply/inbound-line-product.js'
import { userNames } from '../supply/inbound-user-names.js'
import { LTV_EXCLUDE_STATUSES } from '../customer-cache.service.js'
import { blockedBy, buyerIds, rootBuyerId } from './buyer-decision.js'
import { taxMissing, TAX_SELECT } from './tax-data.js'
import { realReturnSql } from '../returns/rest-of-refund.js'

type Where = Prisma.CustomerWhereInput
type Query = Record<string, unknown>
const PAGE_SIZE = 50
const EXPORT_MAX = 10_000
const NOT_AMAZON: Prisma.OrderWhereInput = { channel: { not: 'AMAZON' }, deletedAt: null }
/** Buyers Nexus knows: the head of a joined group, or a single one, with an order outside Amazon. */
const LISTED: Where = { joinedIntoId: null, OR: [{ orders: { some: NOT_AMAZON } }, { joined: { some: { orders: { some: NOT_AMAZON } } } }] }

const COMPANY: Where = { OR: [{ fiscalKind: 'B2B' }, { AND: [{ partitaIva: { not: null } }, { partitaIva: { not: '' } }] }, { orders: { some: { fiscalKind: 'B2B', deletedAt: null } } }] }
const empty = (field: 'partitaIva' | 'codiceDestinatario' | 'pecEmail'): Where => ({ OR: [{ [field]: null }, { [field]: '' }] })
/** The same question as the reason "no tax code" of an order: a company in Italy, an order without an invoice (the parcel of a swap never gets one), and something missing. */
const TAX_ORDER: Prisma.OrderWhereInput = { AND: [{ deletedAt: null, fiscalInvoice: null, replacesReturnId: null, status: { notIn: ['CANCELLED', 'REFUNDED', 'RETURNED'] } }, shipsToWhere(['IT'])] }
const TAX: Where = { AND: [COMPANY, { OR: [empty('partitaIva'), { AND: [empty('codiceDestinatario'), empty('pecEmail')] }] }, { orders: { some: TAX_ORDER } }] }
/** "BOOTS" → "Boots". */
const kindWords = (type: string | null | undefined): string | null => { const words = type?.trim().replace(/_/g, ' ').toLowerCase(); return words ? words[0].toUpperCase() + words.slice(1) : null }

interface Marks { blocked: string[]; oldMarks: string[]; words: Map<string, { words: string }>; returnsALot: string[] }
/** Who is blocked by a person, who only carries an old mark, and who returns a lot. Three small reads for the whole page. */
async function readMarks(): Promise<Marks> {
  const [rejected, back] = await Promise.all([
    prisma.customer.findMany({ where: { joinedIntoId: null, manualReviewState: 'REJECTED' }, select: { id: true } }),
    prisma.$queryRaw<Array<{ id: string }>>`
      SELECT COALESCE(c."joinedIntoId", c.id) AS id FROM "Return" r JOIN "Order" o ON o.id = r."orderId" JOIN "Customer" c ON c.id = o."customerId"
       WHERE o.channel::text <> 'AMAZON' AND o."deletedAt" IS NULL AND o."replacesReturnId" IS NULL AND ${realReturnSql('r')} GROUP BY 1 HAVING count(*) >= ${RETURNS_A_LOT}`,
  ])
  const words = await blockedBy(rejected.map((c) => c.id))
  return { blocked: rejected.filter((c) => words.has(c.id)).map((c) => c.id), oldMarks: rejected.filter((c) => !words.has(c.id)).map((c) => c.id), words, returnsALot: back.map((b) => b.id) }
}
const viewWhere = (view: BuyerView, marks: Marks): Where => {
  switch (view) {
    case 'all': return {}
    // An old mark without a name has to be decided as well.
    case 'check': return { OR: [{ manualReviewState: 'PENDING' }, { AND: [{ manualReviewState: null }, { riskFlag: 'HIGH' }] }, { id: { in: marks.oldMarks } }] }
    case 'tax': return TAX
    case 'companies': return COMPANY
    case 'comes_back': return { OR: [{ totalOrders: { gte: 2 } }, { joined: { some: {} } }] }
    case 'returns_a_lot': return { id: { in: marks.returnsALot } }
    case 'blocked': return { id: { in: marks.blocked } }
  }
}
function filters(q: Query): Where[] {
  const all: Where[] = [LISTED]
  const orders = (where: Prisma.OrderWhereInput): Where => ({ OR: [{ orders: { some: where } }, { joined: { some: { orders: { some: where } } } }] })
  const channels = csvParam(q.channel)
  if (channels?.length) all.push(orders({ channel: { in: channels as never }, deletedAt: null }))
  const countries = csvParam(q.country)
  if (countries?.length) all.push(orders({ AND: [NOT_AMAZON, shipsToWhere(countries)] }))
  const tags = csvParam(q.tags)
  if (tags?.length) all.push({ tags: { hasSome: tags } })
  const text = typeof q.search === 'string' ? q.search.trim().slice(0, 100) : ''
  if (text) {
    const like = { contains: likeEscaped(text), mode: 'insensitive' as const }
    const own: Where[] = [{ name: like }, { email: like }, { partitaIva: like }, { codiceFiscale: like }]
    all.push({ OR: [...own, { joined: { some: { OR: own } } }, orders({ channelOrderId: { contains: likeEscaped(text.replace(/^#/, '')), mode: 'insensitive' } })] })
  }
  return all
}
const ORDER_BY: Record<Exclude<BuyerSort, 'work'>, Prisma.CustomerOrderByWithRelationInput[]> = {
  last: [{ lastOrderAt: { sort: 'desc', nulls: 'last' } }], orders: [{ totalOrders: 'desc' }], spent: [{ totalSpentCents: 'desc' }], name: [{ name: { sort: 'asc', nulls: 'last' } }],
}

/** The ids of one page. "Work first" = tax data and decisions before the rest, each newest order first. */
async function pageIds(where: Where, sort: BuyerSort, marks: Marks, skip: number, take: number): Promise<string[]> {
  const read = async (extra: Where, order: Prisma.CustomerOrderByWithRelationInput[], from: number, count: number): Promise<string[]> =>
    count > 0 ? (await prisma.customer.findMany({ where: { AND: [where, extra] }, orderBy: [...order, { id: 'asc' }], skip: from, take: count, select: { id: true } })).map((r) => r.id) : []
  if (sort !== 'work') return read({}, ORDER_BY[sort], skip, take)
  const jobs = await read({ OR: [viewWhere('tax', marks), viewWhere('check', marks)] }, ORDER_BY.last, 0, 5_000)
  const first = jobs.slice(skip, skip + take)
  return [...first, ...await read({ id: { notIn: jobs } }, ORDER_BY.last, Math.max(0, skip - jobs.length), take - first.length)]
}

const ROW_SELECT = { id: true, name: true, email: true, totalSpentCents: true, firstOrderAt: true, lastOrderAt: true, tags: true, riskFlag: true, manualReviewState: true, joinedIntoId: true, ...TAX_SELECT } as const
type Row = Prisma.CustomerGetPayload<{ select: typeof ROW_SELECT }>

function decisionOf(row: Row, marks: Marks): DecisionView | null {
  if (row.manualReviewState === 'REJECTED') { const block = marks.words.get(row.id); return block ? { id: 'BLOCKED', words: block.words, tone: 'danger' } : { id: 'OLD_MARK', words: 'Marked Rejected in the past. Nobody noted by whom', tone: 'warning' } }
  if (row.manualReviewState === 'PENDING' || (row.manualReviewState === null && row.riskFlag === 'HIGH')) return { id: 'CHECK', words: 'Check before you ship', tone: 'warning' }
  return row.manualReviewState === 'APPROVED' ? { id: 'SAFE', words: 'Safe', tone: 'success' } : null
}
/** Groups rows of many addresses by the buyer they belong to. */
function byHead<T>(rows: readonly T[], idOf: (row: T) => string | null, headOf: ReadonlyMap<string, string>): (head: string) => T[] {
  const out = new Map<string, T[]>()
  for (const row of rows) { const id = idOf(row); const head = id ? headOf.get(id) : undefined; if (head) out.set(head, [...(out.get(head) ?? []), row]) }
  return (head) => out.get(head) ?? []
}

/** The rows of these buyers (heads of their groups), in this order. */
async function rowsOf(ids: readonly string[], marks: Marks, viewer: Pick<Viewer, 'seesMoney'>): Promise<BuyerRow[]> {
  if (!ids.length) return []
  const people = await prisma.customer.findMany({ where: { OR: [{ id: { in: [...ids] } }, { joinedIntoId: { in: [...ids] } }] }, select: ROW_SELECT })
  const headOf = new Map(people.map((p) => [p.id, p.joinedIntoId ?? p.id]))
  const all = [...headOf.keys()]
  const place = await businessPlace()
  const [channels, last, returns, sizes, risks, taxable, company] = await Promise.all([
    // The parcel of a swap is no order of its own, and its return is not one of the buyer's orders that came back.
    prisma.order.groupBy({ by: ['customerId', 'channel', 'status'], where: { customerId: { in: all }, ...NOT_AMAZON, replacesReturnId: null }, _count: true }),
    prisma.order.findMany({ where: { customerId: { in: all }, ...NOT_AMAZON, replacesReturnId: null }, orderBy: [{ customerId: 'asc' }, { purchaseDate: { sort: 'desc', nulls: 'last' } }], distinct: ['customerId'], select: { id: true, channel: true, channelOrderId: true, marketplace: true, customerId: true, shippingAddress: true, shippingAddressOverride: true, purchaseDate: true } }),
    prisma.$queryRaw<Array<{ customerId: string; n: number }>>`SELECT o."customerId", count(*)::int AS n FROM "Return" r JOIN "Order" o ON o.id = r."orderId" WHERE o."customerId" = ANY(${all}::text[]) AND o.channel::text <> 'AMAZON' AND o."replacesReturnId" IS NULL AND ${realReturnSql('r')} GROUP BY 1`,
    prisma.orderItem.findMany({ where: { order: { customerId: { in: all }, ...NOT_AMAZON, status: { not: 'CANCELLED' } }, productId: { not: null } }, take: 5_000, orderBy: { createdAt: 'desc' }, select: { quantity: true, order: { select: { customerId: true } }, product: { select: { variantAttributes: true, categoryAttributes: true, productType: true, parent: { select: { productType: true } } } } } }),
    prisma.orderRiskScore.findMany({ where: { flag: 'HIGH', order: { customerId: { in: all } } }, orderBy: { computedAt: 'desc' }, take: 1_000, select: { reasons: true, order: { select: { customerId: true } } } }),
    place.country === 'IT' ? prisma.customer.findMany({ where: { AND: [{ id: { in: [...ids] } }, TAX] }, select: { id: true } }) : [], prisma.customer.findMany({ where: { AND: [{ id: { in: [...ids] } }, COMPANY] }, select: { id: true } }),
  ])
  const waits = taxable.length ? await prisma.order.findMany({ where: { AND: [{ customerId: { in: taxable.map((c) => c.id) } }, TAX_ORDER] }, orderBy: [{ purchaseDate: { sort: 'desc', nulls: 'last' } }], distinct: ['customerId'], select: { id: true, customerId: true, channelOrderId: true, totalPrice: true, currencyCode: true } }) : []
  const invoicesOf = byHead(waits, (x) => x.customerId, headOf)
  const [channelsOf, lastOf, returnsOf, sizesOf, risksOf, groupOf] = [byHead(channels, (x) => x.customerId, headOf), byHead(last, (x) => x.customerId, headOf), byHead(returns, (x) => x.customerId, headOf), byHead(sizes, (x) => x.order.customerId, headOf), byHead(risks, (x) => x.order.customerId, headOf), byHead(people, (x) => x.id, headOf)]
  return ids.flatMap((id): BuyerRow[] => {
    const group = groupOf(id)
    const head = group.find((p) => p.id === id)
    if (!head) return []
    const byChannel = new Map<string, number>()
    // The same orders as the sum, the sort and the row of an order (customer-cache.service.ts): a cancelled or paid-back one is none.
    for (const c of channelsOf(id)) byChannel.set(c.channel, (byChannel.get(c.channel) ?? 0) + ((LTV_EXCLUDE_STATUSES as readonly string[]).includes(c.status) ? 0 : c._count))
    const newest = lastOf(id).sort((a, b) => (b.purchaseDate?.getTime() ?? 0) - (a.purchaseDate?.getTime() ?? 0))[0]
    const [bySize, byKind] = [new Map<string, number>(), new Map<string, number>()]
    for (const item of sizesOf(id)) {
      const size = item.product && sizeOfVariant(item.product)
      if (!size) continue
      const words = [kindWords(item.product!.productType ?? item.product!.parent?.productType), size].filter(Boolean).join(' ')
      bySize.set(size, (bySize.get(size) ?? 0) + item.quantity); byKind.set(words, (byKind.get(words) ?? 0) + item.quantity)
    }
    const most = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1]).map(([words]) => words)
    const missing = taxable.some((t) => t.id === id) ? taxMissing(head, true) : []
    const waiting = missing.length ? invoicesOf(id)[0] : undefined
    const decision = decisionOf(head, marks)
    const [firsts, lasts] = [group.flatMap((p) => p.firstOrderAt?.getTime() ?? []), group.flatMap((p) => p.lastOrderAt?.getTime() ?? [])]
    return [{
      id, name: shownName(head.name) ?? (newest ? shownName(shipToOf(newest).name) : null), email: head.email, city: newest ? shipToOf(newest).city : null, country: newest ? shipToOf(newest).countryCode : null, market: newest ? marketOf(newest.marketplace) : null, newest: newest ? { id: newest.id, number: newest.channelOrderId, channel: newest.channel } : null, channels: [...byChannel].map(([channel, count]) => ({ id: channel, label: channelLabel(channel), count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
      orders: [...byChannel.values()].reduce((s, n) => s + n, 0), sentBackOf: channelsOf(id).reduce((s, c) => s + (c.status === 'CANCELLED' ? 0 : c._count), 0), ...(viewer.seesMoney ? { spentCents: group.reduce((s, p) => s + Number(p.totalSpentCents), 0) } : {}), returns: returnsOf(id).reduce((s, r) => s + r.n, 0),
      firstOrderAt: firsts.length ? new Date(Math.min(...firsts)).toISOString() : null, lastOrderAt: lasts.length ? new Date(Math.max(...lasts)).toISOString() : null, usualSize: most(bySize)[0] ?? null, sizes: most(byKind).slice(0, 2).join(' · ') || null, tags: [...new Set(group.flatMap((p) => p.tags))],
      company: company.some((c) => c.id === id), taxMissing: missing, taxOrder: waiting ? { id: waiting.id, number: waiting.channelOrderId, total: { amount: Number(waiting.totalPrice), currency: waiting.currencyCode ?? 'EUR' } } : null, decision, why: decision?.id === 'CHECK' ? risksOf(id)[0]?.reasons ?? [] : [], joined: group.length - 1,
      verb: missing.length ? { id: 'tax', label: 'Add tax data' } : decision?.id === 'CHECK' || decision?.id === 'OLD_MARK' ? { id: 'decide', label: 'Decide' } : { id: 'write', label: 'Write' },
    }]
  })
}

const pick = <T extends string>(list: readonly T[], value: unknown, other: T): T => list.find((x) => x === value) ?? other

/** The order of the list. What a person may not see is no order either: it would say who bought the most. */
const sortOf = (q: Query, viewer: Pick<Viewer, 'seesMoney'>): BuyerSort => { const sort = pick(BUYER_SORTS, q.sort, 'work'); return sort === 'spent' && !viewer.seesMoney ? 'work' : sort }

/** GET /api/buyers */
export async function buyersList(q: Query, viewer: Pick<Viewer, 'seesMoney'>, now = new Date()): Promise<BuyersView> {
  const marks = await readMarks()
  const all = filters(q)
  const view = pick(BUYER_VIEWS, q.view, 'all')
  const pageSize = Math.min(200, Math.max(1, Math.floor(safeNum(q.pageSize, PAGE_SIZE) ?? PAGE_SIZE)))
  const page = Math.max(1, Math.floor(safeNum(q.page, 1) ?? 1))
  const [ids, onAmazon, ...counts] = await Promise.all([
    pageIds({ AND: [...all, viewWhere(view, marks)] }, sortOf(q, viewer), marks, (page - 1) * pageSize, pageSize), prisma.customer.count({ where: { orders: { some: { channel: 'AMAZON' }, none: { channel: { not: 'AMAZON' } } } } }),
    ...BUYER_VIEWS.map((v) => prisma.customer.count({ where: { AND: [...all, viewWhere(v, marks)] } })),
  ])
  return { readAt: now.toISOString(), rows: await rowsOf(ids, marks, viewer), total: counts[BUYER_VIEWS.indexOf(view)], page, pageSize, views: BUYER_VIEWS.map((id, i) => ({ id, label: BUYER_VIEW_LABELS[id], count: counts[i] })), onAmazon }
}

/** GET /api/buyers/export.csv — the rows of the screen, all pages, in their order. */
export async function exportBuyers(q: Query, viewer: Pick<Viewer, 'seesMoney'>, now = new Date()): Promise<{ filename: string; body: string }> {
  const marks = await readMarks()
  const ticked = csvParam(q.ids)
  const where: Where = { AND: [...filters(q), viewWhere(pick(BUYER_VIEWS, q.view, 'all'), marks), ...(ticked?.length ? [{ id: { in: ticked } }] : [])] }
  const ids = await pageIds(where, sortOf(q, viewer), marks, 0, EXPORT_MAX)
  const rows: BuyerRow[] = []
  for (let i = 0; i < ids.length; i += 500) rows.push(...await rowsOf(ids.slice(i, i + 500), marks, viewer))
  const { timeZone } = await businessPlace()
  const day = (iso: string | null) => (iso ? dayOf(new Date(iso), timeZone) : '')
  return {
    filename: `buyers-${dayOf(now, timeZone)}.csv`,
    body: csvDocument(['Buyer', 'E-mail', 'City', 'Country', 'Channels', 'Orders', viewer.seesMoney ? 'Bought for (EUR)' : 'Bought for (EUR) (left out: it needs the right to see money)', 'Sent back', 'First order', 'Last order', 'Usual size', 'Tags', 'State', 'Company'],
      rows.map((r) => [textCell(r.name), textCell(r.email), textCell(r.city), r.country ?? '', r.channels.map((c) => c.label).join(', '), String(r.orders), r.spentCents === undefined ? '' : (r.spentCents / 100).toFixed(2), String(r.returns), day(r.firstOrderAt), day(r.lastOrderAt), r.usualSize ?? '', textCell(r.tags.join(', ')), r.decision?.words ?? '', r.company ? 'yes' : ''])),
  }
}

const chatWords = (t: { hasFailed: boolean; state: string }): { words: string; tone: Tone } => t.hasFailed ? { words: 'An answer did not go out', tone: 'danger' } : t.state === 'TO_ANSWER' ? { words: 'To answer', tone: 'warning' } : { words: t.state === 'WAITING' ? 'We wait for the buyer' : 'Done', tone: 'neutral' }

/** GET /api/buyers/:id — also of a buyer who was joined: the answer is the head of the group. null = nobody. */
export async function buyerDetail(id: string, viewer: Viewer, now = new Date()): Promise<BuyerDetail | null> {
  const head = await prisma.customer.findUnique({ where: { id: await rootBuyerId(id) }, select: { id: true, ...TAX_SELECT } })
  if (!head) return null
  const [ids, marks] = await Promise.all([buyerIds(head.id), readMarks()])
  const [[row], group, orders, notes, chats, others] = await Promise.all([
    rowsOf([head.id], marks, viewer), prisma.customer.findMany({ where: { joinedIntoId: head.id }, orderBy: { joinedAt: 'desc' }, select: { id: true, name: true, email: true, joinedAt: true, joinedBy: true } }),
    prisma.order.findMany({ where: { customerId: { in: ids }, ...NOT_AMAZON }, orderBy: [{ purchaseDate: { sort: 'desc', nulls: 'last' } }], take: 200, select: { id: true, purchaseDate: true, createdAt: true, customerName: true, shippingAddress: true, shippingAddressOverride: true } }),
    prisma.customerNote.findMany({ where: { customerId: { in: ids } }, orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], take: 100, select: { id: true, body: true, pinned: true, authorUserId: true, createdAt: true } }),
    viewer.can('messages.view') ? prisma.buyerThread.findMany({ where: { deletedAt: null, kind: 'BUYER', OR: [{ customerId: { in: ids } }, { order: { customerId: { in: ids }, ...NOT_AMAZON } }] }, orderBy: { lastAt: 'desc' }, take: 20, select: { id: true, channel: true, state: true, hasFailed: true, lastAt: true, language: true } }) : null,
    maybeSame(head, ids),
  ])
  if (!row) return null
  const shown = orders.slice(0, 50)
  const [facts, names] = await Promise.all([
    readFacts({ id: { in: shown.map((o) => o.id) } }, { now, chats: false }), userNames([...notes.map((n) => n.authorUserId), ...group.map((g) => g.joinedBy)]),
  ])
  const photos = await lineProducts([...facts.facts.values()].flatMap(({ order }) => order.items.slice(0, ROW_LINES).map((i) => i.productId)))
  const places = new Map<string, BuyerDetail['addresses'][number]>()
  for (const o of orders) {
    const to = shipToOf(o)
    if (!to.line1) continue
    const key = [to.line1, to.postalCode, to.countryCode].join('|').toLowerCase()
    const seen = places.get(key)
    if (seen) seen.orders++
    else places.set(key, { lines: [...new Set([to.name, to.company, to.line1, to.line2, [to.postalCode, to.city].filter(Boolean).join(' ')].filter((x): x is string => !!x))], country: to.countryCode, orders: 1, lastAt: (o.purchaseDate ?? o.createdAt).toISOString() })
  }
  return {
    ...row, readAt: now.toISOString(), phone: orders.map((o) => shipToOf(o).phone).find(Boolean) ?? null, language: chats?.find((t) => t.language && t.language !== 'und')?.language ?? null, tax: { fiscalKind: head.fiscalKind, partitaIva: head.partitaIva, codiceFiscale: head.codiceFiscale, codiceDestinatario: head.codiceDestinatario, pecEmail: head.pecEmail },
    orderList: shown.flatMap(({ id: orderId }) => {
      const fact = facts.facts.get(orderId)
      if (!fact) return []
      return [{ ...orderRow(fact, [], photos, { now, timeZone: facts.timeZone, viewer }), invoice: fact.order.fiscalInvoice?.invoiceNumber ?? null }]
    }),
    chats: chats && chats.map((t) => ({ id: t.id, channel: t.channel, ...chatWords(t), lastAt: t.lastAt.toISOString() })), addresses: [...places.values()],
    notes: notes.map((n) => ({ id: n.id, text: n.body, pinned: n.pinned, by: (n.authorUserId && names.get(n.authorUserId)) || null, at: n.createdAt.toISOString() })),
    joinedWith: group.map((g) => ({ id: g.id, name: shownName(g.name), email: g.email, at: g.joinedAt?.toISOString() ?? null, by: (g.joinedBy && names.get(g.joinedBy)) || null })), maybeSame: others,
  }
}

/** Buyers with the same VAT number or tax code. A person looks and decides; Nexus joins nobody. */
async function maybeSame(head: { id: string; partitaIva: string | null; codiceFiscale: string | null }, ids: readonly string[]): Promise<BuyerDetail['maybeSame']> {
  const [vat, code] = [head.partitaIva?.trim(), head.codiceFiscale?.trim()]
  if (!vat && !code) return []
  const rows = await prisma.customer.findMany({ where: { AND: [LISTED, { id: { notIn: [...ids] } }, { OR: [...(vat ? [{ partitaIva: vat }] : []), ...(code ? [{ codiceFiscale: code }] : [])] }] }, take: 10, select: { id: true, name: true, email: true, partitaIva: true } })
  return rows.map((r) => ({ id: r.id, name: shownName(r.name), email: r.email, why: vat && r.partitaIva?.trim() === vat ? 'The same VAT number' : 'The same tax code' }))
}
