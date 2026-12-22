/**
 * Step 4 Send to FBA (Owner 2026-10-07) — "Mark shipped" for one Amazon shipment, and its box labels.
 * Signatures and rules: `contract.ts` (Part C).
 *
 * "Mark shipped" is the moment the units leave the own warehouse (Owner decision): ONE transaction under the plan row
 * and the product locks, per product of the shipment —
 *   release the plan line's hold → re-hold what the line still has to send (other shipments) →
 *   FBA_TRANSFER_OUT of the shipped units at the From WAREHOUSE, with `casesChange` = −(the sealed case boxes of the
 *   SKU in this shipment, per case size), so sealed cases leave sealed and loose units leave loose →
 *   `shippedQuantity += units`.
 * `available` does not move (the units were held); `quantity` drops; following FBM listings are re-advertised by the
 * movement's own cascade. The FBA quantity is never written: the movement is at the From warehouse only, and
 * FBA_TRANSFER_* at an AMAZON_FBA / SHOPIFY_LOCATION location is refused by `protectedLocationRefusal`.
 * Tracking (FB-1): own carrier — one typed number per box, sent to Amazon by the runner's TRACKING step; Amazon-partnered
 * carrier (`transport.shippingSolution` AMAZON_PARTNERED_CARRIER) — none is needed (rows sent are ignored): Amazon's carrier
 * owns the numbers and the runner reads them from getShipment.
 * Twice (double-click, resend, two tabs) = once: `shippedAt` is set only where it is null; the second call is a no-op
 * that answers the plan.
 * The whole send with one press (Easy Send): `markPlanShipped` marks its shipments one after another, each in its own
 * transaction, so one that fails undoes nothing and the next press finishes what is left. Only a person presses it.
 */
import type { Prisma } from '@prisma/client'
import {
  fbaIsPartnered,
  type FbaLabelsAnswer, type FbaPlanShippedAnswer, type FbaPlanShippedRequest, type FbaPlanShippedRow, type FbaPlanStatus, type FbaPlanView, type FbaShipmentBox, type FbaShipmentTracking, type FbaShipmentTransport, type FbaShippedRequest,
} from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { getInboundShipmentLabels } from '../fba-inbound.service.js'
import { lockProductStock } from '../stock-lock.js'
import { releaseReservationInTx, reserveStockInTx } from '../stock-level.service.js'
import { afterStockMovementCommit, applyStockMovementInTx, InsufficientStockError, type StockMovementTxResult } from '../stock-movement.service.js'
import { sealedByLevel } from '../stock/stock-cases.service.js'
import type { CaseChange, CaseCount } from '@nexus/shared/stock-cases'
import { lineCaseCounts, planViewIn, readPlan } from './read.service.js'
import { dispatchSoon, FBA_SEND_HOLD_TTL_MS, lockPlan, publishPlanChanged } from './send.service.js'
import { FbaSendError, type FbaActor, type FbaPerson } from './contract.js'

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 60_000 }
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

/**
 * The tracking as sent. Own carrier: one entry per box of the shipment, each once, each with a number. Amazon-partnered
 * carrier (FB-1): none is needed — whatever is sent is ignored (never stored, never sent to Amazon; Amazon owns the
 * numbers) → null.
 */
export function trackingOf(req: FbaShippedRequest, boxes: FbaShipmentBox[], partnered: boolean, shipmentId: string): Array<{ boxId: string; trackingId: string }> | null {
  if (partnered) {
    const sent = req && typeof req === 'object' ? req.tracking : undefined
    if (sent !== undefined && sent !== null && (!Array.isArray(sent) || sent.length > 0)) {
      logger.info('[fba-ship] typed tracking ignored: Amazon\'s partnered carrier gives the numbers', { shipmentId, rows: Array.isArray(sent) ? sent.length : null })
    }
    if (boxes.length === 0) throw new FbaSendError('TRACKING_INVALID', 'Amazon has not given this shipment\'s boxes yet: wait for the labels.')
    return null
  }
  if (!req || typeof req !== 'object' || !Array.isArray(req.tracking)) throw new FbaSendError('TRACKING_INVALID', 'Send one tracking number for every box')
  if (boxes.length === 0) throw new FbaSendError('TRACKING_INVALID', 'Amazon has not given this shipment\'s boxes yet: wait for the labels.')
  const rows = req.tracking.map((row) => ({
    boxId: typeof row?.boxId === 'string' ? row.boxId.trim() : '',
    trackingId: typeof row?.trackingId === 'string' ? row.trackingId.trim() : '',
  }))
  const ids = boxes.map((box) => box.boxId)
  const named = rows.map((row) => row.boxId)
  if (rows.some((row) => !row.boxId || !row.trackingId)) throw new FbaSendError('TRACKING_INVALID', 'Every box needs a tracking number')
  if (new Set(named).size !== named.length) throw new FbaSendError('TRACKING_INVALID', 'A box is named twice')
  const unknown = named.filter((id) => !ids.includes(id))
  if (unknown.length > 0) throw new FbaSendError('TRACKING_INVALID', `Not a box of this shipment: ${unknown.join(', ')}`)
  const missing = ids.filter((id) => !named.includes(id))
  if (missing.length > 0) throw new FbaSendError('TRACKING_INVALID', `Tracking missing for ${missing.length === 1 ? 'box' : 'boxes'} ${missing.join(', ')}`)
  return ids.map((id) => rows.find((row) => row.boxId === id)!)
}

/** Which of the line's case sizes this box is one sealed case of, or null. A case box holds one SKU, exactly one case's
 *  worth of one size the line sent; Amazon's own boxes say `kind` (a mixed box is never a case), an unknown kind counts. */
function caseSizeOfBox(box: FbaShipmentBox, line: { msku: string; caseCounts: readonly CaseCount[] }): number | null {
  if (box.kind === 'mixed') return null
  const only = box.items.length === 1 ? box.items[0] : null
  if (!only || only.msku !== line.msku) return null
  return line.caseCounts.find((c) => c.unitsPerCase === only.quantity)?.unitsPerCase ?? null
}

/** "Mark shipped" for one Amazon shipment (`shipmentId` = FBAShipment.id). See the file header. */
export async function markShipped(shipmentId: string, req: FbaShippedRequest, who: FbaActor): Promise<FbaPlanView> {
  const { planRowId, view: moved } = await markOne(shipmentId, req, who)
  if (moved) {
    await dispatchSoon(planRowId) // TRACKING: the job sends the typed numbers to Amazon, or reads a partnered carrier's
    return moved
  }
  const view = await readPlan(planRowId)
  if (!view) throw new FbaSendError('NOT_FOUND', 'FBA plan not found')
  return view
}

/** One shipment's units leave, in one transaction. `view` = the plan after it; null = it was marked before, nothing moved. */
async function markOne(shipmentId: string, req: FbaShippedRequest, who: FbaActor): Promise<{ planRowId: string; view: FbaPlanView | null }> {
  const head = await prisma.fBAShipment.findUnique({ where: { id: String(shipmentId ?? '') }, select: { planRowId: true } })
  if (!head?.planRowId) throw new FbaSendError('NOT_FOUND', 'FBA shipment not found')
  const planRowId = head.planRowId

  type Outcome = { noop: true } | { noop: false; view: FbaPlanView | null; committed: Array<{ productId: string; result: StockMovementTxResult }> }
  let outcome: Outcome
  try {
    outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
      const plan = await lockPlan(tx, planRowId)
      // Read under the plan lock: a Shipped that committed meanwhile is seen here.
      const shipment = await tx.fBAShipment.findUnique({
        where: { id: shipmentId },
        select: { id: true, shipmentId: true, boxes: true, transport: true, shippedAt: true, sourceLocationId: true, items: { select: { productId: true, quantitySent: true } } },
      })
      if (!shipment) throw new FbaSendError('NOT_FOUND', 'FBA shipment not found')
      if (shipment.shippedAt) return { noop: true }
      if (plan.status !== 'READY_TO_SHIP') {
        throw new FbaSendError('WRONG_STATE', 'Mark a shipment Shipped once Amazon\'s labels are ready (the plan is ready to ship).')
      }
      const boxes = list<FbaShipmentBox>(shipment.boxes)
      const partnered = fbaIsPartnered(shipment.transport as unknown as FbaShipmentTransport | null)
      const tracking = trackingOf(req, boxes, partnered, shipment.id)
      const from = shipment.sourceLocationId ?? plan.sourceLocationId
      if (!from) throw new FbaSendError('WRONG_STATE', 'The plan names no From warehouse.')

      // Units per product in this shipment: Amazon's shipment items; without them, the boxes' contents by Amazon SKU.
      const units = new Map<string, number>()
      for (const item of shipment.items) units.set(item.productId, (units.get(item.productId) ?? 0) + item.quantitySent)
      if (units.size === 0) {
        for (const box of boxes) {
          for (const item of box.items) {
            const line = plan.lines.find((l) => l.msku === item.msku)
            if (line) units.set(line.productId, (units.get(line.productId) ?? 0) + item.quantity)
          }
        }
      }

      const claimed = await tx.fBAShipment.updateMany({
        where: { id: shipment.id, shippedAt: null },
        // Partnered: tracking is left as it is (null, or what the runner already read from Amazon).
        data: {
          shippedAt: new Date(), shippedBy: who.actor,
          ...(tracking ? { tracking: { boxes: tracking, sentAt: null, source: 'TYPED' } satisfies FbaShipmentTracking as unknown as Prisma.InputJsonValue } : {}),
        },
      })
      if (claimed.count !== 1) return { noop: true }

      const productIds = [...units.keys()].sort()
      await lockProductStock(tx, productIds)
      const lines = await tx.fbaInboundPlanLine.findMany({
        where: { planRowId, productId: { in: productIds } },
        select: { id: true, productId: true, msku: true, quantity: true, caseCounts: true, shippedQuantity: true, reservationId: true },
      })
      const committed: Array<{ productId: string; result: StockMovementTxResult }> = []
      for (const productId of productIds) {
        const line = lines.find((l) => l.productId === productId)
        const qty = units.get(productId) ?? 0
        if (!line || qty <= 0) {
          logger.warn('[fba-ship] a shipment item is not a line of its plan; skipped', { planRowId, shipmentId, productId, qty })
          continue
        }
        // The hold covers what the line still had to send; release it, then hold again what other shipments still take.
        if (line.reservationId) await releaseReservationInTx(tx, line.reservationId, { actor: who.actor, reason: `FBA shipment ${shipment.shipmentId} shipped` })
        const remaining = Math.max(0, line.quantity - line.shippedQuantity - qty)
        let reservationId: string | null = null
        if (remaining > 0) {
          try {
            reservationId = (await reserveStockInTx(tx, {
              productId, locationId: from, quantity: remaining, reason: 'FBA_SEND', kind: 'HARD', ttlMs: FBA_SEND_HOLD_TTL_MS, actor: who.actor,
            })).id
          } catch (error) {
            // Raised before anything is written: the shipped units still leave; the rest of the line is not held.
            if (!(error instanceof InsufficientStockError)) throw error
            logger.warn('[fba-ship] the rest of a line could not be held again', { planRowId, productId, remaining, error: error.message })
          }
        }
        // Whole sealed cases leave sealed, per case size — never more than are sealed now (a count may have changed
        // since the plan).
        const level = await tx.stockLevel.findFirst({ where: { productId, locationId: from, variationId: null }, select: { id: true, quantity: true } })
        const sealedNow = level ? (await sealedByLevel(tx, [{ id: level.id, productId, quantity: level.quantity }])).get(level.id) ?? [] : []
        const sent = { msku: line.msku, caseCounts: lineCaseCounts(line.caseCounts) }
        const casesChange: CaseChange[] = sent.caseCounts.flatMap((size) => {
          const boxesOfSize = boxes.filter((box) => caseSizeOfBox(box, sent) === size.unitsPerCase).length
          const out = Math.min(boxesOfSize, sealedNow.find((c) => c.unitsPerCase === size.unitsPerCase)?.cases ?? 0)
          return out > 0 ? [{ unitsPerCase: size.unitsPerCase, change: -out }] : []
        })
        const casesOut = casesChange.map((c) => ({ unitsPerCase: c.unitsPerCase, cases: -c.change }))
        const result = await applyStockMovementInTx(tx, {
          productId,
          locationId: from,
          change: -qty,
          reason: 'FBA_TRANSFER_OUT',
          referenceType: 'FbaInboundShipment',
          referenceId: shipment.id,
          notes: `Sent to Amazon FBA: shipment ${shipment.shipmentId}${casesOut.length > 0 ? ` · sealed cases ${casesOut.map((c) => `${c.cases}×${c.unitsPerCase}`).join(' + ')}` : ''} · plan ${plan.name ?? plan.id}`,
          actor: who.actor,
          ...(casesChange.length > 0 ? { casesChange } : {}),
        })
        committed.push({ productId, result })
        await tx.fbaInboundPlanLine.update({ where: { id: line.id }, data: { shippedQuantity: line.shippedQuantity + qty, reservationId } })
      }

      const unshipped = await tx.fBAShipment.count({ where: { planRowId, shippedAt: null } })
      const status: FbaPlanStatus = unshipped === 0 ? 'SHIPPED' : 'READY_TO_SHIP'
      await tx.fbaInboundPlanV2.update({ where: { id: planRowId }, data: { status, currentStep: 'TRACKING', nextCheckAt: new Date() } })
      await publishPlanChanged(tx, planRowId, status, 'TRACKING', plan.lines.map((l) => l.productId))
      return { noop: false, view: await planViewIn(tx, planRowId), committed }
    }, TX_OPTIONS)
  } catch (error) {
    if (error instanceof InsufficientStockError) {
      const message = `${error.need} units leave, but only ${error.have} are on hand at the From warehouse: count the stock there first.`
      throw new FbaSendError('REFUSED', message, [{ code: 'OVER_FREE', message, productId: error.productId, blocking: true }])
    }
    throw error
  }

  if (!('committed' in outcome)) return { planRowId, view: null }
  for (const { productId, result } of outcome.committed) {
    try {
      await afterStockMovementCommit({ productId, reason: 'FBA_TRANSFER_OUT' }, result)
    } catch (error) {
      logger.warn('[fba-ship] post-commit stock work failed (the drain cron retries)', { productId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { planRowId, view: outcome.view! }
}

/** Amazon cancelled or deleted the shipment: it takes no units, so none may leave. */
const amazonCancelled = (shipment: { status: string; amazonStatus: string | null }): boolean =>
  [shipment.status, shipment.amazonStatus].some((status) => /^(CANCELLED|DELETED)$/i.test(status ?? ''))

/** The tracking of a whole send: one row per box at most, each a box of this send. A row without a number is not sent yet. */
function planTracking(req: FbaPlanShippedRequest, boxIds: ReadonlySet<string>): Array<{ boxId: string; trackingId: string }> {
  const sent = req && typeof req === 'object' ? req.tracking : undefined
  if (sent === undefined || sent === null) return []
  if (!Array.isArray(sent)) throw new FbaSendError('TRACKING_INVALID', 'Send the tracking as a list of { boxId, trackingId }')
  const rows = sent.map((row) => ({
    boxId: typeof row?.boxId === 'string' ? row.boxId.trim() : '',
    trackingId: typeof row?.trackingId === 'string' ? row.trackingId.trim() : '',
  }))
  const unknown = rows.filter((row) => !boxIds.has(row.boxId))
  if (unknown.length > 0) throw new FbaSendError('TRACKING_INVALID', `Not a box of this send: ${unknown.map((row) => row.boxId || '(no box)').join(', ')}`)
  if (new Set(rows.map((row) => row.boxId)).size !== rows.length) throw new FbaSendError('TRACKING_INVALID', 'A box is named twice')
  return rows.filter((row) => row.trackingId)
}

/**
 * Easy Send — one press on Shipped marks every shipment of the send (`planId` = the plan). `markOne` per shipment, so the
 * units of each leave exactly once whoever presses, how often, and whatever was marked before. A shipment that fails is
 * answered with its reason and the others stand; the next press takes only what is left. What Amazon cancelled is left out.
 * Refused as a whole, before anything moves: no such plan, not ready to ship, tracking that names a wrong box.
 */
export async function markPlanShipped(planId: string, req: FbaPlanShippedRequest, who: FbaPerson): Promise<FbaPlanShippedAnswer> {
  const plan = await prisma.fbaInboundPlanV2.findUnique({ where: { id: String(planId ?? '') }, select: { id: true, status: true, source: true } })
  if (!plan || plan.source === null) throw new FbaSendError('NOT_FOUND', 'FBA plan not found')
  const shipments = await prisma.fBAShipment.findMany({
    where: { planRowId: plan.id },
    select: { id: true, shipmentId: true, destinationFC: true, status: true, amazonStatus: true, shippedAt: true, boxes: true, transport: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const left = shipments.filter((shipment) => !shipment.shippedAt && !amazonCancelled(shipment))
  if (shipments.length === 0 || (left.length > 0 && plan.status !== 'READY_TO_SHIP')) {
    throw new FbaSendError('WRONG_STATE', 'Mark the send Shipped once Amazon\'s labels are ready (the plan is ready to ship).')
  }
  const boxIdsOf = (shipment: { boxes: unknown }) => list<FbaShipmentBox>(shipment.boxes).map((box) => box.boxId)
  const tracking = planTracking(req, new Set(shipments.flatMap(boxIdsOf)))

  let moved = false
  const rows: FbaPlanShippedRow[] = []
  for (const shipment of shipments) {
    const row: FbaPlanShippedRow = { id: shipment.id, shipmentConfirmationId: shipment.shipmentId, destinationFc: shipment.destinationFC, result: 'SHIPPED', code: null, words: null, missingBoxIds: [] }
    rows.push(row)
    if (shipment.shippedAt) { row.result = 'ALREADY'; continue }
    if (amazonCancelled(shipment)) { row.result = 'CANCELLED'; continue }
    const boxIds = boxIdsOf(shipment)
    const own = tracking.filter((entry) => boxIds.includes(entry.boxId))
    try {
      if ((await markOne(shipment.id, { tracking: own }, who)).view) moved = true
      else row.result = 'ALREADY'
    } catch (error) {
      row.result = 'FAILED'
      if (error instanceof FbaSendError) {
        row.code = error.code
        row.words = error.message
        if (error.code === 'TRACKING_INVALID') row.missingBoxIds = boxIds.filter((id) => !own.some((entry) => entry.boxId === id))
      } else {
        logger.error('[fba-ship] one shipment of the send could not be marked shipped', { planId: plan.id, shipmentId: shipment.id, error: error instanceof Error ? error.message : String(error) })
        row.code = 'UNEXPECTED'
        row.words = 'Nexus could not mark it. Press again.'
      }
    }
  }
  // One dispatch for the send, after the last shipment: the job then finds every number at once.
  if (moved) await dispatchSoon(plan.id)

  const view = await readPlan(plan.id)
  if (!view) throw new FbaSendError('NOT_FOUND', 'FBA plan not found')
  // The answer is what the plan holds now: marked by someone else meanwhile, or saved although its answer was lost.
  for (const row of rows) {
    if (row.result !== 'FAILED' || !view.shipments.find((shipment) => shipment.id === row.id)?.shippedAt) continue
    Object.assign(row, { result: 'ALREADY', code: null, words: null, missingBoxIds: [] } satisfies Partial<FbaPlanShippedRow>)
  }
  const failed = rows.filter((row) => row.result === 'FAILED')
  const toMark = rows.filter((row) => row.result !== 'CANCELLED').length
  return {
    plan: view,
    done: failed.length === 0,
    shipments: rows,
    message: failed.length === 0 ? null
      : `${toMark - failed.length} of ${toMark} ${toMark === 1 ? 'shipment is' : 'shipments are'} marked shipped. Still open: ${failed.map((row) => `${row.shipmentConfirmationId} to ${row.destinationFc} (${row.words})`).join('; ')}`,
  }
}

/** Labels for one Amazon shipment (contract.ts): a fresh link each time, never stored. */
export async function labelsFor(shipmentId: string): Promise<FbaLabelsAnswer> {
  const row = await prisma.fBAShipment.findUnique({ where: { id: String(shipmentId ?? '') }, select: { shipmentId: true, planRowId: true, boxes: true } })
  if (!row?.planRowId) throw new FbaSendError('NOT_FOUND', 'FBA shipment not found')
  const boxIds = list<FbaShipmentBox>(row.boxes).map((box) => box.boxId).filter((id) => typeof id === 'string' && id.length > 0)
  if (boxIds.length === 0) throw new FbaSendError('LABELS_UNAVAILABLE', 'Amazon has not given this shipment\'s boxes yet: the labels come with them.')
  try {
    const { downloadUrl } = await getInboundShipmentLabels({ shipmentId: row.shipmentId, pageType: 'PackageLabel_A4_4', labelType: 'UNIQUE', packageLabelsToPrint: boxIds })
    if (!downloadUrl) throw new Error('no link')
    return { downloadUrl }
  } catch (error) {
    throw new FbaSendError('LABELS_UNAVAILABLE', `Amazon gave no labels for ${row.shipmentId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
