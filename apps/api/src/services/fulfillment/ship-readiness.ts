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
 * channel / search / urgency filter: stock is shared by all of them), not snoozed, in ship-by order; then those that are not
 * paid yet (orders/unpaid.ts), then the snoozed ones, then the orders whose shipment is ON_HOLD — each only gets what the ones
 * before it leave.
 *
 * Part shipments — an ON_HOLD order of several live parcels ("Ship what we have": the rest waits on hold) is classified
 * by what is LEFT to ship: the held parcels' items, not the order's lines. Its own holds count only past the units its
 * other parcels still hold (their units minus what the order already took): those belong to the parcels that ship now.
 *
 * COST (bounded): three reads per call, whatever the page — the competing orders with their lines (capped at
 * SHIP_READINESS_CAP orders; past it the caller answers 413 "narrow the filter"), their open holds (one findMany on
 * StockReservation.orderId, indexed), and the warehouse `available` per product (one groupBy on StockLevel.productId,
 * indexed). Everything runs through the request's workspace-scoped client, so row-level security applies.
 */
import prisma from '../../db.js'
import { notPaidIds } from '../orders/unpaid.js'
import { isHidden, WAIT_SELECT } from './order-wait.js'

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
  purchaseDate: true,
  ...WAIT_SELECT,
  items: { select: { sku: true, productId: true, quantity: true } },
} as const

const HELD_READINESS_SELECT = {
  ...READINESS_SELECT,
  shipments: {
    where: { deletedAt: null, status: { not: 'CANCELLED' as const } },
    select: { status: true, items: { select: { sku: true, productId: true, quantity: true } } },
  },
} as const

type HeldRow = { id: string; shipByDate: Date | null; purchaseDate: Date | null; shipSnoozedUntil: Date | null; shipSnoozeKind: string | null; cancelOpen?: string | null; changeOpen?: string | null; items: ReadinessOrder['items']; shipments?: Array<{ status: string; items: ReadinessOrder['items'] }> }

/**
 * Part shipments — what an ON_HOLD order still has to ship: with several live parcels, the held parcels' items, and per
 * product the units its OTHER parcels carry (they keep their share of the order's holds). One parcel: the order's lines.
 */
export function heldRemainder(order: HeldRow): { items: ReadinessOrder['items']; otherUnits: Map<string, number> } | null {
  const parcels = order.shipments ?? []
  if (parcels.length < 2 || !parcels.some((p) => p.status === 'ON_HOLD')) return null
  const items: ReadinessOrder['items'] = []
  const otherUnits = new Map<string, number>()
  for (const parcel of parcels) {
    for (const it of parcel.items) {
      if (!(it.quantity > 0)) continue
      if (parcel.status === 'ON_HOLD') items.push({ sku: it.sku, productId: it.productId, quantity: it.quantity })
      else if (it.productId) otherUnits.set(it.productId, (otherUnits.get(it.productId) ?? 0) + it.quantity)
    }
  }
  return { items, otherUnits }
}

export class ShipQueueTooLargeError extends Error {
  readonly statusCode = 413
  constructor() {
    super(`The ship queue holds more than ${SHIP_READINESS_CAP} open orders; narrow the filter (channel or market).`)
  }
}

/**
 * Reads the competing orders (`queueWhere` = the queue's base filters, `heldWhere` = the On hold base filters) and
 * classifies them. Returns the readiness per order id and which active (not snoozed) orders are READY / SHORT; one that is not
 * paid yet is neither: it stands in `notPaidIds`.
 */
export async function loadShipReadiness(queueWhere: any, heldWhere: any, now: Date) {
  const [queue, heldOrders, unpaid] = await Promise.all([
    prisma.order.findMany({ where: queueWhere, select: READINESS_SELECT, take: SHIP_READINESS_CAP + 1 }),
    prisma.order.findMany({ where: heldWhere, select: HELD_READINESS_SELECT, take: SHIP_READINESS_CAP + 1 }),
    notPaidIds().then((ids) => new Set(ids)),
  ])
  if (queue.length + heldOrders.length > SHIP_READINESS_CAP) throw new ShipQueueTooLargeError()
  // Part shipments — a held part parcel is classified by what is left to ship.
  const remainders = new Map<string, NonNullable<ReturnType<typeof heldRemainder>>>()
  for (const o of heldOrders as HeldRow[]) {
    const rest = heldRemainder(o)
    if (rest) {
      remainders.set(o.id, rest)
      o.items = rest.items
    }
  }

  const isSnoozed = (o: HeldRow) => isHidden(o, now)
  const active = queue.filter((o) => !isSnoozed(o) && !unpaid.has(o.id))
  const waitsForMoney = queue.filter((o) => !isSnoozed(o) && unpaid.has(o.id))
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
  let holds: ReadinessHold[] = holdRows
    .filter((h) => h.orderId)
    .map((h) => ({ orderId: h.orderId as string, productId: h.stockLevel.productId, quantity: h.quantity }))
  if (remainders.size > 0) holds = await holdsLeftForRemainders(holds, remainders)
  const available = new Map<string, number>()
  for (const row of levelRows as Array<{ productId: string; _sum: { available: number | null } }>) available.set(row.productId, row._sum.available ?? 0)

  const readiness = classifyShipReadiness([active, waitsForMoney, snoozed, heldOrders], holds, available)
  const readyIds: string[] = []
  const shortIds: string[] = []
  for (const o of active) (readiness.get(o.id)?.stockState === 'READY' ? readyIds : shortIds).push(o.id)
  return { readiness, readyIds, shortIds, notPaidIds: waitsForMoney.map((o) => o.id) }
}

/**
 * Part shipments — a held part parcel's own holds: the order's open holds of a product minus what its other parcels
 * still hold of it (their units minus the units the order already took, i.e. consumed holds). One read, only for the
 * part orders on hold.
 */
async function holdsLeftForRemainders(holds: ReadinessHold[], remainders: Map<string, { otherUnits: Map<string, number> }>): Promise<ReadinessHold[]> {
  const ids = [...remainders.keys()]
  const consumed = await prisma.stockReservation.findMany({
    where: { orderId: { in: ids }, consumedAt: { not: null } },
    select: { orderId: true, quantity: true, stockLevel: { select: { productId: true } } },
  })
  const key = (orderId: string, productId: string) => `${orderId}\u0000${productId}`
  const took = new Map<string, number>()
  for (const c of consumed) if (c.orderId) took.set(key(c.orderId, c.stockLevel.productId), (took.get(key(c.orderId, c.stockLevel.productId)) ?? 0) + c.quantity)
  const open = new Map<string, number>()
  const out: ReadinessHold[] = []
  for (const h of holds) {
    if (!remainders.has(h.orderId)) out.push(h)
    else open.set(key(h.orderId, h.productId), (open.get(key(h.orderId, h.productId)) ?? 0) + h.quantity)
  }
  for (const [k, units] of open) {
    const [orderId, productId] = k.split('\u0000')
    const othersStillHeld = Math.max(0, (remainders.get(orderId)!.otherUnits.get(productId) ?? 0) - (took.get(k) ?? 0))
    const left = units - othersStillHeld
    if (left > 0) out.push({ orderId, productId, quantity: left })
  }
  return out
}
