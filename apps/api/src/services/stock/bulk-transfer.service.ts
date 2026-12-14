/**
 * ISR v2 SK-1b — the Stock page's bulk move (`POST /api/stock/bulk-transfer`, board S02b): N ticked rows, one
 * destination, a quantity per row.
 *
 *  - The destination must be one of our own warehouses. Amazon FBA and Shopify locations are refused for the whole
 *    request before anything moves (FBA is Amazon's number: stock goes to Amazon from Outbound › FBA; Shopify's is
 *    Shopify's own). An unknown destination is refused too.
 *  - Each row moves at most what is FREE at its source (on hand − reserved): reserved units never move. The check runs
 *    inside the row's transaction after the stock lock (transferStock `freeOnly`), so an order that reserved a unit
 *    meanwhile refuses the row with the number free now (INSUFFICIENT_AVAILABLE, `free`).
 *  - Each row is its own move (its own transaction and RECEIVED transfer, W2-5); one row refused never stops the rest.
 *  - The answer says what happened to every row: `saved`, `notSaved` (code, words, and `free` where it applies),
 *    `skipped` (a row that asks for 0 units). The old keys (succeeded, failed, errors, requested, transfers) stay, so the
 *    page from before reads the same answer.
 */
import prisma from '../../db.js'
import { ProtectedLocationError } from '../stock-movement.service.js'
import { InsufficientFreeError, transferStock } from '../stock-level.service.js'

export type BulkMoveDestinationCode = 'NO_LOCATION' | 'FBA_READ_ONLY' | 'SHOPIFY_SYNCED_READ_ONLY'

export class BulkMoveDestinationError extends Error {
  constructor(readonly code: BulkMoveDestinationCode, message: string) {
    super(message)
    this.name = 'BulkMoveDestinationError'
  }
}

export interface BulkMoveItem {
  productId?: unknown
  fromLocationId?: unknown
  quantity?: unknown
  notes?: unknown
}

export type BulkMoveRowCode = 'INVALID_ITEM' | 'SAME_LOCATION' | 'FBA_READ_ONLY' | 'PROTECTED_LOCATION' | 'INSUFFICIENT_AVAILABLE' | 'FAILED'

export interface BulkMoveResult {
  succeeded: number
  failed: number
  errors: Array<{ productId: string; fromLocationId: string; error: string }>
  requested: number
  transfers: Array<{ productId: string; fromLocationId: string; transferId: string }>
  saved: Array<{ productId: string; fromLocationId: string; quantity: number; transferId: string; transferNumber: string }>
  notSaved: Array<{ productId: string; fromLocationId: string; quantity: number | null; code: BulkMoveRowCode; error: string; free?: number }>
  skipped: Array<{ productId: string; fromLocationId: string; code: 'NOTHING_TO_MOVE'; reason: string }>
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** Refuses a destination that is not one of our own warehouses (or does not exist). */
async function checkDestination(toLocationId: string): Promise<void> {
  const destination = await prisma.stockLocation.findUnique({ where: { id: toLocationId }, select: { type: true } })
  if (!destination) throw new BulkMoveDestinationError('NO_LOCATION', 'Destination location not found')
  if (destination.type === 'AMAZON_FBA') {
    throw new BulkMoveDestinationError('FBA_READ_ONLY', 'Amazon FBA is not a destination: send stock to Amazon from Outbound › FBA. Nexus never changes the FBA number.')
  }
  if (destination.type === 'SHOPIFY_LOCATION') {
    throw new BulkMoveDestinationError('SHOPIFY_SYNCED_READ_ONLY', 'A Shopify location is not a destination: its stock is Shopify\'s own number.')
  }
}

export async function bulkMoveStock(input: { toLocationId: string; items: BulkMoveItem[]; actor: string }): Promise<BulkMoveResult> {
  const { toLocationId, items, actor } = input
  await checkDestination(toLocationId)

  // Source types in one read: a row FROM Amazon FBA is refused with its own words (an Amazon removal order).
  const fromIds = [...new Set(items.map((it) => text(it?.fromLocationId)).filter(Boolean))]
  const fromTypes = new Map<string, string>()
  if (fromIds.length > 0) {
    for (const row of await prisma.stockLocation.findMany({ where: { id: { in: fromIds } }, select: { id: true, type: true } })) {
      fromTypes.set(row.id, row.type)
    }
  }

  const result: BulkMoveResult = { succeeded: 0, failed: 0, errors: [], requested: items.length, transfers: [], saved: [], notSaved: [], skipped: [] }
  const refuse = (productId: string, fromLocationId: string, quantity: number | null, code: BulkMoveRowCode, error: string, free?: number) => {
    result.failed++
    result.errors.push({ productId, fromLocationId, error })
    result.notSaved.push({ productId, fromLocationId, quantity, code, error, ...(free === undefined ? {} : { free }) })
  }

  for (const it of items) {
    const productId = text(it?.productId)
    const fromLocationId = text(it?.fromLocationId)
    const qty = Number(it?.quantity)
    if (!productId || !fromLocationId || !Number.isInteger(qty) || qty < 0) {
      refuse(productId, fromLocationId, Number.isFinite(qty) ? qty : null, 'INVALID_ITEM', 'invalid item')
      continue
    }
    if (qty === 0) {
      result.skipped.push({ productId, fromLocationId, code: 'NOTHING_TO_MOVE', reason: 'The row asks for 0 units.' })
      continue
    }
    if (fromLocationId === toLocationId) {
      refuse(productId, fromLocationId, qty, 'SAME_LOCATION', 'from === to')
      continue
    }
    if (fromTypes.get(fromLocationId) === 'AMAZON_FBA') {
      refuse(productId, fromLocationId, qty, 'FBA_READ_ONLY', 'FBA stock cannot be transferred out — use an Amazon removal order')
      continue
    }
    try {
      const moved = await transferStock({
        productId,
        fromLocationId,
        toLocationId,
        quantity: qty,
        notes: typeof it.notes === 'string' ? it.notes : undefined,
        actor,
        freeOnly: true,
      })
      result.succeeded++
      result.transfers.push({ productId, fromLocationId, transferId: moved.transferId })
      result.saved.push({ productId, fromLocationId, quantity: qty, transferId: moved.transferId, transferNumber: moved.transferNumber })
    } catch (error) {
      if (error instanceof InsufficientFreeError) refuse(productId, fromLocationId, qty, 'INSUFFICIENT_AVAILABLE', error.message, error.free)
      else if (error instanceof ProtectedLocationError) refuse(productId, fromLocationId, qty, 'PROTECTED_LOCATION', error.message)
      else refuse(productId, fromLocationId, qty, 'FAILED', error instanceof Error ? error.message : String(error))
    }
  }
  return result
}
