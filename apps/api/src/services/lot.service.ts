import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * L.2 — Lot tracking service.
 *
 * Public surface:
 *   createLotInTx(tx, args)
 *     Inbound-receive helper. Inserts a Lot row inside the caller's
 *     outer transaction so the lot, its origin StockMovement, and any
 *     paired StockCostLayer all roll back together if anything fails.
 *
 *   traceLotForward(lotId)
 *     Returns every StockMovement where lotId matches — i.e. which
 *     orders / shipments / returns touched this manufacturing batch.
 *     Powers the recall workflow's "affected orders" report.
 *
 *   traceLotBackward(lotId)
 *     Returns the origin: receive movement, inbound shipment, PO.
 *     Powers "where did this batch come from" lookups when a supplier
 *     issues a recall and we need to know if we ever received it.
 *
 *   pickLotsForConsume(args)
 *     FEFO selection plan: returns (lotId, qty) pairs in
 *     expiresAt ASC, receivedAt ASC order until the requested quantity
 *     is covered. Caller can iterate the plan and call applyStockMovement
 *     per lot. Pure read; no DB writes.
 *
 *   decrementLotInTx(tx, lotId, qty)
 *     Drop unitsRemaining by qty inside the caller's tx. Throws if
 *     decrement would breach the unitsRemaining >= 0 CHECK or exceed
 *     the current remaining count.
 */

import type { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { PRODUCT_PHOTO } from './stock/product-photo.js'

type Tx = Prisma.TransactionClient

export interface CreateLotArgs {
  productId: string
  variationId?: string | null
  lotNumber: string
  unitsReceived: number
  receivedAt?: Date
  expiresAt?: Date | null
  /** Backward-trace links. All optional; populate whichever is known
   *  at the receive site. */
  originPoId?: string | null
  originInboundShipmentId?: string | null
  originStockMovementId?: string | null
  supplierLotRef?: string | null
  notes?: string | null
}

export async function createLotInTx(tx: Tx, args: CreateLotArgs) {
  if (!args.lotNumber?.trim()) {
    throw new Error('createLot: lotNumber is required')
  }
  if (args.unitsReceived <= 0) {
    throw new Error('createLot: unitsReceived must be > 0')
  }
  return tx.lot.create({
    data: {
      productId: args.productId,
      variationId: args.variationId ?? null,
      lotNumber: args.lotNumber.trim(),
      unitsReceived: args.unitsReceived,
      unitsRemaining: args.unitsReceived,
      receivedAt: args.receivedAt ?? new Date(),
      expiresAt: args.expiresAt ?? null,
      originPoId: args.originPoId ?? null,
      originInboundShipmentId: args.originInboundShipmentId ?? null,
      originStockMovementId: args.originStockMovementId ?? null,
      supplierLotRef: args.supplierLotRef ?? null,
      notes: args.notes ?? null,
    },
  })
}

export async function createLot(args: CreateLotArgs) {
  return prisma.$transaction(async (tx) => createLotInTx(tx, args))
}

/**
 * L.11 — Upsert helper for the inbound receive flow. If a lot row
 * already exists for (productId, lotNumber), bumps unitsReceived and
 * unitsRemaining by the delta. Otherwise inserts a new row with the
 * full origin chain (PO + inbound shipment + stock movement).
 *
 * Why upsert: a single supplier batch can ship across multiple
 * inbound containers; the operator records each receive with the same
 * batch label. The unique (productId, lotNumber) constraint blocks
 * naive insert; this helper resolves correctly.
 *
 * Returns { lot, isNew } so callers can audit-log accordingly.
 */
export async function receiveIntoLotInTx(tx: Tx, args: {
  productId: string
  variationId?: string | null
  lotNumber: string
  unitsAdded: number
  /** When upserting, expiresAt + supplierLotRef are set ONLY if the
   *  lot row is newly created. The first receive establishes them;
   *  subsequent receives don't overwrite (would discard operator
   *  intent on the original receive). */
  expiresAt?: Date | null
  supplierLotRef?: string | null
  /** Origin links — populated on every receive into a lot, but only
   *  if the field is currently null (first-receive wins). */
  originPoId?: string | null
  originInboundShipmentId?: string | null
  originStockMovementId?: string | null
  notes?: string | null
}): Promise<{ lot: Awaited<ReturnType<typeof tx.lot.findUnique>>; isNew: boolean }> {
  if (!args.lotNumber?.trim()) throw new Error('receiveIntoLot: lotNumber is required')
  if (args.unitsAdded <= 0) throw new Error('receiveIntoLot: unitsAdded must be > 0')

  const existing = await tx.lot.findUnique({
    where: { productId_lotNumber: workspaceKey({ productId: args.productId, lotNumber: args.lotNumber.trim() }) },
  })

  if (existing) {
    const updated = await tx.lot.update({
      where: { id: existing.id },
      data: {
        unitsReceived: existing.unitsReceived + args.unitsAdded,
        unitsRemaining: existing.unitsRemaining + args.unitsAdded,
        // First-receive-wins for origin fields when the prior receive
        // didn't capture them.
        originPoId: existing.originPoId ?? args.originPoId ?? null,
        originInboundShipmentId: existing.originInboundShipmentId ?? args.originInboundShipmentId ?? null,
        originStockMovementId: existing.originStockMovementId ?? args.originStockMovementId ?? null,
      },
    })
    return { lot: updated, isNew: false }
  }

  const created = await tx.lot.create({
    data: {
      productId: args.productId,
      variationId: args.variationId ?? null,
      lotNumber: args.lotNumber.trim(),
      unitsReceived: args.unitsAdded,
      unitsRemaining: args.unitsAdded,
      expiresAt: args.expiresAt ?? null,
      supplierLotRef: args.supplierLotRef ?? null,
      originPoId: args.originPoId ?? null,
      originInboundShipmentId: args.originInboundShipmentId ?? null,
      originStockMovementId: args.originStockMovementId ?? null,
      notes: args.notes ?? null,
    },
  })
  return { lot: created, isNew: true }
}

/** The lots list of Stock › Lots: soonest expiry first (no expiry last), then the oldest. */
export async function listLots(args: { productId?: string; activeOnly?: boolean; expiringWithinDays?: number | null; lotNumber?: string; limit?: number } = {}) {
  return prisma.lot.findMany({
    where: {
      ...(args.productId ? { productId: args.productId } : {}),
      ...(args.lotNumber ? { lotNumber: { equals: args.lotNumber.trim(), mode: 'insensitive' } } : {}),
      ...(args.activeOnly !== false ? { unitsRemaining: { gt: 0 } } : {}),
      ...(args.expiringWithinDays != null ? { expiresAt: { not: null, lte: new Date(Date.now() + args.expiringWithinDays * 86400_000) } } : {}),
    },
    orderBy: [{ expiresAt: 'asc' }, { receivedAt: 'asc' }],
    take: Math.min(500, Math.max(1, args.limit ?? 100)),
    include: {
      product: { select: { id: true, sku: true, name: true, amazonAsin: true, ...PRODUCT_PHOTO } },
      variation: { select: { id: true, sku: true } },
    },
  })
}

/** The lots an order's stock movements name: which batch went to this order. */
export async function listLotsOfOrder(orderId: string) {
  const rows = await prisma.stockMovement.findMany({
    where: { orderId, lotId: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: { change: true, reason: true, createdAt: true, lot: { select: { id: true, lotNumber: true, product: { select: { id: true, sku: true } } } } },
  })
  return rows.flatMap((r) => (r.lot ? [{ ...r, lot: r.lot }] : []))
}

/**
 * Forward trace — every movement that touched this lot. Used by the
 * recall workflow to enumerate orders / shipments / returns.
 */
export async function traceLotForward(lotId: string) {
  const lot = await prisma.lot.findUnique({
    where: { id: lotId },
    include: {
      product: { select: { id: true, sku: true, name: true } },
      variation: { select: { id: true, sku: true } },
    },
  })
  if (!lot) return null

  const movements = await prisma.stockMovement.findMany({
    where: { lotId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, createdAt: true, change: true, balanceAfter: true,
      reason: true, referenceType: true, referenceId: true,
      orderId: true, shipmentId: true, returnId: true,
      locationId: true, actor: true, notes: true,
    },
  })

  // Group by reference for the affected-orders summary.
  const orderIds = Array.from(new Set(movements.map((m) => m.orderId).filter((x): x is string => !!x)))
  const shipmentIds = Array.from(new Set(movements.map((m) => m.shipmentId).filter((x): x is string => !!x)))
  const returnIds = Array.from(new Set(movements.map((m) => m.returnId).filter((x): x is string => !!x)))

  return { lot, movements, affected: { orderIds, shipmentIds, returnIds } }
}

/**
 * Backward trace — where did this lot come from. Returns the origin
 * StockMovement (the receive), the inbound shipment ref, and the PO ref.
 * Used when a supplier issues a recall and we need to confirm we received
 * the affected batch.
 */
export async function traceLotBackward(lotId: string) {
  const lot = await prisma.lot.findUnique({
    where: { id: lotId },
    include: {
      originMovement: {
        select: {
          id: true, createdAt: true, change: true, reason: true,
          referenceType: true, referenceId: true, actor: true, notes: true,
        },
      },
      product: { select: { id: true, sku: true, name: true } },
    },
  })
  if (!lot) return null
  return {
    lot,
    originReceiveMovement: lot.originMovement,
    originPoId: lot.originPoId,
    originInboundShipmentId: lot.originInboundShipmentId,
    supplierLotRef: lot.supplierLotRef,
  }
}

export interface PickLotsArgs {
  productId: string
  variationId?: string | null
  /** Quantity required from lots. Plan returns at most this many units;
   *  if total available < required, the plan is short and the caller
   *  must decide whether to allow non-lot stock to cover the rest. */
  quantity: number
}

export interface LotPickEntry {
  lotId: string
  lotNumber: string
  qty: number
  expiresAt: Date | null
  receivedAt: Date
}

export interface LotPickPlan {
  entries: LotPickEntry[]
  /** Sum of entries[].qty. <= requested quantity. */
  totalAllocated: number
  /** Requested quantity minus totalAllocated. Caller decides what to
   *  do with the remainder (allow non-lot consume, fail, etc). */
  shortfall: number
}

/**
 * FEFO pick plan — pure read. Picks lots in expiresAt ASC, receivedAt
 * ASC order until the requested quantity is covered or all lots with
 * remaining stock are consumed. Lots without expiresAt sort to the
 * end (treated as "never expire", picked only after dated lots).
 *
 * L.4 — lots with an OPEN recall are excluded so recalled units stop
 * being allocated as soon as the recall opens. They stay queryable for
 * the affected-orders report but never enter the consume plan.
 */
export async function pickLotsForConsume(args: PickLotsArgs, db: Tx = prisma): Promise<LotPickPlan> {
  const { productId, variationId, quantity } = args
  if (quantity <= 0) {
    return { entries: [], totalAllocated: 0, shortfall: 0 }
  }
  const available = await db.lot.findMany({
    where: {
      productId,
      ...(variationId !== undefined ? { variationId } : {}),
      unitsRemaining: { gt: 0 },
      // L.4 — exclude lots with any OPEN recall.
      recalls: { none: { status: 'OPEN' } },
    },
    orderBy: [
      // Postgres orders NULLs last by default for ASC, which matches
      // FEFO semantics: dated lots first, undated trailing.
      { expiresAt: 'asc' },
      { receivedAt: 'asc' },
    ],
    select: {
      id: true, lotNumber: true, unitsRemaining: true,
      expiresAt: true, receivedAt: true,
    },
  })

  const entries: LotPickEntry[] = []
  let remaining = quantity
  for (const lot of available) {
    if (remaining <= 0) break
    const take = Math.min(remaining, lot.unitsRemaining)
    entries.push({
      lotId: lot.id,
      lotNumber: lot.lotNumber,
      qty: take,
      expiresAt: lot.expiresAt,
      receivedAt: lot.receivedAt,
    })
    remaining -= take
  }
  const totalAllocated = entries.reduce((s, e) => s + e.qty, 0)
  return { entries, totalAllocated, shortfall: quantity - totalAllocated }
}

/**
 * Decrement a lot's unitsRemaining by qty. Caller passes the outer tx
 * so the decrement rolls back with the surrounding stock movement.
 *
 * Throws if:
 *   - lot not found
 *   - qty < 0
 *   - decrement would breach the DB CHECK (unitsRemaining >= 0)
 *
 * The CHECK is the safety net; this app-layer guard gives a clearer
 * error message at the call site.
 */
/**
 * L.4 — Open a recall on a lot. Idempotent: if an OPEN recall already
 * exists for this lot, returns it instead of creating a duplicate
 * (the partial unique index would reject the second insert anyway,
 * but we surface a clearer error to the caller).
 *
 * Side effect: subsequent FEFO consume picks skip this lot until the
 * recall is closed.
 */
export async function openRecall(args: {
  lotId: string
  reason: string
  openedBy?: string | null
  notes?: string | null
}) {
  if (!args.reason?.trim()) {
    throw new Error('openRecall: reason is required')
  }
  const existing = await prisma.lotRecall.findFirst({
    where: { lotId: args.lotId, status: 'OPEN' },
  })
  if (existing) {
    return { recall: existing, alreadyOpen: true as const }
  }
  const recall = await prisma.lotRecall.create({
    data: {
      lotId: args.lotId,
      reason: args.reason.trim(),
      status: 'OPEN',
      openedBy: args.openedBy ?? null,
      notes: args.notes ?? null,
    },
  })
  return { recall, alreadyOpen: false as const }
}

/**
 * L.4 — Close an open recall. Returns the updated row. Throws if the
 * recall doesn't exist or is already CLOSED.
 */
export async function closeRecall(args: {
  recallId: string
  closedBy?: string | null
  notes?: string | null
}) {
  const existing = await prisma.lotRecall.findUnique({
    where: { id: args.recallId },
  })
  if (!existing) throw new Error(`closeRecall: recall ${args.recallId} not found`)
  if (existing.status === 'CLOSED') {
    return { recall: existing, alreadyClosed: true as const }
  }
  const recall = await prisma.lotRecall.update({
    where: { id: args.recallId },
    data: {
      status: 'CLOSED',
      closedAt: new Date(),
      closedBy: args.closedBy ?? null,
      notes: args.notes ?? existing.notes,
    },
  })
  return { recall, alreadyClosed: false as const }
}

/**
 * L.15 — Release every open StockReservation on the product whose lot
 * is being recalled. Operationally cautious: reservations don't carry
 * lotId, so we can't selectively release only against the recalled
 * lot. The conservative move is "release all on the product" — better
 * to over-release than over-ship potentially-recalled units.
 *
 * Caller passes the recall id; we look up the lot's product and
 * release every reservation where releasedAt + consumedAt are both
 * null. Returns the count released.
 *
 * The recall doesn't auto-fire this — it's an operator action from
 * the recall detail page, intentional and confirmable.
 */
export async function releaseReservationsForRecall(args: {
  recallId: string
  actor?: string | null
}): Promise<{ released: number; productId: string }> {
  const recall = await prisma.lotRecall.findUnique({
    where: { id: args.recallId },
    include: { lot: { select: { productId: true } } },
  })
  if (!recall) throw new Error(`releaseReservationsForRecall: recall ${args.recallId} not found`)

  const open = await prisma.stockReservation.findMany({
    where: {
      releasedAt: null,
      consumedAt: null,
      stockLevel: { productId: recall.lot.productId },
    },
    select: { id: true },
  })

  const { releaseReservation } = await import('./stock-level.service.js')
  let released = 0
  for (const r of open) {
    try {
      await releaseReservation(r.id, {
        actor: args.actor ?? 'recall-release',
        reason: `Recall ${args.recallId} — operator-initiated bulk release`,
      })
      released++
    } catch {
      // best-effort; concurrent consume can race the release
    }
  }
  return { released, productId: recall.lot.productId }
}

/**
 * L.7 — Get a single recall by id. Returns null when the recall
 * doesn't exist. Used by the detail page so it doesn't have to
 * list-and-filter via the L.4 listRecalls endpoint.
 */
export async function getRecall(recallId: string) {
  return prisma.lotRecall.findUnique({
    where: { id: recallId },
    include: {
      lot: {
        include: {
          product: { select: { id: true, sku: true, name: true, ...PRODUCT_PHOTO } },
        },
      },
    },
  })
}

/**
 * L.4 — List recalls. Filter by status (default OPEN-only) so the
 * recall dashboard surface defaults to "what needs attention".
 */
export async function listRecalls(args: {
  status?: 'OPEN' | 'CLOSED' | 'ALL'
  productId?: string
  limit?: number
} = {}) {
  const status = args.status ?? 'OPEN'
  const limit = Math.min(500, Math.max(1, args.limit ?? 100))
  return prisma.lotRecall.findMany({
    where: {
      ...(status === 'ALL' ? {} : { status }),
      ...(args.productId ? { lot: { productId: args.productId } } : {}),
    },
    orderBy: [{ status: 'asc' }, { openedAt: 'desc' }],
    take: limit,
    include: {
      lot: {
        include: {
          product: { select: { id: true, sku: true, name: true, ...PRODUCT_PHOTO } },
        },
      },
    },
  })
}

/**
 * L.9 — Auto-FEFO consume wrapper. Picks lots in expiresAt-ASC order
 * and fans out one applyStockMovement per lot so each consume row
 * carries its own lotId. Existing callers stay on plain
 * applyStockMovement — adopt this wrapper when the call site needs
 * lot-aware allocation (order ship, FBM consume, transfer-out).
 *
 * Behavior:
 *   - No lots exist for the product → falls back to single
 *     applyStockMovement (lotId omitted). Net behavior unchanged.
 *   - Lots cover the full quantity → returns N movements, one per
 *     picked lot. Sum of |change| equals requested quantity.
 *   - Lots short of full quantity → throws unless allowShortfall is
 *     set. Default is throw — caller decides whether to allow non-lot
 *     stock to make up the difference. allowShortfall=true emits the
 *     remaining qty as a single non-lot movement.
 *
 * Returns the list of per-lot StockMovement ids in pick order.
 *
 * Atomic (AE.1): without `tx` the wrapper opens ONE transaction, locks the
 * product, picks lots and writes every movement inside it, so all per-lot
 * decrements + the StockLevel/Product cascade commit or roll back together.
 * (Before AE.1 this note claimed that while each movement committed on its
 * own.) Callers that own a transaction pass `tx` and run
 * `afterStockMovementCommit` for each `committed` result after their commit.
 */
export async function consumeWithFefo(args: {
  productId: string
  variationId?: string | null
  /** Positive number; consume amount. The wrapper translates to
   *  negative applyStockMovement.change values. */
  quantity: number
  reason: import('./stock-movement.service.js').StockMovementInput['reason']
  locationId?: string
  warehouseId?: string
  referenceType?: string
  referenceId?: string
  notes?: string
  actor?: string
  orderId?: string
  shipmentId?: string
  returnId?: string
  reservationId?: string
  allowShortfall?: boolean
  /**
   * AE.1 — the caller's transaction. When set, every movement runs inside it and the
   * post-commit work (instant-lane push, stockout hook, read cache) is the caller's, using
   * the returned `committed` results. When absent, the wrapper opens one transaction and
   * runs that work itself after it commits.
   */
  tx?: Tx
}): Promise<{
  movementIds: string[]
  lotsAllocated: number
  nonLotShortfall: number
  committed: import('./stock-movement.service.js').StockMovementTxResult[]
}> {
  if (args.quantity <= 0) {
    throw new Error('consumeWithFefo: quantity must be > 0')
  }
  const { applyStockMovementInTx, afterStockMovementCommit } = await import('./stock-movement.service.js')
  const { lockProductStock } = await import('./stock-lock.js')

  const movementFor = (change: number, extra: { lotId?: string; notes?: string } = {}) => ({
    productId: args.productId,
    variationId: args.variationId ?? undefined,
    change,
    reason: args.reason,
    locationId: args.locationId,
    warehouseId: args.warehouseId,
    referenceType: args.referenceType,
    referenceId: args.referenceId,
    notes: extra.notes ?? args.notes,
    actor: args.actor,
    orderId: args.orderId,
    shipmentId: args.shipmentId,
    returnId: args.returnId,
    reservationId: args.reservationId,
    ...(extra.lotId ? { lotId: extra.lotId } : {}),
  })

  const run = async (tx: Tx) => {
    // AE.1 — lock before picking, so the lot plan and the stock it consumes are read
    // under the same lock and cannot be taken by a concurrent consume in between.
    await lockProductStock(tx, [args.productId])
    const plan = await pickLotsForConsume({
      productId: args.productId,
      variationId: args.variationId,
      quantity: args.quantity,
    }, tx)
    const committed: import('./stock-movement.service.js').StockMovementTxResult[] = []

    // No lots configured for this product — degrade to a single non-lot
    // consume so existing untracked SKUs continue to work.
    if (plan.entries.length === 0 && plan.shortfall === args.quantity) {
      committed.push(await applyStockMovementInTx(tx, movementFor(-args.quantity)))
      return { movementIds: committed.map((r) => r.movement.id as string), lotsAllocated: 0, nonLotShortfall: args.quantity, committed }
    }

    if (plan.shortfall > 0 && !args.allowShortfall) {
      throw new Error(
        `consumeWithFefo: requested ${args.quantity} but only ${plan.totalAllocated} ` +
        `units available across non-recalled lots. Set allowShortfall=true to consume ` +
        `the remaining ${plan.shortfall} as non-lot stock.`,
      )
    }

    // One movement per picked lot, in FEFO order. applyStockMovementInTx
    // honors lotId on consumes via decrementLotInTx (L.2 wiring).
    for (const entry of plan.entries) {
      committed.push(await applyStockMovementInTx(tx, movementFor(-entry.qty, { lotId: entry.lotId })))
    }

    // Shortfall consumed as non-lot movement (only reachable when
    // allowShortfall=true).
    if (plan.shortfall > 0) {
      committed.push(await applyStockMovementInTx(tx, movementFor(-plan.shortfall, {
        notes: args.notes
          ? `${args.notes} [non-lot shortfall +${plan.shortfall}]`
          : `[non-lot shortfall +${plan.shortfall}]`,
      })))
    }

    return {
      movementIds: committed.map((r) => r.movement.id as string),
      lotsAllocated: plan.entries.length,
      nonLotShortfall: plan.shortfall,
      committed,
    }
  }

  if (args.tx) return run(args.tx)
  const result = await prisma.$transaction(run)
  for (const committed of result.committed) {
    await afterStockMovementCommit({ productId: args.productId, reason: args.reason }, committed)
  }
  return result
}

export async function decrementLotInTx(tx: Tx, lotId: string, qty: number) {
  if (qty <= 0) throw new Error('decrementLot: qty must be > 0')
  const lot = await tx.lot.findUnique({
    where: { id: lotId },
    select: { id: true, unitsRemaining: true, lotNumber: true },
  })
  if (!lot) throw new Error(`decrementLot: lot ${lotId} not found`)
  if (qty > lot.unitsRemaining) {
    throw new Error(
      `decrementLot: lot ${lot.lotNumber} (${lotId}) has ${lot.unitsRemaining} remaining, ` +
      `cannot decrement by ${qty}`,
    )
  }
  return tx.lot.update({
    where: { id: lotId },
    data: { unitsRemaining: lot.unitsRemaining - qty },
  })
}
