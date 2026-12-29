import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * H.2 (Inbound) — receiving service.
 *
 * Extracts the receive flow + adds the discrepancy / attachment / QC
 * release / state-machine surface. Routes delegate here so the same
 * logic is reachable from REST and from internal callers (cron, bulk
 * ops, future supplier portal).
 *
 * State machine (InboundStatus transitions):
 *
 *   DRAFT ───► SUBMITTED ───► IN_TRANSIT ───► ARRIVED ───► RECEIVING
 *      │           │              │              │            │
 *      │           │              │              │            ▼
 *      │           │              │              │     PARTIALLY_RECEIVED
 *      │           │              │              │            │
 *      │           │              │              │            ▼
 *      │           │              │              │       RECEIVED ──► RECONCILED ──► CLOSED
 *      ▼           ▼              ▼              ▼
 *      ─────────────── CANCELLED ────────────────
 *
 * Auto-transitions:
 *  - RECEIVING / PARTIALLY_RECEIVED → RECEIVED when every item has
 *    quantityReceived ≥ quantityExpected (after a receive batch).
 *  - RECEIVING / ARRIVED → PARTIALLY_RECEIVED when some items have
 *    quantityReceived > 0 but not all met (after a receive batch).
 *  - RECEIVED → RECONCILED when every discrepancy is RESOLVED, DISPUTED,
 *    or WAIVED.
 *
 * Manual transitions (for the operator):
 *  - DRAFT → SUBMITTED, CANCELLED
 *  - SUBMITTED → IN_TRANSIT, CANCELLED
 *  - IN_TRANSIT → ARRIVED, CANCELLED
 *  - ARRIVED → RECEIVING, CANCELLED
 *  - RECEIVED / RECONCILED → CLOSED
 *  - * (non-terminal) → CANCELLED
 *
 * Terminal: CLOSED, CANCELLED. No re-open.
 */

import prisma from '../db.js'
import type { InboundStatus, Prisma } from '@prisma/client'
import { afterStockMovementCommit, applyStockMovementInTx, InsufficientStockError, type StockMovementTxResult } from './stock-movement.service.js'
import type { TakesBack } from './stock/stock-follow.js'
import { publishInboundEvent } from './inbound-events.service.js'
import { publishPoEvent } from './po-events.service.js'
import { logger } from '../utils/logger.js'
import { ensureDeliveryRate, lineLayerCostInTx, poLineCost, type LayerCost } from './supply/goods-cost.js'
import { recordStatusChanges } from './supply/inbound-status-history.js'
import { claimsPieces, layDown, lineStandings, lyingOf, moveClaimed, saveStandings, REPORT_ORDER, type Place, type Standing } from './supply/inbound-claims.js'
import { recordProblemMoves } from './supply/inbound-problem-history.js'
import { receiveIntoLotInTx } from './lot.service.js'
import { assignReceivedToBinInTx } from './bin.service.js'
import { recheckSupply } from './supply/supply-change.service.js'

// ─── State machine ──────────────────────────────────────────────────

const ALLOWED_MANUAL_TRANSITIONS: Record<string, InboundStatus[]> = {
  DRAFT:               ['SUBMITTED', 'CANCELLED'],
  // At the door without an "in transit" before it: many deliveries have no tracking (the window offers Mark arrived).
  SUBMITTED:           ['IN_TRANSIT', 'ARRIVED', 'DRAFT', 'CANCELLED'],
  IN_TRANSIT:          ['ARRIVED', 'CANCELLED'],
  ARRIVED:             ['RECEIVING', 'CANCELLED'],
  RECEIVING:           ['CANCELLED'],
  PARTIALLY_RECEIVED:  ['CANCELLED'],
  RECEIVED:            ['CLOSED', 'RECONCILED'],
  RECONCILED:          ['CLOSED'],
  CLOSED:              [],
  CANCELLED:           [],
}

const STATUS_WORD: Record<string, string> = { DRAFT: 'a draft', SUBMITTED: 'expected', PARTIALLY_RECEIVED: 'partly received' }
const statusWord = (status: string) => STATUS_WORD[status] ?? status.toLowerCase().replace(/_/g, ' ')

export class InvalidTransitionError extends Error {
  constructor(public from: string, public to: string) {
    super(from === to ? `This shipment is already ${statusWord(to)}.` : `This shipment is ${statusWord(from)} now. It cannot be set to ${statusWord(to)}.`)
    this.name = 'InvalidTransitionError'
  }
}

export class NotFoundError extends Error {
  constructor(what: string, id: string) {
    super(`${what} not found: ${id}`)
    this.name = 'NotFoundError'
  }
}

/** Lines whose received total moved after the screen read it. Nothing was booked for them; the other lines were. */
export class ReceiveConflictError extends Error {
  constructor(public conflicts: Array<{ itemId: string; sku: string; quantityReceived: number }>) {
    super(`Changed meanwhile: ${conflicts.map((c) => `${c.sku} now shows ${c.quantityReceived} received`).join(', ')}. Nothing was booked for ${conflicts.length === 1 ? 'it' : 'them'}; check the total and enter it again.`)
    this.name = 'ReceiveConflictError'
  }
}

/** The shipment can no longer take stock in or out: cancelled, closed, in the bin, an old FBA send, its work order
 *  already booked the units, or its purchase order is cancelled. Nothing was booked. The route answers 409. */
export class InboundNotReceivableError extends Error {
  constructor(public code: string, message: string) {
    super(message)
    this.name = 'InboundNotReceivableError'
  }
}

/**
 * Inbound A2 — a QC decision or a receive that the line's QC counts do not allow: a correction that takes more units
 * than its bucket holds (BUCKET_SHORT), a QC label change on units already counted (QC_ALREADY_COUNTED), a release or
 * scrap with nothing (or too little) to take (NOTHING_TO_TAKE), a screen that saw another count (COUNT_MOVED), a
 * write-off of stock that already left the shelf (STOCK_GONE). Routes answer 409 with the code.
 */
export class InboundQcError extends Error {
  constructor(readonly code: 'BUCKET_SHORT' | 'QC_ALREADY_COUNTED' | 'NOTHING_TO_TAKE' | 'COUNT_MOVED' | 'STOCK_GONE', message: string, readonly current?: number) {
    super(message)
    this.name = 'InboundQcError'
  }
}

/** The four QC counts of a line. quantityReceived = passed + held + failed + scrapped; only passed units are in stock. */
export interface QcCounts {
  quantityReceived: number
  quantityPassed: number
  quantityHeld: number
  quantityFailed: number
  quantityScrapped: number
  qcStatus: string | null
}
export type QcBucket = 'PASSED' | 'HELD' | 'FAILED' | 'SCRAPPED'
const BUCKET_FIELD = { PASSED: 'quantityPassed', HELD: 'quantityHeld', FAILED: 'quantityFailed', SCRAPPED: 'quantityScrapped' } as const
/** The same places in the words of the claims (supply/inbound-claims.ts). */
const PLACE_OF = { PASSED: 'passed', HELD: 'held', FAILED: 'failed', SCRAPPED: 'scrapped' } as const satisfies Record<QcBucket, Place>
const BUCKET_WORD = { PASSED: 'passed (in stock)', HELD: 'held', FAILED: 'failed', SCRAPPED: 'scrapped' } as const
const QC_COUNT_SELECT = { quantityReceived: true, quantityPassed: true, quantityHeld: true, quantityFailed: true, quantityScrapped: true, qcStatus: true } as const

/** The bucket a receive's QC label puts units into: HOLD → held, FAIL → failed, PASS or nothing → passed. */
export function bucketOfQc(qc: string | null | undefined): Exclude<QcBucket, 'SCRAPPED'> {
  return qc === 'HOLD' ? 'HELD' : qc === 'FAIL' ? 'FAILED' : 'PASSED'
}

/** The line's QC summary from its counts: HOLD, then FAIL, then PASS, then SCRAPPED (null when nothing received). */
export function qcSummary(c: Omit<QcCounts, 'qcStatus' | 'quantityReceived'>): string | null {
  return c.quantityHeld > 0 ? 'HOLD' : c.quantityFailed > 0 ? 'FAIL' : c.quantityPassed > 0 ? 'PASS' : c.quantityScrapped > 0 ? 'SCRAPPED' : null
}

/**
 * The counts made whole again when they do not add up to quantityReceived — a line the old code changed during the
 * deploy (it moved received and stock, never the counts). The difference goes to the bucket the line's label names
 * (PASS or nothing → passed: the old code stocked those units); a shortfall is taken from that bucket first, then from
 * the others. Pure: the caller writes the result under the line lock.
 */
export function healQcCounts(c: QcCounts): QcCounts {
  const out = { ...c }
  let diff = c.quantityReceived - (c.quantityPassed + c.quantityHeld + c.quantityFailed + c.quantityScrapped)
  if (diff === 0) return out
  const first: QcBucket = c.qcStatus === 'SCRAPPED' ? 'SCRAPPED' : c.qcStatus === 'HOLD' || c.qcStatus === 'FAIL' ? bucketOfQc(c.qcStatus) : 'PASSED'
  if (diff > 0) { out[BUCKET_FIELD[first]] += diff; return out }
  for (const b of [first, 'PASSED', 'HELD', 'FAILED', 'SCRAPPED'] as QcBucket[]) {
    const take = Math.min(out[BUCKET_FIELD[b]], -diff)
    out[BUCKET_FIELD[b]] -= take
    diff += take
    if (diff === 0) break
  }
  return out
}

/** The stock reason of a receive or a QC release, by shipment type. */
function receiveReason(type: string): any {
  return ({ SUPPLIER: 'SUPPLIER_DELIVERY', MANUFACTURING: 'MANUFACTURING_OUTPUT', FBA: 'FBA_TRANSFER_OUT', TRANSFER: 'INBOUND_RECEIVED' } as Record<string, string>)[type] ?? 'INBOUND_RECEIVED'
}

/** Statuses after which a shipment takes no more stock (receive, QC release). */
const NOT_RECEIVABLE_STATUSES = ['CANCELLED', 'CLOSED', 'RECONCILED']
/** A decision about units that came already (release, scrap) is still open on a reconciled shipment: they lie on hold, and nothing else gets them out. */
const NOT_DECIDABLE_STATUSES = ['CANCELLED', 'CLOSED']

/** Why this shipment may not move stock now, or null when it may. One rule for receive (`units: 'new'`) and QC release and scrap (`'held'`). */
function notReceivableReason(s: {
  status: string
  deletedAt: Date | null
  type: string
  workOrder?: { status: string } | null
  purchaseOrder?: { status: string; deletedAt: Date | null } | null
}, units: 'new' | 'held' = 'new'): InboundNotReceivableError | null {
  if (s.deletedAt) return new InboundNotReceivableError('IN_BIN', 'This shipment is in the bin. Restore it first.')
  if ((units === 'held' ? NOT_DECIDABLE_STATUSES : NOT_RECEIVABLE_STATUSES).includes(s.status)) {
    return new InboundNotReceivableError('FINISHED', `This shipment is ${s.status.toLowerCase()} and takes no more stock.`)
  }
  // Owner 2026-10-08: FBA sends live in Outbound › FBA shipments; an old FBA row here is read-only.
  if (s.type === 'FBA') {
    return new InboundNotReceivableError('FBA_MOVED', 'Old FBA shipment: read-only. FBA sends live in Outbound › FBA shipments.')
  }
  // Completing the work order already put these units on the shelf (FR work-order complete); receiving would add them twice.
  if (s.type === 'MANUFACTURING' && s.workOrder?.status === 'COMPLETED') {
    return new InboundNotReceivableError('WORK_ORDER_DONE', 'Its work order is completed: those units are already in stock.')
  }
  if (s.purchaseOrder && (s.purchaseOrder.status === 'CANCELLED' || s.purchaseOrder.deletedAt)) {
    return new InboundNotReceivableError('PO_CANCELLED', 'Its purchase order is cancelled or deleted.')
  }
  return null
}

/** Stock breach #4: an Inbound TRANSFER added units at the destination and took none from a source (the shipment has no
 *  source), so every unit was counted twice. Moves between own warehouses now live in Stock › Transfers. New TRANSFER
 *  shipments are refused at create (400); receiving or releasing a QC hold on an old one is refused (409) before anything
 *  moves. Old rows stay visible and may still be cancelled or closed. */
export const TRANSFER_MOVED_CODE = 'TRANSFER_MOVED'
export const TRANSFER_MOVED_MESSAGE = 'Transfers between warehouses now live in Stock › Transfers. Nothing was booked here: move the stock there and cancel this inbound shipment.'

export class TransferInboundRetiredError extends Error {
  readonly code = TRANSFER_MOVED_CODE
  constructor() {
    super(TRANSFER_MOVED_MESSAGE)
    this.name = 'TransferInboundRetiredError'
  }
}

// ─── Receive ────────────────────────────────────────────────────────

interface ReceiveItemInput {
  itemId: string
  /** The line's new received TOTAL; the stock moves by the difference to the received count now. */
  quantityReceived: number
  /** The received total the screen showed when the person set quantityReceived (desk, mobile, scan send it). When the
   *  line no longer stands there — another receiver, another tab — nothing is booked for it and receiveItems throws
   *  ReceiveConflictError once the other lines are done, so a screen holding an older total can neither swallow
   *  another receiver's units nor book a negative. Without it the total is booked as before (Claude, PO receive). */
  expectedReceived?: number
  qcStatus?: string
  qcNotes?: string
  idempotencyKey?: string
  notes?: string
  /** Append-only — pushed onto InboundShipmentItem.photoUrls */
  photoUrls?: string[]
  /** L.11 — optional lot capture. When lotNumber is set AND the
   *  receive results in stock-up (qcStatus PASS or unset), a Lot row
   *  is created (or upserted into) and linked back to the
   *  StockMovement that recorded the stock change. */
  lotNumber?: string
  expiresAt?: string
  supplierLotRef?: string
  lotNotes?: string
  /** F1.13 — optional bin assignment on receive. When set, the bin
   *  must already exist at the shipment's StockLocation; the helper
   *  upserts StockBinQuantity += delta and decorates the receive
   *  StockMovement with the binId. Failures don't roll back the
   *  receive — the operator can put away the bin manually after. */
  binCode?: string
}

interface ReceiveArgs {
  shipmentId: string
  items: ReceiveItemInput[]
  actor?: string
  receivedById?: string
}

/** Inbound A4 — a lot or bin that cannot be booked refuses the line: nothing of it is written. */
export class InboundLotBinError extends Error {
  constructor(readonly code: 'BIN_UNKNOWN' | 'BIN_INACTIVE', message: string) {
    super(message)
    this.name = 'InboundLotBinError'
  }
}

interface LotBinInput {
  lotNumber?: string | null
  expiresAt?: Date | string | null
  supplierLotRef?: string | null
  lotNotes?: string | null
  binCode?: string | null
}

/**
 * Inbound A4 — book the lot and the bin of units that just went into stock, inside the same transaction as the stock
 * movement. Before, both were written after the commit and a failure was only logged (stock without its lot or bin).
 * The bin must exist and be active at the movement's location, else InboundLotBinError rolls the whole line back.
 */
async function bookLotAndBinInTx(tx: Prisma.TransactionClient, args: {
  productId: string
  units: number
  moved: StockMovementTxResult
  input: LotBinInput
  originPoId: string | null
  originInboundShipmentId: string
}): Promise<{ lotNumber: string | null; binCode: string | null }> {
  const lotNumber = args.input.lotNumber?.trim() || null
  const binCode = args.input.binCode?.trim() || null
  if (lotNumber) {
    await receiveIntoLotInTx(tx, {
      productId: args.productId,
      lotNumber,
      unitsAdded: args.units,
      expiresAt: args.input.expiresAt ? new Date(args.input.expiresAt) : null,
      supplierLotRef: args.input.supplierLotRef ?? null,
      originPoId: args.originPoId,
      originInboundShipmentId: args.originInboundShipmentId,
      originStockMovementId: args.moved.movement.id,
      notes: args.input.lotNotes ?? null,
    })
  }
  if (binCode) {
    const locationId = args.moved.stockout.resolvedLocationId
    const bin = await tx.stockBin.findUnique({ where: { locationId_code: workspaceKey({ locationId, code: binCode }) }, select: { isActive: true } })
    if (!bin) throw new InboundLotBinError('BIN_UNKNOWN', `Bin ${binCode} does not exist in this warehouse. Create it in Stock › Bins, or leave the bin empty.`)
    if (!bin.isActive) throw new InboundLotBinError('BIN_INACTIVE', `Bin ${binCode} is switched off. Pick another bin, or switch it on in Stock › Bins.`)
    await assignReceivedToBinInTx(tx, { productId: args.productId, locationId, binCode, quantity: args.units, receiveMovementId: args.moved.movement.id })
  }
  return { lotNumber, binCode }
}

/**
 * A step that follows from pieces already in stock. The server can be busy at that moment ("Unable to start a transaction in the
 * given time"): then the pieces were booked, the person read an error, and the shipment stayed on Expected while its order said
 * Received. So it is tried once more after a moment, and then left to the log: the next save on the shipment puts it right.
 */
export async function afterBooking(what: string, shipmentId: string, step: () => Promise<unknown>): Promise<void> {
  try {
    await step()
  } catch (first) {
    logger.warn(`[inbound] ${what} failed after the booking, tried again`, { shipmentId, err: first })
    await new Promise((resolve) => setTimeout(resolve, 300))
    await step().catch((err) => logger.error(`[inbound] ${what} is behind the booked pieces`, { shipmentId, err }))
  }
}

/**
 * Which receipts of a line go back when its total gets smaller: the one the Undo names (key `undo:<receipt id>`), else the newest
 * first. What a receipt still has is what its cost layer still counts as received, so one that went back already gives nothing.
 * Their movements, lots and bins are what the stock writer makes smaller (stock/stock-follow.ts).
 */
async function receiptsTakenBackInTx(tx: Prisma.TransactionClient, itemId: string, units: number, idempotencyKey: string | undefined): Promise<TakesBack> {
  const named = /^undo:(.+)$/.exec(idempotencyKey ?? '')?.[1]
  const receipts = await tx.inboundReceipt.findMany({
    where: { inboundShipmentItemId: itemId, quantity: { gt: 0 }, stockMovementId: { not: null } },
    select: { id: true, quantity: true, stockMovementId: true, receivedAt: true, lotNumber: true, binCode: true },
  })
  // Units that went on hold first came into stock by their release.
  const releases = await tx.inboundQcAction.findMany({
    where: { inboundShipmentItemId: itemId, action: 'RELEASE', stockMovementId: { not: null } }, select: { quantity: true, stockMovementId: true, createdAt: true },
  })
  const booked = [
    ...receipts.map((r) => ({ movementId: r.stockMovementId!, quantity: r.quantity, at: r.receivedAt, lotNumber: r.lotNumber, binCode: r.binCode, first: r.id === named })),
    ...releases.map((r) => ({ movementId: r.stockMovementId!, quantity: r.quantity, at: r.createdAt, lotNumber: null, binCode: null, first: false })),
  ].sort((a, b) => Number(b.first) - Number(a.first) || b.at.getTime() - a.at.getTime())
  const layers = await tx.stockCostLayer.findMany({ where: { stockMovementId: { in: booked.map((b) => b.movementId) } }, select: { stockMovementId: true, unitsReceived: true } })
  const has = new Map(layers.map((l) => [l.stockMovementId!, l.unitsReceived] as const))
  const out = { movementIds: [] as string[], lots: [] as Array<{ lotNumber: string; units: number }>, bins: [] as Array<{ binCode: string; units: number }> }
  let left = units
  for (const b of booked) {
    if (left <= 0) break
    const take = Math.min(left, has.get(b.movementId) ?? b.quantity)
    if (take <= 0) continue
    left -= take
    out.movementIds.push(b.movementId)
    if (b.lotNumber) out.lots.push({ lotNumber: b.lotNumber, units: take })
    if (b.binCode) out.bins.push({ binCode: b.binCode, units: take })
  }
  return out
}

export async function receiveItems(args: ReceiveArgs) {
  const { shipmentId, items, actor, receivedById } = args
  const shipment = await prisma.inboundShipment.findUnique({
    where: { id: shipmentId },
    include: {
      items: true,
      workOrder: { select: { status: true } },
      purchaseOrder: { select: { status: true, deletedAt: true } },
    },
  })
  if (!shipment) throw new NotFoundError('InboundShipment', shipmentId)
  if (shipment.type === 'TRANSFER') throw new TransferInboundRetiredError()
  const refusal = notReceivableReason(shipment)
  if (refusal) throw refusal

  const reason = receiveReason(shipment.type)
  const sign = shipment.type === 'FBA' ? -1 : 1
  const conflicts: ReceiveConflictError['conflicts'] = []
  const costEstimated: string[] = []
  // Units went back (an undone receipt): only then may a status go back too. An undo sent again after a lost answer moves
  // nothing, and still puts the status right.
  let correction = false
  // The rate of the day stands on the delivery before its lines are locked (supply/goods-cost.ts says why here).
  await ensureDeliveryRate(shipmentId)

  for (const upd of items) {
    const orig = shipment.items.find((it) => it.id === upd.itemId)
    if (!orig) continue

    const target = Number(upd.quantityReceived)
    if (!Number.isFinite(target) || target < 0) continue
    // An unreadable seen total is a mismatch (NaN equals nothing): refused, never booked blind.
    const expected = upd.expectedReceived == null ? null : Number(upd.expectedReceived)

    // MCP full control 08 S10 — the line is locked while its received count is read and the stock moved, in one
    // transaction. Before, two identical receives of "5 received" (a double-click, a retried request) both read 0,
    // both added 5 and the shelf showed 10. Now the second waits, finds 5 already received and moves nothing; two
    // different targets end at the later one with the stock moved by exactly the difference each time.
    // A screen's receive also says which total it saw (expectedReceived): two receivers who both saw 0 and both
    // counted 5 would otherwise book 5 once, and a screen still showing 0 that sends 3 would book −2. The line must
    // still stand at the total the screen saw, or nothing moves and the person is shown the current total.
    // Inbound A2 — the units of this receive go to the bucket its QC label names; only passed units move stock.
    const bucket = bucketOfQc(upd.qcStatus)
    const isStock = bucket === 'PASSED' && !!orig.productId
    const settled = await prisma.$transaction(async (tx) => {
      // The shipment may have been cancelled or binned since it was read: FOR SHARE waits for such a change to commit
      // (and holds it off until this line commits), then the rule is checked again.
      const [live] = await tx.$queryRaw<Array<{ status: string; deletedAt: Date | null }>>`
        SELECT status::text AS status, "deletedAt" FROM "InboundShipment" WHERE id = ${shipment.id} FOR SHARE`
      const lateRefusal = live ? notReceivableReason({ ...shipment, status: live.status, deletedAt: live.deletedAt }) : null
      if (lateRefusal) throw lateRefusal
      await tx.$queryRaw`SELECT id FROM "InboundShipmentItem" WHERE id = ${orig.id} FOR UPDATE`
      const fresh = await tx.inboundShipmentItem.findUniqueOrThrow({ where: { id: orig.id }, select: QC_COUNT_SELECT })

      // Idempotency dedupe FIRST (IB-4): a retried tap whose first answer was lost finds its own receipt and moves
      // nothing. Checked after the seen total, the retry met its own booking as "changed meanwhile" (a false 409).
      if (upd.idempotencyKey) {
        const existing = await tx.inboundReceipt.findFirst({
          where: { inboundShipmentItemId: orig.id, idempotencyKey: upd.idempotencyKey },
          select: { id: true },
        })
        if (existing) return { delta: 0, moved: null, duplicate: true }
      }

      if (expected !== null && fresh.quantityReceived !== expected) return { delta: 0, moved: null, conflict: fresh.quantityReceived }
      const delta = target - fresh.quantityReceived
      if (delta === 0) return { delta: 0, moved: null }

      // The counts after this receive. A correction (delta < 0) takes units back from the bucket its label names; it
      // never takes held or failed units out of stock they were never in, and never more than the bucket holds.
      const counts = healQcCounts(fresh)
      const field = BUCKET_FIELD[bucket]
      if (delta < 0 && counts[field] < -delta) {
        throw new InboundQcError('BUCKET_SHORT', `${orig.sku}: only ${counts[field]} unit(s) are ${BUCKET_WORD[bucket]}, so ${-delta} cannot be taken back from them. Scrap or release the others instead.`, counts[field])
      }
      counts[field] += delta
      counts.quantityReceived = target

      // Inbound A5 — units into stock carry the line's cost into the cost layer.
      const cost: LayerCost = isStock && sign > 0 && delta > 0 ? await lineLayerCostInTx(tx, shipment, orig) : { estimated: false }
      // QC PASS or unset = stock; FAIL/HOLD = log event but no stock.
      const moved = isStock
        ? await applyStockMovementInTx(tx, {
            productId: orig.productId!,
            warehouseId: shipment.warehouseId ?? undefined,
            change: sign * delta,
            reason,
            referenceType: 'InboundShipment',
            referenceId: shipment.id,
            actor: actor ?? 'inbound-receive',
            ...(cost.unitCostCents !== undefined ? { receiveLayerUnitCostCents: cost.unitCostCents } : {}),
            ...(cost.unsure ? { receiveLayerUnsure: cost.unsure } : {}),
            ...(cost.note ? { notes: cost.note } : {}),
            ...(sign > 0 && delta < 0 ? { takesBack: await receiptsTakenBackInTx(tx, orig.id, -delta, upd.idempotencyKey) } : {}),
          })
        : null
      if (moved && cost.note) await recordCostEstimateInTx(tx, shipment.id, orig, delta, cost.note, actor)
      // Inbound A4 — the lot and bin of units that went into stock are booked here, in this transaction.
      if (moved && sign > 0 && delta > 0) {
        await bookLotAndBinInTx(tx, {
          productId: orig.productId!, units: delta, moved, input: upd,
          originPoId: shipment.purchaseOrderId ?? null, originInboundShipmentId: shipment.id,
        })
      }

      const itemUpdate: Prisma.InboundShipmentItemUpdateInput = {
        quantityReceived: target,
        quantityPassed: counts.quantityPassed,
        quantityHeld: counts.quantityHeld,
        quantityFailed: counts.quantityFailed,
        quantityScrapped: counts.quantityScrapped,
        qcStatus: qcSummary(counts),
        // Inbound A5 — (line cost − PO line cost) × units received, in the shipment currency; null without both.
        costVarianceCents: await costVarianceInTx(tx, shipment, orig, target),
      }
      if (upd.qcNotes !== undefined) itemUpdate.qcNotes = upd.qcNotes ?? null
      if (upd.photoUrls && upd.photoUrls.length > 0) {
        itemUpdate.photoUrls = { push: upd.photoUrls }
      }
      await tx.inboundReceipt.create({
        data: {
          inboundShipmentItemId: orig.id,
          quantity: delta,
          qcStatus: upd.qcStatus ?? null,
          qcNotes: upd.qcNotes ?? null,
          notes: [upd.notes, moved && cost.note ? cost.note : null].filter(Boolean).join('\n') || null,
          idempotencyKey: upd.idempotencyKey ?? null,
          stockMovementId: moved?.movement.id ?? null,
          receivedBy: actor ?? 'inbound-receive',
          // Inbound A4 — kept on every receipt; held / failed units get them applied when they are released.
          ...(delta > 0 ? {
            lotNumber: upd.lotNumber?.trim() || null,
            expiresAt: upd.expiresAt ? new Date(upd.expiresAt) : null,
            supplierLotRef: upd.supplierLotRef ?? null,
            lotNotes: upd.lotNotes ?? null,
            binCode: upd.binCode?.trim() || null,
          } : {}),
        },
      })
      await tx.inboundShipmentItem.update({ where: { id: orig.id }, data: itemUpdate })
      // The PO line's received count, in the same transaction: lock the PO line, then sum every inbound line linked to
      // it (this one included). Two shipments of one PO received at once wait for each other, so no update is lost.
      if (orig.purchaseOrderItemId) {
        await tx.$queryRaw`SELECT id FROM "PurchaseOrderItem" WHERE id = ${orig.purchaseOrderItemId} FOR UPDATE`
        const sum = await tx.inboundShipmentItem.aggregate({
          where: { purchaseOrderItemId: orig.purchaseOrderItemId },
          _sum: { quantityReceived: true },
        })
        await tx.purchaseOrderItem.update({
          where: { id: orig.purchaseOrderItemId },
          data: { quantityReceived: sum._sum.quantityReceived ?? 0 },
        })
      }
      return { delta, moved, estimated: !!(moved && cost.note) }
    })

    if ('conflict' in settled) {
      conflicts.push({ itemId: orig.id, sku: orig.sku, quantityReceived: settled.conflict })
      continue
    }
    if (settled.delta < 0 || ('duplicate' in settled && expected !== null && target < expected)) correction = true
    if (settled.delta === 0) {
      if ('duplicate' in settled) continue
      // Inbound A2 — a QC label change on units already counted is a decision, never a silent flip. PASS releases every
      // held and failed unit into stock (the locked release below). HOLD or FAIL on units already passed is refused:
      // they are in stock, so scrap them or receive more.
      if (upd.qcStatus === 'PASS') {
        const now = await prisma.inboundShipmentItem.findUniqueOrThrow({ where: { id: orig.id }, select: QC_COUNT_SELECT })
        const c = healQcCounts(now)
        if (c.quantityHeld + c.quantityFailed > 0) {
          await releaseQc({ shipmentId: shipment.id, itemId: orig.id, actor, idempotencyKey: upd.idempotencyKey ? `${upd.idempotencyKey}:release` : undefined })
        }
      } else if (upd.qcStatus === 'HOLD' || upd.qcStatus === 'FAIL') {
        const now = await prisma.inboundShipmentItem.findUniqueOrThrow({ where: { id: orig.id }, select: QC_COUNT_SELECT })
        const c = healQcCounts(now)
        if (c.quantityPassed > 0 && qcSummary(c) !== upd.qcStatus) {
          throw new InboundQcError('QC_ALREADY_COUNTED', `${orig.sku}: ${c.quantityPassed} unit(s) already passed QC and are in stock. Scrap them, or receive more units as ${upd.qcStatus === 'HOLD' ? 'held' : 'failed'}.`, c.quantityPassed)
        }
      }
      // Notes + photo append still allowed without stock churn.
      const data: Prisma.InboundShipmentItemUpdateInput = {}
      if (upd.qcNotes !== undefined) data.qcNotes = upd.qcNotes ?? null
      if (upd.photoUrls && upd.photoUrls.length > 0) {
        data.photoUrls = { push: upd.photoUrls }
      }
      if (Object.keys(data).length > 0) {
        await prisma.inboundShipmentItem.update({ where: { id: orig.id }, data })
      }
      continue
    }
    if ('estimated' in settled && settled.estimated) costEstimated.push(orig.id)
    if (!settled.moved || !orig.productId) continue
    // The instant channel push, stockout hook and read-cache refresh, after the commit (as applyStockMovement does).
    await afterStockMovementCommit({ productId: orig.productId, reason }, settled.moved)
  }

  // The pieces are booked. What follows from them (arrival, order status, shipment status) never turns the answer into an error.
  // Update shipment cursor + auto-transition status if appropriate.
  await afterBooking('arrival', shipmentId, () => prisma.inboundShipment.update({
    where: { id: shipmentId },
    data: {
      arrivedAt: shipment.arrivedAt ?? new Date(),
      receivedById: receivedById ?? shipment.receivedById,
      version: { increment: 1 },
    },
  }))

  // PO propagation (H.0a)
  await afterBooking('order status', shipmentId, () => syncPoState(shipmentId, { correction }))

  // Auto-transition (RECEIVING → PARTIALLY_RECEIVED → RECEIVED → RECONCILED)
  await afterBooking('shipment status', shipmentId, () => maybeAutoTransition(shipmentId, { correction }))
  // FBA v3 FB-4 — supply.status_changed for the shipment's SKUs (debounced; never throws).
  recheckSupply(shipment.items.map((it) => it.productId), 'receive')

  // After the lines that did book (and their PO and status follow-ups), the ones that moved meanwhile are refused.
  if (conflicts.length > 0) throw new ReceiveConflictError(conflicts)

  const after = await prisma.inboundShipment.findUnique({
    where: { id: shipmentId },
    include: { items: true },
  })
  // Inbound A5 — the lines whose cost layer had to be estimated (no exchange rate); the receipt notes say so too.
  return after ? { ...after, costEstimated } : after
}

/** (line cost − PO line cost) × units, when the line has its own cost and the PO line has one in the same currency; else null. */
async function costVarianceInTx(tx: Prisma.TransactionClient, shipment: { currencyCode: string | null }, line: { unitCostCents: number | null; purchaseOrderItemId: string | null }, units: number): Promise<number | null> {
  if (line.unitCostCents == null) return null
  const po = await poLineCost(tx, line.purchaseOrderItemId)
  // Two currencies are never subtracted: no variance when the PO is not in the shipment's currency.
  // An order price nobody knows (0 without the mark "Free of charge") is no price to compare with either.
  if (!po || po.currency !== (shipment.currencyCode ?? 'EUR').toUpperCase() || (po.cents <= 0 && !po.free)) return null
  return (line.unitCostCents - po.cents) * units
}

// ─── Inbound A5 — the line's cost becomes the cost layer's cost ─────

// The rule itself (price, rate, "not sure") stands in supply/goods-cost.ts.
export { costCurrencyMixNote, costEstimateNote, lineLayerCostInTx } from './supply/goods-cost.js'

/** One history row per estimated cost (the shipment's history shows it). */
async function recordCostEstimateInTx(tx: Prisma.TransactionClient, shipmentId: string, line: { id: string; sku: string }, units: number, note: string, actor?: string | null) {
  await tx.auditLog.create({
    data: {
      userId: actor && !actor.startsWith('inbound-') && actor !== 'claude' ? actor : null,
      entityType: 'InboundShipment', entityId: shipmentId, action: 'cost-estimated',
      after: { itemId: line.id, sku: line.sku, units },
      metadata: { reason: note },
    },
  })
}

// ─── PO propagation (H.0a moved here so receive paths share it) ────

// The PO line counts are written inside each receive line's transaction (receiveItems); this only moves the PO status.
// FB-2 — a status it moves publishes po.transitioned (as every other PO move does); nothing when nothing moved.
// `correction` (an undone receipt): the PO goes back too. Left at RECEIVED, its missing units would no longer count as on
// order, and Replenishment would ask to buy them again.
export async function syncPoState(shipmentId: string, opts: { correction?: boolean } = {}) {
  const items = await prisma.inboundShipmentItem.findMany({
    where: { inboundShipmentId: shipmentId, purchaseOrderItemId: { not: null } },
    select: { purchaseOrderItemId: true },
  })
  const poiIds = Array.from(new Set(items.map((it) => it.purchaseOrderItemId!).filter(Boolean)))
  if (poiIds.length === 0) return

  const pois = await prisma.purchaseOrderItem.findMany({
    where: { id: { in: poiIds } },
    select: { purchaseOrderId: true },
  })
  const poIds = new Set(pois.map((p) => p.purchaseOrderId))
  const ORDER: Record<string, number> = {
    DRAFT: 0, REVIEW: 1, APPROVED: 2, SUBMITTED: 3, ACKNOWLEDGED: 4, CONFIRMED: 4, PARTIAL: 5, RECEIVED: 6, CANCELLED: -1,
  }
  for (const poId of poIds) {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id: poId },
      include: { items: { select: { quantityOrdered: true, quantityReceived: true, quantityCancelled: true } } },
    })
    if (!po || po.status === 'CANCELLED') continue
    // Inbound close short: units closed short on a line (quantityCancelled) will not come, so a line is done when
    // received + cancelled reaches ordered. Each line by itself: ten too many of one size do not fill the gap of another.
    let totalReceived = 0, shortfall = 0
    for (const it of po.items) {
      totalReceived += it.quantityReceived ?? 0
      shortfall += Math.max(0, it.quantityOrdered - (it.quantityReceived ?? 0) - (it.quantityCancelled ?? 0))
    }
    const goesBack = !!opts.correction && (po.status === 'RECEIVED' || po.status === 'PARTIAL')
    if (totalReceived === 0 && !goesBack) continue
    // PO.10 — auto-close tolerance. When the cumulative shortfall is
    // within the operator-configured band, treat the PO as fully
    // received. Default 0 = exact match required, matching the
    // pre-PO.10 behavior. Units too many never count against it (the
    // operator can review the variance in the PO.10 match panel before
    // closing books).
    const tolerance = Math.max(
      0,
      Number(process.env.NEXUS_PO_AUTO_CLOSE_TOLERANCE_UNITS) || 0,
    )
    const next: 'SUBMITTED' | 'PARTIAL' | 'RECEIVED' =
      totalReceived === 0 ? 'SUBMITTED' : shortfall <= tolerance ? 'RECEIVED' : 'PARTIAL'
    if (next === po.status || (ORDER[next] <= ORDER[po.status] && !goesBack)) continue
    await prisma.purchaseOrder.update({
      where: { id: poId },
      data: { status: next, version: { increment: 1 } },
    })
    publishPoEvent({ type: 'po.transitioned', poId, poNumber: po.poNumber, fromStatus: po.status, toStatus: next, ts: Date.now() })
  }
}

// ─── Auto-status transitions ────────────────────────────────────────

const STATUS_ORDER: Record<string, number> = {
  DRAFT: 0, SUBMITTED: 1, IN_TRANSIT: 2, ARRIVED: 3,
  RECEIVING: 4, PARTIALLY_RECEIVED: 5, RECEIVED: 6,
  RECONCILED: 7, CLOSED: 8, CANCELLED: -1,
}

export async function maybeAutoTransition(shipmentId: string, opts: { correction?: boolean } = {}) {
  const ship = await prisma.inboundShipment.findUnique({
    where: { id: shipmentId },
    include: {
      items: { select: { quantityExpected: true, ...QC_COUNT_SELECT } },
      discrepancies: { select: { status: true } },
    },
  })
  if (!ship) return
  if (ship.status === 'CLOSED' || ship.status === 'CANCELLED') return

  const totalReceived = ship.items.reduce((a, it) => a + it.quantityReceived, 0)
  const allMet = ship.items.length > 0 && ship.items.every((it) => it.quantityReceived >= it.quantityExpected)
  const openDiscrepancies = ship.discrepancies.some(
    (d) => d.status === 'REPORTED' || d.status === 'ACKNOWLEDGED',
  )

  const undecided = ship.items.some((it) => { const c = healQcCounts(it); return c.quantityHeld + c.quantityFailed > 0 })

  // Target status by rules. Discrepancies-closed RECONCILED only
  // applies when there's at least one discrepancy on file (otherwise
  // RECONCILED is meaningless and we stop at RECEIVED), and when no unit
  // waits in the quality check: a finished shipment with held units had no
  // way out for them.
  let next: InboundStatus | null = null
  if (allMet) {
    next = openDiscrepancies || undecided || ship.discrepancies.length === 0 ? 'RECEIVED' : 'RECONCILED'
  } else if (totalReceived > 0) {
    next = 'PARTIALLY_RECEIVED'
  } else if (opts.correction && ['PARTIALLY_RECEIVED', 'RECEIVED', 'RECONCILED'].includes(ship.status)) {
    next = 'ARRIVED'
  }

  if (!next || next === ship.status) return
  // Never back on its own: only a correction (an undone receipt) takes a status back.
  if (STATUS_ORDER[next] <= STATUS_ORDER[ship.status] && !opts.correction) return

  // Inbound A4 — the move and its history row in one transaction; the status is re-checked under the write, so two
  // auto moves at once log one change, not two.
  const from = ship.status
  await prisma.$transaction(async (tx) => {
    const moved = await tx.inboundShipment.updateMany({ where: { id: shipmentId, status: from }, data: { status: next!, version: { increment: 1 } } })
    if (moved.count === 1) await recordStatusChanges(tx, [{ shipmentId, from, to: next! }], { source: 'auto' })
  })
}

// ─── Manual transitions ─────────────────────────────────────────────

/**
 * IB-7 — a manual move with the version the screen showed: another version → VERSION_MOVED (409). Absent = as before.
 */
export class InboundTransitionVersionError extends Error {
  readonly code = 'VERSION_MOVED'
  constructor(public version: number) {
    super('This shipment changed since you opened it. Reload it and try again.')
    this.name = 'InboundTransitionVersionError'
  }
}

export async function transitionShipmentStatus(args: {
  shipmentId: string
  newStatus: InboundStatus
  actor?: string
  /** IB-7 — the version the screen showed; another version refuses (VERSION_MOVED). Absent: no check (as before). */
  expectedVersion?: number
  /** IB-7 — why (a cancel's reason), kept on the history row. */
  reason?: string
}) {
  const ship = await prisma.inboundShipment.findUnique({
    where: { id: args.shipmentId },
    select: { id: true, status: true, arrivedAt: true, version: true },
  })
  if (!ship) throw new NotFoundError('InboundShipment', args.shipmentId)
  const reason = args.reason?.trim().slice(0, 500) || undefined
  // Every close goes through closeShipment: its locks, its refusals (undecided QC units) and close short.
  if (args.newStatus === 'CLOSED') {
    return (await closeShipment({ shipmentId: args.shipmentId, actor: args.actor, expectedVersion: args.expectedVersion })).shipment
  }

  const allowed = ALLOWED_MANUAL_TRANSITIONS[ship.status] ?? []
  if (!allowed.includes(args.newStatus)) {
    throw new InvalidTransitionError(ship.status, args.newStatus)
  }
  if (args.expectedVersion !== undefined && args.expectedVersion !== ship.version) throw new InboundTransitionVersionError(ship.version)

  const data: Prisma.InboundShipmentUpdateManyMutationInput = {
    status: args.newStatus,
    version: { increment: 1 },
    // IB-2b — Mark arrived stamps the arrival (supplier on-time reads it); a date already set is kept.
    ...(args.newStatus === 'ARRIVED' && !ship.arrivedAt ? { arrivedAt: new Date() } : {}),
  }

  return prisma.$transaction(async (tx) => {
    // The status (and, when sent, the version) re-checked under the write: a move in between refuses instead of landing twice.
    const moved = await tx.inboundShipment.updateMany({
      where: { id: args.shipmentId, status: ship.status, ...(args.expectedVersion !== undefined ? { version: args.expectedVersion } : {}) },
      data,
    })
    if (moved.count !== 1) {
      const now = await tx.inboundShipment.findUnique({ where: { id: args.shipmentId }, select: { status: true, version: true } })
      if (!now) throw new NotFoundError('InboundShipment', args.shipmentId)
      if (args.expectedVersion !== undefined) throw new InboundTransitionVersionError(now.version)
      throw new InvalidTransitionError(now.status, args.newStatus)
    }
    await recordStatusChanges(tx, [{ shipmentId: args.shipmentId, from: ship.status, to: args.newStatus }], {
      userId: args.actor, source: 'transition', reason: args.newStatus === 'CANCELLED' ? reason : undefined,
    })
    return tx.inboundShipment.findUniqueOrThrow({ where: { id: args.shipmentId } })
  })
}

// ─── Close (and close short) ────────────────────────────────────────

/** Statuses a shipment can be closed from: received in full (as before), or partly received (close short). */
const CLOSABLE_STATUSES = ['RECEIVED', 'RECONCILED', 'PARTIALLY_RECEIVED', 'RECEIVING'] as const

export class InboundCloseError extends Error {
  constructor(
    public code: 'NOTHING_RECEIVED' | 'QC_OPEN' | 'VERSION_MOVED',
    message: string,
    public detail?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'InboundCloseError'
  }
}

export interface CloseShipmentResult {
  shipment: Awaited<ReturnType<typeof prisma.inboundShipment.update>>
  /** Lines closed with units missing: short = expected − received; cancelledOnPo = units closed on the PO line;
   *  problemId = its SHORT_SHIP problem (one per line, never two). */
  short: Array<{ itemId: string; sku: string; short: number; cancelledOnPo: number; problemId: string }>
}

/**
 * Inbound close short (plan.md §4, §7) — close a shipment, received in full or partly. In ONE transaction: the shipment
 * is locked FOR UPDATE (a receive holds it FOR SHARE, so a receive in flight finishes first and a later one sees CLOSED),
 * each linked PO line is locked FOR UPDATE (the receive lock) and its units still missing on this shipment are closed on
 * the PO line too (quantityCancelled, never above what is still open there), so Replenishment stops counting them as on
 * order. Refused: nothing received (cancel it instead), held or failed units not yet decided (they would be stranded:
 * a closed shipment takes no QC decision), another version than the screen showed.
 */
export async function closeShipment(args: { shipmentId: string; expectedVersion?: number; reason?: string; actor?: string }): Promise<CloseShipmentResult> {
  const done = await prisma.$transaction(async (tx) => {
    const [live] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "InboundShipment" WHERE id = ${args.shipmentId} FOR UPDATE`
    if (!live) throw new NotFoundError('InboundShipment', args.shipmentId)
    const ship = await tx.inboundShipment.findUniqueOrThrow({
      where: { id: args.shipmentId },
      select: {
        id: true, status: true, version: true, notes: true,
        items: { select: { id: true, sku: true, purchaseOrderItemId: true, quantityExpected: true, quantityReceived: true, unitCostCents: true, qcStatus: true, quantityPassed: true, quantityHeld: true, quantityFailed: true, quantityScrapped: true } },
      },
    })
    if (!(CLOSABLE_STATUSES as readonly string[]).includes(ship.status)) throw new InvalidTransitionError(ship.status, 'CLOSED')
    if (args.expectedVersion !== undefined && args.expectedVersion !== ship.version) {
      throw new InboundCloseError('VERSION_MOVED', 'This shipment changed since you opened it. Reload it and close again.', { version: ship.version })
    }
    if (!ship.items.some((i) => i.quantityReceived > 0)) {
      throw new InboundCloseError('NOTHING_RECEIVED', 'Nothing was received on this shipment. Cancel it instead.')
    }
    const undecided = ship.items
      .map((i) => ({ i, c: healQcCounts(i) }))
      .filter(({ c }) => c.quantityHeld + c.quantityFailed > 0)
    if (undecided.length > 0) {
      throw new InboundCloseError('QC_OPEN', `Decide the held or failed units first: ${undecided.map(({ i }) => i.sku).join(', ')}.`, {
        lines: undecided.map(({ i, c }) => ({ itemId: i.id, sku: i.sku, held: c.quantityHeld, failed: c.quantityFailed })),
      })
    }

    const short: CloseShipmentResult['short'] = []
    for (const item of ship.items) {
      const missing = item.quantityExpected - item.quantityReceived
      if (missing <= 0) continue
      let cancelledOnPo = 0
      if (item.purchaseOrderItemId) {
        await tx.$queryRaw`SELECT id FROM "PurchaseOrderItem" WHERE id = ${item.purchaseOrderItemId} FOR UPDATE`
        const poi = await tx.purchaseOrderItem.findUnique({
          where: { id: item.purchaseOrderItemId },
          select: { quantityOrdered: true, quantityReceived: true, quantityCancelled: true },
        })
        if (poi) {
          cancelledOnPo = Math.min(missing, Math.max(0, poi.quantityOrdered - poi.quantityReceived - poi.quantityCancelled))
          if (cancelledOnPo > 0) {
            await tx.purchaseOrderItem.update({ where: { id: item.purchaseOrderItemId }, data: { quantityCancelled: { increment: cancelledOnPo } } })
          }
        }
      }
      // R-6 (12-09): one SHORT_SHIP problem per short line, for the supplier claim and the Problems page. A line that
      // already has one keeps it (never two).
      const had = await tx.inboundDiscrepancy.findFirst({ where: { inboundShipmentItemId: item.id, reasonCode: 'SHORT_SHIP' }, select: { id: true } })
      const problem = had ?? await tx.inboundDiscrepancy.create({
        data: {
          inboundShipmentId: ship.id,
          inboundShipmentItemId: item.id,
          reasonCode: 'SHORT_SHIP',
          expectedValue: String(item.quantityExpected),
          actualValue: String(item.quantityReceived),
          quantityImpact: missing,
          costImpactCents: item.unitCostCents != null ? item.unitCostCents * missing : null,
          description: `Closed short${args.reason?.trim() ? `: ${args.reason.trim()}` : ''}`,
          reportedBy: args.actor ?? 'inbound-close',
        } as never,
        select: { id: true },
      })
      short.push({ itemId: item.id, sku: item.sku, short: missing, cancelledOnPo, problemId: problem.id })
    }

    const reason = args.reason?.trim()
    const note = short.length > 0
      ? `Closed short${reason ? `: ${reason}` : ''} (${short.map((l) => `${l.sku} −${l.short}`).join(', ')})`
      : reason ? `Closed: ${reason}` : null
    const shipment = await tx.inboundShipment.update({
      where: { id: ship.id },
      data: {
        status: 'CLOSED',
        closedAt: new Date(),
        version: { increment: 1 },
        ...(note ? { notes: ship.notes ? `${ship.notes}\n${note}` : note } : {}),
      },
    })
    await recordStatusChanges(tx, [{ shipmentId: ship.id, from: ship.status, to: 'CLOSED' }], { userId: args.actor, source: 'close', reason: note })
    return { shipment, short }
  })

  await syncPoState(args.shipmentId).catch((err) => logger.warn('[inbound/close] PO status sync failed', { shipmentId: args.shipmentId, err }))
  publishInboundEvent({ type: 'inbound.updated', shipmentId: args.shipmentId, reason: done.short.length > 0 ? 'closed-short' : 'closed', ts: Date.now() })
  if (done.short.length > 0) publishInboundEvent({ type: 'inbound.discrepancy', shipmentId: args.shipmentId, ts: Date.now() })
  return done
}

// ─── QC HOLD release ────────────────────────────────────────────────

type QcActionArgs = {
  shipmentId: string
  itemId: string
  /** Units to take. Omitted: all units of the bucket(s). */
  quantity?: number
  /** The bucket to take from. Omitted: held first, then failed (never passed). */
  from?: QcBucket
  /** The count of that bucket the screen showed; another count refuses with COUNT_MOVED. */
  expectedQuantity?: number
  /** A repeat with the same key on the same line returns the first result and does nothing. */
  idempotencyKey?: string
  actor?: string
  /** Inbound A4 (release only) — the lot and bin for the released units. Omitted: the newest held / failed receipt of
   *  the line that carries them (what the operator typed when the units arrived). */
  lotNumber?: string
  expiresAt?: string
  supplierLotRef?: string
  binCode?: string
}
export interface QcActionResult {
  itemId: string
  action: 'RELEASE' | 'SCRAP'
  /** Units taken per bucket, in order. */
  taken: Array<{ from: QcBucket; quantity: number; stockMovementId: string | null; lotNumber?: string | null; binCode?: string | null; costEstimated?: boolean }>
  counts: QcCounts
  discrepancyId: string | null
  /** How many of the taken units stand in a claim to the supplier already: a scrap does not claim them again. */
  claimed: number
  /** True when the key was seen before: nothing new happened. */
  repeated: boolean
}

/** Inbound A4 — the lot and bin a release books: the request's, else the newest held / failed receipt that has them. */
async function releaseLotBin(tx: Prisma.TransactionClient, itemId: string, bucket: QcBucket, args: QcActionArgs): Promise<LotBinInput> {
  if (args.lotNumber?.trim() || args.binCode?.trim()) {
    return { lotNumber: args.lotNumber, expiresAt: args.expiresAt, supplierLotRef: args.supplierLotRef, binCode: args.binCode }
  }
  const kept = await tx.inboundReceipt.findFirst({
    where: {
      inboundShipmentItemId: itemId, qcStatus: bucket === 'FAILED' ? 'FAIL' : 'HOLD',
      OR: [{ lotNumber: { not: null } }, { binCode: { not: null } }],
    },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    select: { lotNumber: true, expiresAt: true, supplierLotRef: true, lotNotes: true, binCode: true },
  })
  return kept ?? {}
}

/**
 * Inbound A2 — one QC decision on one line, in ONE transaction: the shipment is held FOR SHARE (a cancel waits), the
 * line FOR UPDATE (the same lock as receive, so receive, release and scrap of one line run one after the other), the
 * counts are read, healed and checked, the stock moves, the counts and the summary are written and an InboundQcAction
 * row per bucket records it. Release: held / failed → passed, stock in. Scrap: held / failed → scrapped (no stock), or
 * passed → scrapped with a WRITE_OFF (refused with STOCK_GONE when the units already left the shelf).
 */
async function applyQcAction(action: 'RELEASE' | 'SCRAP', args: QcActionArgs & { reason?: string; reportToSupplier?: boolean }): Promise<QcActionResult> {
  const item = await prisma.inboundShipmentItem.findUnique({
    where: { id: args.itemId },
    include: {
      inboundShipment: {
        include: { workOrder: { select: { status: true } }, purchaseOrder: { select: { status: true, deletedAt: true } } },
      },
    },
  })
  if (!item) throw new NotFoundError('InboundShipmentItem', args.itemId)
  if (item.inboundShipmentId !== args.shipmentId) throw new Error('Item does not belong to this shipment')
  const shipment = item.inboundShipment
  if (shipment.type === 'TRANSFER') throw new TransferInboundRetiredError()
  const refusal = notReceivableReason(shipment, 'held')
  if (refusal) throw refusal
  if (action === 'RELEASE' && args.from && args.from !== 'HELD' && args.from !== 'FAILED') throw new InboundQcError('NOTHING_TO_TAKE', 'Only held or failed units can be released.')
  if (action === 'RELEASE' && !item.productId) throw new InboundQcError('NOTHING_TO_TAKE', `${item.sku} has no product, so its units cannot go into stock.`)
  if (args.from === 'SCRAPPED') throw new InboundQcError('NOTHING_TO_TAKE', 'Scrapped units cannot be taken again.')
  const wanted = args.quantity == null ? null : Number(args.quantity)
  if (wanted !== null && (!Number.isInteger(wanted) || wanted <= 0)) throw new InboundQcError('NOTHING_TO_TAKE', 'Give a whole number of units above 0.')
  const sign = shipment.type === 'FBA' ? -1 : 1
  const actor = args.actor ?? (action === 'RELEASE' ? 'inbound-qc-release' : 'inbound-qc-scrap')
  if (action === 'RELEASE') await ensureDeliveryRate(shipment.id)

  const done = await prisma.$transaction(async (tx) => {
    const [live] = await tx.$queryRaw<Array<{ status: string; deletedAt: Date | null }>>`
      SELECT status::text AS status, "deletedAt" FROM "InboundShipment" WHERE id = ${shipment.id} FOR SHARE`
    const lateRefusal = live ? notReceivableReason({ ...shipment, status: live.status, deletedAt: live.deletedAt }, 'held') : null
    if (lateRefusal) throw lateRefusal
    await tx.$queryRaw`SELECT id FROM "InboundShipmentItem" WHERE id = ${item.id} FOR UPDATE`
    if (args.idempotencyKey) {
      const seen = await tx.inboundQcAction.findMany({
        where: { inboundShipmentItemId: item.id, idempotencyKey: { in: [args.idempotencyKey, `${args.idempotencyKey}:FAILED`] } },
        orderBy: { createdAt: 'asc' },
      })
      if (seen.length) {
        const counts = await tx.inboundShipmentItem.findUniqueOrThrow({ where: { id: item.id }, select: QC_COUNT_SELECT })
        return { repeated: true, counts, taken: seen.map((a) => ({ from: a.fromBucket as QcBucket, quantity: a.quantity, stockMovementId: a.stockMovementId })), moves: [] as StockMovementTxResult[], discrepancyId: null as string | null, claimed: 0 }
      }
    }
    const counts = healQcCounts(await tx.inboundShipmentItem.findUniqueOrThrow({ where: { id: item.id }, select: QC_COUNT_SELECT }))
    const order: QcBucket[] = args.from ? [args.from] : ['HELD', 'FAILED']
    const available = order.reduce((n, b) => n + counts[BUCKET_FIELD[b]], 0)
    if (args.expectedQuantity != null && available !== Number(args.expectedQuantity)) {
      throw new InboundQcError('COUNT_MOVED', `${item.sku}: the count changed to ${available} meanwhile. Look again.`, available)
    }
    let left = wanted ?? available
    if (left <= 0 || left > available) {
      throw new InboundQcError('NOTHING_TO_TAKE', `${item.sku}: ${available} unit(s) are ${order.map((b) => BUCKET_WORD[b]).join(' or ')}${wanted ? `, so ${wanted} cannot be ${action === 'RELEASE' ? 'released' : 'scrapped'}` : ''}.`, available)
    }
    const taken: QcActionResult['taken'] = []
    const moves: StockMovementTxResult[] = []
    // Pieces that stand in a claim go along with it, and a scrap never claims them a second time.
    const standings = await lineStandings(tx, item.id, lyingOf(counts))
    let claimed = 0
    for (const b of order) {
      const n = Math.min(left, counts[BUCKET_FIELD[b]])
      if (n <= 0) continue
      let moved: StockMovementTxResult | null = null
      let applied: { lotNumber: string | null; binCode: string | null } | null = null
      let estimated = false
      const lyingBefore = lyingOf(counts)
      if (action === 'RELEASE') {
        const cost: LayerCost = sign > 0 ? await lineLayerCostInTx(tx, shipment, item) : { estimated: false }
        moved = await applyStockMovementInTx(tx, {
          productId: item.productId!, warehouseId: shipment.warehouseId ?? undefined, change: sign * n,
          reason: receiveReason(shipment.type), referenceType: 'InboundShipment', referenceId: shipment.id, actor,
          notes: `QC release: ${n} ${BUCKET_WORD[b]} unit(s)${cost.note ? `. ${cost.note}` : ''}`,
          ...(cost.unitCostCents !== undefined ? { receiveLayerUnitCostCents: cost.unitCostCents } : {}),
          ...(cost.unsure ? { receiveLayerUnsure: cost.unsure } : {}),
        })
        if (cost.note) {
          estimated = true
          await recordCostEstimateInTx(tx, shipment.id, item, n, cost.note, args.actor)
        }
        counts.quantityPassed += n
        if (sign > 0) applied = await bookLotAndBinInTx(tx, {
          productId: item.productId!, units: n, moved, input: await releaseLotBin(tx, item.id, b, args),
          originPoId: shipment.purchaseOrderId ?? null, originInboundShipmentId: shipment.id,
        })
      } else {
        if (b === 'PASSED' && item.productId) {
          try {
            moved = await applyStockMovementInTx(tx, {
              productId: item.productId, warehouseId: shipment.warehouseId ?? undefined, change: -sign * n,
              reason: 'WRITE_OFF' as any, referenceType: 'InboundShipment', referenceId: shipment.id, actor,
              notes: `QC scrap: ${n} passed unit(s)${args.reason ? ` — ${args.reason}` : ''}`,
            })
          } catch (err) {
            if (err instanceof InsufficientStockError) throw new InboundQcError('STOCK_GONE', `${item.sku}: only ${err.have} unit(s) are still on the shelf, so ${n} cannot be written off.`, err.have)
            throw err
          }
        }
        counts.quantityScrapped += n
      }
      claimed += moveClaimed(standings, lyingBefore, PLACE_OF[b], action === 'RELEASE' ? 'passed' : 'scrapped', n)
      counts[BUCKET_FIELD[b]] -= n
      if (moved) moves.push(moved)
      await tx.inboundQcAction.create({
        data: {
          inboundShipmentItemId: item.id, action, fromBucket: b, quantity: n, reason: args.reason ?? null,
          idempotencyKey: args.idempotencyKey ? (taken.length ? `${args.idempotencyKey}:${b}` : args.idempotencyKey) : null,
          stockMovementId: moved?.movement.id ?? null, actor,
        },
      })
      taken.push({ from: b, quantity: n, stockMovementId: moved?.movement.id ?? null, ...(applied ? applied : {}), ...(estimated ? { costEstimated: true } : {}) })
      left -= n
      if (left === 0) break
    }
    const units = taken.reduce((n, t) => n + t.quantity, 0)
    const note = `[${action === 'RELEASE' ? 'RELEASED' : 'SCRAPPED'} ${units} ${new Date().toISOString()}${args.actor ? ` by ${args.actor}` : ''}]${args.reason ? ` ${args.reason}` : ''}`
    await tx.inboundShipmentItem.update({
      where: { id: item.id },
      data: {
        quantityPassed: counts.quantityPassed, quantityHeld: counts.quantityHeld, quantityFailed: counts.quantityFailed,
        quantityScrapped: counts.quantityScrapped, qcStatus: qcSummary(counts),
        qcNotes: item.qcNotes ? `${item.qcNotes}\n${note}` : note,
      },
    })
    await saveStandings(tx, item.id, standings)
    let discrepancyId: string | null = null
    const unclaimed = units - claimed
    if (action === 'SCRAP' && args.reportToSupplier !== false && unclaimed > 0) {
      // The claim, in the shipment's currency as on a close (SHORT_SHIP); no line cost = not known, so null.
      const costImpactCents = item.unitCostCents != null ? item.unitCostCents * unclaimed : null
      const d = await tx.inboundDiscrepancy.create({
        data: {
          inboundShipmentId: shipment.id, inboundShipmentItemId: item.id, reasonCode: 'QUALITY_ISSUE', quantityImpact: unclaimed, costImpactCents,
          description: args.reason ?? `${unclaimed} unit(s) scrapped at QC`, photoUrls: item.photoUrls, reportedBy: actor,
          claimLines: { create: [{ inboundShipmentItemId: item.id, quantity: unclaimed, scrapped: unclaimed, costImpactCents }] },
        },
        select: { id: true },
      })
      discrepancyId = d.id
    }
    return { repeated: false, counts: { ...counts, qcStatus: qcSummary(counts) }, taken, moves, discrepancyId, claimed }
  })

  if (!done.repeated) {
    for (const m of done.moves) await afterStockMovementCommit({ productId: item.productId!, reason: action === 'RELEASE' ? receiveReason(shipment.type) : 'WRITE_OFF' }, m)
    await afterBooking('shipment status', shipment.id, () => maybeAutoTransition(shipment.id))
    publishInboundEvent({ type: 'inbound.updated', shipmentId: shipment.id, reason: action === 'RELEASE' ? 'qc-release' : 'qc-scrap', ts: Date.now() })
    if (done.discrepancyId) publishInboundEvent({ type: 'inbound.discrepancy', shipmentId: shipment.id, ts: Date.now() })
  }
  return { itemId: item.id, action, taken: done.taken, counts: done.counts, discrepancyId: done.discrepancyId, claimed: done.claimed, repeated: done.repeated }
}

/** Release held (then failed) units of a line into stock. See applyQcAction. `reason` (IB-8): the Pass note, kept on the
 *  RELEASE action and in the line's QC log. */
export function releaseQc(args: QcActionArgs & { reason?: string }): Promise<QcActionResult> {
  return applyQcAction('RELEASE', args)
}

/**
 * Scrap units of a line. Without `from`: held then failed (never passed). from PASSED writes the units off the shelf.
 * reportToSupplier (default true) records a QUALITY_ISSUE discrepancy for the supplier claim.
 */
export function scrapQc(args: QcActionArgs & { reason?: string; reportToSupplier?: boolean }): Promise<QcActionResult> {
  return applyQcAction('SCRAP', args)
}

// ─── Discrepancy CRUD ───────────────────────────────────────────────

export async function recordDiscrepancy(args: {
  shipmentId: string
  itemId?: string
  reasonCode: string
  expectedValue?: string
  actualValue?: string
  quantityImpact?: number
  costImpactCents?: number
  description?: string
  photoUrls?: string[]
  reportedBy?: string
  /** IB-9 — the key of the report tap. A retry with the same key returns the problem the first try made. */
  idempotencyKey?: string
}) {
  // IB-9 — a retried report (its first answer lost) gets the problem it already made; nothing is recorded twice.
  const key = discrepancyKeyOf(args.idempotencyKey)
  if (key) {
    const made = await discrepancyByKey(key)
    if (made) return made
  }
  const ship = await prisma.inboundShipment.findUnique({
    where: { id: args.shipmentId },
    select: { id: true },
  })
  if (!ship) throw new NotFoundError('InboundShipment', args.shipmentId)
  if (args.itemId) {
    const item = await prisma.inboundShipmentItem.findUnique({
      where: { id: args.itemId },
      select: { inboundShipmentId: true },
    })
    if (!item) throw new NotFoundError('InboundShipmentItem', args.itemId)
    if (item.inboundShipmentId !== args.shipmentId) {
      throw new Error('Item does not belong to this shipment')
    }
  }
  // A problem about pieces that lie here is a claim on them: it says which ones, and a piece of another claim is not claimed again.
  const units = Math.abs(Math.trunc(Number(args.quantityImpact) || 0))
  const pieces = args.itemId && units > 0 && claimsPieces(args.reasonCode) ? { itemId: args.itemId, units } : null

  try {
    return await prisma.$transaction(async (tx) => tx.inboundDiscrepancy.create({
      data: {
        ...(pieces ? { claimLines: { create: [await claimedByHand(tx, pieces, args.costImpactCents ?? null)] } } : {}),
        inboundShipmentId: args.shipmentId,
        inboundShipmentItemId: args.itemId ?? null,
        reasonCode: args.reasonCode,
        expectedValue: args.expectedValue ?? null,
        actualValue: args.actualValue ?? null,
        quantityImpact: args.quantityImpact ?? null,
        costImpactCents: args.costImpactCents ?? null,
        description: args.description ?? null,
        photoUrls: args.photoUrls ?? [],
        reportedBy: args.reportedBy ?? null,
        idempotencyKey: key,
      },
    }))
  } catch (error: any) {
    // Two reports with one key at the same moment: the partial unique index lets one in; the other returns that one.
    if (key && error?.code === 'P2002') {
      const made = await discrepancyByKey(key)
      if (made) return made
    }
    throw error
  }
}

/** Pieces that stand in a claim to the supplier already (409): asking twice for one piece is refused, whoever asks. */
export class PiecesClaimedError extends Error {
  readonly code = 'PIECES_CLAIMED'
  constructor(message: string) { super(message); this.name = 'PiecesClaimedError' }
}

/** The row of InboundClaimLine for a problem a person writes down: the line is locked, the pieces are looked for among the free ones. */
async function claimedByHand(tx: Prisma.TransactionClient, pieces: { itemId: string; units: number }, costImpactCents: number | null) {
  await tx.$queryRaw`SELECT id FROM "InboundShipmentItem" WHERE id = ${pieces.itemId} FOR UPDATE`
  const line = await tx.inboundShipmentItem.findUniqueOrThrow({ where: { id: pieces.itemId }, select: { sku: true, ...QC_COUNT_SELECT } })
  const lying = lyingOf(healQcCounts(line))
  const standings = await lineStandings(tx, pieces.itemId, lying)
  const mine: Standing = { rowId: null, discrepancyId: '', status: 'REPORTED', quantity: pieces.units, held: 0, failed: 0, passed: 0, scrapped: 0, live: true, changed: true }
  const found = layDown(mine, lying, standings, REPORT_ORDER)
  const others = standings.reduce((n, x) => n + (x.live ? x.quantity : 0), 0)
  // Pieces that are not counted in yet can be claimed; pieces that another claim holds cannot.
  if (found < pieces.units && others > 0 && line.quantityReceived > 0) {
    const free = Math.max(0, line.quantityReceived - others)
    throw new PiecesClaimedError(`${line.sku}: ${others} of ${line.quantityReceived} pieces stand in a claim to the supplier already, so ${free === 0 ? 'none' : `only ${free}`} can be claimed now. Nothing was written.`)
  }
  await saveStandings(tx, pieces.itemId, standings)
  return { inboundShipmentItemId: pieces.itemId, quantity: pieces.units, held: mine.held, failed: mine.failed, passed: mine.passed, scrapped: mine.scrapped, costImpactCents }
}

/** A report key refused before anything is written (400). */
export class DiscrepancyKeyError extends Error {
  readonly code = 'BAD_INPUT'
}

/** IB-9 — the trimmed key of a report tap; empty = none (today's behaviour). At most 200 characters. */
function discrepancyKeyOf(raw: unknown): string | null {
  if (raw == null) return null
  const key = String(raw).trim()
  if (!key) return null
  if (key.length > 200) throw new DiscrepancyKeyError('idempotencyKey must be at most 200 characters')
  return key
}

/** The problem a report tap with this key already made, in this business (row security scopes the read). */
function discrepancyByKey(key: string) {
  return prisma.inboundDiscrepancy.findFirst({ where: { idempotencyKey: key } })
}

export type DiscrepancyStatus = 'REPORTED' | 'ACKNOWLEDGED' | 'RESOLVED' | 'DISPUTED' | 'WAIVED'

/** A problem's status moved since the screen read it: nothing was written. `current` is what it is now. */
/** A problem status in the Problems page's words (IB-6); an unknown code is shown as is. */
export const DISCREPANCY_STATUS_WORDS: Record<string, string> = {
  REPORTED: 'New', ACKNOWLEDGED: 'Acknowledged', DISPUTED: 'Disputed', RESOLVED: 'Resolved', WAIVED: 'Waived',
}

export class DiscrepancyStatusChangedError extends Error {
  readonly code = 'STATUS_CHANGED'
  constructor(readonly discrepancyId: string, readonly current: string) {
    super(`This problem changed to ${DISCREPANCY_STATUS_WORDS[current] ?? current} since you opened it. Reload to see the change.`)
    this.name = 'DiscrepancyStatusChangedError'
  }
}

function discrepancyStatusData(status: DiscrepancyStatus, resolutionNotes: string | undefined, now: Date): Prisma.InboundDiscrepancyUpdateManyMutationInput {
  const data: Prisma.InboundDiscrepancyUpdateManyMutationInput = { status }
  if (status === 'ACKNOWLEDGED') data.acknowledgedAt = now
  if (status === 'RESOLVED' || status === 'DISPUTED' || status === 'WAIVED') {
    data.resolvedAt = now
    if (resolutionNotes) data.resolutionNotes = resolutionNotes
  }
  return data
}

/** A problem, locked, with what a step needs to know of it. */
async function lockProblem(tx: Prisma.TransactionClient, id: string) {
  const [row] = await tx.$queryRaw<Array<{ id: string; status: string; note: string | null; shipmentId: string }>>`
    SELECT id, status, "resolutionNotes" AS note, "inboundShipmentId" AS "shipmentId" FROM "InboundDiscrepancy" WHERE id = ${id} FOR UPDATE`
  return row ?? null
}

/**
 * A waived claim holds no pieces. When it is opened again its pieces must still be free: another claim may have asked for them since.
 * The lines are locked before the problem (as a scrap and a claim lock them), in one order, so two people never wait for each other.
 */
async function holdPiecesAgain(tx: Prisma.TransactionClient, problemId: string): Promise<void> {
  const problem = await tx.inboundDiscrepancy.findUnique({ where: { id: problemId }, select: { status: true, inboundShipmentItemId: true, claimLines: { select: { inboundShipmentItemId: true } } } })
  if (problem?.status !== 'WAIVED') return
  const ids = [...new Set([...problem.claimLines.map((l) => l.inboundShipmentItemId), ...(problem.inboundShipmentItemId ? [problem.inboundShipmentItemId] : [])])].sort()
  for (const itemId of ids) {
    await tx.$queryRaw`SELECT id FROM "InboundShipmentItem" WHERE id = ${itemId} FOR UPDATE`
    const line = await tx.inboundShipmentItem.findUniqueOrThrow({ where: { id: itemId }, select: { sku: true, ...QC_COUNT_SELECT } })
    const lying = lyingOf(healQcCounts(line))
    const standings = await lineStandings(tx, itemId, lying)
    const mine = standings.find((x) => x.discrepancyId === problemId)
    if (!mine) continue
    Object.assign(mine, { held: 0, failed: 0, passed: 0, scrapped: 0, changed: true })
    const found = layDown(mine, lying, standings, REPORT_ORDER)
    const others = standings.reduce((n, x) => n + (x.live ? x.quantity : 0), 0)
    if (found < mine.quantity && others > 0) throw new PiecesClaimedError(`${line.sku}: its pieces stand in another claim to the supplier now, so this one cannot be opened again. Work on that one.`)
    await saveStandings(tx, itemId, standings)
  }
}

/**
 * Change one problem's status. With `fromStatus` the write is conditional (only while the problem still has the status
 * the screen showed), so two people can never overwrite each other: the second gets DiscrepancyStatusChangedError.
 * Without `fromStatus` it writes as before (old callers). Every step and its note stay in the problem's history.
 */
export async function updateDiscrepancyStatus(args: {
  discrepancyId: string
  status: DiscrepancyStatus
  fromStatus?: string
  resolutionNotes?: string
  actor?: string
}) {
  const shipmentId = await prisma.$transaction(async (tx) => {
    if (args.status !== 'WAIVED') await holdPiecesAgain(tx, args.discrepancyId)
    const now = await lockProblem(tx, args.discrepancyId)
    if (!now) throw new NotFoundError('InboundDiscrepancy', args.discrepancyId)
    if (args.fromStatus && now.status !== args.fromStatus) throw new DiscrepancyStatusChangedError(args.discrepancyId, now.status)
    await tx.inboundDiscrepancy.update({ where: { id: args.discrepancyId }, data: discrepancyStatusData(args.status, args.resolutionNotes, new Date()) })
    await recordProblemMoves(tx, [{ id: now.id, shipmentId: now.shipmentId, from: now.status, to: args.status, note: args.resolutionNotes, noteBefore: now.note }], { actor: args.actor, source: 'page' })
    return now.shipmentId
  })
  await maybeAutoTransition(shipmentId)
  return prisma.inboundDiscrepancy.findUniqueOrThrow({ where: { id: args.discrepancyId } })
}

/**
 * N8 — change the status of many problems at once. Each row carries the status the screen showed; a row that moved since
 * is skipped with its current status (nothing written for it). A row already at the target counts as changed, so a
 * repeated click does no harm. Each touched shipment is checked once for its auto move to Reconciled.
 * A waived claim whose pieces stand in another claim now is skipped too, with the reason in words (`why`).
 */
export async function bulkUpdateDiscrepancyStatus(args: {
  status: DiscrepancyStatus
  resolutionNotes?: string
  rows: Array<{ id: string; fromStatus: string }>
  actor?: string
}): Promise<{ changed: string[]; skipped: Array<{ id: string; current: string | null; why?: string }> }> {
  const data = discrepancyStatusData(args.status, args.resolutionNotes, new Date())
  const changed: string[] = []
  const skipped: Array<{ id: string; current: string | null; why?: string }> = []
  const shipments = new Set<string>()
  const seen = new Set<string>()
  for (const row of args.rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    try {
      await prisma.$transaction(async (tx) => {
        if (args.status !== 'WAIVED') await holdPiecesAgain(tx, row.id)
        const now = await lockProblem(tx, row.id)
        if (!now) { skipped.push({ id: row.id, current: null }); return }
        if (now.status === args.status) { changed.push(row.id); return }
        if (now.status !== row.fromStatus) { skipped.push({ id: row.id, current: now.status }); return }
        await tx.inboundDiscrepancy.update({ where: { id: row.id }, data })
        await recordProblemMoves(tx, [{ id: now.id, shipmentId: now.shipmentId, from: now.status, to: args.status, note: args.resolutionNotes, noteBefore: now.note }], { actor: args.actor, source: 'bulk' })
        changed.push(row.id)
        shipments.add(now.shipmentId)
      })
    } catch (error) {
      if (!(error instanceof PiecesClaimedError)) throw error
      skipped.push({ id: row.id, current: 'WAIVED', why: error.message })
    }
  }
  for (const shipmentId of shipments) {
    await maybeAutoTransition(shipmentId)
    publishInboundEvent({ type: 'inbound.discrepancy', shipmentId, ts: Date.now() })
  }
  return { changed, skipped }
}

// ─── Attachments ────────────────────────────────────────────────────

export async function addAttachment(args: {
  shipmentId: string
  kind: string
  url: string
  filename?: string
  contentType?: string
  sizeBytes?: number
  uploadedBy?: string
}) {
  const ship = await prisma.inboundShipment.findUnique({
    where: { id: args.shipmentId },
    select: { id: true },
  })
  if (!ship) throw new NotFoundError('InboundShipment', args.shipmentId)

  return prisma.inboundShipmentAttachment.create({
    data: {
      inboundShipmentId: args.shipmentId,
      kind: args.kind,
      url: args.url,
      filename: args.filename ?? null,
      contentType: args.contentType ?? null,
      sizeBytes: args.sizeBytes ?? null,
      uploadedBy: args.uploadedBy ?? null,
    },
  })
}

/** IB-1b — the line must be on the shipment named in the address (a line of another shipment: not found). */
export async function appendItemPhoto(args: {
  shipmentId: string
  shipmentItemId: string
  url: string
}) {
  const item = await prisma.inboundShipmentItem.findFirst({
    where: { id: args.shipmentItemId, inboundShipmentId: args.shipmentId },
    select: { id: true },
  })
  if (!item) throw new NotFoundError('InboundShipmentItem', args.shipmentItemId)

  return prisma.inboundShipmentItem.update({
    where: { id: args.shipmentItemId },
    data: { photoUrls: { push: args.url } },
    select: { id: true, photoUrls: true },
  })
}
