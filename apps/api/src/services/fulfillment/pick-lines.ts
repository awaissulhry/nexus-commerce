/**
 * Outbound B1 — the pick list's line builder, moved out of GET /fulfillment/pick-list (fulfillment.routes.ts) without
 * changing its output (pick-lines.vitest.test.ts holds the old answer). The pick list and a pick batch both read here,
 * so the two pick paths cannot drift (P4 risk D5).
 *
 * Shipments are read with their warehouse, order and items; product details and stock levels are fetched in bulk (one
 * query per table, no N+1). Each line shows WHERE the SKU is stocked in the shipment's warehouse (the level with the
 * most available) and how many are on the shelf. Lines are sorted by location code (the walk), unlocated last.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { doesNotWaitWhere, standsStill, waitsWhere, WAIT_SELECT } from './order-wait.js'
import { ORDER_FLAG_SELECT, rowDisplay, type RowDisplay } from './row-display.js'
import { openPayments } from '../orders/unpaid.js'
import { askField, asksOf } from './ask-first.js'

const SHIPMENT_INCLUDE = {
  warehouse: { select: { id: true, code: true, name: true } },
  order: { select: { id: true, channelOrderId: true, customerName: true, marketplace: true, ...WAIT_SELECT, ...ORDER_FLAG_SELECT } },
  pickBatch: { select: { id: true, code: true } },
  items: true,
} satisfies Prisma.ShipmentInclude

type PickShipment = Prisma.ShipmentGetPayload<{ include: typeof SHIPMENT_INCLUDE }>

/** The pick list's shipments, oldest first. */
export async function loadPickShipments(where: Prisma.ShipmentWhereInput, take: number): Promise<PickShipment[]> {
  return prisma.shipment.findMany({ where, orderBy: { createdAt: 'asc' }, take, include: SHIPMENT_INCLUDE })
}

/** Product details and the best stock level per (warehouse, product), for these shipments. */
async function lineContext(shipments: PickShipment[]) {
  const productIds = Array.from(
    new Set(
      shipments
        .flatMap((s) => s.items.map((i) => i.productId))
        .filter((p): p is string => !!p),
    ),
  )
  const warehouseIds = Array.from(
    new Set(shipments.map((s) => s.warehouseId).filter((w): w is string => !!w)),
  )
  const products = productIds.length > 0
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, sku: true, name: true, weightValue: true, weightUnit: true },
      })
    : []
  const stockLocations = warehouseIds.length > 0
    ? await prisma.stockLocation.findMany({
        where: { warehouseId: { in: warehouseIds } },
        select: { id: true, code: true, name: true, warehouseId: true },
      })
    : []
  const productById = new Map(products.map((p) => [p.id, p] as const))
  const locationById = new Map(stockLocations.map((l) => [l.id, l]))
  const allLocationIds = stockLocations.map((l) => l.id)
  const stockLevels =
    allLocationIds.length > 0 && productIds.length > 0
      ? await prisma.stockLevel.findMany({
          where: {
            locationId: { in: allLocationIds },
            productId: { in: productIds },
          },
          select: { id: true, locationId: true, productId: true, quantity: true, available: true },
        })
      : []
  // Outbound v2 (F3) — the storage bin a line is picked from: the chosen level's bin holding the most units
  // (StockBinQuantity), code A–Z on a tie. One query for every level.
  const binRows = stockLevels.length > 0
    ? await prisma.stockBinQuantity.findMany({
        where: { stockLevelId: { in: stockLevels.map((sl) => sl.id) }, quantity: { gt: 0 } },
        select: { stockLevelId: true, quantity: true, bin: { select: { code: true } } },
      })
    : []
  const binOfLevel = new Map<string, { code: string; quantity: number }>()
  for (const b of binRows) {
    const best = binOfLevel.get(b.stockLevelId)
    if (!best || b.quantity > best.quantity || (b.quantity === best.quantity && b.bin.code < best.code)) {
      binOfLevel.set(b.stockLevelId, { code: b.bin.code, quantity: b.quantity })
    }
  }
  // Outbound v2 — title · variant · photo per line and the order's tags (3 queries for the page).
  const orderIds = shipments.map((s) => s.orderId)
  const [display, payments, asks] = await Promise.all([rowDisplay({ productIds, orderIds }), openPayments(), asksOf(orderIds)])
  // (warehouseId, productId) → the level with the most available. When none has any, the picker still sees the
  // location code, so they know where to look.
  const stockByKey = new Map<string, { quantity: number; available: number; locationCode: string; binCode: string | null }>()
  for (const sl of stockLevels) {
    const loc = locationById.get(sl.locationId)
    if (!loc?.warehouseId) continue
    const k = stockKey(loc.warehouseId, sl.productId)
    const existing = stockByKey.get(k)
    if (!existing || (sl.available > existing.available)) {
      stockByKey.set(k, { quantity: sl.quantity, available: sl.available, locationCode: loc.code, binCode: binOfLevel.get(sl.id)?.code ?? null })
    }
  }
  return { productById, stockByKey, payments, asks, display: display as RowDisplay }
}

const stockKey = (whId: string, pid: string) => `${whId}::${pid}`

type LineContext = Awaited<ReturnType<typeof lineContext>>

/** One shipment as the pick list shows it, its items joined to products and stock, sorted for the walk. */
function shipmentPickRow(s: PickShipment, ctx: LineContext) {
  const wait = s.order ? standsStill(s.order) : null
  return {
    shipmentId: s.id,
    status: s.status,
    orderId: s.orderId,
    orderRef: s.order?.channelOrderId ?? s.orderId ?? '',
    orderChannel: s.order?.channel ?? null,
    customerName: s.order?.customerName ?? null,
    // Outbound v2 — the order's market and tags, and the pick batch the shipment is in.
    marketplace: s.order?.marketplace ?? null,
    ...(s.order ? ctx.display.flags(s.order) : { fulfilment: null, isBusinessOrder: false, isPrime: false }),
    // Not paid yet, or paid at the door (orders/unpaid.ts).
    ...(s.orderId && ctx.payments.has(s.orderId) ? { payment: ctx.payments.get(s.orderId)! } : {}),
    pickBatch: s.pickBatch ? { id: s.pickBatch.id, code: s.pickBatch.code } : null,
    // Outbound v2 (api-batch-reads) — held now: Mark picked skips it (HELD), so the screen says so before the press.
    held: s.heldAt != null,
    heldReason: s.heldAt != null ? (s.heldReason ?? null) : null,
    // The buyer was asked, or somebody holds it: no label until then.
    ...(wait ? { waits: { until: wait.until?.toISOString() ?? null, reason: wait.reason } } : {}),
    // Why a person must look at the order first: "all" leaves it out until somebody takes it along.
    ...askField(ctx.asks, s.orderId),
    createdAt: s.createdAt,
    // Outbound visual pass (O11, O15a) — the order's ship-by (the Ship by bar) and when the parcel was picked (Pack's wait).
    shipByDate: s.order?.shipByDate ?? null,
    pickedAt: s.pickedAt,
    carrierCode: s.carrierCode,
    weightGrams: s.weightGrams,
    itemCount: s.items.length,
    totalUnits: s.items.reduce((sum, it) => sum + it.quantity, 0),
    items: s.items
      .map((it) => {
        const product = it.productId ? ctx.productById.get(it.productId) : null
        const stock =
          s.warehouseId && it.productId
            ? ctx.stockByKey.get(stockKey(s.warehouseId, it.productId))
            : null
        return {
          shipmentItemId: it.id,
          productId: it.productId,
          sku: it.sku,
          productName: product?.name ?? null,
          variant: ctx.display.line(it.productId).variant,
          thumbnailUrl: ctx.display.line(it.productId).thumbnailUrl,
          weightValue: product?.weightValue ?? null,
          weightUnit: product?.weightUnit ?? null,
          quantity: it.quantity,
          location: stock
            ? {
                locationCode: stock.locationCode,
                binCode: stock.binCode,
                onHand: stock.quantity,
                available: stock.available,
              }
            : null,
        }
      })
      // Pick-path optimisation: sort items by location code (zone → aisle → bin), with unlocated items at the end so
      // the picker walks the known shelves first.
      .sort((a, b) => {
        const aLoc = a.location?.locationCode ?? '￿'
        const bLoc = b.location?.locationCode ?? '￿'
        return aLoc.localeCompare(bLoc)
      }),
  }
}

export type PickShipmentRow = ReturnType<typeof shipmentPickRow>

/** The shipments as pick rows, in the order given. */
export async function pickRows(shipments: PickShipment[]): Promise<PickShipmentRow[]> {
  const ctx = await lineContext(shipments)
  return shipments.map((s) => shipmentPickRow(s, ctx))
}

const PICKED_FROM = ['DRAFT', 'READY_TO_PICK'] as const
/**
 * Nobody walks for a parcel that waits: it is left out while it is not picked yet (a picked one stays on its list, with
 * the reason). `waiting` = how many are left out, so the page can say it.
 */
export async function buildPickListWithoutWaiting(where: Prisma.ShipmentWhereInput, take: number, now = new Date()) {
  const [list, waiting] = await Promise.all([
    buildPickList({ AND: [where, { OR: [{ status: { notIn: [...PICKED_FROM] } }, { orderId: null }, { order: doesNotWaitWhere(now) }] }] }, take),
    prisma.shipment.count({ where: { AND: [where, { status: { in: [...PICKED_FROM] }, order: waitsWhere(now) }] } }),
  ])
  return { ...list, waiting }
}

/** GET /fulfillment/pick-list's body (without `success` / `statusFilter`): shipments grouped by warehouse, and totals. */
export async function buildPickList(where: Prisma.ShipmentWhereInput, take: number) {
  const shipments = await loadPickShipments(where, take)
  const ctx = await lineContext(shipments)

  const byWarehouse = new Map<string, { warehouseId: string; code: string; name: string; shipments: PickShipment[] }>()
  const NO_WAREHOUSE_KEY = '__no_warehouse__'
  for (const s of shipments) {
    const key = s.warehouseId ?? NO_WAREHOUSE_KEY
    if (!byWarehouse.has(key)) {
      byWarehouse.set(key, {
        warehouseId: s.warehouseId ?? '',
        code: s.warehouse?.code ?? 'UNASSIGNED',
        name: s.warehouse?.name ?? 'No warehouse assigned',
        shipments: [],
      })
    }
    byWarehouse.get(key)!.shipments.push(s)
  }

  const warehouses = Array.from(byWarehouse.values()).map((w) => ({
    warehouseId: w.warehouseId || null,
    code: w.code,
    name: w.name,
    shipmentCount: w.shipments.length,
    shipments: w.shipments.map((s) => shipmentPickRow(s, ctx)),
  }))

  const totals = {
    warehouses: warehouses.length,
    shipments: shipments.length,
    items: shipments.reduce((s, sh) => s + sh.items.length, 0),
    units: shipments.reduce(
      (s, sh) => s + sh.items.reduce((u, it) => u + it.quantity, 0),
      0,
    ),
  }
  return { warehouses, totals }
}
