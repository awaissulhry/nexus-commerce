/**
 * FBA v3 FB-3 — the "Supply story" of one SKU (boards X02, X03): every event that moved its supply, from every page,
 * newest first, plus what is ahead (ETAs, plans under way, the forecast stockout). Read only: no DB change.
 *
 * Sources (each read on its own; one that fails is named in `warnings` and the rest is still answered):
 *   buying    PoEventLog of the POs that hold this product (draft made, sent, received …)
 *   stock     StockMovement of this product (sales and reservations left out: the story is about supply, not orders;
 *             inbound receipts come from `inbound`)
 *   inbound   InboundShipment made, InboundReceipt, InboundQcAction, InboundDiscrepancy
 *   fba       Send-to-FBA plans (made, confirmed, cancelled) and the FBA automation's per-SKU decisions
 *   stockouts StockoutEvent opened / closed
 *   alerts    Notification about this product (one per title and minute: each user's copy is the same alert)
 * Ads changes live in the advertising context (private models): not in this story yet.
 * Ahead: open inbound ETAs and open PO dates (supplier-confirmed or PO date, it says which, via resolveAtp), units in
 * FBA plans under way, and the forecast stockout from ReplenishmentForecast — `forecast: 'off'` when it has no rows.
 * Money: only in `amountCents`, which the response filter strips without financials.costs.view.
 */
import type { StockMovementReason } from '@prisma/client'
import { supplyHref, type SupplyEtaSource, type SupplyPage } from '@nexus/shared/supply-status'
import prisma from '../../db.js'
import { resolveAtp } from '../atp.service.js'
import { openPlanUnits } from '../fba-inbound/read.service.js'
import { SupplyStatusError, type SupplyWarning } from './supply-status.service.js'

export type SupplyStoryPage = SupplyPage | 'alerts'

export interface SupplyStoryEvent {
  /** `<source>:<row id>[:<step>]`, unique in the story. */
  id: string
  at: string
  kind: string
  /** The page that did it (the chip filter). */
  page: SupplyStoryPage
  /** A person's id, 'system', a rule or Amazon; null when not recorded. */
  who: string | null
  sentence: string
  numbers: Record<string, number>
  /** Money of this event in EUR cents (only with financials.costs.view; the response filter strips it otherwise). */
  amountCents?: number
  href: string | null
}

export interface SupplyStoryAhead {
  at: string | null
  kind: 'inbound.eta' | 'po.eta' | 'fba.plans' | 'forecast.stockout'
  page: SupplyPage | 'forecast'
  sentence: string
  numbers: Record<string, number>
  etaSource: SupplyEtaSource | null
  href: string | null
}

export interface SupplyStory {
  productId: string
  sku: string
  rangeDays: number
  events: SupplyStoryEvent[]
  /** Pass as `cursor` for the next 50 older events; null at the end of the range. */
  nextCursor: string | null
  /** Events in the range (every page of them). */
  total: number
  countsByPage: Record<SupplyStoryPage, number>
  ahead: SupplyStoryAhead[]
  /** 'off' when no forecast rows exist for the SKU (the forecast cron is off): ahead shows dates only. */
  forecast: 'on' | 'off'
  warnings: SupplyWarning[]
  generatedAt: string
}

export const STORY_RANGES = [30, 90, 365] as const
export const STORY_PAGE_SIZE = 50
/** The most rows one source gives the story. */
export const STORY_SOURCE_CAP = 1000

export interface StoryProduct { id: string; sku: string }
export interface StorySource {
  name: string
  read: (p: StoryProduct, from: Date, to: Date) => Promise<SupplyStoryEvent[]>
}

const at = (d: Date) => d.toISOString()
const day = (d: Date) => d.toISOString().slice(0, 10)
const words = (s: string) => s.toLowerCase().replace(/_/g, ' ')
const pid = (p: StoryProduct) => ({ productId: p.id, sku: p.sku })
const signed = (n: number) => (n > 0 ? `+${n}` : String(n))

/* ── the sources ──────────────────────────────────────────────────────────────────────────────── */

const PO_WORDS: Record<string, string> = { 'po.created': 'made', 'po.updated': 'lines changed', 'po.deleted': 'deleted', 'po.restored': 'restored', 'po.received': 'received at inbound', 'po.reminded': 'waits for a yes: a reminder went out' }

async function buyingEvents(p: StoryProduct, from: Date, to: Date): Promise<SupplyStoryEvent[]> {
  const items = await prisma.purchaseOrderItem.findMany({ where: { productId: p.id }, select: { purchaseOrderId: true, quantityOrdered: true, unitCostCents: true } })
  if (items.length === 0) return []
  const lines = new Map<string, { units: number; cents: number }>()
  for (const i of items) {
    const l = lines.get(i.purchaseOrderId) ?? { units: 0, cents: 0 }
    l.units += i.quantityOrdered
    l.cents += i.quantityOrdered * i.unitCostCents
    lines.set(i.purchaseOrderId, l)
  }
  const [logs, pos] = await Promise.all([
    prisma.poEventLog.findMany({ where: { poId: { in: [...lines.keys()] }, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: 'desc' }, take: STORY_SOURCE_CAP }),
    prisma.purchaseOrder.findMany({ where: { id: { in: [...lines.keys()] } }, select: { id: true, poNumber: true, createdBy: true } }),
  ])
  const poById = new Map(pos.map((po) => [po.id, po]))
  return logs.map((row) => {
    const po = row.poId ? poById.get(row.poId) : undefined
    const number = row.poNumber ?? po?.poNumber ?? 'PO'
    const line = row.poId ? lines.get(row.poId) : undefined
    const payload = (row.payload ?? {}) as Record<string, unknown>
    const sentence = row.type === 'po.transitioned'
      ? `${number}: ${words(String(payload.fromStatus ?? '?'))} → ${words(String(payload.toStatus ?? '?'))}`
      : row.type === 'po.created' ? `Draft ${number} made${line ? ` · ${line.units} units` : ''}` : `${number} ${PO_WORDS[row.type] ?? row.type}`
    const shipmentId = typeof payload.shipmentId === 'string' ? payload.shipmentId : null
    return {
      id: `buying:${row.id}`, at: at(row.createdAt), kind: row.type, page: 'replenishment' as const,
      who: row.type === 'po.created' ? (po?.createdBy ?? null) : null, sentence,
      numbers: line ? { units: line.units } : {},
      ...(row.type === 'po.created' && line ? { amountCents: line.cents } : {}),
      href: shipmentId ? supplyHref('inbound', { productId: p.id, sku: p.sku, shipmentId }) : row.poId ? `/fulfillment/purchase-orders/${encodeURIComponent(row.poId)}` : null,
    }
  })
}

/** Order and reservation moves are sales, not supply; inbound receipts are told by the inbound source. */
const NOT_SUPPLY: StockMovementReason[] = [
  'ORDER_PLACED', 'ORDER_CANCELLED', 'RESERVATION_CREATED', 'RESERVATION_RELEASED', 'RESERVATION_CONSUMED', 'INBOUND_RECEIVED',
]

async function stockEvents(p: StoryProduct, from: Date, to: Date): Promise<SupplyStoryEvent[]> {
  const rows = await prisma.stockMovement.findMany({
    where: { productId: p.id, createdAt: { gte: from, lte: to }, reason: { notIn: NOT_SUPPLY } },
    select: { id: true, createdAt: true, change: true, balanceAfter: true, reason: true, actor: true, location: { select: { code: true } } },
    orderBy: { createdAt: 'desc' }, take: STORY_SOURCE_CAP,
  })
  return rows.map((m) => ({
    id: `stock:${m.id}`, at: at(m.createdAt), kind: `stock.${m.reason.toLowerCase()}`, page: 'stock' as const, who: m.actor ?? null,
    sentence: `${words(m.reason).replace(/^./, (c) => c.toUpperCase())} ${signed(m.change)}${m.location?.code ? ` at ${m.location.code}` : ''} · now ${m.balanceAfter}`,
    numbers: { change: m.change, balanceAfter: m.balanceAfter }, href: supplyHref('stock', pid(p)),
  }))
}

async function inboundEvents(p: StoryProduct, from: Date, to: Date): Promise<SupplyStoryEvent[]> {
  const items = await prisma.inboundShipmentItem.findMany({
    where: { OR: [{ productId: p.id }, { productId: null, sku: p.sku }], inboundShipment: { deletedAt: null } },
    select: { id: true, quantityExpected: true, inboundShipment: { select: { id: true, reference: true, type: true, createdAt: true, createdById: true } } },
    take: STORY_SOURCE_CAP,
  })
  if (items.length === 0) return []
  const itemIds = items.map((i) => i.id)
  const itemById = new Map(items.map((i) => [i.id, i]))
  const ref = (i: (typeof items)[number]) => i.inboundShipment.reference ?? `Inbound ${i.inboundShipment.id.slice(-6)}`
  const href = (i: (typeof items)[number]) => supplyHref('inbound', { productId: p.id, sku: p.sku, shipmentId: i.inboundShipment.id })
  const [receipts, qc, gaps] = await Promise.all([
    prisma.inboundReceipt.findMany({ where: { inboundShipmentItemId: { in: itemIds }, receivedAt: { gte: from, lte: to } }, orderBy: { receivedAt: 'desc' }, take: STORY_SOURCE_CAP }),
    prisma.inboundQcAction.findMany({ where: { inboundShipmentItemId: { in: itemIds }, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: 'desc' }, take: STORY_SOURCE_CAP }),
    // A claim about several lines stands on none of them: its pieces say which ones.
    prisma.inboundDiscrepancy.findMany({ where: { OR: [{ inboundShipmentItemId: { in: itemIds } }, { inboundShipmentItemId: null, claimLines: { some: { inboundShipmentItemId: { in: itemIds } } } }], reportedAt: { gte: from, lte: to } }, orderBy: { reportedAt: 'desc' }, take: STORY_SOURCE_CAP, include: { claimLines: { where: { inboundShipmentItemId: { in: itemIds } }, select: { inboundShipmentItemId: true, quantity: true } } } }),
  ])
  const out: SupplyStoryEvent[] = []
  for (const i of items) {
    const made = i.inboundShipment.createdAt
    if (made < from || made > to) continue
    out.push({ id: `inbound:${i.id}:made`, at: at(made), kind: 'inbound.created', page: 'inbound', who: i.inboundShipment.createdById ?? null,
      sentence: `${ref(i)} expected: ${i.quantityExpected} units`, numbers: { units: i.quantityExpected }, href: href(i) })
  }
  for (const r of receipts) {
    const i = itemById.get(r.inboundShipmentItemId)!
    out.push({ id: `inbound:receipt:${r.id}`, at: at(r.receivedAt), kind: 'inbound.received', page: 'inbound', who: r.receivedBy ?? null,
      sentence: `${ref(i)} received: ${r.quantity}${r.qcStatus ? ` · QC ${words(r.qcStatus)}` : ''}`, numbers: { units: r.quantity }, href: href(i) })
  }
  for (const a of qc) {
    const i = itemById.get(a.inboundShipmentItemId)!
    out.push({ id: `inbound:qc:${a.id}`, at: at(a.createdAt), kind: `inbound.qc.${a.action.toLowerCase()}`, page: 'inbound', who: a.actor ?? null,
      sentence: `${ref(i)} QC: ${words(a.action)} ${a.quantity} from ${words(a.fromBucket)}${a.reason ? ` (${a.reason})` : ''}`, numbers: { units: a.quantity }, href: href(i) })
  }
  for (const g of gaps) {
    const claim = g.inboundShipmentItemId ? null : g.claimLines[0]
    const i = itemById.get(g.inboundShipmentItemId ?? claim!.inboundShipmentItemId)!
    out.push({ id: `inbound:gap:${g.id}`, at: at(g.reportedAt), kind: 'inbound.discrepancy', page: 'inbound', who: g.reportedBy ?? null,
      sentence: `${ref(i)} problem: ${words(g.reasonCode)}${claim ? ` · ${claim.quantity} ${claim.quantity === 1 ? 'unit' : 'units'} claimed` : g.quantityImpact ? ` · ${Math.abs(g.quantityImpact)} ${g.quantityImpact > 0 ? 'short' : 'over'}` : ''}`,
      numbers: claim ? { units: claim.quantity } : g.quantityImpact ? { units: g.quantityImpact } : {}, href: href(i) })
  }
  return out
}

async function fbaEvents(p: StoryProduct, from: Date, to: Date): Promise<SupplyStoryEvent[]> {
  const fbaHref = supplyHref('outbound', pid(p))
  const [lines, snaps] = await Promise.all([
    prisma.fbaInboundPlanLine.findMany({
      where: { productId: p.id, plan: { OR: [{ createdAt: { gte: from, lte: to } }, { confirmedAt: { gte: from, lte: to } }, { cancelledAt: { gte: from, lte: to } }] } },
      select: { id: true, quantity: true, plan: { select: { id: true, name: true, createdAt: true, createdBy: true, confirmedAt: true, confirmedBy: true, cancelledAt: true } } },
      take: STORY_SOURCE_CAP,
    }),
    prisma.fbaAutomationSkuSnapshot.findMany({
      where: { productId: p.id, createdAt: { gte: from, lte: to } },
      select: { id: true, createdAt: true, decision: true, reason: true, need: true, ours: true, market: true, band: true, cover: true },
      orderBy: { createdAt: 'desc' }, take: STORY_SOURCE_CAP,
    }),
  ])
  const out: SupplyStoryEvent[] = []
  const inRange = (d: Date | null): d is Date => !!d && d >= from && d <= to
  for (const l of lines) {
    const name = l.plan.name ?? `plan ${l.plan.id.slice(-6)}`
    if (inRange(l.plan.createdAt)) out.push({ id: `fba:${l.id}:made`, at: at(l.plan.createdAt), kind: 'fba.plan.created', page: 'outbound', who: l.plan.createdBy ?? null, sentence: `FBA ${name} made: ${l.quantity} units`, numbers: { units: l.quantity }, href: fbaHref })
    if (inRange(l.plan.confirmedAt)) out.push({ id: `fba:${l.id}:confirmed`, at: at(l.plan.confirmedAt), kind: 'fba.plan.confirmed', page: 'outbound', who: l.plan.confirmedBy ?? null, sentence: `FBA ${name} booked: ${l.quantity} units`, numbers: { units: l.quantity }, href: fbaHref })
    if (inRange(l.plan.cancelledAt)) out.push({ id: `fba:${l.id}:cancelled`, at: at(l.plan.cancelledAt), kind: 'fba.plan.cancelled', page: 'outbound', who: null, sentence: `FBA ${name} cancelled`, numbers: { units: l.quantity }, href: fbaHref })
  }
  for (const s of snaps) {
    out.push({
      id: `fba:run:${s.id}`, at: at(s.createdAt), kind: 'fba.automation', page: 'outbound', who: 'rule',
      sentence: `FBA run ${s.market}: ${words(s.decision)}${s.ours != null ? ` · ${s.ours} of ${s.need}` : ` · need ${s.need}`}${s.reason ? ` · ${s.reason}` : ''}`,
      numbers: { need: s.need, ...(s.ours != null ? { ours: s.ours } : {}), ...(s.cover != null ? { coverDays: s.cover } : {}) }, href: fbaHref,
    })
  }
  return out
}

async function stockoutEvents(p: StoryProduct, from: Date, to: Date): Promise<SupplyStoryEvent[]> {
  const rows = await prisma.stockoutEvent.findMany({
    where: { productId: p.id, OR: [{ startedAt: { gte: from, lte: to } }, { endedAt: { gte: from, lte: to } }] },
    select: { id: true, startedAt: true, endedAt: true, detectedBy: true, closedBy: true, durationDays: true, estimatedLostUnits: true, location: { select: { code: true } } },
    orderBy: { startedAt: 'desc' }, take: STORY_SOURCE_CAP,
  })
  const out: SupplyStoryEvent[] = []
  for (const r of rows) {
    const where = r.location?.code ? ` at ${r.location.code}` : ''
    if (r.startedAt >= from && r.startedAt <= to) out.push({ id: `stockouts:${r.id}:open`, at: at(r.startedAt), kind: 'stockout.opened', page: 'stock', who: r.detectedBy, sentence: `Out of stock${where}`, numbers: {}, href: supplyHref('stock', pid(p)) })
    if (r.endedAt && r.endedAt >= from && r.endedAt <= to) {
      const d = r.durationDays != null ? Number(r.durationDays) : null
      out.push({ id: `stockouts:${r.id}:closed`, at: at(r.endedAt), kind: 'stockout.closed', page: 'stock', who: r.closedBy ?? null,
        sentence: `Back in stock${where}${d != null ? ` after ${Number(d.toFixed(1))} d` : ''}${r.estimatedLostUnits ? ` · about ${r.estimatedLostUnits} units lost` : ''}`,
        numbers: { ...(d != null ? { days: d } : {}), ...(r.estimatedLostUnits ? { lostUnits: r.estimatedLostUnits } : {}) }, href: supplyHref('stock', pid(p)) })
    }
  }
  return out
}

async function alertEvents(p: StoryProduct, from: Date, to: Date): Promise<SupplyStoryEvent[]> {
  const rows = await prisma.notification.findMany({
    where: { entityId: p.id, createdAt: { gte: from, lte: to } },
    select: { id: true, type: true, title: true, href: true, createdAt: true },
    orderBy: { createdAt: 'desc' }, take: STORY_SOURCE_CAP,
  })
  const seen = new Set<string>()
  const out: SupplyStoryEvent[] = []
  for (const n of rows) {
    const key = `${n.type}|${n.title}|${n.createdAt.toISOString().slice(0, 16)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ id: `alerts:${n.id}`, at: at(n.createdAt), kind: `alert.${n.type}`, page: 'alerts', who: 'system', sentence: n.title, numbers: {}, href: n.href ?? null })
  }
  return out
}

export const STORY_SOURCES: readonly StorySource[] = [
  { name: 'buying', read: buyingEvents },
  { name: 'stock', read: stockEvents },
  { name: 'inbound', read: inboundEvents },
  { name: 'fba', read: fbaEvents },
  { name: 'stockouts', read: stockoutEvents },
  { name: 'alerts', read: alertEvents },
]

/* ── ahead ────────────────────────────────────────────────────────────────────────────────────── */

async function readAhead(p: StoryProduct & { totalStock: number }, now: Date): Promise<{ ahead: SupplyStoryAhead[]; forecast: 'on' | 'off' }> {
  const atp = (await resolveAtp({ products: [p] })).get(p.id)
  const ahead: SupplyStoryAhead[] = []
  if (atp) {
    for (const s of atp.openShipments.filter((x) => x.countsAsSupply && x.remainingUnits > 0)) {
      ahead.push({ at: s.expectedAt ? at(new Date(s.expectedAt)) : null, kind: 'inbound.eta', page: 'inbound', etaSource: s.expectedAt ? 'INBOUND_DATE' : null,
        sentence: `${s.reference ?? 'Inbound'} lands: ${s.remainingUnits} units`, numbers: { units: s.remainingUnits }, href: supplyHref('inbound', { ...p, productId: p.id, shipmentId: s.shipmentId }) })
    }
    const onOrder = atp.openPurchaseOrders.filter((x) => x.countsAsSupply && x.remainingUnits > 0)
    const confirmed = new Set(onOrder.length
      ? (await prisma.purchaseOrder.findMany({ where: { id: { in: onOrder.map((x) => x.purchaseOrderId) }, supplierConfirmedDeliveryDate: { not: null } }, select: { id: true } })).map((x) => x.id)
      : [])
    for (const po of onOrder) {
      const source: SupplyEtaSource | null = po.expectedAt ? (confirmed.has(po.purchaseOrderId) ? 'SUPPLIER_CONFIRMED' : 'PO_DATE') : null
      ahead.push({ at: po.expectedAt ? at(new Date(po.expectedAt)) : null, kind: 'po.eta', page: 'replenishment', etaSource: source,
        sentence: `${po.poNumber} lands: ${po.remainingUnits} units${source === 'SUPPLIER_CONFIRMED' ? ' (supplier date)' : source === 'PO_DATE' ? ' (PO date)' : ' (no date yet)'}`,
        numbers: { units: po.remainingUnits }, href: `/fulfillment/purchase-orders/${encodeURIComponent(po.purchaseOrderId)}` })
    }
  }
  const inPlans = (await openPlanUnits(prisma, [p.id])).get(p.id) ?? 0
  if (inPlans > 0) ahead.push({ at: null, kind: 'fba.plans', page: 'outbound', etaSource: null, sentence: `${inPlans} units in FBA plans on their way to Amazon`, numbers: { units: inPlans }, href: supplyHref('outbound', { productId: p.id, sku: p.sku }) })

  // Forecast stockout: the first day the forecast demand from today uses up what is sellable now (own + Amazon).
  const today = new Date(now)
  today.setUTCHours(0, 0, 0, 0)
  const rows = await prisma.replenishmentForecast.findMany({ where: { sku: p.sku, horizonDay: { gte: today } }, select: { horizonDay: true, forecastUnits: true }, orderBy: { horizonDay: 'asc' } })
  if (rows.length === 0) return { ahead: sortAhead(ahead), forecast: 'off' }
  const perDay = new Map<string, number>()
  for (const r of rows) perDay.set(day(r.horizonDay), (perDay.get(day(r.horizonDay)) ?? 0) + Number(r.forecastUnits))
  const sellable = Math.max(0, atp?.totalAvailable ?? 0)
  let used = 0
  for (const [d, units] of [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    used += units
    if (used >= sellable && units > 0) {
      ahead.push({ at: `${d}T00:00:00.000Z`, kind: 'forecast.stockout', page: 'forecast', etaSource: null,
        sentence: sellable === 0 ? 'Out of stock now (forecast demand continues)' : `Out of stock from about ${d} (forecast): ${sellable} sellable now`,
        numbers: { sellable, forecastUnits: Number(used.toFixed(2)) }, href: null })
      break
    }
  }
  return { ahead: sortAhead(ahead), forecast: 'on' }
}

const sortAhead = (a: SupplyStoryAhead[]) => a.sort((x, y) => (x.at ?? '9999').localeCompare(y.at ?? '9999'))

/* ── the story ────────────────────────────────────────────────────────────────────────────────── */

const encodeCursor = (e: Pick<SupplyStoryEvent, 'at' | 'id'>) => Buffer.from(`${e.at}|${e.id}`, 'utf8').toString('base64url')
function decodeCursor(cursor: string): { at: string; id: string } {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8')
  const bar = raw.indexOf('|')
  if (bar < 0 || Number.isNaN(Date.parse(raw.slice(0, bar)))) throw new SupplyStatusError('BAD_QUERY', 'cursor is not one this server gave', 400)
  return { at: raw.slice(0, bar), id: raw.slice(bar + 1) }
}
/**
 * The people behind `who`, by name: pages store a user id, "user:<id>" or a login e-mail. A person with no display name
 * keeps the stored value (the page then says "A person", never the id or the login). Pure words (rule, system) stay.
 */
async function withNames(events: SupplyStoryEvent[]): Promise<SupplyStoryEvent[]> {
  const keyOf = (who: string | null) => who?.trim().replace(/^user:/, '') || null
  const keys = [...new Set(events.map((e) => keyOf(e.who)).filter((k): k is string => k !== null))]
  if (keys.length === 0) return events
  const people = await prisma.userProfile.findMany({ where: { OR: [{ id: { in: keys } }, { email: { in: keys } }] }, select: { id: true, displayName: true, email: true } })
  const names = new Map(people.flatMap((p) => (p.displayName?.trim() ? [[p.id, p.displayName.trim()], [p.email, p.displayName.trim()]] as const : [])))
  return events.map((e) => ({ ...e, who: names.get(keyOf(e.who) ?? '') ?? e.who }))
}
/** Newest first; the id breaks a tie so paging is stable. */
const newestFirst = (a: SupplyStoryEvent, b: SupplyStoryEvent) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)

export async function getSupplyStory(
  productId: string,
  opts: { range?: string | number | null; cursor?: string | null; now?: Date } = {},
  sources: readonly StorySource[] = STORY_SOURCES,
): Promise<SupplyStory> {
  const rangeDays = opts.range == null || opts.range === '' ? 90 : Number(opts.range)
  if (!(STORY_RANGES as readonly number[]).includes(rangeDays)) throw new SupplyStatusError('BAD_QUERY', `range must be ${STORY_RANGES.join(', ')} days`, 400)
  const cursor = opts.cursor ? decodeCursor(opts.cursor) : null
  const now = opts.now ?? new Date()
  const from = new Date(now.getTime() - rangeDays * 86_400_000)

  const product = await prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true, sku: true, totalStock: true } })
  if (!product) throw new SupplyStatusError('NOT_FOUND', 'No product with this id in this business', 404)

  const warnings: SupplyWarning[] = []
  const settled = await Promise.all(sources.map(async (s) => {
    try {
      return await s.read(product, from, now)
    } catch (err) {
      warnings.push({ source: s.name, message: err instanceof Error ? err.message.slice(0, 300) : String(err) })
      return []
    }
  }))
  const all = settled.flat().sort(newestFirst)
  const countsByPage: Record<SupplyStoryPage, number> = { replenishment: 0, inbound: 0, stock: 0, outbound: 0, alerts: 0 }
  for (const e of all) countsByPage[e.page] += 1
  const older = cursor ? all.filter((e) => e.at < cursor.at || (e.at === cursor.at && e.id < cursor.id)) : all
  const page = older.slice(0, STORY_PAGE_SIZE)
  // Names are a nicety: the story stands without them.
  const events = await withNames(page).catch(() => page)
  const nextCursor = older.length > STORY_PAGE_SIZE ? encodeCursor(events[events.length - 1]!) : null

  let ahead: SupplyStoryAhead[] = []
  let forecast: 'on' | 'off' = 'off'
  try {
    ;({ ahead, forecast } = await readAhead(product, now))
  } catch (err) {
    warnings.push({ source: 'ahead', message: err instanceof Error ? err.message.slice(0, 300) : String(err) })
  }

  return { productId: product.id, sku: product.sku, rangeDays, events, nextCursor, total: all.length, countsByPage, ahead, forecast, warnings, generatedAt: now.toISOString() }
}
