import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { inWords, DomainError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { PRODUCTION_FINISH } from '@nexus/factory-domain/production/completion/permissions'
import { nothingToReport, planReport, reportShapeProblems, reversalPlan, type ReportLine } from '@nexus/factory-domain/production/completion/rules'
import { command, type CommandCaller } from '../../../core/command'
import { defaultPlaceOf, finishedItemFor, postFinishedReceipts, reverseFinishedReceipts, skuKey } from '../../inventory/finished/post'
import { lockRelease } from '../../quality/final/store'
import { lockCells } from '../../shipping/cells'
import { lockReservations } from '../../inventory/reservations/store'
import { finishedInStockByItem } from '../../shipping/shipments/stock'
import { officeContextOf } from '../work-orders/access'
import { cellLabel, readWorkOrder } from '../work-orders/store'
import { officeWorkOrder } from '../work-orders/work-orders'
import { completionView, readCompletionFacts, reportInStock, reportsOf, shareGate, type CompletionView } from './store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * Report finished to stock (B-W2a-12; GAP-003 work order completion into finished-goods stock, MES-011 partial
 * completion; design production.workorders pop-up "Report finished to stock": "released quantity per size into finished
 * goods", primary "Report 24 finished"): the pop-up's figures, the report, and taking a report back. Office only.
 *
 * A report is ONE command: the work order's release lock (quality/final `lockRelease`: a quality release or reversal of
 * its garments waits, and so does another report) → its gate SHARED (wave 5: a hold, close or cancel waits for it; the
 * receipt's trigger takes it again) → the cells' shipping locks (shipping/cells `lockCells`, sorted: a packer waits) →
 * the figures read under them (store.ts) → every refusal in words before the database is asked (the work order's
 * blockers, more than a cell can report) → the SKU's FINISHED item made when it is the first time → one
 * PRODUCTION_RECEIPT per cell through the stock ledger (modules/inventory/finished; valued at the standard cost) → the
 * work order's audit row and `workorder.finished_to_stock`. The work order row is never locked (W1's close and cancel
 * lock it before the gate): the database keeps a receipt to an IN_PROGRESS or COMPLETED work order under the gate.
 *
 * Taking a report back: the mirror of each of its receipts not reversed yet (out of the place it went to), with the
 * reason; refused in words when that place no longer holds the garments. Any work order state (the database's rule).
 */

export async function finishedOf(caller: CommandCaller, workOrderId: string): Promise<{ finished: CompletionView }> {
  const workOrder = await officeWorkOrder(caller, workOrderId)
  return { finished: await caller.withClient(async (client) => completionView(await readCompletionFacts(client, workOrder))) }
}

export interface ReportInput {
  /** Per cell the garments to report; left out: every cell, all it can. */
  readonly cells?: readonly ReportLine[] | undefined
  /** A finished-goods place of the site; left out: its one FINISHED_GOODS location. */
  readonly toLocationId?: string | undefined
  readonly note?: string | null | undefined
  /** B-W2a-F8: the reason garments reported inside a SOFT-locked month are posted anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

export async function reportFinished(caller: CommandCaller, workOrderId: string, body: ReportInput, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const workOrder = await officeWorkOrder(caller, workOrderId, PRODUCTION_FINISH)
  const before = await caller.withClient((client) => readCompletionFacts(client, workOrder))
  if (body.cells) {
    const problems = reportShapeProblems(body.cells, new Set(before.cells.map((cell) => cell.id)))
    if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'These cells cannot be reported.', problems, problems.length === 1 ? undefined : 'Queste celle non si possono caricare nei prodotti finiti.')
  }
  const key = `production.finish:${idempotencyKey ?? newId()}`

  const { result } = await command(caller, { name: 'production.finish', idempotencyKey, input: { workOrderId, ...body } }, async (tools) => {
    const { tx } = tools
    await lockRelease(tx, context.tenantId, workOrder.id)
    await shareGate(tx, context.tenantId, workOrder.id)
    // Every cell's shipping lock (the cells are frozen since the release, sorted by lockCells).
    await lockCells(tx, context.tenantId, before.cells.map((cell) => cell.id))
    const current = (await readWorkOrder(tx, workOrder.id))!
    const facts = await readCompletionFacts(tx, current)
    if (facts.blockers.length > 0) {
      throw new DomainError('invalid_state', facts.blockers.join(' '), facts.blockers.map((message) => ({ path: 'workOrder', message })))
    }
    const plan = planReport(facts.figures, body.cells)
    if (plan.refusals.length > 0) {
      throw new DomainError('conflict', plan.refusals.length === 1 ? plan.refusals[0]!.message : `${plan.refusals.length} cells ask more garments than can go into finished goods.`, plan.refusals, plan.refusals.length === 1 ? undefined : { en: `${plan.refusals.length} cells ask more garments than can go into finished goods.`, it: `${plan.refusals.length} celle chiedono più capi di quelli che possono andare nei prodotti finiti.` })
    }
    if (plan.lines.length === 0) throw new InvalidStateError(nothingToReport(current.number, facts.figures))

    const place = body.toLocationId ? facts.places.find((entry) => entry.id === body.toLocationId) : defaultPlaceOf(facts.places)
    if (!place) {
      throw new ValidationError(
        body.toLocationId ? `Not a finished-goods place of site ${facts.site.code}.` : `Name the place: site ${facts.site.code} has several finished-goods locations.`,
        [{ path: 'body/toLocationId', ...inWords(body.toLocationId ? 'Expected a FINISHED_GOODS location of the site, or a place inside one, not archived.' : 'Required: the site has several finished-goods locations.', body.toLocationId ? 'Serve un’ubicazione dei prodotti finiti dello stabilimento, o un posto al suo interno, non archiviata.' : 'Obbligatorio: lo stabilimento ha più ubicazioni per i prodotti finiti.') }], body.toLocationId ? `Non è un’ubicazione dei prodotti finiti dello stabilimento ${facts.site.code}.` : `Indica l’ubicazione: lo stabilimento ${facts.site.code} ne ha più di una per i prodotti finiti.`,
      )
    }

    const cellOf = new Map(facts.cells.map((cell) => [cell.id, cell]))
    const drafts = []
    for (const [index, line] of plan.lines.entries()) {
      const cell = cellOf.get(line.cellId)!
      const sku = facts.skus.get(skuKey(cell.colourwayId, cell.size))
      if (!sku) {
        throw new ValidationError(`${cell.colourwayCode} ${sizeShown(cell.size)} has no SKU: generate the style's SKU matrix (Product › Styles) first.`, [
          { path: `body/cells/${index}/cellId`, ...inWords(`Style ${facts.style.code} has no SKU for ${cell.colourwayCode} ${sizeShown(cell.size)}.`, `Il modello ${facts.style.code} non ha uno SKU per ${cell.colourwayCode} ${sizeShown(cell.size)}.`) },
        ], `${cell.colourwayCode} ${sizeShown(cell.size)} non ha uno SKU: crea prima gli SKU del modello (Prodotto › Modelli).`)
      }
      const itemId = await finishedItemFor(tools, sku, { styleName: facts.style.name, colourwayName: cell.colourwayName, garmentTracking: facts.style.garmentTracking, companyId: facts.style.companyId })
      drafts.push({ siteId: current.siteId, companyId: current.companyId, workOrderId: current.id, itemId, quantity: line.quantity, toLocationId: place.id, reference: current.batchNumber, note: body.note?.trim() || null, cellId: cell.id })
    }
    const moves = await postFinishedReceipts(tools, drafts, key, body.periodLockOverride)
    const reportId = moves[0]!.id
    const cells = drafts.map((draft) => ({ workOrderSizeId: draft.cellId, itemId: draft.itemId, quantity: draft.quantity }))
    const pieces = cells.reduce((sum, cell) => sum + cell.quantity, 0)
    const after = completionView(await readCompletionFacts(tx, current))
    tools.audit({
      recordType: 'WorkOrder',
      recordId: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      after: { finishedToStock: { reportId, locationId: place.id, cells, pieces, moveIds: moves.map((move) => move.id) } },
      ...(body.note?.trim() ? { reason: body.note.trim() } : {}),
    })
    tools.emit({
      type: 'workorder.finished_to_stock',
      subject: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      payload: { workOrderId: current.id, number: current.number, partyId: current.partyId /* B-PR-09 */, siteId: current.siteId, reportId, locationId: place.id, moveIds: moves.map((move) => move.id), cells, pieces, allInStock: after.allInStock },
    })
    return { report: { id: reportId, locationId: place.id, locationCode: place.code, moveIds: moves.map((move) => move.id), cells, pieces, valued: moves.every((move) => move.valued) }, finished: after }
  })
  return result
}

/** gh-s4 (glitch hunt WO-5b): the take back of a CLOSED work order's report, refused in words that name the door (the web holds with the same). */
export const CLOSED_TAKE_BACK = 'This work order is closed: reopen it first (Reopen… on the band under its tabs), then take the report back.'

export async function reverseReport(caller: CommandCaller, workOrderId: string, reportId: string, body: { readonly reason: string }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const workOrder = await officeWorkOrder(caller, workOrderId, PRODUCTION_FINISH)
  if (!isUuid(reportId)) throw new NotFoundError('Report not found.')
  const reason = body.reason.trim()
  const key = `production.finish.reverse:${idempotencyKey ?? newId()}`

  const { result } = await command(caller, { name: 'production.finishReverse', idempotencyKey, input: { workOrderId, reportId, ...body } }, async (tools) => {
    const { tx } = tools
    const current = (await readWorkOrder(tx, workOrder.id))!
    // gh-s4 (glitch hunt WO-5b; lead 43: a stop names its way forward): a CLOSED work order reports nothing more, so garments taken
    // back could never go to finished goods from it again. The way forward is a door: Reopen… on its closed band (workorders.reopen).
    if (current.status === 'CLOSED') throw new DomainError('conflict', CLOSED_TAKE_BACK, [{ path: 'refusal/WORK_ORDER_CLOSED', message: CLOSED_TAKE_BACK }])
    const facts = await readCompletionFacts(tx, current)
    const report = reportsOf(facts.moves).find((entry) => entry.id === reportId)
    if (!report) throw new NotFoundError('Report not found.')
    const plan = reversalPlan(reportId, report.moves.map((entry) => ({ moveId: entry.move.id, reversed: entry.reversal !== null })))
    if (plan.problem) throw new InvalidStateError(plan.problem)
    const originals = report.moves.filter((entry) => entry.reversal === null).map((entry) => entry.move)
    // gh-s4 (glitch hunt WO-1): taken back only while THIS work order still has the report's garments in finished goods. The place's
    // balance (postMoves' only check) also holds other work orders' garments of the SKU: a report whose garments a shipment took out
    // took theirs. Under the items' reservation locks, as a shipment takes garments out (re-taken by reverseFinishedReceipts).
    await lockReservations(tx, context.tenantId, [...new Map(originals.map((row) => [`${row.siteId}|${row.itemId}`, { siteId: row.siteId, itemId: row.itemId, itemColourId: null }])).values()])
    const short = reportInStock(originals, await finishedInStockByItem(tx, current.id, originals.map((row) => row.itemId))).filter((item) => item.stillIn < item.wanted)
    if (short.length > 0) {
      const labelOf = new Map(facts.cells.map((cell) => [facts.skus.get(skuKey(cell.colourwayId, cell.size))?.itemId ?? '', cellLabel(cell)]))
      const parts = short.map((item) => `${labelOf.get(item.itemId) ?? 'a size'}: ${item.wanted - item.stillIn} of ${item.wanted} left with a shipment`)
      const partsIt = short.map((item) => `${labelOf.get(item.itemId) ?? 'una taglia'}: ${item.wanted - item.stillIn} di ${item.wanted} partiti con una spedizione`)
      throw new InvalidStateError(`This report's garments are not all in finished goods any more (${parts.join('; ')}). A report is taken back whole, so it stays.`, `I capi di questo carico non sono più tutti nei prodotti finiti (${partsIt.join('; ')}). Un carico si annulla per intero, quindi resta.`)
    }
    const { moves, overReserved } = await reverseFinishedReceipts(tools, context.tenantId, originals, reason, key)
    const pieces = originals.reduce((sum, move) => sum + Number(move.baseQuantity.toFixed(0)), 0)
    tools.audit({
      recordType: 'WorkOrder',
      recordId: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      before: { finishedToStock: { reportId, moveIds: originals.map((move) => move.id), pieces } },
      after: { finishedReversed: { reportId, moveIds: moves.map((move) => move.id), pieces } },
      reason,
    })
    tools.emit({
      type: 'workorder.finished_reversed',
      subject: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      payload: { workOrderId: current.id, number: current.number, partyId: current.partyId /* B-PR-09 */, siteId: current.siteId, reportId, moveIds: moves.map((move) => move.id), pieces },
    })
    return { reversed: { reportId, moveIds: moves.map((move) => move.id), pieces }, overReserved, finished: completionView(await readCompletionFacts(tx, current)) }
  })
  return result
}
