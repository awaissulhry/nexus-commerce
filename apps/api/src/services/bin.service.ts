import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * BN.2 — Bin management service.
 *
 * Public surface:
 *   createBin / updateBin / deactivateBin
 *   listBinsForLocation(locationId, { activeOnly? })  — each bin with its units, product count and top products
 *   listBinUnitsForProduct({ productId, locationId })  — one product's units per active bin (the Move picker)
 *   moveStockBetweenBins(args)
 *     Atomic transfer of N units between two bins WITHIN the same
 *     StockLocation. StockLevel total unchanged; only the per-bin
 *     ledger shifts. Records a StockMovement with binId set so the
 *     audit trail captures the move.
 *
 *   reconcileStockLevelBins(stockLevelId)
 *     Health helper: verifies sum(binQuantities) == stockLevel.quantity.
 *     Returns { match: boolean, sumOfBins, stockLevelTotal, drift }.
 */

import type { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { LocationWriteError } from './stock/location-write.service.js'
import { lockProductStock } from './stock-lock.js'

type Tx = Prisma.TransactionClient

// A refusal of the bin routes (create, update, deactivate, move, list) is a LocationWriteError: status, code and a
// plain-English sentence, which the route answers with. assignReceivedToBinInTx keeps its own errors (inbound reads them).
const noBin = () => new LocationWriteError(404, 'Bin not found', 'NO_BIN')
const noLocation = () => new LocationWriteError(404, 'Location not found', 'NO_LOCATION')

async function requireLocation(locationId: string): Promise<void> {
  if (!(await prisma.stockLocation.findUnique({ where: { id: locationId }, select: { id: true } }))) throw noLocation()
}

/**
 * A bin is a shelf in one of the business's own warehouses: a WAREHOUSE location that is not a copy of another
 * business's warehouse (shared stock). FBA, Shopify and channel-reserved locations count another system's units.
 */
async function requireOwnWarehouse(locationId: string): Promise<void> {
  const location = await prisma.stockLocation.findUnique({
    where: { id: locationId },
    select: { type: true, warehouse: { select: { sharedFromLocationId: true } } },
  })
  if (!location) throw noLocation()
  if (location.type !== 'WAREHOUSE' || location.warehouse?.sharedFromLocationId) {
    throw new LocationWriteError(409, 'Bins are made only in your own warehouses.', 'BIN_LOCATION_NOT_OWN_WAREHOUSE')
  }
}

/** A bin's capacity: empty (null) or a whole number of units from 0 up. */
function checkCapacity(capacity: unknown): void {
  if (capacity === undefined || capacity === null) return
  if (!Number.isInteger(capacity) || (capacity as number) < 0) {
    throw new LocationWriteError(400, 'The capacity must be empty or a whole number from 0 up.', 'INVALID_FIELD')
  }
}

/** Who moved units between bins when no one is signed in (a coarse API key): the route never takes a name from the body. */
export const BIN_MOVE_SYSTEM_ACTOR = 'bin-move'

async function requireBin(id: string) {
  const bin = await prisma.stockBin.findUnique({ where: { id } })
  if (!bin) throw noBin()
  return bin
}

const isUniqueClash = (error: unknown) => (error as { code?: string } | null)?.code === 'P2002'

export async function createBin(args: {
  locationId: string
  code: string
  name?: string | null
  zone?: string | null
  binType?: string | null
  capacity?: number | null
}) {
  const code = typeof args.code === 'string' ? args.code.trim() : ''
  if (!args.locationId || !code) throw new LocationWriteError(400, 'A bin needs a location and a code.', 'MISSING_FIELDS')
  checkCapacity(args.capacity)
  await requireOwnWarehouse(args.locationId)
  const taken = () => new LocationWriteError(409, `Bin code ${code} already exists in this location.`, 'BIN_CODE_TAKEN')
  if (await prisma.stockBin.findUnique({ where: { locationId_code: workspaceKey({ locationId: args.locationId, code }) }, select: { id: true } })) throw taken()
  try {
    return await prisma.stockBin.create({
      data: {
        locationId: args.locationId,
        code,
        name: args.name ?? null,
        zone: args.zone ?? null,
        binType: args.binType ?? null,
        capacity: args.capacity ?? null,
      },
    })
  } catch (error) {
    if (isUniqueClash(error)) throw taken()
    throw error
  }
}

export async function updateBin(id: string, patch: {
  name?: string | null
  zone?: string | null
  binType?: string | null
  capacity?: number | null
  /** `true` switches a switched-off bin back on. Switching off is its own route (it checks the units first). */
  isActive?: boolean
}) {
  if (patch.isActive !== undefined && patch.isActive !== true) {
    throw new LocationWriteError(400, 'A bin is switched off with POST /stock/bins/:id/deactivate.', 'USE_DEACTIVATE')
  }
  checkCapacity(patch.capacity)
  await requireBin(id)
  return prisma.stockBin.update({
    where: { id },
    data: {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.zone !== undefined ? { zone: patch.zone } : {}),
      ...(patch.binType !== undefined ? { binType: patch.binType } : {}),
      ...(patch.capacity !== undefined ? { capacity: patch.capacity } : {}),
      ...(patch.isActive === true ? { isActive: true } : {}),
    },
  })
}

export async function deactivateBin(id: string) {
  const bin = await requireBin(id)
  // Don't allow deactivating a bin that still has stock; force the
  // operator to move it first.
  const totals = await prisma.stockBinQuantity.aggregate({
    where: { binId: id },
    _sum: { quantity: true },
  })
  const units = totals._sum.quantity ?? 0
  if (units > 0) {
    throw new LocationWriteError(409, `Bin ${bin.code} still holds ${units} units: move them out first.`, 'BIN_HOLDS_UNITS')
  }
  return prisma.stockBin.update({
    where: { id },
    data: { isActive: false },
  })
}

export async function listBinsForLocation(
  locationId: string,
  args: { activeOnly?: boolean; allProducts?: boolean } = {},
) {
  await requireLocation(locationId)
  const bins = await prisma.stockBin.findMany({
    where: {
      locationId,
      ...(args.activeOnly !== false ? { isActive: true } : {}),
    },
    orderBy: [{ zone: 'asc' }, { code: 'asc' }],
    include: {
      _count: { select: { quantities: true } },
    },
  })
  // One read for every bin's units (not one per bin): summed per bin and per product.
  const rows = bins.length === 0 ? [] : await prisma.stockBinQuantity.findMany({
    where: { binId: { in: bins.map((bin) => bin.id) }, quantity: { gt: 0 } },
    select: { binId: true, quantity: true, stockLevel: { select: { productId: true, product: { select: { sku: true, name: true } } } } },
  })
  const perBin = new Map<string, Map<string, BinProduct>>()
  for (const row of rows) {
    const products = perBin.get(row.binId) ?? new Map<string, BinProduct>()
    perBin.set(row.binId, products)
    const { productId, product } = row.stockLevel
    const seen = products.get(productId)
    if (seen) seen.units += row.quantity
    else products.set(productId, { productId, sku: product?.sku ?? null, name: product?.name ?? null, units: row.quantity })
  }
  return bins.map((bin) => {
    const products = [...(perBin.get(bin.id)?.values() ?? [])]
      .sort((a, b) => b.units - a.units || (a.sku ?? '').localeCompare(b.sku ?? ''))
    return {
      ...bin,
      units: products.reduce((sum, product) => sum + product.units, 0),
      productCount: products.length,
      // ISR v2 K (SK-4a) — `allProducts`: every product in the bin (the Move picker offers each); else the top few.
      products: args.allProducts ? products : products.slice(0, TOP_PRODUCTS_PER_BIN),
    }
  })
}

/**
 * ISR v2 K (SK-4a) — the products at a location whose units are not all in a bin: on hand (its stock levels there)
 * minus the units its bins there hold (every bin, switched off too — the same basis as the bins list's units). Only
 * products with loose units, most loose first. Matched per stock level (product, variation).
 */
export async function listUnbinnedAtLocation(locationId: string | undefined) {
  if (!locationId) throw new LocationWriteError(400, 'Choose a location.', 'MISSING_FIELDS')
  await requireLocation(locationId)
  const levels = await prisma.stockLevel.findMany({
    where: { locationId, quantity: { gt: 0 } },
    select: {
      id: true, productId: true, variationId: true, quantity: true,
      product: { select: { sku: true, name: true } },
      variation: { select: { sku: true } },
      binQuantities: { where: { quantity: { gt: 0 } }, select: { quantity: true } },
    },
  })
  const items = levels
    .map((l) => {
      const inBins = l.binQuantities.reduce((t, b) => t + b.quantity, 0)
      return {
        productId: l.productId, variationId: l.variationId, sku: l.variation?.sku ?? l.product?.sku ?? null, name: l.product?.name ?? null,
        onHand: l.quantity, inBins, loose: Math.max(0, l.quantity - inBins),
      }
    })
    .filter((i) => i.loose > 0)
    .sort((a, b) => b.loose - a.loose || (a.sku ?? '').localeCompare(b.sku ?? ''))
  return { items, loose: items.reduce((t, i) => t + i.loose, 0) }
}

/** A product in a bin, for the bins list (the top few by units) and the Move picker. */
type BinProduct = { productId: string; sku: string | null; name: string | null; units: number }
const TOP_PRODUCTS_PER_BIN = 3

/**
 * The Move picker: how many units of one product (or one variation of it) each active bin of a location holds. Only
 * bins that hold some; matched like a move (`variationId` absent = the product's own row, as moveStockBetweenBins).
 */
export async function listBinUnitsForProduct(args: { productId?: string; locationId?: string; variationId?: string | null }) {
  if (!args.productId || !args.locationId) {
    throw new LocationWriteError(400, 'Choose a product and a location.', 'MISSING_FIELDS')
  }
  await requireLocation(args.locationId)
  const rows = await prisma.stockBinQuantity.findMany({
    where: {
      quantity: { gt: 0 },
      bin: { isActive: true, locationId: args.locationId },
      stockLevel: { productId: args.productId, variationId: args.variationId ?? null, locationId: args.locationId },
    },
    select: { quantity: true, bin: { select: { id: true, code: true, name: true, zone: true } } },
    orderBy: { bin: { code: 'asc' } },
  })
  return rows.map((row) => ({ binId: row.bin.id, code: row.bin.code, name: row.bin.name, zone: row.bin.zone, units: row.quantity }))
}

/**
 * Atomic bin-to-bin transfer within the same StockLocation. The total
 * StockLevel doesn't change; only the per-bin ledger shifts. Records
 * a single StockMovement (reason BIN_TRANSFER) for the audit trail.
 */
export async function moveStockBetweenBins(args: {
  productId: string
  variationId?: string | null
  fromBinId: string
  toBinId: string
  quantity: number
  actor?: string | null
  notes?: string | null
}) {
  if (!args?.productId || !args.fromBinId || !args.toBinId) {
    throw new LocationWriteError(400, 'A bin move needs a product, a bin to move from and a bin to move to.', 'MISSING_FIELDS')
  }
  if (!Number.isInteger(args.quantity) || args.quantity <= 0) {
    throw new LocationWriteError(400, 'The quantity must be a whole number above 0.', 'INVALID_QUANTITY')
  }
  if (args.fromBinId === args.toBinId) {
    throw new LocationWriteError(400, 'Pick a different bin to move to.', 'SAME_BIN')
  }
  const [fromBin, toBin] = await Promise.all([
    prisma.stockBin.findUnique({ where: { id: args.fromBinId } }),
    prisma.stockBin.findUnique({ where: { id: args.toBinId } }),
  ])
  if (!fromBin || !toBin) throw noBin()
  if (fromBin.locationId !== toBin.locationId) {
    throw new LocationWriteError(400, 'Both bins must be in the same location. Use a transfer to move stock between locations.', 'DIFFERENT_LOCATIONS')
  }
  if (!toBin.isActive) {
    throw new LocationWriteError(409, `Bin ${toBin.code} is switched off: pick an active bin.`, 'BIN_INACTIVE')
  }
  const notEnough = (has: number) =>
    new LocationWriteError(409, `Bin ${fromBin.code} holds ${has} units of this product; ${args.quantity} asked.`, 'NOT_ENOUGH_UNITS')

  return prisma.$transaction(async (tx) => {
    // The counts are read and written as absolute numbers: two moves at once (or a move and a receive into a bin, which
    // holds this lock too) would lose units without it.
    await lockProductStock(tx, [args.productId])
    const sl = await tx.stockLevel.findFirst({
      where: {
        productId: args.productId,
        variationId: args.variationId ?? null,
        locationId: fromBin.locationId,
      },
    })
    if (!sl) throw notEnough(0)

    const fromQty = await tx.stockBinQuantity.findUnique({
      where: { stockLevelId_binId: workspaceKey({ stockLevelId: sl.id, binId: args.fromBinId }) },
    })
    if (!fromQty || fromQty.quantity < args.quantity) throw notEnough(fromQty?.quantity ?? 0)

    await tx.stockBinQuantity.update({
      where: { id: fromQty.id },
      data: { quantity: fromQty.quantity - args.quantity, lastUpdatedAt: new Date() },
    })

    const existingTo = await tx.stockBinQuantity.findUnique({
      where: { stockLevelId_binId: workspaceKey({ stockLevelId: sl.id, binId: args.toBinId }) },
    })
    if (existingTo) {
      await tx.stockBinQuantity.update({
        where: { id: existingTo.id },
        data: { quantity: existingTo.quantity + args.quantity, lastUpdatedAt: new Date() },
      })
    } else {
      await tx.stockBinQuantity.create({
        data: { stockLevelId: sl.id, binId: args.toBinId, quantity: args.quantity },
      })
    }

    // Audit movement (zero-net change at StockLevel grain).
    return tx.stockMovement.create({
      data: {
        productId: args.productId,
        variationId: args.variationId ?? null,
        locationId: sl.locationId,
        fromLocationId: sl.locationId,
        toLocationId: sl.locationId,
        change: 0,
        balanceAfter: sl.quantity,
        quantityBefore: sl.quantity,
        reason: 'TRANSFER_OUT', // bin transfer reuses TRANSFER_OUT for now
        referenceType: 'BinTransfer',
        notes: args.notes ?? `Bin transfer ${fromBin.code} → ${toBin.code} (${args.quantity}u)`,
        actor: args.actor || BIN_MOVE_SYSTEM_ACTOR,
        binId: args.toBinId,
      },
    })
  })
}

/**
 * F1.13 — assign N just-received units to a bin by code.
 *
 * Called inside the inbound receive / QC release transaction, right after applyStockMovementInTx has incremented
 * StockLevel; this helper only touches the per-bin sub-grain
 * (StockBinQuantity) and decorates the receive movement with the
 * binId so the audit trail captures put-away location.
 *
 * Throws when:
 *   - the bin code doesn't exist at the given location (operator
 *     should create the bin first via /api/stock/bins)
 *   - the bin is inactive
 *   - no StockLevel exists for the product at this location (means
 *     applyStockMovement didn't run yet — caller order bug)
 */
export async function assignReceivedToBinInTx(tx: Tx, args: {
  productId: string
  variationId?: string | null
  locationId: string
  binCode: string
  quantity: number
  /** StockMovement row that recorded the receive — we update its
   *  binId for traceability. Optional: when not provided we still
   *  upsert StockBinQuantity but the audit row won't carry the bin. */
  receiveMovementId?: string
}) {
  if (args.quantity <= 0) {
    throw new Error('assignReceivedToBin: quantity must be > 0')
  }
  const code = args.binCode.trim()
  if (!code) throw new Error('assignReceivedToBin: binCode required')

  const bin = await tx.stockBin.findUnique({
    where: { locationId_code: workspaceKey({ locationId: args.locationId, code }) },
  })
  if (!bin) {
    throw new Error(
      `assignReceivedToBin: bin "${code}" does not exist at location ${args.locationId}. Create it first via POST /api/stock/bins.`,
    )
  }
  if (!bin.isActive) {
    throw new Error(`assignReceivedToBin: bin "${code}" is inactive — pick an active bin or reactivate.`)
  }

  const sl = await tx.stockLevel.findFirst({
    where: {
      productId: args.productId,
      variationId: args.variationId ?? null,
      locationId: args.locationId,
    },
    select: { id: true },
  })
  if (!sl) {
    throw new Error(
      `assignReceivedToBin: no StockLevel for product ${args.productId} at location ${args.locationId} — apply receive movement first.`,
    )
  }

  const existing = await tx.stockBinQuantity.findUnique({
    where: { stockLevelId_binId: workspaceKey({ stockLevelId: sl.id, binId: bin.id }) },
  })
  if (existing) {
    await tx.stockBinQuantity.update({
      where: { id: existing.id },
      data: {
        quantity: existing.quantity + args.quantity,
        lastUpdatedAt: new Date(),
      },
    })
  } else {
    await tx.stockBinQuantity.create({
      data: { stockLevelId: sl.id, binId: bin.id, quantity: args.quantity },
    })
  }

  if (args.receiveMovementId) {
    await tx.stockMovement.update({
      where: { id: args.receiveMovementId },
      data: { binId: bin.id },
    })
  }

  return { binId: bin.id, binCode: bin.code, quantity: args.quantity }
}

/**
 * Health helper: sum(binQuantities) for a StockLevel must equal
 * stockLevel.quantity. Drift indicates a missed bin write somewhere.
 */
export async function reconcileStockLevelBins(stockLevelId: string) {
  const sl = await prisma.stockLevel.findUnique({
    where: { id: stockLevelId },
    select: { quantity: true },
  })
  if (!sl) throw new Error('reconcileStockLevelBins: stockLevel not found')
  const sum = await prisma.stockBinQuantity.aggregate({
    where: { stockLevelId },
    _sum: { quantity: true },
  })
  const sumOfBins = sum._sum.quantity ?? 0
  return {
    stockLevelTotal: sl.quantity,
    sumOfBins,
    drift: sl.quantity - sumOfBins,
    // When drift !== 0, sumOfBins typically lags because not every
    // movement has a binId. Bins are an *optional* sub-grain; the
    // invariant we enforce in the health script is "if any bin
    // quantity exists for a StockLevel, the sum must match".
    match: sumOfBins === 0 || sumOfBins === sl.quantity,
  }
}
