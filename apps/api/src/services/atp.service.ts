/**
 * F.2 — ATP (Available-to-Promise) resolver. R.2: multi-location.
 *
 * For a batch of products, computes per-product:
 *   - leadTimeDays + leadTimeSource (which level of the supplier hierarchy
 *     supplied the value) so the UI can show "from SupplierProduct override"
 *     vs. "from Supplier default" vs. "fallback (no supplier set)"
 *   - byLocation[]: per-StockLocation breakdown with quantity / reserved /
 *     available / reorderThreshold / reorderQuantity / servesMarketplaces.
 *     Channel-specific stock pools are picked from this array via
 *     atp-channel.service.resolveStockForChannel().
 *   - totalQuantity / totalAvailable: sums across locations (the "ATP
 *     total" figures the drawer renders below the per-location list).
 *   - stockSource: 'STOCK_LEVEL' when StockLevel rows exist; 'PRODUCT_-
 *     TOTAL_STOCK_FALLBACK' for legacy products that haven't been
 *     migrated to per-location tracking. Fallback path synthesizes one
 *     row against the default warehouse (IT-MAIN) so existing
 *     recommendations don't disappear overnight; UI flags it amber.
 *   - inboundWithinLeadTime: units arriving via open InboundShipment rows
 *     before today + leadTimeDays (the only inbound that affects the
 *     immediate replenishment decision)
 *   - totalOpenInbound: all units in non-closed shipments regardless of
 *     date (information for the UI; not used in urgency math)
 *   - openShipments: minimal shipment refs so the UI can render
 *     "200 inbound from PO #1234 expected 2026-05-12"
 *   - fbaInbound: units on their way INTO Amazon FBA (shipped + receiving),
 *     read from the FBA sweep's FbaInventoryDetail INBOUND rows. They have
 *     left our warehouse and are not yet in the FBA level, so without this
 *     they would count nowhere.
 *
 * What counts as on hand (Replenishment plan R1, 2026-12-09): totalQuantity /
 * totalAvailable sum only SUPPLY_LOCATION_TYPES (our warehouses + Amazon FBA).
 * A SHOPIFY_LOCATION row is the echo of the quantity Nexus pushed to Shopify,
 * and CHANNEL_RESERVED is a slice of a warehouse: counting them would count the
 * same units twice. They stay in byLocation; their sum is mirrorAvailable.
 *
 * What counts as supply (Replenishment plan R3, 2026-12-09):
 *   - inbound shipments in OPEN_INBOUND_STATUSES that are not soft-deleted;
 *   - NOT types TRANSFER and FBA: those units still sit on one of our own
 *     shelves (inside `available`), so counting them again would double
 *     count. They stay listed in openShipments with countsAsSupply=false;
 *   - Amazon inbound only from rows synced in the last FBA_INBOUND_MAX_AGE_MS,
 *     MAX across marketplaces (Pan-EU reports one pool per marketplace).
 *   - open purchase orders (plan R2): per PO line
 *     max(0, ordered − received − remaining on its linked counted inbound line)
 *     over POs in ON_ORDER_PO_STATUSES, not deleted. The subtraction stops a PO
 *     and its receipt counting twice. DRAFT / REVIEW lines are reported as
 *     draftOnOrder and never counted (a draft may never be sent).
 *     PO date = supplierConfirmedDeliveryDate ?? expectedDeliveryDate; null
 *     counts as within the lead time (the same rule as inbound).
 *   - stock transfers in transit (Replenishment plan B8): units shipped from
 *     one of our warehouses to another and not yet received
 *     (inTransitByDestination, stock/stock-transfer.service.ts). They already
 *     left the source's StockLevel, so they are in no on-hand number: they
 *     count as incoming within the lead time, never as on hand or available.
 *     Destinations are WAREHOUSE only; FBA-bound units go through Send to FBA
 *     and count as fbaInbound. A transfer never changes the product's supply.
 *
 * Lead-time resolution precedence:
 *   1. SupplierProduct.leadTimeDaysOverride
 *   2. Supplier.leadTimeDays
 *   3. DEFAULT_LEAD_TIME_DAYS = 14
 *
 * Pre-R.2 ATP read Product.totalStock exclusively. Post-R.2 it reads
 * StockLevel — fixing the bug where a "47 units in stock" recommendation
 * was misleading when those 47 sat at Riccione while Amazon-FBA was
 * empty. Legacy callers can still consume `totalAvailable` (additive,
 * non-breaking).
 */

import prisma from '../db.js'
import type { InboundStatus } from '@prisma/client'
import type { AtpLocationRow } from './atp-channel.service.js'
import { inTransitByDestination } from './stock/stock-transfer.service.js'

export const DEFAULT_LEAD_TIME_DAYS = 14

export type LeadTimeSource =
  | 'SUPPLIER_PRODUCT_OVERRIDE'
  | 'SUPPLIER_DEFAULT'
  | 'FALLBACK'

export type StockSource = 'STOCK_LEVEL' | 'PRODUCT_TOTAL_STOCK_FALLBACK'

export interface OpenInboundShipmentRef {
  shipmentId: string
  type: string
  status: string
  expectedAt: Date | null
  remainingUnits: number
  reference: string | null
  /** False for TRANSFER / FBA shipments: listed, never counted as supply. */
  countsAsSupply: boolean
}

export interface OpenPurchaseOrderRef {
  purchaseOrderId: string
  poNumber: string
  status: string
  /** Null: a draft nobody can send yet (order-gap.ts: it covers no need). */
  supplierId: string | null
  expectedAt: Date | null
  remainingUnits: number
  /** False for DRAFT / REVIEW: shown, never counted as supply. */
  countsAsSupply: boolean
}

export interface ProductAtp {
  productId: string
  sku: string

  // R.2 — per-location breakdown
  byLocation: AtpLocationRow[]
  totalQuantity: number
  totalAvailable: number
  /** Available units in SHOPIFY_LOCATION / CHANNEL_RESERVED rows: shown, never counted. */
  mirrorAvailable: number
  stockSource: StockSource

  // Lead time
  leadTimeDays: number
  leadTimeSource: LeadTimeSource

  // Inbound
  inboundWithinLeadTime: number
  totalOpenInbound: number
  openShipments: OpenInboundShipmentRef[]

  // Stock transfers between our warehouses, shipped and not yet received
  // (plan B8). Included in inboundWithinLeadTime and totalOpenInbound.
  transferInTransit: number
  transfersInTransit: Array<{ destinationLocationId: string; units: number }>

  // Amazon FBA inbound (shipped + receiving), see the file header.
  fbaInbound: number
  /** True when the product has Amazon inbound rows that were too old to count. */
  fbaInboundStale: boolean

  // Open purchase orders, see the file header.
  onOrderWithinLeadTime: number
  totalOnOrder: number
  draftOnOrder: number
  openPurchaseOrders: OpenPurchaseOrderRef[]
}

interface ResolveAtpArgs {
  /** Products to resolve. We need both id and sku because lead-time data
   *  joins on productId but inbound items link via sku (sku is always
   *  populated; productId on InboundShipmentItem can be null). */
  products: Array<{ id: string; sku: string; totalStock?: number | null }>
}

/** Inbound shipment statuses whose remaining units are still to come. */
export const OPEN_INBOUND_STATUSES: InboundStatus[] = [
  'DRAFT',
  'SUBMITTED',
  'IN_TRANSIT',
  'ARRIVED',
  'RECEIVING',
  'PARTIALLY_RECEIVED',
]

/** PO statuses whose open lines count as on order (the spend is decided). */
export const ON_ORDER_PO_STATUSES = ['APPROVED', 'SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL'] as const
/** PO statuses that are still drafts: shown, never counted, they block a second draft. */
export const DRAFT_PO_STATUSES = ['DRAFT', 'REVIEW'] as const

/** Location types whose units are ours to sell: they make the on-hand totals. */
export const SUPPLY_LOCATION_TYPES = new Set<string>(['WAREHOUSE', 'AMAZON_FBA'])

/** Inbound types whose units are still on one of our own shelves. */
const NON_SUPPLY_INBOUND_TYPES = new Set(['TRANSFER', 'FBA'])

/** Amazon inbound rows older than this no longer count (the FBA sweep stopped). */
export const FBA_INBOUND_MAX_AGE_MS = 48 * 60 * 60 * 1000

/** Shipped + receiving units of one FbaInventoryDetail INBOUND row. `working`
 *  units are still being packed in our warehouse, so they do not count. */
function fbaInboundUnitsOf(rawData: unknown): number {
  if (!rawData || typeof rawData !== 'object') return 0
  const r = rawData as Record<string, unknown>
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
  return n(r.shipped) + n(r.receiving)
}

export async function resolveAtp(
  args: ResolveAtpArgs,
): Promise<Map<string, ProductAtp>> {
  const out = new Map<string, ProductAtp>()
  if (args.products.length === 0) return out

  const productIds = args.products.map((p) => p.id)
  const skus = args.products.map((p) => p.sku)

  // ── Lead time resolution ────────────────────────────────────────
  const rules = await prisma.replenishmentRule.findMany({
    where: { productId: { in: productIds } },
    select: { productId: true, preferredSupplierId: true },
  })
  const supplierIds = [
    ...new Set(rules.map((r) => r.preferredSupplierId).filter(Boolean) as string[]),
  ]
  const [supplierProducts, suppliers] =
    supplierIds.length > 0
      ? await Promise.all([
          prisma.supplierProduct.findMany({
            where: {
              supplierId: { in: supplierIds },
              productId: { in: productIds },
            },
            select: { supplierId: true, productId: true, leadTimeDaysOverride: true },
          }),
          prisma.supplier.findMany({
            where: { id: { in: supplierIds } },
            select: { id: true, leadTimeDays: true },
          }),
        ])
      : [[], []]

  const supplierById = new Map(suppliers.map((s) => [s.id, s.leadTimeDays]))
  const supplierProductByKey = new Map(
    supplierProducts.map((sp) => [
      `${sp.supplierId}:${sp.productId}`,
      sp.leadTimeDaysOverride,
    ]),
  )
  const ruleByProductId = new Map(rules.map((r) => [r.productId, r]))

  // ── R.2: Per-location stock ─────────────────────────────────────
  // One query pulls every StockLevel for these products with the
  // location joined, indexed scan on (productId).
  const stockLevels = await prisma.stockLevel.findMany({
    where: { productId: { in: productIds } },
    select: {
      locationId: true,
      productId: true,
      quantity: true,
      reserved: true,
      available: true,
      reorderThreshold: true,
      reorderQuantity: true,
      location: {
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          servesMarketplaces: true,
          isActive: true,
        },
      },
    },
  })

  // Index by productId. Skip rows whose location is inactive — the
  // operator may still be transitioning a warehouse out of service.
  const locationsByProductId = new Map<string, AtpLocationRow[]>()
  for (const sl of stockLevels) {
    if (!sl.location.isActive) continue
    const list = locationsByProductId.get(sl.productId) ?? []
    list.push({
      locationId: sl.location.id,
      locationCode: sl.location.code,
      locationName: sl.location.name,
      locationType: sl.location.type as AtpLocationRow['locationType'],
      servesMarketplaces: sl.location.servesMarketplaces,
      quantity: sl.quantity,
      reserved: sl.reserved,
      available: sl.available,
    })
    locationsByProductId.set(sl.productId, list)
  }

  // Default warehouse for legacy fallback (Product.totalStock without
  // any StockLevel rows).
  const defaultWarehouse = await prisma.stockLocation.findFirst({
    where: { type: 'WAREHOUSE', isActive: true },
    orderBy: [
      // IT-MAIN-first heuristic: order by code so 'IT-MAIN' sorts at
      // top of common Italian-warehouse codenames.
      { code: 'asc' },
    ],
    select: { id: true, code: true, name: true, type: true, servesMarketplaces: true },
  })

  // ── Inbound stock ──────────────────────────────────────────────
  const inboundItems = await prisma.inboundShipmentItem.findMany({
    where: {
      sku: { in: skus },
      inboundShipment: {
        status: { in: OPEN_INBOUND_STATUSES }, deletedAt: null,
        // An order that was cancelled or deleted delivers nothing. Its delivery counted until 2026-12-24 when it was left
        // open. Goods that already left the supplier do come, so those still count.
        NOT: { status: { in: ['DRAFT', 'SUBMITTED'] }, purchaseOrder: { is: { OR: [{ status: 'CANCELLED' }, { deletedAt: { not: null } }] } } },
      },
    },
    select: {
      sku: true,
      quantityExpected: true,
      quantityReceived: true,
      purchaseOrderItemId: true,
      inboundShipment: {
        select: { id: true, type: true, status: true, expectedAt: true, reference: true },
      },
    },
  })

  const inboundBySku = new Map<
    string,
    Array<{
      remaining: number
      shipment: { id: string; type: string; status: string; expectedAt: Date | null; reference: string | null }
    }>
  >()
  // Remaining units on counted inbound lines, per PO line they came from.
  const inboundRemainingByPoItem = new Map<string, number>()
  for (const item of inboundItems) {
    const remaining = Math.max(0, item.quantityExpected - item.quantityReceived)
    if (remaining === 0) continue
    if (item.purchaseOrderItemId && !NON_SUPPLY_INBOUND_TYPES.has(item.inboundShipment.type)) {
      inboundRemainingByPoItem.set(
        item.purchaseOrderItemId,
        (inboundRemainingByPoItem.get(item.purchaseOrderItemId) ?? 0) + remaining,
      )
    }
    const arr = inboundBySku.get(item.sku) ?? []
    arr.push({ remaining, shipment: item.inboundShipment })
    inboundBySku.set(item.sku, arr)
  }

  // ── Stock transfers in transit (plan B8) ────────────────────────
  const transitByProduct = new Map<string, Map<string, number>>()
  for (const row of await inTransitByDestination(prisma, { productIds })) {
    if (row.units <= 0) continue
    const byDestination = transitByProduct.get(row.productId) ?? new Map<string, number>()
    byDestination.set(row.destinationLocationId, (byDestination.get(row.destinationLocationId) ?? 0) + row.units)
    transitByProduct.set(row.productId, byDestination)
  }

  // ── Open purchase orders ───────────────────────────────────────
  const poItems = await prisma.purchaseOrderItem.findMany({
    where: {
      sku: { in: skus },
      purchaseOrder: { status: { in: [...ON_ORDER_PO_STATUSES, ...DRAFT_PO_STATUSES] }, deletedAt: null },
    },
    select: {
      id: true,
      sku: true,
      quantityOrdered: true,
      quantityReceived: true,
      quantityCancelled: true,
      purchaseOrder: {
        select: { id: true, poNumber: true, status: true, supplierId: true, expectedDeliveryDate: true, supplierConfirmedDeliveryDate: true },
      },
    },
  })
  const poItemsBySku = new Map<string, typeof poItems>()
  for (const item of poItems) {
    const arr = poItemsBySku.get(item.sku) ?? []
    arr.push(item)
    poItemsBySku.set(item.sku, arr)
  }

  // ── Amazon FBA inbound ─────────────────────────────────────────
  // One pooled row per (seller SKU, marketplace), centre 'ALL'. Sum the
  // seller SKUs inside a marketplace, then take the MAX across
  // marketplaces: a Pan-EU pool is reported once per marketplace.
  const now = Date.now()
  const fbaRows = await prisma.fbaInventoryDetail.findMany({
    where: { productId: { in: productIds }, condition: 'INBOUND', fulfillmentCenterId: 'ALL' },
    select: { productId: true, marketplaceId: true, rawData: true, lastSyncedAt: true },
  })
  const fbaByProduct = new Map<string, { byMarketplace: Map<string, number>; stale: boolean }>()
  for (const row of fbaRows) {
    if (!row.productId) continue
    const entry = fbaByProduct.get(row.productId) ?? { byMarketplace: new Map<string, number>(), stale: false }
    if (now - row.lastSyncedAt.getTime() > FBA_INBOUND_MAX_AGE_MS) {
      entry.stale = true
    } else {
      const units = fbaInboundUnitsOf(row.rawData)
      entry.byMarketplace.set(row.marketplaceId, (entry.byMarketplace.get(row.marketplaceId) ?? 0) + units)
    }
    fbaByProduct.set(row.productId, entry)
  }

  // ── Compose per-product ATP ────────────────────────────────────
  for (const p of args.products) {
    const rule = ruleByProductId.get(p.id)
    const supplierId = rule?.preferredSupplierId ?? null

    let leadTimeDays = DEFAULT_LEAD_TIME_DAYS
    let leadTimeSource: LeadTimeSource = 'FALLBACK'

    if (supplierId) {
      const override = supplierProductByKey.get(`${supplierId}:${p.id}`)
      if (override != null) {
        leadTimeDays = override
        leadTimeSource = 'SUPPLIER_PRODUCT_OVERRIDE'
      } else {
        const supplierDefault = supplierById.get(supplierId)
        if (supplierDefault != null) {
          leadTimeDays = supplierDefault
          leadTimeSource = 'SUPPLIER_DEFAULT'
        }
      }
    }

    // R.2 — stock breakdown with legacy fallback
    let byLocation = locationsByProductId.get(p.id) ?? []
    let stockSource: StockSource = 'STOCK_LEVEL'

    if (byLocation.length === 0 && (p.totalStock ?? 0) > 0 && defaultWarehouse) {
      // Legacy product: synthesize a single row against the default
      // warehouse so existing recommendations don't disappear. UI
      // flags this with an amber warning.
      byLocation = [{
        locationId: defaultWarehouse.id,
        locationCode: defaultWarehouse.code,
        locationName: defaultWarehouse.name,
        locationType: defaultWarehouse.type as AtpLocationRow['locationType'],
        servesMarketplaces: defaultWarehouse.servesMarketplaces,
        quantity: p.totalStock!,
        reserved: 0,
        available: p.totalStock!,
      }]
      stockSource = 'PRODUCT_TOTAL_STOCK_FALLBACK'
    }

    const supplyRows = byLocation.filter((r) => SUPPLY_LOCATION_TYPES.has(r.locationType))
    const totalQuantity = supplyRows.reduce((s, r) => s + r.quantity, 0)
    const totalAvailable = supplyRows.reduce((s, r) => s + r.available, 0)
    const mirrorAvailable = byLocation
      .filter((r) => !SUPPLY_LOCATION_TYPES.has(r.locationType))
      .reduce((s, r) => s + r.available, 0)

    // Inbound
    const leadTimeCutoff = now + leadTimeDays * 86400000
    const inboundList = inboundBySku.get(p.sku) ?? []
    let inboundWithinLeadTime = 0
    let totalOpenInbound = 0
    const openShipments: OpenInboundShipmentRef[] = []

    for (const entry of inboundList) {
      const countsAsSupply = !NON_SUPPLY_INBOUND_TYPES.has(entry.shipment.type)
      if (countsAsSupply) {
        totalOpenInbound += entry.remaining
        const within =
          entry.shipment.expectedAt == null ||
          entry.shipment.expectedAt.getTime() <= leadTimeCutoff
        if (within) inboundWithinLeadTime += entry.remaining
      }

      openShipments.push({
        shipmentId: entry.shipment.id,
        type: entry.shipment.type,
        status: entry.shipment.status,
        expectedAt: entry.shipment.expectedAt,
        remainingUnits: entry.remaining,
        reference: entry.shipment.reference,
        countsAsSupply,
      })
    }

    const transit = transitByProduct.get(p.id)
    const transfersInTransit = transit
      ? [...transit.entries()].map(([destinationLocationId, units]) => ({ destinationLocationId, units }))
      : []
    const transferInTransit = transfersInTransit.reduce((sum, t) => sum + t.units, 0)
    inboundWithinLeadTime += transferInTransit
    totalOpenInbound += transferInTransit

    const fba = fbaByProduct.get(p.id)
    const fbaInbound = fba ? Math.max(0, ...fba.byMarketplace.values()) : 0

    // Open purchase orders
    let onOrderWithinLeadTime = 0
    let totalOnOrder = 0
    let draftOnOrder = 0
    const poRefs = new Map<string, OpenPurchaseOrderRef>()
    for (const line of poItemsBySku.get(p.sku) ?? []) {
      const po = line.purchaseOrder
      const isDraft = (DRAFT_PO_STATUSES as readonly string[]).includes(po.status)
      // Inbound close short: units closed short (quantityCancelled) will not come, so they are not on order.
      const open = Math.max(0, line.quantityOrdered - line.quantityReceived - (line.quantityCancelled ?? 0))
      const remaining = isDraft ? open : Math.max(0, open - (inboundRemainingByPoItem.get(line.id) ?? 0))
      if (remaining === 0) continue
      const expectedAt = po.supplierConfirmedDeliveryDate ?? po.expectedDeliveryDate ?? null
      if (isDraft) {
        draftOnOrder += remaining
      } else {
        totalOnOrder += remaining
        if (expectedAt == null || expectedAt.getTime() <= leadTimeCutoff) onOrderWithinLeadTime += remaining
      }
      const ref = poRefs.get(po.id) ?? {
        purchaseOrderId: po.id,
        poNumber: po.poNumber,
        status: po.status,
        supplierId: po.supplierId,
        expectedAt,
        remainingUnits: 0,
        countsAsSupply: !isDraft,
      }
      ref.remainingUnits += remaining
      poRefs.set(po.id, ref)
    }

    out.set(p.id, {
      productId: p.id,
      sku: p.sku,
      byLocation,
      totalQuantity,
      totalAvailable,
      mirrorAvailable,
      stockSource,
      leadTimeDays,
      leadTimeSource,
      inboundWithinLeadTime,
      totalOpenInbound,
      openShipments,
      transferInTransit,
      transfersInTransit,
      fbaInbound,
      fbaInboundStale: fba?.stale ?? false,
      onOrderWithinLeadTime,
      totalOnOrder,
      draftOnOrder,
      openPurchaseOrders: [...poRefs.values()],
    })
  }

  return out
}
