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

const SHIPMENT_INCLUDE = {
  warehouse: { select: { id: true, code: true, name: true } },
  order: { select: { id: true, channel: true, channelOrderId: true, customerName: true } },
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
          select: { locationId: true, productId: true, quantity: true, available: true },
        })
      : []
  // (warehouseId, productId) → the level with the most available. When none has any, the picker still sees the
  // location code, so they know where to look.
  const stockByKey = new Map<string, { quantity: number; available: number; locationCode: string }>()
  for (const sl of stockLevels) {
    const loc = locationById.get(sl.locationId)
    if (!loc?.warehouseId) continue
    const k = stockKey(loc.warehouseId, sl.productId)
    const existing = stockByKey.get(k)
    if (!existing || (sl.available > existing.available)) {
      stockByKey.set(k, { quantity: sl.quantity, available: sl.available, locationCode: loc.code })
    }
  }
  return { productById, stockByKey }
}

const stockKey = (whId: string, pid: string) => `${whId}::${pid}`

type LineContext = Awaited<ReturnType<typeof lineContext>>

/** One shipment as the pick list shows it, its items joined to products and stock, sorted for the walk. */
function shipmentPickRow(s: PickShipment, ctx: LineContext) {
  return {
    shipmentId: s.id,
    status: s.status,
    orderId: s.orderId,
    orderRef: s.order?.channelOrderId ?? s.orderId ?? '',
    orderChannel: s.order?.channel ?? null,
    customerName: s.order?.customerName ?? null,
    createdAt: s.createdAt,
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
          weightValue: product?.weightValue ?? null,
          weightUnit: product?.weightUnit ?? null,
          quantity: it.quantity,
          location: stock
            ? {
                locationCode: stock.locationCode,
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
