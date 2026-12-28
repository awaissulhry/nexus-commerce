/**
 * Cycle count service. Powers structured physical-inventory count
 * sessions with per-item variance reconciliation. Variances apply
 * via the one stock writer, applyStockMovementInTx (reason=
 * INVENTORY_COUNT, referenceType=CycleCount) so the StockMovement
 * audit trail explains every count-driven adjustment.
 *
 * Lifecycle:
 *   create()   → DRAFT (snapshot every active StockLevel at the
 *                location into CycleCountItem rows)
 *   start()    → IN_PROGRESS (operator starts entering counts)
 *   recordCount() per item → COUNTED
 *   reconcileItem() per item → RECONCILED (variance applied)
 *   ignoreItem() per item → IGNORED (operator declined)
 *   complete() → COMPLETED (only when every item is RECONCILED or IGNORED)
 *   cancel() at any non-terminal state → CANCELLED
 *
 * Snapshot vs. live (Stock breach #13): expectedQuantity is the snapshot
 * taken when the count was created, kept for the report. The counted number
 * is the truth at the moment the line was COUNTED: reconciling sets on hand
 * to counted + what came or left since then, against LIVE on hand, both read
 * under the product stock lock. Every movement stays in the ledger exactly
 * once (see reconcileItem).
 */

import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { afterStockMovementCommit, applyStockMovementInTx } from './stock-movement.service.js'
import { lockProductStock } from './stock-lock.js'
import { movedSinceCounted, shelfAfterCount } from './stock/moved-since-count.js'

export interface CreateCycleCountInput {
  locationId: string
  notes?: string
  createdBy?: string
}

/**
 * Create a DRAFT cycle count + snapshot every (product, variation)
 * with non-zero StockLevel at the given location into items. The
 * operator can then start the session.
 */
export async function createCycleCount(input: CreateCycleCountInput) {
  // Validate location exists
  const location = await prisma.stockLocation.findUnique({
    where: { id: input.locationId },
    select: { id: true, code: true, name: true },
  })
  if (!location) {
    throw new Error(`Location not found: ${input.locationId}`)
  }

  // Snapshot stock levels at this location. We include rows with
  // quantity=0 too — operators sometimes find phantom stock that
  // SHOULD be zero but isn't, and we want those captured.
  const stockLevels = await prisma.stockLevel.findMany({
    where: { locationId: input.locationId },
    select: {
      productId: true,
      variationId: true,
      quantity: true,
    },
  })

  if (stockLevels.length === 0) {
    throw new Error(
      `No stock levels at location ${location.code}; nothing to count.`,
    )
  }

  // Bulk-resolve SKUs.
  const productIds = Array.from(new Set(stockLevels.map((s) => s.productId)))
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, sku: true },
  })
  const skuByProduct = new Map(products.map((p) => [p.id, p.sku] as const))

  return await prisma.$transaction(async (tx) => {
    const count = await tx.cycleCount.create({
      data: {
        locationId: input.locationId,
        status: 'DRAFT',
        notes: input.notes ?? null,
        createdBy: input.createdBy ?? null,
      },
    })
    await tx.cycleCountItem.createMany({
      data: stockLevels.map((sl) => ({
        cycleCountId: count.id,
        productId: sl.productId,
        variationId: sl.variationId,
        sku: skuByProduct.get(sl.productId) ?? '(unknown)',
        expectedQuantity: sl.quantity,
        status: 'PENDING' as const,
      })),
    })
    return count
  })
}

export async function startCycleCount(
  id: string,
  startedByUserId?: string,
) {
  const count = await prisma.cycleCount.findUnique({
    where: { id },
    select: { id: true, status: true },
  })
  if (!count) throw new Error(`Cycle count not found: ${id}`)
  if (count.status !== 'DRAFT') {
    throw new Error(
      `Cannot start cycle count from status ${count.status} (expected DRAFT)`,
    )
  }
  return prisma.cycleCount.update({
    where: { id },
    data: {
      status: 'IN_PROGRESS',
      startedAt: new Date(),
      startedByUserId: startedByUserId ?? null,
    },
  })
}

/** A count that arrives this much later than it was typed waited somewhere (no signal, a failed save). */
const WAITED_MS = 60_000

/**
 * When the shelf was counted. A phone without signal sends its counts later, and a sale in between is after the count, not
 * before it. The time the page sends is believed only for a count that waited, from the start of the session until now;
 * otherwise the server's own clock counts.
 */
function countedAtOf(sent: Date | undefined, startedAt: Date | null, now: Date): Date {
  if (!sent || Number.isNaN(sent.getTime()) || !startedAt) return now
  const waited = now.getTime() - sent.getTime()
  return waited >= WAITED_MS && sent >= startedAt ? sent : now
}

export async function recordCount(args: {
  itemId: string
  countedQuantity: number
  /** When it was typed, as the page says. */
  countedAt?: Date
  countedByUserId?: string
  notes?: string
}) {
  if (!Number.isInteger(args.countedQuantity) || args.countedQuantity < 0) {
    throw new Error('countedQuantity must be a non-negative integer')
  }
  const item = await prisma.cycleCountItem.findUnique({
    where: { id: args.itemId },
    include: {
      cycleCount: { select: { status: true, startedAt: true } },
    },
  })
  if (!item) throw new Error(`Cycle count item not found: ${args.itemId}`)
  if (item.cycleCount.status !== 'IN_PROGRESS') {
    throw new Error(
      `Can only record counts on IN_PROGRESS sessions (got ${item.cycleCount.status})`,
    )
  }
  if (item.status === 'RECONCILED') {
    throw new Error('Item already reconciled; cannot re-record.')
  }
  return prisma.cycleCountItem.update({
    where: { id: args.itemId },
    data: {
      countedQuantity: args.countedQuantity,
      countedAt: countedAtOf(args.countedAt, item.cycleCount.startedAt, new Date()),
      countedByUserId: args.countedByUserId ?? null,
      notes: args.notes ?? item.notes,
      status: 'COUNTED',
    },
  })
}

/**
 * Stock breach #13 — a reconcile that is not COUNTED any more (a second click, a second tab, a retry, Claude's
 * reconcile racing a person's). The route answers 409; nothing moved.
 */
export class CycleCountConflictError extends Error {
  readonly statusCode = 409
  readonly code = 'CYCLE_COUNT_CONFLICT'
  constructor(message: string) {
    super(message)
    this.name = 'CycleCountConflictError'
  }
}

/**
 * Apply one counted item: the shelf becomes what was counted, with what came and left since.
 *
 * Stock breach #13 — the rule: **the counted number is the truth at the moment the line was counted.** On hand becomes
 * counted + the pieces that came or left since `countedAt` (stock/moved-since-count.ts), never under 0; the count's
 * movement is the difference to LIVE on hand. Both are read under the product's stock lock (the lock every stock writer
 * takes first), so a sale lands wholly before or wholly after. Not counted − the snapshot of the start: a sale after it was
 * booked twice. And not counted alone: a piece that left between counting and Apply came back, and was sold again.
 * The snapshot (`expectedQuantity`) stays on the item for the report; it never decides how many units move.
 *
 * Exactly once: the item is claimed COUNTED → RECONCILED by a compare-and-swap inside the same transaction as the
 * movement. A second apply of the same item (at once or later) finds it no longer COUNTED and is refused with
 * CycleCountConflictError (409), so two reconciles can never both book. A refusal from the writer (an FBA or Shopify
 * location) rolls the claim back: the item stays COUNTED.
 *
 * `seenCounted`: the counted number the person saw when they pressed Apply. When the line holds another one by now
 * (counted again, by them or by somebody else), nothing is booked (409): nobody applies a number they did not see.
 */
export async function reconcileItem(args: {
  itemId: string
  reconciledByUserId?: string
  seenCounted?: number
}) {
  const item = await prisma.cycleCountItem.findUnique({
    where: { id: args.itemId },
    include: {
      cycleCount: { select: { status: true, locationId: true, id: true } },
    },
  })
  if (!item) throw new Error(`Cycle count item not found: ${args.itemId}`)
  if (item.status !== 'COUNTED') {
    throw new CycleCountConflictError(
      `Can only reconcile COUNTED items (got ${item.status})`,
    )
  }
  if (item.countedQuantity == null) {
    throw new Error('Item has no counted quantity; cannot reconcile.')
  }
  if (item.cycleCount.status !== 'IN_PROGRESS') {
    throw new Error('Cycle count is not IN_PROGRESS.')
  }
  const counted = item.countedQuantity
  if (args.seenCounted !== undefined && args.seenCounted !== counted) {
    throw new CycleCountConflictError(`This line was counted again: it says ${counted} now, you saw ${args.seenCounted}. Look at it, then apply it.`)
  }
  const locationId = item.cycleCount.locationId

  const done = await prisma.$transaction(async (tx) => {
    // The claim first: under concurrency the second transaction waits on this row and then matches nothing.
    const claimed = await tx.cycleCountItem.updateMany({
      where: { id: item.id, status: 'COUNTED', countedQuantity: counted },
      data: {
        status: 'RECONCILED',
        reconciledAt: new Date(),
        reconciledByUserId: args.reconciledByUserId ?? null,
      },
    })
    if (claimed.count !== 1) {
      throw new CycleCountConflictError('Can only reconcile COUNTED items (this one was already reconciled, ignored or recounted)')
    }

    // The live number, under the same lock the writer takes (it takes it again; the lock is re-entrant per transaction).
    await lockProductStock(tx, [item.productId])
    const level = await tx.stockLevel.findFirst({
      where: { locationId, productId: item.productId, variationId: item.variationId ?? null },
      select: { quantity: true },
    })
    const live = level?.quantity ?? 0
    const moved = (await movedSinceCounted(tx, locationId, [item])).get(item.id) ?? 0
    const change = shelfAfterCount(counted, moved) - live
    if (change === 0) {
      logger.debug('Cycle count item: the count agrees with on hand, no StockMovement', { itemId: item.id, productId: item.productId })
      return { result: null, movementId: null as string | null }
    }
    const result = await applyStockMovementInTx(tx, {
      productId: item.productId,
      variationId: item.variationId ?? undefined,
      locationId,
      change,
      reason: 'INVENTORY_COUNT',
      referenceType: 'CycleCount',
      referenceId: item.cycleCount.id,
      actor: args.reconciledByUserId ?? 'cycle-count',
      notes: `Cycle count: counted=${counted}${moved === 0 ? '' : ` moved since=${moved > 0 ? '+' : ''}${moved}`} on hand=${live} (snapshot at count start=${item.expectedQuantity})`,
    })
    await tx.cycleCountItem.update({ where: { id: item.id }, data: { reconciledMovementId: result.movement.id } })
    return { result, movementId: result.movement.id as string }
  })

  if (done.result) {
    await afterStockMovementCommit({ productId: item.productId, reason: 'INVENTORY_COUNT' }, done.result)
  }
  return prisma.cycleCountItem.findUniqueOrThrow({ where: { id: item.id } })
}

/**
 * Ignore one line of a count. ISR v2 SK-2c (boards S07a, S07s):
 *  - `cycleCountId` given (the route's `:id`): the line must belong to that count (else "not found"), and the count
 *    must be IN_PROGRESS (CycleCountConflictError) — a cancelled or completed count changes no line.
 *  - Compare-and-swap: the line is written only while it still has the status read here. An Apply (or another Ignore)
 *    that landed in between wins; this one answers CycleCountConflictError and writes nothing.
 *  - An ignored line stays ignored: a second Ignore answers the conflict too, never re-stamps who and when.
 *  - The person comes from the sign-in (the route passes sessionActor); the body's userId is only a fallback.
 */
export async function ignoreItem(args: {
  itemId: string
  cycleCountId?: string
  reconciledByUserId?: string
  notes?: string
}) {
  const item = await prisma.cycleCountItem.findUnique({
    where: { id: args.itemId },
    select: { id: true, status: true, notes: true, cycleCountId: true, cycleCount: { select: { status: true } } },
  })
  if (!item || (args.cycleCountId !== undefined && item.cycleCountId !== args.cycleCountId)) {
    throw new Error(`Cycle count item not found: ${args.itemId}`)
  }
  if (item.status === 'RECONCILED') {
    throw new Error('Item already reconciled; cannot ignore.')
  }
  if (args.cycleCountId !== undefined) {
    if (item.cycleCount.status !== 'IN_PROGRESS') {
      throw new CycleCountConflictError(`This count is ${item.cycleCount.status}, not in progress: its lines cannot be ignored.`)
    }
    if (item.status === 'IGNORED') throw new CycleCountConflictError('This line is already ignored.')
  }
  const written = await prisma.cycleCountItem.updateMany({
    where: { id: args.itemId, status: item.status },
    data: {
      status: 'IGNORED',
      reconciledAt: new Date(),
      reconciledByUserId: args.reconciledByUserId ?? null,
      notes: args.notes ?? item.notes,
    },
  })
  if (written.count !== 1) {
    throw new CycleCountConflictError('This line changed while you looked at it (applied or ignored by someone else). Nothing was written: load the count again.')
  }
  return prisma.cycleCountItem.findUniqueOrThrow({ where: { id: args.itemId } })
}

export async function completeCycleCount(
  id: string,
  completedByUserId?: string,
) {
  const count = await prisma.cycleCount.findUnique({
    where: { id },
    include: { items: { select: { status: true } } },
  })
  if (!count) throw new Error(`Cycle count not found: ${id}`)
  if (count.status !== 'IN_PROGRESS') {
    throw new Error(
      `Can only complete IN_PROGRESS sessions (got ${count.status})`,
    )
  }
  const unresolved = count.items.filter(
    (i) => i.status !== 'RECONCILED' && i.status !== 'IGNORED',
  )
  if (unresolved.length > 0) {
    throw new Error(
      `${unresolved.length} item(s) still pending — reconcile or ignore each before completing.`,
    )
  }
  return prisma.cycleCount.update({
    where: { id },
    data: {
      status: 'COMPLETED',
      completedAt: new Date(),
      completedByUserId: completedByUserId ?? null,
    },
  })
}

export async function cancelCycleCount(args: {
  id: string
  reason?: string
}) {
  const count = await prisma.cycleCount.findUnique({
    where: { id: args.id },
    select: { id: true, status: true },
  })
  if (!count) throw new Error(`Cycle count not found: ${args.id}`)
  if (count.status === 'COMPLETED' || count.status === 'CANCELLED') {
    throw new Error(`Cannot cancel from status ${count.status}`)
  }
  return prisma.cycleCount.update({
    where: { id: args.id },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelledReason: args.reason ?? null,
    },
  })
}
