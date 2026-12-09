/**
 * Outbound T5 — is there stock to ship this order now? The Ship queue's Ready / Waiting for stock split. READ ONLY:
 * nothing here writes stock, holds or orders.
 *
 * An order is READY when every line is covered:
 *   1. by the order's own open HARD holds (StockReservation with this orderId, kind HARD, releasedAt and consumedAt
 *      null) for the line's product, at any location (a hold already took its units out of `available`); and
 *   2. the rest (need − own holds) by StockLevel.available at the business's own WAREHOUSE locations (type WAREHOUSE,
 *      active; never Amazon FBA, never a channel mirror such as SHOPIFY_LOCATION or CHANNEL_RESERVED).
 * That `available` is one pool per product shared out in ship-by order (ship-by date first, no date last, then
 * purchase date, then id): two orders that hold nothing cannot both claim the last unit. An order that does not fit
 * takes nothing from the pool, so a later order that fits still shows Ready. A line with no product link is short
 * (reason UNLINKED): nobody can say there is stock for it.
 *
 * Who competes: every open order the business ships without a live shipment (the queue's own base filters, no
 * channel / search / urgency filter: stock is shared by all of them), not snoozed, in ship-by order; then the snoozed
 * ones, then the orders whose shipment is ON_HOLD — those two only get what the active queue leaves.
 *
 * COST (bounded): three reads per call, whatever the page — the competing orders with their lines (capped at
 * SHIP_READINESS_CAP orders; past it the caller answers 413 "narrow the filter"), their open holds (one findMany on
 * StockReservation.orderId, indexed), and the warehouse `available` per product (one groupBy on StockLevel.productId,
 * indexed). Everything runs through the request's workspace-scoped client, so row-level security applies.
 */
import prisma from '../../db.js'

export const SHIP_READINESS_CAP = 5_000

export type StockState = 'READY' | 'SHORT'
export interface ShortLine { sku: string; productId: string | null; need: number; have: number; reason: 'SHORT' | 'UNLINKED' }
export interface ShipReadiness { stockState: StockState; shortUnits: number; shortLines: ShortLine[] }

export interface ReadinessOrder {
  id: string
  shipByDate: Date | null
  purchaseDate: Date | null
  items: Array<{ sku: string; productId: string | null; quantity: number }>
}
export interface ReadinessHold { orderId: string; productId: string; quantity: number }

/** Ship-by order: date first (no date last), then purchase date, then id. */
function shipByOrder(a: ReadinessOrder, b: ReadinessOrder): number {
  const ta = a.shipByDate?.getTime() ?? Number.POSITIVE_INFINITY
  const tb = b.shipByDate?.getTime() ?? Number.POSITIVE_INFINITY
  if (ta !== tb) return ta < tb ? -1 : 1
  const pa = a.purchaseDate?.getTime() ?? Number.POSITIVE_INFINITY
  const pb = b.purchaseDate?.getTime() ?? Number.POSITIVE_INFINITY
  if (pa !== pb) return pa < pb ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * The pure split. `groups` are classified one after another (active queue, then snoozed, then held), each in ship-by
 * order, against one shared pool. `available` = warehouse available per productId.
 */
export function classifyShipReadiness(
  groups: ReadinessOrder[][],
  holds: ReadinessHold[],
  available: Map<string, number>,
): Map<string, ShipReadiness> {
  const held = new Map<string, number>() // `${orderId}\u0000${productId}` → units
  for (const h of holds) {
    const key = `${h.orderId}\u0000${h.productId}`
    held.set(key, (held.get(key) ?? 0) + h.quantity)
  }
  const pool = new Map(available)
  const out = new Map<string, ShipReadiness>()
  for (const group of groups) {
    for (const order of [...group].sort(shipByOrder)) {
      // Need per product (two lines of one product share the order's holds), SKU of its first line.
      const need = new Map<string, { sku: string; qty: number }>()
      const shortLines: ShortLine[] = []
      for (const it of order.items) {
        if (!it.productId) {
          shortLines.push({ sku: it.sku, productId: null, need: it.quantity, have: 0, reason: 'UNLINKED' })
          continue
        }
        const n = need.get(it.productId)
        if (n) n.qty += it.quantity
        else need.set(it.productId, { sku: it.sku, qty: it.quantity })
      }
      const takes: Array<[string, number]> = []
      for (const [productId, { sku, qty }] of need) {
        const own = Math.min(qty, held.get(`${order.id}\u0000${productId}`) ?? 0)
        const rest = qty - own
        if (rest === 0) continue
        const free = Math.max(0, pool.get(productId) ?? 0)
        if (rest <= free) takes.push([productId, rest])
        else shortLines.push({ sku, productId, need: qty, have: own + free, reason: 'SHORT' })
      }
      if (shortLines.length === 0) {
        for (const [productId, units] of takes) pool.set(productId, (pool.get(productId) ?? 0) - units)
        out.set(order.id, { stockState: 'READY', shortUnits: 0, shortLines: [] })
      } else {
        const shortUnits = shortLines.reduce((n, l) => n + (l.need - l.have), 0)
        out.set(order.id, { stockState: 'SHORT', shortUnits, shortLines })
      }
    }
  }
  return out
}

const READINESS_SELECT = {
  id: true,
  shipByDate: true,
  purchaseDate: true,
  shipSnoozedUntil: true,
  items: { select: { sku: true, productId: true, quantity: true } },
} as const

export class ShipQueueTooLargeError extends Error {
  readonly statusCode = 413
  constructor() {
    super(`The ship queue holds more than ${SHIP_READINESS_CAP} open orders; narrow the filter (channel or market).`)
  }
}

/**
 * Reads the competing orders (`queueWhere` = the queue's base filters, `heldWhere` = the On hold base filters) and
 * classifies them. Returns the readiness per order id and which active (not snoozed) orders are READY / SHORT.
 */
export async function loadShipReadiness(queueWhere: any, heldWhere: any, now: Date) {
  const [queue, heldOrders] = await Promise.all([
    prisma.order.findMany({ where: queueWhere, select: READINESS_SELECT, take: SHIP_READINESS_CAP + 1 }),
    prisma.order.findMany({ where: heldWhere, select: READINESS_SELECT, take: SHIP_READINESS_CAP + 1 }),
  ])
  if (queue.length + heldOrders.length > SHIP_READINESS_CAP) throw new ShipQueueTooLargeError()

  const isSnoozed = (o: { shipSnoozedUntil: Date | null }) => o.shipSnoozedUntil != null && o.shipSnoozedUntil.getTime() > now.getTime()
  const active = queue.filter((o) => !isSnoozed(o))
  const snoozed = queue.filter(isSnoozed)

  const orderIds = [...queue, ...heldOrders].map((o) => o.id)
  const productIds = [...new Set([...queue, ...heldOrders].flatMap((o) => o.items.map((it) => it.productId).filter((p): p is string => !!p)))]
  const [holdRows, levelRows] = await Promise.all([
    orderIds.length
      ? prisma.stockReservation.findMany({
        where: { orderId: { in: orderIds }, kind: 'HARD', releasedAt: null, consumedAt: null },
        select: { orderId: true, quantity: true, stockLevel: { select: { productId: true } } },
      })
      : Promise.resolve([] as Array<{ orderId: string | null; quantity: number; stockLevel: { productId: string } }>),
    productIds.length
      ? prisma.stockLevel.groupBy({
        by: ['productId'],
        where: { productId: { in: productIds }, location: { type: 'WAREHOUSE', isActive: true } },
        _sum: { available: true },
      })
      : Promise.resolve([] as Array<{ productId: string; _sum: { available: number | null } }>),
  ])
  const holds: ReadinessHold[] = holdRows
    .filter((h) => h.orderId)
    .map((h) => ({ orderId: h.orderId as string, productId: h.stockLevel.productId, quantity: h.quantity }))
  const available = new Map<string, number>()
  for (const row of levelRows as Array<{ productId: string; _sum: { available: number | null } }>) available.set(row.productId, row._sum.available ?? 0)

  const readiness = classifyShipReadiness([active, snoozed, heldOrders], holds, available)
  const readyIds: string[] = []
  const shortIds: string[] = []
  for (const o of active) (readiness.get(o.id)?.stockState === 'READY' ? readyIds : shortIds).push(o.id)
  return { readiness, readyIds, shortIds }
}
