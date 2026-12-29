/**
 * ISR v2 RE-1 — the Replenishment buying-flow counts in ONE read: `GET /api/fulfillment/replenishment/flow`.
 * Feeds the strip under every Replenishment page header (board R00) and the menu badges, so the two never disagree.
 * Read only.
 *
 *   toDecide     products with an ACTIVE suggestion that needs a reorder (+ how many are Out or Critical in the supply
 *                status, the number the Suggestions bar shows, + distinct preferred suppliers)
 *   drafts       orders the supplier does not have yet — count + € value; `notSent`: their mail could not leave
 *   sent         orders with the supplier — count, late, € value; `notOpened`: they did not look at it yet
 *   onTheWay     orders whose goods are moving or partly here — count, late, + the next expected arrival
 *   received7d   POs with an inbound shipment that arrived in the last 7 days, and their pieces
 *                These are the groups of the Purchase orders page (buying/order-state.ts), so a number here and the list
 *                behind it are the same. (Until 2026-12-24 each counted in its own way, and a cancelled order counted as on
 *                the way when its delivery was left open.)
 *   workOrders   open work orders (PLANNED, IN_PROGRESS)
 *   dismissed14d products whose suggestion is dismissed and still held (14 days, or until it turns more urgent): the
 *                ones the Suggestions page lists under Dismissed, never one that waits for a decision again
 *
 * Money: only EUR POs are summed (cents); `foreignCount` says how many POs in another currency were left out, so the
 * screen never shows a mixed sum as €.
 */
import prisma from '../../db.js'
import { allOrders } from '../buying/order-list.js'
import { DISMISS_SNOOZE_DAYS, heldDismissals } from '../replenishment-recommendation.service.js'
import { readSupplyStatuses, supplyStatusDisabled } from '../supply/supply-status.service.js'

export interface FlowMoney {
  count: number
  eurCents: number
  /** POs in another currency, left out of eurCents. */
  foreignCount: number
}

export interface ReplenishmentFlow {
  toDecide: { count: number; critical: number; suppliers: number }
  drafts: FlowMoney & { notSent: number }
  sent: FlowMoney & { late: number; notOpened: number }
  onTheWay: { count: number; late: number; nextExpectedAt: string | null }
  received7d: { count: number; pieces: number }
  workOrders: { count: number }
  dismissed14d: { count: number }
  readAt: string
}

type PoRow = { currencyCode: string; totalCents: number }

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

  const [decide, urgent, supplierRows, orders, received, workOrders, dismissed] = await Promise.all([
    products({ status: 'ACTIVE', needsReorder: true }),
    // What the pages show for a SKU with no supply status: its suggestion's own Critical, or Out with nothing in stock.
    products({ status: 'ACTIVE', needsReorder: true, OR: [{ urgency: 'CRITICAL' }, { product: { totalStock: { lte: 0 } } }] }),
    prisma.replenishmentRecommendation.findMany({
      where: { status: 'ACTIVE', needsReorder: true, preferredSupplierId: { not: null } },
      select: { preferredSupplierId: true },
      distinct: ['preferredSupplierId'],
    }),
    allOrders(now, { deletedAt: null, OR: [{ status: { notIn: ['RECEIVED', 'CANCELLED'] } }, { supplierDeclinedAt: { not: null }, declineSettledAt: null }] }),
    prisma.inboundShipment.findMany({
      where: { purchaseOrderId: { not: null }, deletedAt: null, arrivedAt: { gte: days(7), lte: now }, purchaseOrder: { deletedAt: null } },
      select: { purchaseOrderId: true, items: { select: { quantityReceived: true } } },
    }),
    prisma.workOrder.count({ where: { status: { in: ['PLANNED', 'IN_PROGRESS'] } } }),
    products({ status: 'DISMISSED', dismissedAt: { gt: days(DISMISS_SNOOZE_DAYS) } }),
  ])

  // Products whose dismissal still holds: one that came back (an ACTIVE suggestion) or was ordered since is not one.
  const [critical, held] = await Promise.all([
    outOrCritical(decide, urgent, now),
    heldDismissals(dismissed.map(productId => ({ productId, urgency: 'LOW' })), now),
  ])
  const group = (name: string) => orders.filter((o) => o.facts.group === name)
  const [toSend, withSupplier, moving] = [group('to-send'), group('with-supplier'), group('on-the-way')]
  const upcoming = moving
    .map((o) => o.arrives ?? o.facts.due.date)
    .filter((d): d is Date => d instanceof Date && d.getTime() >= days(1).getTime())
    .sort((a, b) => a.getTime() - b.getTime())
  const late = (rows: typeof orders) => rows.filter((o) => o.facts.due.lateDays > 0).length

  return {
    toDecide: { count: decide.length, critical, suppliers: supplierRows.length },
    drafts: { ...money(toSend.map((o) => o.po)), notSent: toSend.filter((o) => ['failed', 'no_address'].includes(o.facts.mail.word)).length },
    sent: { ...money(withSupplier.map((o) => o.po)), late: late(withSupplier), notOpened: withSupplier.filter((o) => o.facts.mail.word === 'not_opened').length },
    onTheWay: { count: moving.length, late: late(moving), nextExpectedAt: upcoming[0]?.toISOString() ?? null },
    received7d: { count: new Set(received.map((s) => s.purchaseOrderId)).size, pieces: received.reduce((n, s) => n + s.items.reduce((m, i) => m + i.quantityReceived, 0), 0) },
    workOrders: { count: workOrders },
    dismissed14d: { count: held.size },
    readAt: now.toISOString(),
  }
}
