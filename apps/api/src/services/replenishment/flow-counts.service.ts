/**
 * ISR v2 RE-1 — the Replenishment buying-flow counts in ONE read: `GET /api/fulfillment/replenishment/flow`.
 * Feeds the strip under every Replenishment page header (board R00) and the menu badges, so the two never disagree.
 * Read only.
 *
 *   toDecide     products with an ACTIVE suggestion that needs a reorder (+ how many are Out or Critical in the supply
 *                status, the number the Suggestions bar shows, + distinct preferred suppliers)
 *   drafts       live standard POs not sent yet (DRAFT, REVIEW, APPROVED) — count + € value
 *   sent         sent POs (SUBMITTED, ACKNOWLEDGED, CONFIRMED) with no inbound shipment on the way — count, late, € value
 *   onTheWay     POs with an inbound shipment IN_TRANSIT — count + the next expected arrival
 *   received7d   POs with an inbound shipment that arrived in the last 7 days
 *   workOrders   open work orders (PLANNED, IN_PROGRESS)
 *   dismissed14d products whose suggestion is dismissed and still held (14 days, or until it turns more urgent): the
 *                ones the Suggestions page lists under Dismissed, never one that waits for a decision again
 *
 * Money: only EUR POs are summed (cents); `foreignCount` says how many POs in another currency were left out, so the
 * screen never shows a mixed sum as €.
 */
import prisma from '../../db.js'
import { DISMISS_SNOOZE_DAYS, heldDismissals } from '../replenishment-recommendation.service.js'
import { readSupplyStatuses, supplyStatusDisabled } from '../supply/supply-status.service.js'

const DRAFT = ['DRAFT', 'REVIEW', 'APPROVED'] as const
const SENT = ['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED'] as const

export interface FlowMoney {
  count: number
  eurCents: number
  /** POs in another currency, left out of eurCents. */
  foreignCount: number
}

export interface ReplenishmentFlow {
  toDecide: { count: number; critical: number; suppliers: number }
  drafts: FlowMoney
  sent: FlowMoney & { late: number }
  onTheWay: { count: number; nextExpectedAt: string | null }
  received7d: { count: number }
  workOrders: { count: number }
  dismissed14d: { count: number }
  readAt: string
}

type PoRow = { status: string; currencyCode: string; totalCents: number; expectedDeliveryDate: Date | null }

function money(rows: PoRow[]): FlowMoney {
  let eurCents = 0
  let foreignCount = 0
  for (const r of rows) {
    if (r.currencyCode.toUpperCase() === 'EUR') eurCents += r.totalCents
    else foreignCount += 1
  }
  return { count: rows.length, eurCents, foreignCount }
}

/**
 * How many PRODUCTS have a suggestion matching `where`. A product can hold more than one suggestion row (one per channel
 * or market), so a row count would disagree with the Suggestions page (41 SKUs vs 92 rows in the seed).
 */
async function products(where: Record<string, unknown>): Promise<string[]> {
  const rows = await prisma.replenishmentRecommendation.findMany({ where, select: { productId: true }, distinct: ['productId'] })
  return rows.map(r => r.productId)
}

/**
 * Board X09: how many of the products to decide are Out or Critical in the supply status. A product with no status (not
 * judged, the read is off or failed) keeps its suggestion's own CRITICAL, as the Suggestions page does.
 */
async function outOrCritical(decide: string[], urgent: string[], now: Date): Promise<number> {
  if (decide.length === 0) return 0
  const levels = new Map<string, string>()
  if (!supplyStatusDisabled()) {
    try {
      for (const s of (await readSupplyStatuses({ productIds: decide, now })).statuses) levels.set(s.productId, s.level)
    } catch (err) {
      console.warn('[replenishment-flow] supply status not read, counting the suggestions\' urgency:', err instanceof Error ? err.message : err)
    }
  }
  const urgentIds = new Set(urgent)
  return decide.filter(id => {
    const level = levels.get(id)
    return level ? level === 'OUT' || level === 'CRITICAL' : urgentIds.has(id)
  }).length
}

export async function readReplenishmentFlow(now: Date = new Date()): Promise<ReplenishmentFlow> {
  const days = (n: number) => new Date(now.getTime() - n * 86_400_000)
  const livePo = { deletedAt: null, poKind: 'STANDARD' }

  const [decide, urgent, supplierRows, draftRows, sentRows, inTransit, received, workOrders, dismissed] = await Promise.all([
    products({ status: 'ACTIVE', needsReorder: true }),
    // What the pages show for a SKU with no supply status: its suggestion's own Critical, or Out with nothing in stock.
    products({ status: 'ACTIVE', needsReorder: true, OR: [{ urgency: 'CRITICAL' }, { product: { totalStock: { lte: 0 } } }] }),
    prisma.replenishmentRecommendation.findMany({
      where: { status: 'ACTIVE', needsReorder: true, preferredSupplierId: { not: null } },
      select: { preferredSupplierId: true },
      distinct: ['preferredSupplierId'],
    }),
    prisma.purchaseOrder.findMany({
      where: { ...livePo, status: { in: [...DRAFT] } },
      select: { status: true, currencyCode: true, totalCents: true, expectedDeliveryDate: true },
    }),
    prisma.purchaseOrder.findMany({
      where: { ...livePo, status: { in: [...SENT] }, inboundShipments: { none: { status: 'IN_TRANSIT' } } },
      select: { status: true, currencyCode: true, totalCents: true, expectedDeliveryDate: true },
    }),
    prisma.inboundShipment.findMany({
      where: { status: 'IN_TRANSIT', purchaseOrderId: { not: null }, purchaseOrder: { ...livePo } },
      select: { purchaseOrderId: true, expectedAt: true },
    }),
    prisma.inboundShipment.findMany({
      where: { purchaseOrderId: { not: null }, arrivedAt: { gte: days(7), lte: now }, purchaseOrder: { ...livePo } },
      select: { purchaseOrderId: true },
      distinct: ['purchaseOrderId'],
    }),
    prisma.workOrder.count({ where: { status: { in: ['PLANNED', 'IN_PROGRESS'] } } }),
    products({ status: 'DISMISSED', dismissedAt: { gt: days(DISMISS_SNOOZE_DAYS) } }),
  ])

  // Products whose dismissal still holds: one that came back (an ACTIVE suggestion) or was ordered since is not one.
  const [critical, held] = await Promise.all([
    outOrCritical(decide, urgent, now),
    heldDismissals(dismissed.map(productId => ({ productId, urgency: 'LOW' })), now),
  ])
  const onTheWayPos = new Set(inTransit.map(r => r.purchaseOrderId))
  const upcoming = inTransit
    .map(r => r.expectedAt)
    .filter((d): d is Date => d instanceof Date && d.getTime() >= days(1).getTime())
    .sort((a, b) => a.getTime() - b.getTime())

  return {
    toDecide: { count: decide.length, critical, suppliers: supplierRows.length },
    drafts: money(draftRows),
    sent: {
      ...money(sentRows),
      late: sentRows.filter(r => r.expectedDeliveryDate !== null && r.expectedDeliveryDate.getTime() < now.getTime()).length,
    },
    onTheWay: { count: onTheWayPos.size, nextExpectedAt: upcoming[0]?.toISOString() ?? null },
    received7d: { count: received.length },
    workOrders: { count: workOrders },
    dismissed14d: { count: held.size },
    readAt: now.toISOString(),
  }
}
