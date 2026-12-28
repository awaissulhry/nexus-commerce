/**
 * Shipping rules › "Re-run on open shipments": what the rules of today would choose for the shipments that are open now.
 *
 *   rerunPreview()        reads only: every open shipment whose carrier, service or warehouse would change, from → to, and why
 *   rerunApply(ticked)    writes exactly what a person ticked, and only while the shipment and the answer are still what they saw
 *
 * Left alone, always: a shipment with a label or with one being bought, one that left, one on hold (or whose order waits), one that goes with our
 * own courier, and one whose service a person chose (fulfillment/service-by-hand.ts). A warehouse changes only while nothing is
 * picked and no pick batch has the shipment, and never when a person chose the warehouse. A rule that says "Hold for review" holds no
 * open shipment here: a person may have released it already. The row says that the rule asks for a look.
 *
 * The answer is worked out by the same code as at create: loadRuleContexts, firstMatch, serviceOfRule, resolveShipmentWarehouse.
 */
import { CarrierCode, Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { personNow } from '../../lib/auth/person-now.js'
import { askField, asksOf } from '../fulfillment/ask-first.js'
import { WAIT_SELECT, stopsParcel } from '../fulfillment/order-wait.js'
import { extrasOfRule, readExtras, sameExtras, type LabelExtras } from '../fulfillment/label-extras.js'
import { isOwnCourier, servicesByHand } from '../fulfillment/service-by-hand.js'
import { BEFORE_LABEL_WHERE, PRINTABLE_STATUSES } from '../fulfillment/shipment-state.js'
import { recordRoutingDecision, routingDecisionMethod } from '../order-routing.service.js'
import { activeShippingRules, countRuleMatch, firstMatch, serviceOfRule } from './applier.js'
import { loadRuleContexts } from './order-facts.js'

/** So many open shipments are looked at in one go, the oldest first. */
export const RERUN_MAX = 300

export interface RerunPlace { carrierCode: string; serviceCode: string | null; serviceName: string | null; warehouse: { id: string; code: string } | null; /** What the rule also asks for (label-extras.ts); null = nothing. */ extras: LabelExtras | null }
export interface RerunRow {
  shipmentId: string
  /** The shipment as it was read: a later change of it refuses the write. */
  version: number
  orderId: string
  orderRef: string
  channel: string
  marketplace: string | null
  status: string
  from: RerunPlace
  to: RerunPlace
  /** The rule that decides the service now; null = none matches, so the default carrier. */
  rule: string | null
  /** Why the warehouse changes; null = it stays. */
  warehouseWhy: { method: string; rule: string | null } | null
  /** The rule also says "Hold for review". A re-run holds nothing. */
  alsoHolds?: true
  /** Why a person must look at the order first (askFirst): this row starts without its tick. */
  askFirst?: string
}
export interface RerunPreview {
  rows: RerunRow[]
  /** Open shipments that were looked at, and how many of them stay as they are. */
  looked: number
  same: number
  left: { byHand: number; ownCourier: number; held: number }
  /** There are more open shipments than were looked at. */
  more: boolean
}

const NO_ORDER_LEFT = ['CANCELLED', 'REFUNDED', 'RETURNED'] as const
const openWhere = (): Prisma.ShipmentWhereInput => ({
  ...BEFORE_LABEL_WHERE, carrierShipmentId: null, deletedAt: null, status: { in: [...PRINTABLE_STATUSES] },
  order: { is: { deletedAt: null, status: { notIn: [...NO_ORDER_LEFT] } } },
})
const SELECT = {
  id: true, version: true, status: true, carrierCode: true, serviceCode: true, serviceName: true, splitFromShipmentId: true, pickBatchId: true, labelExtras: true,
  warehouse: { select: { id: true, code: true } },
  order: { select: {
    id: true, channel: true, channelOrderId: true, marketplace: true, totalPrice: true, isPrime: true, customerName: true, shippingAddress: true, shippingAddressOverride: true,
    items: { select: { sku: true, productId: true, quantity: true } }, ...WAIT_SELECT,
  } },
} satisfies Prisma.ShipmentSelect
type Open = Prisma.ShipmentGetPayload<{ select: typeof SELECT }>
type OpenOrder = NonNullable<Open['order']>

/** Where the order would ship from now, or null: it stays. */
async function newWarehouse(s: Open, order: OpenOrder, codes: ReadonlyMap<string, string>, chosen: ReadonlyMap<string, string | null>): Promise<{ to: { id: string; code: string }; why: { method: string; rule: string | null }; choice: unknown } | null> {
  if (s.status !== 'DRAFT' || s.pickBatchId || s.splitFromShipmentId) return null
  if (s.warehouse && chosen.get(order.id) === s.warehouse.id) return null
  const { resolveShipmentWarehouse } = await import('../fulfillment/shipment.service.js')
  const choice = await resolveShipmentWarehouse(prisma, order, null)
  if (!choice.warehouseId || choice.warehouseId === s.warehouse?.id) return null
  // Without a rule the best score decides, and two warehouses can be equally good: then it stays where it is.
  const score = choice.scoreSummary
  if (score && s.warehouse && score[s.warehouse.id]?.total === score[choice.warehouseId]?.total) return null
  return { to: { id: choice.warehouseId, code: codes.get(choice.warehouseId) ?? 'another warehouse' }, why: { method: routingDecisionMethod(choice.source), rule: choice.ruleName }, choice }
}

type Worked = RerunRow & { ruleId: string | null; choice: unknown }

/** What the rules of today say about these open shipments: the rows that change, and what is left alone. */
async function work(shipments: readonly Open[]): Promise<{ rows: Worked[]; same: number; byHand: number; ownCourier: number; held: number }> {
  const now = new Date()
  const waiting = shipments.filter((s) => s.order && stopsParcel(s.order, now)).length
  const free = shipments.filter((s): s is Open & { order: OpenOrder } => !!s.order && !stopsParcel(s.order, now))
  const own = free.filter(isOwnCourier).length
  const byHand = await servicesByHand(prisma, free)
  const open = free.filter((s) => !byHand.has(s.id))
  const orders = [...new Map(open.map((s) => [s.order.id, s.order])).values()]
  const [rules, contexts, asks, warehouses, decisions] = await Promise.all([
    activeShippingRules(),
    loadRuleContexts(prisma, orders),
    asksOf(orders.map((o) => o.id)),
    prisma.warehouse.findMany({ select: { id: true, code: true } }),
    orders.length ? prisma.routingDecision.findMany({ where: { orderId: { in: orders.map((o) => o.id) }, method: 'explicit' }, orderBy: { createdAt: 'asc' }, select: { orderId: true, warehouseId: true } }) : [],
  ])
  const codes = new Map<string, string>(warehouses.map((w): [string, string] => [w.id, w.code]))
  const chosen = new Map<string, string | null>((decisions as Array<{ orderId: string; warehouseId: string | null }>).map((d): [string, string | null] => [d.orderId, d.warehouseId]))
  const rows: Worked[] = []
  for (const s of open) {
    const applied = firstMatch(rules, contexts.get(s.order.id)!)
    const rule = serviceOfRule(applied)
    // A carrier that Nexus does not know (an old rule) makes no shipment either: the service stays.
    const service = rule.carrierCode in CarrierCode ? rule : { carrierCode: s.carrierCode as string, serviceCode: s.serviceCode }
    const moves = await newWarehouse(s, s.order, codes, chosen)
    const changed = service.carrierCode !== s.carrierCode || service.serviceCode !== s.serviceCode
    const extras = extrasOfRule(applied), more = !sameExtras(extras, s.labelExtras)
    if (!changed && !moves && !more) continue
    rows.push({
      shipmentId: s.id, version: s.version, orderId: s.order.id, orderRef: s.order.channelOrderId, channel: s.order.channel, marketplace: s.order.marketplace, status: s.status,
      from: { carrierCode: s.carrierCode, serviceCode: s.serviceCode, serviceName: s.serviceName, warehouse: s.warehouse, extras: readExtras(s.labelExtras) },
      to: { ...service, serviceName: null, warehouse: moves?.to ?? s.warehouse, extras },
      rule: applied?.ruleName ?? null,
      warehouseWhy: moves?.why ?? null,
      ...(applied?.actions.holdForReview ? { alsoHolds: true as const } : {}),
      ...askField(asks, s.order.id),
      ruleId: changed || more ? applied?.ruleId ?? null : null,
      choice: moves?.choice ?? null,
    })
  }
  return { rows, same: open.length - rows.length, byHand: byHand.size - own, ownCourier: own, held: waiting }
}

/** Reads only. No rule is counted as matched, and nothing is written. */
export async function rerunPreview(max = RERUN_MAX): Promise<RerunPreview> {
  const [found, onHold] = await Promise.all([
    prisma.shipment.findMany({ where: openWhere(), select: SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: max + 1 }),
    prisma.shipment.count({ where: { deletedAt: null, status: 'ON_HOLD' } }),
  ])
  const looked = found.slice(0, max)
  const { rows, same, byHand, ownCourier, held } = await work(looked)
  return {
    rows: rows.map(({ ruleId: _rule, choice: _choice, ...row }) => row),
    looked: looked.length, same, left: { byHand, ownCourier, held: held + onHold }, more: found.length > max,
  }
}

export interface RerunTick { shipmentId: string; version: number; to: { carrierCode: string; serviceCode: string | null; warehouseId: string | null; extras: LabelExtras | null } }
export interface RerunResult { changed: string[]; skipped: Array<{ shipmentId: string; reason: string }> }

export const RERUN_MOVED = 'It changed after you looked. Nothing was changed.'
export const RERUN_OTHER_NOW = 'The rules say something else now. Look again.'

/** The body of the write, or what is wrong with it. */
export function parseTicks(body: unknown): RerunTick[] | null {
  const list = (body as { items?: unknown } | null)?.items
  if (!Array.isArray(list) || list.length === 0 || list.length > RERUN_MAX) return null
  const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0
  const ok = list.every((x) => text(x?.shipmentId) && Number.isInteger(x.version) && text(x.to?.carrierCode)
    && (x.to.serviceCode === null || text(x.to.serviceCode)) && (x.to.warehouseId === null || text(x.to.warehouseId)))
  return ok ? list as RerunTick[] : null
}

/** Writes what a person ticked. Each shipment for itself: one that moved meanwhile stays as it is and is named with the reason. */
export async function rerunApply(ticks: readonly RerunTick[]): Promise<RerunResult> {
  const { auditLogService } = await import('../audit-log.service.js')
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  const found = await prisma.shipment.findMany({ where: { AND: [openWhere(), { id: { in: ticks.map((t) => t.shipmentId) } }] }, select: SELECT })
  const rows = new Map((await work(found)).rows.map((r) => [r.shipmentId, r]))
  const out: RerunResult = { changed: [], skipped: [] }
  const matched = new Map<string, number>()
  for (const tick of new Map(ticks.map((t) => [t.shipmentId, t])).values()) {
    const row = rows.get(tick.shipmentId)
    const skip = (reason: string) => out.skipped.push({ shipmentId: tick.shipmentId, reason })
    if (!row || row.version !== tick.version) { skip(RERUN_MOVED); continue }
    if (row.to.carrierCode !== tick.to.carrierCode || row.to.serviceCode !== tick.to.serviceCode || (row.to.warehouse?.id ?? null) !== tick.to.warehouseId || !sameExtras(row.to.extras, tick.to.extras)) { skip(RERUN_OTHER_NOW); continue }
    try {
      const { count } = await prisma.shipment.updateMany({
        where: { AND: [openWhere(), { id: row.shipmentId, version: row.version, ...(row.warehouseWhy ? { status: 'DRAFT', pickBatchId: null } : {}) }] },
        data: {
          carrierCode: row.to.carrierCode as CarrierCode, serviceCode: row.to.serviceCode, serviceName: null, labelExtras: (row.to.extras ?? Prisma.DbNull) as never,
          ...(row.warehouseWhy ? { warehouseId: row.to.warehouse!.id } : {}), version: { increment: 1 },
        },
      })
      if (count !== 1) { skip(RERUN_MOVED); continue }
    } catch (error) {
      skip(error instanceof Error ? 'Nexus could not write it. Nothing was changed.' : String(error)); continue
    }
    out.changed.push(row.shipmentId)
    if (row.ruleId) matched.set(row.ruleId, (matched.get(row.ruleId) ?? 0) + 1)
    if (row.choice) await recordRoutingDecision(row.orderId, row.choice as never)
    const short = (p: RerunPlace) => ({ carrierCode: p.carrierCode, serviceCode: p.serviceCode, warehouseId: p.warehouse?.id ?? null, ...(p.extras ? { extras: p.extras } : {}) })
    await auditLogService.write({ entityType: 'Shipment', entityId: row.shipmentId, action: 'rules-rerun', userId: personNow(), before: short(row.from), after: short(row.to), metadata: { rule: row.rule } })
    publishOutboundEvent({ type: 'shipment.updated', shipmentId: row.shipmentId, status: row.status, ts: Date.now() })
  }
  for (const [ruleId, times] of matched) countRuleMatch(ruleId, times)
  return out
}
