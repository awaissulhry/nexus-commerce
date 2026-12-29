/**
 * Stock W2-3 — transfer orders between two of the business's own warehouses (plan docs/fulfillment-redesign/stock/plan.md
 * §4; schema from W2-2, migration 20261209q_stock_transfer_orders).
 *
 *   DRAFT ──ready──▶ READY ──ship──▶ IN_TRANSIT ──receive──▶ PARTLY_RECEIVED ──receive──▶ RECEIVED
 *     │                │                 │                        │
 *     └──cancel──▶ CANCELLED ◀──cancel───┘ (READY only)           └──close (return | lost)──▶ CLOSED
 *                                        └──────────────close (return | lost)──────────────▶ CLOSED
 *
 *   ready    holds every line at the source (hold reason TRANSFER, HARD, through reserveStockInTx): the units stay on hand,
 *            leave available, and the listings drop them in the same transaction. Not enough available → refused.
 *   ship     releases the line's hold and books TRANSFER_OUT at the source (applyStockMovementInTx: no COGS, no layer —
 *            W1-8); quantityShipped = quantity. From here the units are IN TRANSIT: on the line, never on a location
 *            (a fake location would look sellable to every reader that sums locations).
 *   receive  TRANSFER_IN at the destination for what arrived, never more than the line still has in transit.
 *   close    what is still in transit either goes back to the source (`return`: TRANSFER_IN at the source) or is written
 *            off (`lost`: quantityLost, and a TRANSIT_LOST movement that books COGS and consumes cost layers).
 *   cancel   from DRAFT (nothing held) or READY (the holds are released, the listings get the units back). Never after
 *            the units left.
 *
 * In transit = quantityShipped − quantityReceived − quantityLost while the transfer is IN_TRANSIT / PARTLY_RECEIVED
 * (`inTransitUnits`). A CLOSED transfer has nothing in transit: what was neither received nor lost went back to the source.
 *
 * Every state change is ONE transaction: a compare-and-swap on `version` first (a stale version, or a transfer another
 * request moved meanwhile, is refused with 409 STALE_VERSION before anything is written), then the product stock lock
 * for every product of the transfer in one ordered statement, then the holds and movements, and the
 * `inventory.transfer_changed` fact (outbox, same transaction). The post-commit work (queue push, stockout hook, read
 * cache) runs after the commit, as for every other stock writer.
 *
 * Own WAREHOUSE locations only, both ends: Amazon FBA and Shopify locations hold another system's number
 * (ProtectedLocationError, 409), and a CHANNEL_RESERVED location is not a shelf (409 NOT_OWN_WAREHOUSE).
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishEvent } from '../../lib/events/publish.js'
import { lockProductStock } from '../stock-lock.js'
import {
  afterRecascadeCommit,
  afterStockMovementCommit,
  applyStockMovementInTx,
  InsufficientStockError,
  ProtectedLocationError,
  recascadeProductInTx,
  type RecascadeOutcome,
  type StockMovementTxResult,
} from '../stock-movement.service.js'
import { releaseReservationInTx, reserveStockInTx } from '../stock-level.service.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'

export type TransferStatus = 'DRAFT' | 'READY' | 'IN_TRANSIT' | 'PARTLY_RECEIVED' | 'RECEIVED' | 'CLOSED' | 'CANCELLED'
export const TRANSFER_STATUSES: readonly TransferStatus[] = ['DRAFT', 'READY', 'IN_TRANSIT', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED']

/** The hold reason of a transfer's units at its source, from Ready until it ships or is cancelled. */
export const TRANSFER_HOLD_REASON = 'TRANSFER' as const
/** The reference a transfer hold's RESERVATION_CREATED movement carries, so ship and cancel find the line's hold. */
export const TRANSFER_HOLD_REFERENCE = 'StockTransferLine'
/** A transfer hold never expires on its own (the sweep never takes this reason); the column is not null. */
const TRANSFER_HOLD_TTL_MS = 365 * 24 * 60 * 60 * 1000
const MAX_LINES = 500

/** A transfer change refused before anything was written; `status` is the HTTP answer. */
export class TransferRefusal extends Error {
  constructor(
    readonly code:
      | 'NOT_FOUND' | 'BAD_INPUT' | 'NO_LINES' | 'TOO_MANY_LINES' | 'BAD_QUANTITY' | 'DUPLICATE_LINE' | 'UNKNOWN_PRODUCT'
      | 'UNKNOWN_LOCATION' | 'SAME_LOCATION' | 'NOT_OWN_WAREHOUSE' | 'WRONG_STATUS' | 'STALE_VERSION' | 'UNKNOWN_LINE'
      | 'MORE_THAN_IN_TRANSIT' | 'NOTHING_IN_TRANSIT' | 'BAD_MODE'
      // transfer-receipt-undo.service.ts
      | 'MOVED_AT_ONCE' | 'NOTHING_RECEIVED' | 'RECEIPT_CHANGED' | 'USED_SINCE',
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'TransferRefusal'
  }
}

export interface TransferLineInput { productId: string; variationId?: string | null; quantity: number }

type LineRow = { id: string; productId: string; variationId: string | null; quantity: number; quantityShipped: number; quantityReceived: number; quantityLost: number }

/** Units of a line still on the way: shipped, not yet received or written off. Nothing on a closed or unshipped transfer. */
export function inTransitUnits(line: Pick<LineRow, 'quantityShipped' | 'quantityReceived' | 'quantityLost'>, status: TransferStatus | string): number {
  if (status !== 'IN_TRANSIT' && status !== 'PARTLY_RECEIVED') return 0
  return Math.max(0, line.quantityShipped - line.quantityReceived - line.quantityLost)
}

const restOf = (line: LineRow) => Math.max(0, line.quantityShipped - line.quantityReceived - line.quantityLost)
const wholeAbove0 = (value: unknown) => Number.isInteger(value) && (value as number) > 0

const transferInclude = {
  lines: { orderBy: { createdAt: 'asc' as const }, include: { product: { select: { sku: true } } } },
  sourceLocation: { select: { id: true, code: true, name: true, type: true } },
  destinationLocation: { select: { id: true, code: true, name: true, type: true } },
}

/** A transfer with its lines, and what each line has in transit. */
function present<T extends { status: string; lines: LineRow[] }>(transfer: T) {
  const lines = transfer.lines.map((line) => ({ ...line, inTransit: inTransitUnits(line, transfer.status) }))
  return { ...transfer, lines, inTransit: lines.reduce((sum, line) => sum + line.inTransit, 0) }
}

export interface TransferLineProduct { sku: string; title: string | null; variant: string | null; thumbnailUrl: string | null }

/**
 * Each line names its product: `product: { sku, title, variant, thumbnailUrl }`, or null when the product is gone.
 * The sku comes from the line's own relation (transferInclude); title, variant and photo from one lineProducts() call
 * for every line of every transfer given. Runs outside any transaction (lineProducts reads on the shared client).
 */
async function withLineProducts<L extends { productId: string; product?: { sku: string } | null }, T extends { lines: L[] }>(transfers: T[]) {
  const map = await lineProducts(transfers.flatMap((t) => t.lines.map((line) => line.productId)))
  return transfers.map((t) => ({
    ...t,
    lines: t.lines.map(({ product, ...line }) => ({
      ...line,
      product: product ? ({ sku: product.sku, ...productOf(map, line.productId) } as TransferLineProduct) : null,
    })),
  }))
}

// ── checks ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Both ends must be the business's own warehouses, and not the same one. */
export async function refuseUnlessOwnWarehouses(db: Prisma.TransactionClient, sourceLocationId: string, destinationLocationId: string) {
  if (sourceLocationId === destinationLocationId) throw new TransferRefusal('SAME_LOCATION', 400, 'The source and the destination must be two different warehouses.')
  const found = await db.stockLocation.findMany({ where: { id: { in: [sourceLocationId, destinationLocationId] } }, select: { id: true, type: true } })
  for (const id of [sourceLocationId, destinationLocationId]) {
    const location = found.find((l) => l.id === id)
    if (!location) throw new TransferRefusal('UNKNOWN_LOCATION', 400, `There is no location ${id}.`)
    if (location.type === 'AMAZON_FBA' || location.type === 'SHOPIFY_LOCATION') throw new ProtectedLocationError(id, location.type, 'a transfer')
    if (location.type !== 'WAREHOUSE') throw new TransferRefusal('NOT_OWN_WAREHOUSE', 409, 'Units are transferred only between your own warehouses.')
  }
}

/** Lines: at least one, whole quantities above 0, one line per product (and variation), products that exist. */
async function checkedLines(db: Prisma.TransactionClient, raw: unknown): Promise<TransferLineInput[]> {
  if (!Array.isArray(raw) || raw.length === 0) throw new TransferRefusal('NO_LINES', 400, 'A transfer needs at least one line.')
  if (raw.length > MAX_LINES) throw new TransferRefusal('TOO_MANY_LINES', 400, `A transfer has at most ${MAX_LINES} lines.`)
  const lines: TransferLineInput[] = []
  const seen = new Set<string>()
  for (const item of raw as Array<Record<string, unknown>>) {
    const productId = typeof item?.productId === 'string' ? item.productId.trim() : ''
    const variationId = typeof item?.variationId === 'string' && item.variationId.trim() ? item.variationId.trim() : null
    if (!productId) throw new TransferRefusal('BAD_INPUT', 400, 'Every line needs a productId.')
    if (!wholeAbove0(item.quantity)) throw new TransferRefusal('BAD_QUANTITY', 400, 'Every line needs a quantity that is a whole number above 0.')
    const key = `${productId}\u0000${variationId ?? ''}`
    if (seen.has(key)) throw new TransferRefusal('DUPLICATE_LINE', 400, 'A product is on the transfer twice: put all its units on one line.', { productId, variationId })
    seen.add(key)
    lines.push({ productId, variationId, quantity: item.quantity as number })
  }
  const ids = [...new Set(lines.map((l) => l.productId))]
  const known = new Set((await db.product.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((p) => p.id))
  const unknown = ids.filter((id) => !known.has(id))
  if (unknown.length) throw new TransferRefusal('UNKNOWN_PRODUCT', 400, `There is no product ${unknown[0]}.`, { productIds: unknown })
  return lines
}

const text = (raw: unknown, max = 2000): string | null | undefined =>
  raw === undefined ? undefined : typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, max) : null

// ── reads ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function getTransfer(id: string) {
  const transfer = await prisma.stockTransfer.findUnique({ where: { id }, include: transferInclude })
  if (!transfer) throw new TransferRefusal('NOT_FOUND', 404, 'This transfer does not exist.')
  return (await withLineProducts([present(transfer)]))[0]!
}

/** ISR v2 K (SK-4a) — one transfer by its number ("TR-000123"; case and spaces ignored). 404 NOT_FOUND. */
export async function getTransferByNumber(raw: string) {
  const number = raw.trim().toUpperCase()
  const transfer = number ? await prisma.stockTransfer.findFirst({ where: { number }, include: transferInclude }) : null
  if (!transfer) throw new TransferRefusal('NOT_FOUND', 404, `No transfer ${number || '(no number)'}.`)
  return (await withLineProducts([present(transfer)]))[0]!
}

/**
 * Newest first, cursor paging on id. `locationId` matches either end. ISR v2 K (SK-4a) — `q`: the number, the
 * reference, or a line's SKU (the product's or the variation's) contains it, case ignored.
 */
export async function listTransfers(opts: { status?: TransferStatus[]; locationId?: string; sourceLocationId?: string; destinationLocationId?: string; q?: string; cursor?: string; limit?: number }) {
  const take = Math.min(200, Math.max(1, opts.limit ?? 50))
  const q = opts.q?.trim()
  const has = (value: string) => ({ contains: value, mode: 'insensitive' as const })
  const where: Prisma.StockTransferWhereInput = {
    ...(opts.status?.length ? { status: { in: opts.status } } : {}),
    ...(opts.sourceLocationId ? { sourceLocationId: opts.sourceLocationId } : {}),
    ...(opts.destinationLocationId ? { destinationLocationId: opts.destinationLocationId } : {}),
    AND: [
      ...(opts.locationId ? [{ OR: [{ sourceLocationId: opts.locationId }, { destinationLocationId: opts.locationId }] }] : []),
      ...(q ? [{ OR: [
        { number: has(q) },
        { reference: has(q) },
        { lines: { some: { OR: [{ product: { sku: has(q) } }, { variation: { sku: has(q) } }] } } },
      ] }] : []),
    ],
  }
  const rows = await prisma.stockTransfer.findMany({
    where,
    include: transferInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  })
  const page = rows.slice(0, take)
  return { items: await withLineProducts(page.map(present)), nextCursor: rows.length > take ? page[page.length - 1]!.id : null }
}

// ── create and edit (DRAFT) ───────────────────────────────────────────────────────────────────────────────────────

/** The next number of the business's series, TR-000001 onward (zero-padded, so the text order is the number order). Also used by instant moves (instant-transfer.ts). */
export async function nextNumber(tx: Prisma.TransactionClient) {
  const last = await tx.stockTransfer.findFirst({ where: { number: { startsWith: 'TR-' } }, orderBy: { number: 'desc' }, select: { number: true } })
  const n = last ? Number.parseInt(last.number.slice(3), 10) : 0
  return `TR-${String((Number.isFinite(n) ? n : 0) + 1).padStart(6, '0')}`
}

export async function createTransfer(input: { sourceLocationId?: unknown; destinationLocationId?: unknown; lines?: unknown; reference?: unknown; notes?: unknown; actor: string }) {
  const sourceLocationId = typeof input.sourceLocationId === 'string' ? input.sourceLocationId.trim() : ''
  const destinationLocationId = typeof input.destinationLocationId === 'string' ? input.destinationLocationId.trim() : ''
  if (!sourceLocationId || !destinationLocationId) throw new TransferRefusal('BAD_INPUT', 400, 'sourceLocationId and destinationLocationId are required.')
  // Two creates at once may pick the same number: the unique key refuses one, which then takes the next.
  for (let attempt = 0; ; attempt++) {
    try {
      const made = await prisma.$transaction(async (tx) => {
        await refuseUnlessOwnWarehouses(tx, sourceLocationId, destinationLocationId)
        const lines = await checkedLines(tx, input.lines)
        const created = await tx.stockTransfer.create({
          data: {
            number: await nextNumber(tx),
            sourceLocationId,
            destinationLocationId,
            reference: text(input.reference, 200) ?? null,
            notes: text(input.notes) ?? null,
            createdBy: input.actor,
            lines: { create: lines.map((l) => ({ productId: l.productId, variationId: l.variationId ?? null, quantity: l.quantity })) },
          },
          include: transferInclude,
        })
        await publishEvent(tx, 'inventory.transfer_changed', { transferId: created.id, status: 'DRAFT', workspaceId: created.workspaceId })
        return present(created)
      })
      return (await withLineProducts([made]))[0]!
    } catch (error) {
      if (attempt < 4 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue
      throw error
    }
  }
}

/**
 * Compare-and-swap: move the transfer from one of `from` to `to` only if it still has the version the caller saw.
 * Runs FIRST in every state change, so the row lock it takes serialises two changes of one transfer, and the loser is
 * refused before it writes anything. Returns the transfer as it stands under that lock, with its lines.
 */
export async function claimTransfer(tx: Prisma.TransactionClient, id: string, opts: { version?: number; from: TransferStatus[]; to?: TransferStatus; stamp?: Prisma.StockTransferUpdateManyMutationInput; what: string }) {
  const seen = await tx.stockTransfer.findUnique({ where: { id }, select: { version: true, status: true } })
  if (!seen) throw new TransferRefusal('NOT_FOUND', 404, 'This transfer does not exist.')
  const version = opts.version ?? seen.version
  if (opts.version !== undefined && opts.version !== seen.version) {
    throw new TransferRefusal('STALE_VERSION', 409, 'This transfer was changed by someone else. Reload it and try again.', { version: seen.version, status: seen.status })
  }
  if (!opts.from.includes(seen.status as TransferStatus)) {
    throw new TransferRefusal('WRONG_STATUS', 409, `This transfer is ${seen.status.toLowerCase().replace('_', ' ')}: it cannot be ${opts.what}.`, { status: seen.status })
  }
  const moved = await tx.stockTransfer.updateMany({
    where: { id, version, status: { in: opts.from } },
    data: { version: { increment: 1 }, ...(opts.to ? { status: opts.to } : {}), ...(opts.stamp ?? {}) },
  })
  if (moved.count !== 1) {
    const now = await tx.stockTransfer.findUnique({ where: { id }, select: { version: true, status: true } })
    throw new TransferRefusal('STALE_VERSION', 409, 'This transfer was changed by someone else. Reload it and try again.', { version: now?.version, status: now?.status })
  }
  const transfer = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { createdAt: 'asc' } } } })
  return transfer
}

/** Lines, notes, reference or the two warehouses of a DRAFT transfer. `lines`, when sent, replace all the lines. */
export async function editTransfer(id: string, input: { version?: unknown; lines?: unknown; notes?: unknown; reference?: unknown; sourceLocationId?: unknown; destinationLocationId?: unknown; actor: string }) {
  const version = input.version === undefined ? undefined : wholeVersion(input.version)
  const edited = await prisma.$transaction(async (tx) => {
    const transfer = await claimTransfer(tx, id, { version, from: ['DRAFT'], what: 'edited (only a draft can be edited)' })
    const sourceLocationId = typeof input.sourceLocationId === 'string' && input.sourceLocationId.trim() ? input.sourceLocationId.trim() : transfer.sourceLocationId
    const destinationLocationId = typeof input.destinationLocationId === 'string' && input.destinationLocationId.trim() ? input.destinationLocationId.trim() : transfer.destinationLocationId
    if (sourceLocationId !== transfer.sourceLocationId || destinationLocationId !== transfer.destinationLocationId) {
      await refuseUnlessOwnWarehouses(tx, sourceLocationId, destinationLocationId)
    }
    if (input.lines !== undefined) {
      const lines = await checkedLines(tx, input.lines)
      await tx.stockTransferLine.deleteMany({ where: { transferId: id } })
      await tx.stockTransferLine.createMany({ data: lines.map((l) => ({ transferId: id, productId: l.productId, variationId: l.variationId ?? null, quantity: l.quantity })) })
    }
    const notes = text(input.notes)
    const reference = text(input.reference, 200)
    await tx.stockTransfer.update({
      where: { id },
      data: { sourceLocationId, destinationLocationId, ...(notes !== undefined ? { notes } : {}), ...(reference !== undefined ? { reference } : {}) },
    })
    return present(await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include: transferInclude }))
  })
  return (await withLineProducts([edited]))[0]!
}

function wholeVersion(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw) : raw
  if (!Number.isInteger(n) || (n as number) < 1) throw new TransferRefusal('BAD_INPUT', 400, 'version must be a whole number (the version you last read).')
  return n as number
}
export const versionOf = (raw: unknown) => (raw === undefined || raw === null ? undefined : wholeVersion(raw))

// ── state changes ─────────────────────────────────────────────────────────────────────────────────────────────────

type After = { committed: Array<{ productId: string; reason: 'TRANSFER_OUT' | 'TRANSFER_IN' | 'TRANSIT_LOST'; result: StockMovementTxResult }>; recascades: Array<{ productId: string; outcome: RecascadeOutcome }> }
const nothingAfter = (): After => ({ committed: [], recascades: [] })

/** Post-commit work of a state change: each movement's queue push / stockout hook / cache, each recascade's push. */
async function runAfter(after: After) {
  for (const c of after.committed) await afterStockMovementCommit({ productId: c.productId, reason: c.reason }, c.result)
  for (const r of after.recascades) if (r.outcome.ok) await afterRecascadeCommit(r.productId, r.outcome, 'MANUAL_ADJUSTMENT')
}

/** Run one state change in one transaction, then its post-commit work, and answer the transfer as it now stands. */
export async function changeTransfer(id: string, work: (tx: Prisma.TransactionClient, after: After) => Promise<void>) {
  const after = nothingAfter()
  await prisma.$transaction(async (tx) => work(tx, after), { timeout: 60_000, maxWait: 10_000 })
  await runAfter(after)
  return getTransfer(id)
}

export async function publishTransferStatus(tx: Prisma.TransactionClient, id: string) {
  const row = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, select: { status: true, workspaceId: true } })
  await publishEvent(tx, 'inventory.transfer_changed', { transferId: id, status: row.status, workspaceId: row.workspaceId })
}

/** Re-advertise each product after its holds changed (a hold moves `available` with no movement). */
async function recascade(tx: Prisma.TransactionClient, after: After, productIds: string[], transferId: string, actor: string) {
  for (const productId of [...new Set(productIds)]) {
    const outcome = await recascadeProductInTx(tx, productId, { reason: 'MANUAL_ADJUSTMENT', referenceType: 'StockTransfer', referenceId: transferId, actor })
    after.recascades.push({ productId, outcome })
  }
}

/** The open TRANSFER holds of these lines, found through their RESERVATION_CREATED movement's reference. */
async function openHoldsOf(tx: Prisma.TransactionClient, lineIds: string[]) {
  if (lineIds.length === 0) return new Map<string, Array<{ id: string; quantity: number }>>()
  const made = await tx.stockMovement.findMany({
    where: { reason: 'RESERVATION_CREATED', referenceType: TRANSFER_HOLD_REFERENCE, referenceId: { in: lineIds }, reservationId: { not: null } },
    select: { referenceId: true, reservationId: true },
  })
  const holds = await tx.stockReservation.findMany({
    where: { id: { in: made.map((m) => m.reservationId!) }, reason: TRANSFER_HOLD_REASON, releasedAt: null, consumedAt: null },
    select: { id: true, quantity: true },
  })
  const byLine = new Map<string, Array<{ id: string; quantity: number }>>()
  for (const m of made) {
    const hold = holds.find((h) => h.id === m.reservationId)
    if (hold) byLine.set(m.referenceId!, [...(byLine.get(m.referenceId!) ?? []), hold])
  }
  return byLine
}

/** Stamp both ends on a transfer movement, for the movement history (as transferStock does). `createdAt`: the one moment of the press. */
async function stampEnds(tx: Prisma.TransactionClient, movementId: string, fromLocationId: string, toLocationId: string, createdAt?: Date) {
  await tx.stockMovement.update({ where: { id: movementId }, data: { fromLocationId, toLocationId, ...(createdAt ? { createdAt } : {}) } })
}

/** DRAFT → READY: every line held at the source. Not enough available for a line → 409, nothing held. */
export async function readyTransfer(id: string, opts: { version?: unknown; actor: string }) {
  const version = versionOf(opts.version)
  return changeTransfer(id, async (tx, after) => {
    const transfer = await claimTransfer(tx, id, { version, from: ['DRAFT'], to: 'READY', stamp: { readyAt: new Date() }, what: 'made ready' })
    await refuseUnlessOwnWarehouses(tx, transfer.sourceLocationId, transfer.destinationLocationId)
    await lockProductStock(tx, transfer.lines.map((l) => l.productId))
    for (const line of transfer.lines) {
      await reserveStockInTx(tx, {
        productId: line.productId,
        variationId: line.variationId ?? undefined,
        locationId: transfer.sourceLocationId,
        quantity: line.quantity,
        reason: TRANSFER_HOLD_REASON,
        kind: 'HARD',
        ttlMs: TRANSFER_HOLD_TTL_MS,
        actor: opts.actor,
        note: `transfer ${transfer.number}`,
        reference: { type: TRANSFER_HOLD_REFERENCE, id: line.id },
      })
    }
    await recascade(tx, after, transfer.lines.map((l) => l.productId), id, opts.actor)
    await publishTransferStatus(tx, id)
  })
}

/**
 * READY → IN_TRANSIT: each line's hold is released and its units leave the source as TRANSFER_OUT, in one transaction.
 * The units must still be available once the hold is released: a person may have released the hold on the stock page
 * meanwhile, and the units must not be taken from another hold (an order's).
 */
export async function shipTransfer(id: string, opts: { version?: unknown; actor: string }) {
  const version = versionOf(opts.version)
  return changeTransfer(id, async (tx, after) => {
    const transfer = await claimTransfer(tx, id, { version, from: ['READY'], to: 'IN_TRANSIT', stamp: { shippedAt: new Date() }, what: 'shipped' })
    await lockProductStock(tx, transfer.lines.map((l) => l.productId))
    const holds = await openHoldsOf(tx, transfer.lines.map((l) => l.id))
    for (const line of transfer.lines) {
      for (const hold of holds.get(line.id) ?? []) {
        await releaseReservationInTx(tx, hold.id, { actor: opts.actor, reason: `transfer ${transfer.number} shipped` })
      }
      const level = await tx.stockLevel.findFirst({
        where: { productId: line.productId, locationId: transfer.sourceLocationId, variationId: line.variationId ?? null },
        select: { available: true },
      })
      if ((level?.available ?? 0) < line.quantity) throw InsufficientStockError.forHold(line.quantity, level?.available ?? 0, line.productId, transfer.sourceLocationId)
      const result = await applyStockMovementInTx(tx, {
        productId: line.productId,
        variationId: line.variationId ?? undefined,
        locationId: transfer.sourceLocationId,
        change: -line.quantity,
        reason: 'TRANSFER_OUT',
        referenceType: 'StockTransfer',
        referenceId: id,
        notes: `Transfer ${transfer.number} shipped`,
        actor: opts.actor,
      })
      await stampEnds(tx, result.movement.id, transfer.sourceLocationId, transfer.destinationLocationId)
      await tx.stockTransferLine.update({ where: { id: line.id }, data: { quantityShipped: line.quantity } })
      after.committed.push({ productId: line.productId, reason: 'TRANSFER_OUT', result })
    }
    await publishTransferStatus(tx, id)
  })
}

/**
 * IN_TRANSIT / PARTLY_RECEIVED → PARTLY_RECEIVED / RECEIVED: the units that arrived go in at the destination
 * (TRANSFER_IN). A line never receives more than it still has in transit.
 */
export async function receiveTransfer(id: string, opts: { version?: unknown; lines?: unknown; actor: string }) {
  const version = versionOf(opts.version)
  if (!Array.isArray(opts.lines) || opts.lines.length === 0) throw new TransferRefusal('NO_LINES', 400, 'Say what arrived: lines [{ lineId, quantity }].')
  const asked = new Map<string, number>()
  for (const item of opts.lines as Array<Record<string, unknown>>) {
    const lineId = typeof item?.lineId === 'string' ? item.lineId : ''
    if (!lineId) throw new TransferRefusal('BAD_INPUT', 400, 'Every received line needs a lineId.')
    if (!wholeAbove0(item.quantity)) throw new TransferRefusal('BAD_QUANTITY', 400, 'Every received line needs a quantity that is a whole number above 0.')
    if (asked.has(lineId)) throw new TransferRefusal('DUPLICATE_LINE', 400, 'A line is named twice: put all its arrived units in one entry.', { lineId })
    asked.set(lineId, item.quantity as number)
  }
  return changeTransfer(id, async (tx, after) => {
    const transfer = await claimTransfer(tx, id, { version, from: ['IN_TRANSIT', 'PARTLY_RECEIVED'], what: 'received' })
    for (const [lineId, quantity] of asked) {
      const line = transfer.lines.find((l) => l.id === lineId)
      if (!line) throw new TransferRefusal('UNKNOWN_LINE', 400, `Line ${lineId} is not on this transfer.`, { lineId })
      const rest = restOf(line)
      if (quantity > rest) throw new TransferRefusal('MORE_THAN_IN_TRANSIT', 409, `Only ${rest} units of this line are still in transit; ${quantity} cannot be received.`, { lineId, inTransit: rest, asked: quantity })
    }
    await lockProductStock(tx, transfer.lines.filter((l) => asked.has(l.id)).map((l) => l.productId))
    // Every movement of one press has one moment: so they are found together again (transfer-receipt-undo.service.ts).
    let at: Date | undefined
    for (const line of transfer.lines) {
      const quantity = asked.get(line.id)
      if (!quantity) continue
      const result = await applyStockMovementInTx(tx, {
        productId: line.productId,
        variationId: line.variationId ?? undefined,
        locationId: transfer.destinationLocationId,
        change: quantity,
        reason: 'TRANSFER_IN',
        referenceType: 'StockTransfer',
        referenceId: id,
        notes: `Transfer ${transfer.number} received`,
        actor: opts.actor,
      })
      at ??= result.movement.createdAt as Date
      await stampEnds(tx, result.movement.id, transfer.sourceLocationId, transfer.destinationLocationId, at)
      await tx.stockTransferLine.update({ where: { id: line.id }, data: { quantityReceived: { increment: quantity } } })
      after.committed.push({ productId: line.productId, reason: 'TRANSFER_IN', result })
    }
    const allIn = transfer.lines.every((l) => restOf(l) - (asked.get(l.id) ?? 0) === 0)
    await tx.stockTransfer.update({ where: { id }, data: allIn ? { status: 'RECEIVED', receivedAt: new Date() } : { status: 'PARTLY_RECEIVED' } })
    await publishTransferStatus(tx, id)
  })
}

/**
 * IN_TRANSIT / PARTLY_RECEIVED → CLOSED: what is still in transit either goes back to the source (`return`: TRANSFER_IN at
 * the source) or is written off (`lost`). A loss is booked at the source as the units coming back onto the books
 * (TRANSFER_IN, no layer) and leaving as TRANSIT_LOST (COGS booked, cost layers consumed) in the same transaction: the
 * source's on hand ends where it was, and the write-off goes through the one sanctioned writer like every movement.
 */
export async function closeTransfer(id: string, opts: { version?: unknown; mode?: unknown; actor: string; note?: string }) {
  const version = versionOf(opts.version)
  if (opts.mode !== 'return' && opts.mode !== 'lost') throw new TransferRefusal('BAD_MODE', 400, "mode must be 'return' (the rest goes back to the source) or 'lost' (the rest is written off).")
  const mode = opts.mode
  return changeTransfer(id, async (tx, after) => {
    const transfer = await claimTransfer(tx, id, { version, from: ['IN_TRANSIT', 'PARTLY_RECEIVED'], to: 'CLOSED', stamp: { closedAt: new Date() }, what: 'closed' })
    const open = transfer.lines.filter((l) => restOf(l) > 0)
    if (open.length === 0) throw new TransferRefusal('NOTHING_IN_TRANSIT', 409, 'Nothing of this transfer is still in transit.')
    await refuseUnlessOwnWarehouses(tx, transfer.sourceLocationId, transfer.destinationLocationId)
    await lockProductStock(tx, open.map((l) => l.productId))
    const words = opts.note ? ` · ${opts.note}` : ''
    for (const line of open) {
      const rest = restOf(line)
      const back = await applyStockMovementInTx(tx, {
        productId: line.productId,
        variationId: line.variationId ?? undefined,
        locationId: transfer.sourceLocationId,
        change: rest,
        reason: 'TRANSFER_IN',
        referenceType: 'StockTransfer',
        referenceId: id,
        notes: mode === 'return' ? `Transfer ${transfer.number} closed: ${rest} back at the source${words}` : `Transfer ${transfer.number} closed: ${rest} lost in transit, booked back to write off${words}`,
        actor: opts.actor,
      })
      await stampEnds(tx, back.movement.id, transfer.destinationLocationId, transfer.sourceLocationId)
      if (mode === 'return') {
        after.committed.push({ productId: line.productId, reason: 'TRANSFER_IN', result: back })
        continue
      }
      const lost = await applyStockMovementInTx(tx, {
        productId: line.productId,
        variationId: line.variationId ?? undefined,
        locationId: transfer.sourceLocationId,
        change: -rest,
        reason: 'TRANSIT_LOST',
        referenceType: 'StockTransfer',
        referenceId: id,
        notes: `Transfer ${transfer.number} closed: ${rest} lost in transit${words}`,
        actor: opts.actor,
      })
      await tx.stockTransferLine.update({ where: { id: line.id }, data: { quantityLost: { increment: rest } } })
      // The pair leaves available where it was: neither half is a stockout transition (no false "back in stock").
      const before = back.stockout.prevAvailable
      after.committed.push({ productId: line.productId, reason: 'TRANSFER_IN', result: { ...back, stockout: { ...back.stockout, nextAvailable: before } } })
      after.committed.push({ productId: line.productId, reason: 'TRANSIT_LOST', result: { ...lost, stockout: { ...lost.stockout, prevAvailable: before } } })
    }
    await publishTransferStatus(tx, id)
  })
}

/** DRAFT / READY → CANCELLED. A READY transfer's holds are released and the listings get the units back. */
export async function cancelTransfer(id: string, opts: { version?: unknown; actor: string; note?: string }) {
  const version = versionOf(opts.version)
  return changeTransfer(id, async (tx, after) => {
    const transfer = await claimTransfer(tx, id, { version, from: ['DRAFT', 'READY'], to: 'CANCELLED', stamp: { cancelledAt: new Date() }, what: 'cancelled (its units already left)' })
    const holds = await openHoldsOf(tx, transfer.lines.map((l) => l.id))
    if (holds.size) {
      await lockProductStock(tx, transfer.lines.map((l) => l.productId))
      for (const line of transfer.lines) {
        for (const hold of holds.get(line.id) ?? []) {
          await releaseReservationInTx(tx, hold.id, { actor: opts.actor, reason: `transfer ${transfer.number} cancelled${opts.note ? ` · ${opts.note}` : ''}` })
        }
      }
      await recascade(tx, after, transfer.lines.filter((l) => holds.has(l.id)).map((l) => l.productId), id, opts.actor)
    }
    await publishTransferStatus(tx, id)
  })
}

// ── in-transit readers (Stock W2-7) ───────────────────────────────────────────────────────────────────────────────
//
// "In transit" is its own number (plan §2): units a Stock transfer shipped and the destination has not received or
// written off yet. It counts in value (the cost layers belong to the product) but it is never sellable, so these readers
// are the ONLY place it is summed, and nothing here is ever added to on hand, available, totalStock or a listing.
// Per line: quantityShipped − quantityReceived − quantityLost, only while the transfer is IN_TRANSIT / PARTLY_RECEIVED
// (the same rule as `inTransitUnits`).
//
// Stock transfers run only between own warehouses (stock-transfer.service refuses FBA/Shopify ends). Units bound for
// Amazon FBA travel as an FBA inbound shipment (Send to FBA), which Replenishment counts as fbaInbound; they are never
// here, so the two never double count. Every reader below also keeps only transfers whose destination is a WAREHOUSE,
// so a row that reached the table some other way cannot leak in.
//
// Each reader is one grouped SQL statement on the client it is given: the workspace-scoped `prisma` (row-level
// security keeps it to the business in context, as for every other stock read) or a transaction client.

type InTransitDb = Prisma.TransactionClient | typeof prisma

const IN_TRANSIT_REST = Prisma.sql`GREATEST(l."quantityShipped" - l."quantityReceived" - l."quantityLost", 0)`
const IN_TRANSIT_JOINS = Prisma.sql`
  FROM "StockTransferLine" l
  JOIN "StockTransfer" t ON t.id = l."transferId"
  JOIN "StockLocation" d ON d.id = t."destinationLocationId"`
const IN_TRANSIT_WHERE = Prisma.sql`
  WHERE t.status IN ('IN_TRANSIT', 'PARTLY_RECEIVED') AND d.type = 'WAREHOUSE'
    AND l."quantityShipped" - l."quantityReceived" - l."quantityLost" > 0`
const IN_TRANSIT_FROM = Prisma.sql`${IN_TRANSIT_JOINS} ${IN_TRANSIT_WHERE}`
const anyOf = (column: Prisma.Sql, ids: string[] | undefined) => (ids ? Prisma.sql`AND ${column} = ANY(${ids}::text[])` : Prisma.empty)
const distinct = (ids: string[] | undefined) => (ids ? [...new Set(ids.filter(Boolean))] : undefined)

export interface InTransitByProductRow { productId: string; variationId: string | null; units: number }

/** Units in transit per product (and variation; null = the product itself). `productIds` omitted = every product. */
export async function inTransitByProduct(db: InTransitDb, productIds?: string[]): Promise<InTransitByProductRow[]> {
  const ids = distinct(productIds)
  if (ids?.length === 0) return []
  return db.$queryRaw<InTransitByProductRow[]>`
    SELECT l."productId" AS "productId", l."variationId" AS "variationId", sum(${IN_TRANSIT_REST})::int AS units
    ${IN_TRANSIT_FROM} ${anyOf(Prisma.sql`l."productId"`, ids)}
    GROUP BY l."productId", l."variationId"`
}

export interface InTransitByDestinationRow { destinationLocationId: string; productId: string; variationId: string | null; units: number }

/**
 * Units in transit per DESTINATION warehouse, product and variation: what each own warehouse will receive from Stock
 * transfers already on the way. Built for Replenishment's ATP / Incoming (atp.service, which Replenishment owns):
 *
 *   import { inTransitByDestination } from './stock/stock-transfer.service.js'
 *   const rows = await inTransitByDestination(prisma, { productIds, locationIds })   // or a transaction client
 *   // rows: [{ destinationLocationId, productId, variationId, units }] (only units > 0)
 *
 * Add these units to a warehouse's INCOMING, never to its on hand or available: the units already left the source
 * (TRANSFER_OUT), so they are in no StockLevel and nothing else counts them. FBA-bound units are not here (see above).
 */
export async function inTransitByDestination(
  db: InTransitDb,
  opts: { productIds?: string[]; locationIds?: string[] } = {},
): Promise<InTransitByDestinationRow[]> {
  const productIds = distinct(opts.productIds)
  const locationIds = distinct(opts.locationIds)
  if (productIds?.length === 0 || locationIds?.length === 0) return []
  return db.$queryRaw<InTransitByDestinationRow[]>`
    SELECT t."destinationLocationId" AS "destinationLocationId", l."productId" AS "productId", l."variationId" AS "variationId",
      sum(${IN_TRANSIT_REST})::int AS units
    ${IN_TRANSIT_FROM} ${anyOf(Prisma.sql`l."productId"`, productIds)} ${anyOf(Prisma.sql`t."destinationLocationId"`, locationIds)}
    GROUP BY t."destinationLocationId", l."productId", l."variationId"`
}

/**
 * The stock page's rows: units in transit for each id asked for. A product counts its own lines (every variation); a
 * parent counts its children's and grandchildren's, the same two levels the rows add up for on hand. Ids with nothing
 * in transit are 0.
 */
export async function inTransitForRows(db: InTransitDb, productIds: string[]): Promise<Map<string, number>> {
  const ids = distinct(productIds) ?? []
  const out = new Map<string, number>(ids.map((id) => [id, 0]))
  if (ids.length === 0) return out
  const rows = await db.$queryRaw<Array<{ id: string; units: number }>>`
    SELECT k.id AS id, sum(${IN_TRANSIT_REST})::int AS units
    ${IN_TRANSIT_JOINS}
    JOIN "Product" p ON p.id = l."productId"
    LEFT JOIN "Product" pp ON pp.id = p."parentId"
    CROSS JOIN LATERAL (SELECT DISTINCT x.id FROM (VALUES (p.id), (p."parentId"), (pp."parentId")) AS x(id) WHERE x.id IS NOT NULL) k
    ${IN_TRANSIT_WHERE} AND k.id = ANY(${ids}::text[])
    GROUP BY k.id`
  for (const row of rows) out.set(row.id, row.units)
  return out
}

/** The KPI strip: every unit in transit, and how many open transfers carry them. */
export async function inTransitTotals(db: InTransitDb): Promise<{ units: number; transfers: number }> {
  const [row] = await db.$queryRaw<Array<{ units: number; transfers: number }>>`
    SELECT COALESCE(sum(${IN_TRANSIT_REST}), 0)::int AS units, count(DISTINCT t.id)::int AS transfers
    ${IN_TRANSIT_FROM}`
  return { units: row?.units ?? 0, transfers: row?.transfers ?? 0 }
}

export interface InTransitLine {
  transferId: string
  number: string
  status: TransferStatus
  destination: { id: string; code: string; name: string }
  units: number
  shippedAt: Date | null
}

/**
 * The product drawer: one line per open transfer carrying any of `productIds` or a variation (child product) of one of
 * them, oldest shipment first.
 */
export async function inTransitLinesFor(db: InTransitDb, productIds: string[]): Promise<{ units: number; lines: InTransitLine[] }> {
  const ids = distinct(productIds) ?? []
  if (ids.length === 0) return { units: 0, lines: [] }
  const rows = await db.$queryRaw<Array<{ transferId: string; number: string; status: TransferStatus; destinationId: string; destinationCode: string; destinationName: string; units: number; shippedAt: Date | null }>>`
    SELECT t.id AS "transferId", t.number AS number, t.status::text AS status,
      d.id AS "destinationId", d.code AS "destinationCode", d.name AS "destinationName",
      sum(${IN_TRANSIT_REST})::int AS units, t."shippedAt" AS "shippedAt"
    ${IN_TRANSIT_JOINS}
    JOIN "Product" p ON p.id = l."productId"
    ${IN_TRANSIT_WHERE} AND (l."productId" = ANY(${ids}::text[]) OR p."parentId" = ANY(${ids}::text[]))
    GROUP BY t.id, d.id
    ORDER BY t."shippedAt" ASC NULLS LAST, t.number ASC`
  const lines = rows.map((r) => ({
    transferId: r.transferId,
    number: r.number,
    status: r.status,
    destination: { id: r.destinationId, code: r.destinationCode, name: r.destinationName },
    units: r.units,
    shippedAt: r.shippedAt,
  }))
  return { units: lines.reduce((sum, line) => sum + line.units, 0), lines }
}
