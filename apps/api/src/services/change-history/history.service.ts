/**
 * Settings › Change history, and "Who changed what" beside a channel — one list from four logs that already exist:
 *   prices    `PriceChangeEvent`: every price of a listing, with the old and the new one and what caused it;
 *   stock     `StockMovement`: every step of the stock, with the number before and after;
 *   channels  `ConnectionEvent`: sign-ins, keys and accounts (what a person did, never each heartbeat);
 *   the rest  `AuditLog`: products, listings, orders, settings, ads.
 * READ ONLY. Whether a change can go back stands on each row (`undo.service.ts`).
 */
import { Prisma } from '@prisma/client'
import { placeName } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { channelName } from '../channel-desk/cause.js'
import { plainName } from '../channel-desk/activity.js'
import { namesOf, whoOf, type Who } from '../channel-desk/people.js'
import { CHANGE, readChanges } from '../pricing/prices/price-change.js'
import { money } from '../pricing/money-words.js'
import { familyLineProducts, productOf } from '../supply/inbound-line-product.js'
import { actionWords, changesOf, HISTORY_KINDS, kindOfThing, NOT_LISTED, thingsOf, type HistoryChange, type HistoryKind } from './history-words.js'
import { undoStates, type UndoState } from './undo-state.js'

export type Source = 'price' | 'stock' | 'conn' | 'audit'
export interface HistoryQuery {
  kind?: string
  /** `changes` = all; `settings` = only settings; `events` is another read. */
  q?: string
  /** A person's id. */
  person?: string
  since?: Date | null
  until?: Date | null
  /** Only what touches this channel (and, for connections, this account). */
  channel?: string
  accountId?: string
  product?: string
  page?: number
  pageSize?: number
}
export interface HistoryRow {
  /** `price:…`, `stock:…`, `conn:…`, `audit:…`. */
  id: string
  kind: HistoryKind
  at: string
  title: string
  detail: string
  photo: string | null
  productId: string | null
  /** The page of the thing, without the business. */
  href: string | null
  changes: HistoryChange[]
  /** Values that this person may not see. */
  hidden: number
  who: Who
  undo: UndoState
}
export interface HistoryPage { rows: HistoryRow[]; total: number; page: number; pageSize: number; counts: Record<HistoryKind | 'all', number> }
export interface HistoryViewer { userId: string | null; seesMoney: boolean; can: (right: string) => boolean }

const text = Prisma.sql
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
const CONN_TYPES = ['grant', 'reconsent', 'adopt', 'revoke', 'disconnect', 'status_change', 'secret_rotated', 'app_secret_expiry_set', 'accounts_linked', 'app_credentials_set']
/** Steps of the stock that change no number a person sees. RESERVATION_CONSUMED is none of them: the pieces of a held order leave with it. */
const QUIET_REASONS = ['RESERVATION_CREATED', 'RESERVATION_RELEASED', 'STOCKLEVEL_BACKFILL', 'PARENT_PRODUCT_CLEANUP']

/** Many prices that one press changed: one row beside the rows of the single prices, so one Undo takes all of them back. A job writes a change in parts; the first part stands for it. */
const MANY_PRICES = text`(a."entityType" = 'PriceChange' AND a.action = 'set-prices'
  AND NOT EXISTS (SELECT 1 FROM "AuditLog" b WHERE b."entityType" = 'PriceChange' AND b."entityId" = a."entityId" AND b.action = 'set-prices' AND (b."createdAt", b.id) < (a."createdAt", a.id))
  AND (SELECT SUM(jsonb_array_length(b.before->'lines')) FROM "AuditLog" b WHERE b."entityType" = 'PriceChange' AND b."entityId" = a."entityId" AND b.action = 'set-prices') > 1)`

/** The shared price or the cost of a product stands under Prices, not under Texts with the other fields of a product. */
const PRICE_OR_COST = text`a."entityType" = 'Product' AND (a.after->>'field' = 'costPrice' OR a.after->'basePrice' IS NOT NULL OR a.after->'costPrice' IS NOT NULL OR a.after->'costCents' IS NOT NULL)`

function union(q: HistoryQuery): Prisma.Sql {
  const words = q.q?.trim() ? like(q.q.trim()) : null
  const and = (parts: Array<Prisma.Sql | null>) => Prisma.join([text`true`, ...parts.filter((p): p is Prisma.Sql => p !== null)], ' AND ')
  // The number or the name that stands in the title of the line (`papersOf`): a parcel and a return also by the number of their order.
  const named = words ? text`a."entityId" IN (SELECT x.id FROM "PurchaseOrder" x WHERE x."poNumber" ILIKE ${words}
    UNION ALL SELECT x.id FROM "InboundShipment" x WHERE x.reference ILIKE ${words} OR x."asnNumber" ILIKE ${words}
    UNION ALL SELECT x.id FROM "Supplier" x WHERE x.name ILIKE ${words}
    UNION ALL SELECT x.id FROM "PriceSale" x WHERE x.name ILIKE ${words}
    UNION ALL SELECT x.id FROM "Return" x LEFT JOIN "Order" o ON o.id = x."orderId" WHERE x."rmaNumber" ILIKE ${words} OR o."channelOrderId" ILIKE ${words}
    UNION ALL SELECT x.id FROM "Shipment" x JOIN "Order" o ON o.id = x."orderId" WHERE o."channelOrderId" ILIKE ${words} OR x."trackingNumber" ILIKE ${words})` : null
  const time = (column: Prisma.Sql) => [q.since ? text`${column} >= ${q.since}` : null, q.until ? text`${column} <= ${q.until}` : null]
  const found = words ? text`IN (SELECT p.id FROM "Product" p WHERE p.sku ILIKE ${words} OR p.name ILIKE ${words})` : null
  const caseOf = Prisma.join(HISTORY_KINDS.filter((k) => thingsOf(k).length).map((k) => text`WHEN a."entityType" = ANY(${[...thingsOf(k)]}::text[]) THEN ${k}`), ' ')
  const price = text`SELECT 'price' AS source, e.id, e."changedAt" AS at, 'prices' AS kind FROM "PriceChangeEvent" e WHERE ${and([
    ...time(text`e."changedAt"`), q.person ? text`e.actor = ${q.person}` : null, q.channel ? text`e.channel = ${q.channel}` : null, q.product ? text`e."productId" = ${q.product}` : null,
    words ? text`(e.sku ILIKE ${words} OR e."productId" ${found!})` : null])}`
  const stock = text`SELECT 'stock' AS source, m.id, m."createdAt" AS at, 'stock' AS kind FROM "StockMovement" m WHERE ${and([
    ...time(text`m."createdAt"`), text`m.reason::text <> ALL(${QUIET_REASONS}::text[]) AND NOT (m.reason::text = 'RESERVATION_CONSUMED' AND m.change = 0)`, q.person ? text`m.actor = ${q.person}` : null, q.product ? text`m."productId" = ${q.product}` : null,
    // A step of the stock belongs to every channel that sells the product.
    q.channel ? text`EXISTS (SELECT 1 FROM "ChannelListing" l WHERE l."productId" = m."productId" AND l.channel = ${q.channel} AND l."listingStatus" = 'ACTIVE')` : null,
    words ? text`(m."productId" ${found!} OR m."orderId" IN (SELECT o.id FROM "Order" o WHERE o."channelOrderId" ILIKE ${words}))` : null])}`
  const conn = text`SELECT 'conn' AS source, c.id, c."createdAt" AS at, 'channels' AS kind FROM "ConnectionEvent" c WHERE ${and([
    ...time(text`c."createdAt"`), text`c.type = ANY(${CONN_TYPES}::text[])`, q.person ? text`c."actorUserId" = ${q.person}` : null, q.accountId ? text`c."connectionId" = ${q.accountId}` : q.channel ? text`c."channelKey" LIKE ${`${q.channel}%`}` : null,
    q.product ? text`false` : null, words ? text`(c."channelKey" ILIKE ${words} OR c.type ILIKE ${words})` : null])}`
  const audit = text`SELECT 'audit' AS source, a.id, a."createdAt" AS at, CASE WHEN ${PRICE_OR_COST} THEN 'prices' ${caseOf} WHEN a."entityType" = UPPER(a."entityType") OR a."entityType" = 'campaign' THEN 'ads' ELSE 'other' END AS kind
    FROM "AuditLog" a WHERE ${and([
      ...time(text`a."createdAt"`), text`(a."entityType" <> ALL(${NOT_LISTED}::text[]) OR ${MANY_PRICES})`, text`COALESCE(a.after->>'field', '') NOT IN ('basePrice', 'price')`, q.person ? text`a."userId" = ${q.person}` : null,
      q.product ? text`(a."entityId" = ${q.product} OR a."entityId" IN (SELECT l.id FROM "ChannelListing" l WHERE l."productId" = ${q.product}))` : null,
      q.channel ? text`(a.metadata->>'channel' = ${q.channel} OR a."entityId" IN (SELECT l.id FROM "ChannelListing" l WHERE l.channel = ${q.channel}) OR a."entityId" IN (SELECT o.id FROM "Order" o WHERE o.channel::text = ${q.channel}))` : null,
      words ? text`(a."entityId" ILIKE ${words} OR a."entityType" ILIKE ${words} OR a."entityId" ${found!} OR a."entityId" IN (SELECT l.id FROM "ChannelListing" l WHERE l."productId" ${found!}) OR a."entityId" IN (SELECT o.id FROM "Order" o WHERE o."channelOrderId" ILIKE ${words}) OR ${named!} OR a.after::text ILIKE ${words})` : null])}`
  return Prisma.join([price, stock, conn, audit], ' UNION ALL ')
}

interface Raw { source: Source; id: string; at: Date; kind: HistoryKind }

export async function listHistory(q: HistoryQuery, viewer: HistoryViewer): Promise<HistoryPage> {
  const pageSize = Math.min(Math.max(Math.trunc(Number(q.pageSize) || 50), 1), 200), page = Math.max(1, Math.trunc(Number(q.page) || 1))
  const all = union(q)
  const kind = (HISTORY_KINDS as readonly string[]).includes(q.kind ?? '') ? q.kind as HistoryKind : null
  const [counted, found] = await Promise.all([
    prisma.$queryRaw<Array<{ kind: HistoryKind; n: number }>>(text`SELECT u.kind, COUNT(*)::int AS n FROM (${all}) u GROUP BY u.kind`),
    prisma.$queryRaw<Raw[]>(text`SELECT u.source, u.id, u.at, u.kind FROM (${all}) u WHERE ${kind ? text`u.kind = ${kind}` : text`true`} ORDER BY u.at DESC, u.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`),
  ])
  const counts = Object.fromEntries([...HISTORY_KINDS, 'all'].map((k) => [k, 0])) as HistoryPage['counts']
  for (const c of counted) { counts[c.kind] += c.n; counts.all += c.n }
  return { rows: await rowsOf(found, viewer), total: kind ? counts[kind] : counts.all, page, pageSize, counts }
}

const REASON: Record<string, string> = {
  ORDER_PLACED: 'Stock', RESERVATION_CONSUMED: 'Stock', ORDER_CANCELLED: 'Stock', ORDER_REFUNDED: 'Stock', RETURN_RECEIVED: 'Came back', RETURN_RESTOCKED: 'Came back', INBOUND_RECEIVED: 'Arrived', SUPPLIER_DELIVERY: 'Arrived', MANUFACTURING_OUTPUT: 'Made',
  INVENTORY_COUNT: 'Counted', WRITE_OFF: 'Written off', TRANSFER_OUT: 'Moved away', TRANSFER_IN: 'Moved here', FBA_TRANSFER_OUT: 'Sent to Amazon', FBA_TRANSFER_IN: 'Back from Amazon',
}
const CONN: Record<string, string> = { grant: 'Connected', reconsent: 'Signed in again', adopt: 'Taken over', revoke: 'Sign-in ended', disconnect: 'Disconnected', status_change: 'State', secret_rotated: 'New app key', app_secret_expiry_set: 'End date of the app key', accounts_linked: 'Accounts chosen', app_credentials_set: 'App key set' }
const SETTINGS: Record<string, [string, string, string]> = {
  account: ['Company', 'Settings', '/settings/company'], company: ['Company', 'Settings', '/settings/company'], profile: ['My account', 'Settings', '/settings/my-account'], 'profile.password': ['Password', 'My account', '/settings/my-account'],
  notifications: ['My alerts', 'My account', '/settings/my-account'], 'api-keys': ['API keys', 'Developer', '/settings/api-keys'], terminology: ['Word list', 'Catalog set-up', '/settings/terminology'],
  'meta-conversions-api': ['Send sales to Meta', 'Channels', '/channels'], 'meta-customer-lists': ['Customer lists to Meta', 'Channels', '/channels'],
  'paper-rule': ['What new invoices and takings count', 'Insights, Tax', '/insights/tax'],
  'buyer-privacy': ['Request of a buyer', 'Data and privacy', '/settings/privacy'],
  mail: ['Mail', 'Settings', '/settings/mail'],
}
const PRICE_BY: Record<string, string> = { PROMO_START: 'Sale', PROMO_END: 'End of a sale', FX: 'Exchange rate', MASTER_INHERIT: 'Shared price', CHANNEL_FILE_IMPORT: 'A file of the channel' }

async function rowsOf(raw: readonly Raw[], viewer: HistoryViewer): Promise<HistoryRow[]> {
  const ids = (source: Source) => raw.filter((r) => r.source === source).map((r) => r.id)
  const [prices, moves, conns, audits] = await Promise.all([
    ids('price').length ? prisma.priceChangeEvent.findMany({ where: { id: { in: ids('price') } } }) : [],
    ids('stock').length ? prisma.stockMovement.findMany({ where: { id: { in: ids('stock') } }, include: { location: { select: { code: true, name: true, type: true } } } }) : [],
    ids('conn').length ? prisma.connectionEvent.findMany({ where: { id: { in: ids('conn') } }, include: { connection: { select: { accountLabel: true, displayName: true } } } }) : [],
    ids('audit').length ? prisma.auditLog.findMany({ where: { id: { in: ids('audit') } } }) : [],
  ])
  const thing = (type: string) => audits.filter((a) => a.entityType === type).map((a) => a.entityId)
  const [listings, orders, rules, claude, papers, many] = await Promise.all([
    prisma.channelListing.findMany({ where: { id: { in: thing('ChannelListing') } }, select: { id: true, productId: true, channel: true, marketplace: true } }),
    prisma.order.findMany({ where: { id: { in: [...thing('Order'), ...moves.map((m) => m.orderId).filter((id): id is string => !!id)] } }, select: { id: true, channel: true, marketplace: true, channelOrderId: true } }),
    prisma.repricingRule.findMany({ where: { id: { in: prices.map((p) => p.ruleId).filter((id): id is string => !!id) } }, select: { id: true, name: true } }),
    claudeTimes(raw), papersOf(thing), readChanges(thing(CHANGE)),
  ])
  const byId = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((r) => [r.id, r]))
  const listing = byId(listings), order = byId(orders), rule = byId(rules)
  const productOfAudit = (a: (typeof audits)[number]) => (a.entityType === 'Product' ? a.entityId : listing.get(a.entityId)?.productId ?? null)
  const productIds = [...prices.map((p) => p.productId), ...moves.map((m) => m.productId), ...audits.map(productOfAudit)]
  const [faces, skus, names, undo] = await Promise.all([
    familyLineProducts(productIds), prisma.product.findMany({ where: { id: { in: productIds.filter((id): id is string => !!id) } }, select: { id: true, sku: true, deletedAt: true } }).then(byId),
    namesOf([...prices.map((p) => p.actor), ...moves.map((m) => m.actor), ...conns.map((c) => c.actorUserId), ...audits.map((a) => a.userId)]),
    undoStates({ prices, moves, audits }, viewer),
  ])
  const price = byId(prices), move = byId(moves), conn = byId(conns), audit = byId(audits)
  const who = (actor: string | null, at: Date, over: { rule?: string | null; order?: string | null; source?: string | null } = {}) => whoOf({ actor, source: over.source ?? (actor && claude.some((c) => c.by === actor && Math.abs(c.at - at.getTime()) < 10_000) ? 'claude' : null), ...over }, names, viewer.userId)
  const productBits = (productId: string | null, extra: string | null) => {
    const face = productOf(faces, productId), row = productId ? skus.get(productId) : undefined
    return { title: face.title ?? row?.sku ?? 'A product that is gone', detail: [row?.sku, face.variant, extra].filter(Boolean).join(' · '), photo: face.thumbnailUrl, productId, href: row && !row.deletedAt ? `/products/${row.id}/edit/studio` : null }
  }

  return raw.flatMap((r): HistoryRow[] => {
    const base = { id: `${r.source}:${r.id}`, kind: r.kind, at: r.at.toISOString(), hidden: 0, undo: undo.get(`${r.source}:${r.id}`) ?? { can: false, words: null } }
    if (r.source === 'price') {
      const p = price.get(r.id)
      if (!p) return []
      const by = p.ruleId ? rule.get(p.ruleId)?.name : null
      const w = by || (p.actor && names.has(p.actor)) ? who(p.actor, r.at, { rule: by }) : PRICE_BY[p.source] ? { kind: 'nexus' as const, name: PRICE_BY[p.source] } : who(p.actor, r.at)
      return [{ ...base, ...productBits(p.productId, placeName(p.channel, p.marketplace)), changes: [{ label: 'Price', from: p.oldPrice?.toFixed(2) ?? null, to: p.newPrice?.toFixed(2) ?? null, currency: p.currency }], who: w }]
    }
    if (r.source === 'stock') {
      const m = move.get(r.id)
      if (!m) return []
      const from = m.quantityBefore ?? m.balanceAfter - m.change
      const o = m.orderId ? order.get(m.orderId)?.channelOrderId ?? null : null
      // No piece moved (cases counted, cost layers put right): the note says what was done, "10 → 10" says nothing.
      const change = m.change === 0 && m.notes ? { label: m.notes, from: null, to: null, currency: null } : { label: REASON[m.reason] ?? 'Stock', from: String(from), to: String(m.balanceAfter), currency: null }
      return [{ ...base, ...productBits(m.productId, m.location?.name ?? m.location?.code ?? null), changes: [change], who: who(m.actor, r.at, { order: o }) }]
    }
    if (r.source === 'conn') {
      const c = conn.get(r.id)
      if (!c) return []
      const detail = (c.detail ?? {}) as { from?: unknown; to?: unknown }
      const name = channelName(c.channelKey.replace(/_SP$/, ''))
      return [{ ...base, title: name, detail: c.connection?.accountLabel?.trim() || c.connection?.displayName?.trim() || 'Connection', photo: null, productId: null, href: c.connectionId ? `/channels?account=${c.connectionId}&part=connection` : '/channels', changes: [{ label: CONN[c.type] ?? plainName(c.type), from: typeof detail.from === 'string' ? plainName(detail.from) : null, to: typeof detail.to === 'string' ? plainName(detail.to) : null, currency: null }], who: who(c.actorUserId, r.at) }]
    }
    const a = audit.get(r.id)
    if (!a) return []
    const meta = (a.metadata ?? {}) as { channel?: string | null; marketplace?: string | null; source?: string | null }
    const { changes, hidden } = changesOf(a, viewer.seesMoney)
    const lines = changes.length ? changes : [{ label: actionWords(a.action, a.entityType), from: null, to: null, currency: null }]
    const w = who(a.userId, r.at, meta.source === 'claude' ? { source: 'claude' } : {})
    const productId = productOfAudit(a)
    if (productId) { const l = listing.get(a.entityId); return [{ ...base, hidden, ...productBits(productId, meta.channel ? placeName(meta.channel, meta.marketplace) : l ? placeName(l.channel, l.marketplace) : null), changes: lines, who: w }] }
    const prices = a.entityType === CHANGE ? many.get(a.entityId) : undefined
    if (prices) {
      const one = <T>(values: readonly T[]) => (new Set(values).size === 1 ? values[0] : null)
      const where = [...new Set(prices.lines.map((l) => l.where))], next = one(prices.lines.map((l) => l.nextCents)), before = one(prices.lines.map((l) => l.priceCents)), currency = one(prices.lines.map((l) => l.currency))
      const amount = (cents: number | null) => (cents === null || currency === null ? null : (cents / 100).toFixed(2))
      const old = prices.lines.map((l) => l.priceCents).filter((c): c is number => c !== null)
      const from = amount(before) ?? (old.length && currency ? `${money(Math.min(...old), currency)}–${money(Math.max(...old), currency)}` : null)
      return [{ ...base, title: `${prices.lines.length} prices at once`, detail: where.length <= 2 ? where.join(', ') : `${where.length} markets`, photo: null, productId: null, href: null,
        changes: [amount(next) === null ? { label: prices.lines.every((l) => l.nextCents === null) ? 'Back to the master price' : 'Prices', from: null, to: null, currency: null } : { label: 'Price', from, to: amount(next), currency }], who: w }]
    }
    if (a.entityType === 'Order') { const o = order.get(a.entityId); return [{ ...base, hidden, title: `Order ${o?.channelOrderId ?? a.entityId}`, detail: o ? placeName(String(o.channel), o.marketplace) : '', photo: null, productId: null, href: o ? `/orders?order=${o.id}` : null, changes: lines, who: w }] }
    // An order that did not come in has no order yet: its number stands in the note.
    if (a.entityType === 'OrderNotTaken') { const n = (a.metadata as { channelOrderId?: unknown } | null)?.channelOrderId; return [{ ...base, hidden, title: typeof n === 'string' && n ? `Order ${n}` : 'An order', detail: 'It did not come in', photo: null, productId: null, href: '/orders', changes: lines, who: w }] }
    const paper = papers.get(a.entityId)
    if (paper) return [{ ...base, hidden, title: paper.title, detail: plainName(a.entityType), photo: null, productId: null, href: paper.href, changes: lines, who: w }]
    const setting = a.entityType === 'Settings' ? SETTINGS[a.entityId] : undefined
    if (a.entityType === 'WizardTemplate') { const n = (a.action === 'delete' ? a.before : a.after) as { name?: unknown } | null; return [{ ...base, hidden, title: typeof n?.name === 'string' ? n.name : 'A preset', detail: 'Listing preset', photo: null, productId: null, href: '/channels/listing-presets', changes: a.action === 'delete' ? [{ label: 'Preset taken back', from: null, to: null, currency: null }] : lines, who: w }] }
    const name = ((a.after ?? a.before) as { name?: unknown; label?: unknown; poNumber?: unknown } | null)
    return [{ ...base, hidden, title: setting?.[0] ?? (typeof name?.name === 'string' ? name.name : typeof name?.poNumber === 'string' ? name.poNumber : plainName(a.entityType)), detail: setting?.[1] ?? (kindOfThing(a.entityType) === 'ads' ? 'Advertising' : plainName(a.entityType)), photo: null, productId: null, href: setting?.[2] ?? null, changes: lines, who: w }]
  })
}

/** Purchase orders, deliveries, parcels, returns, suppliers and sales by the number or the name that a person knows; one that is gone keeps the word of its kind. */
async function papersOf(thing: (type: string) => string[]): Promise<Map<string, { title: string; href: string | null }>> {
  const of = <T>(type: string, read: (ids: string[]) => Promise<T[]>): Promise<T[]> => { const ids = thing(type); return ids.length ? read(ids) : Promise.resolve([]) }
  const [pos, inbound, parcels, returns, suppliers, sales, problems] = await Promise.all([
    of('PurchaseOrder', (ids) => prisma.purchaseOrder.findMany({ where: { id: { in: ids } }, select: { id: true, poNumber: true, deletedAt: true } })),
    of('InboundShipment', (ids) => prisma.inboundShipment.findMany({ where: { id: { in: ids } }, select: { id: true, reference: true, asnNumber: true, deletedAt: true } })),
    of('Shipment', (ids) => prisma.shipment.findMany({ where: { id: { in: ids } }, select: { id: true, trackingNumber: true, order: { select: { id: true, channelOrderId: true } } } })),
    of('Return', (ids) => prisma.return.findMany({ where: { id: { in: ids } }, select: { id: true, rmaNumber: true, order: { select: { id: true, channelOrderId: true } } } })),
    of('Supplier', (ids) => prisma.supplier.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
    of('PriceSale', (ids) => prisma.priceSale.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
    of('InboundDiscrepancy', (ids) => prisma.inboundDiscrepancy.findMany({ where: { id: { in: ids } }, select: { id: true, inboundShipment: { select: { id: true, reference: true, asnNumber: true, deletedAt: true } } } })),
  ])
  const order = (o: { id: string } | null) => (o ? `/orders?order=${o.id}` : null)
  return new Map([
    ...pos.map((p) => [p.id, { title: p.poNumber, href: p.deletedAt ? null : `/fulfillment/replenishment/purchase-orders?po=${p.id}` }] as const),
    ...inbound.map((i) => [i.id, { title: `Delivery ${i.reference ?? i.asnNumber ?? i.id.slice(-6)}`, href: i.deletedAt ? null : `/fulfillment/inbound?shipment=${i.id}` }] as const),
    ...parcels.map((x) => [x.id, { title: x.order ? `Parcel of order ${x.order.channelOrderId}` : `Parcel ${x.trackingNumber ?? x.id.slice(-6)}`, href: order(x.order) }] as const),
    ...returns.map((x) => [x.id, { title: `Return ${x.rmaNumber ?? (x.order ? `of order ${x.order.channelOrderId}` : x.id.slice(-6))}`, href: order(x.order) }] as const),
    ...suppliers.map((x) => [x.id, { title: x.name, href: '/fulfillment/replenishment/suppliers' }] as const),
    ...sales.map((x) => [x.id, { title: x.name, href: `/pricing/sales?sale=${x.id}` }] as const),
    ...problems.map(({ id, inboundShipment: i }) => [id, { title: `Problem of delivery ${i.reference ?? i.asnNumber ?? i.id.slice(-6)}`, href: i.deletedAt ? null : `/fulfillment/inbound?shipment=${i.id}&tab=problems` }] as const),
  ])
}

/** When Claude changed something for somebody, around these rows: the log of the change itself names only the person. */
async function claudeTimes(raw: readonly Raw[]): Promise<Array<{ by: string; at: number }>> {
  if (raw.length === 0) return []
  const times = raw.map((r) => r.at.getTime())
  const rows = await prisma.agentChange.findMany({ where: { executedAt: { gte: new Date(Math.min(...times) - 10_000), lte: new Date(Math.max(...times) + 10_000) }, executedByUserId: { not: null } }, select: { executedByUserId: true, executedAt: true }, take: 5000 })
  return rows.map((r) => ({ by: r.executedByUserId!, at: r.executedAt.getTime() }))
}

/** The people who stand in the history, for the filter "Person". */
export async function historyPeople(): Promise<Array<{ id: string; name: string }>> {
  const [audit, price, stock] = await Promise.all([
    prisma.auditLog.groupBy({ by: ['userId'], where: { userId: { not: null } } }), prisma.priceChangeEvent.groupBy({ by: ['actor'], where: { actor: { not: null } } }), prisma.stockMovement.groupBy({ by: ['actor'], where: { actor: { not: null } } }),
  ])
  const ids = [...new Set([...audit.map((r) => r.userId!), ...price.map((r) => r.actor!), ...stock.map((r) => r.actor!)])]
  const names = await namesOf(ids)
  return ids.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! })).sort((a, b) => a.name.localeCompare(b.name))
}
