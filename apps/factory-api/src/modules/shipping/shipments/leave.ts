import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { closedShortAtShipProblems, repairCellWords } from '@nexus/factory-domain/shipping/shipments/backorder'
import type { CommandTools } from '../../../core/command'
import { lockCells, tenantOf } from '../cells'
import { markAwaitedInCommand } from '../documents/evidence'
import type { ShipmentHeader } from '../store'
import { closedShortLinesOf, lockOrderLinesForShipping } from './backorder'
import { applyFreightInCommand } from './freight'
import { shippedCells, takeFromFinishedGoodsInCommand } from './stock'
// B-W2b-304 (SAL-241): the customer's credit checked again before the goods leave.
import { creditGateInCommand, type GateInput } from '../../sales/credit/check'
import { shipmentGate } from '../../compliance/gates/at-steps'
import { syncSystemHoldsInCommand } from '../holds/system'
// B-W2b-395 (LOG-053): a shipment the customer's own carrier collects leaves only with who collected, the plate and the signed DDT.
import { assertCollectedInCommand } from '../collection/collection'

/**
 * What happens when a shipment leaves, every day (B-W2a-48), inside the ONE leaving command (modules/shipping/ddt's
 * shipGoods, called by the DDT issue with `ship` and by POST …/ship; office only), after the shipment is SHIPPED and its
 * serials with it:
 *
 *   1. its cells' shipping locks (sorted, after the shipment's row), then its order lines' locks: an order line closed
 *      short after its garments were planned stops the shipment (409 in words, B-W2a-30's gap)
 *   2. the garments its work orders have in finished goods leave from there (shipments/stock.ts: SHIPMENT moves out
 *      naming their lines, postMoves; B-W2b-19); the rest leaves straight from the release. A repair work order's
 *      cell never leaves on a shipment of the order (B-W2b-19: a line of one made before the rule stops it, 409)
 *   3. the freight charged: the site's rule, unless the office typed one (shipments/freight.ts)
 *   4. a zero-rated intra-EU sale's transport evidence is AWAITED (documents/evidence.ts)
 *
 * One audit row (`shipping.left`) says what came from stock and what from the release, cell by cell.
 */
// ---- B-OP-032 (order page N5; R-2, R-9): how the goods leave --------------------------------------------------------------
export interface LeaveOptions {
  readonly periodLockOverride?: PeriodLockOverride | null | undefined
  /**
   * B-OP-032: recorded as made ELSEWHERE — the fact already happened outside Nexus: the customer collecting is not asked who
   * collected (the paper DDT carries it), and the customer's credit hold was overridden by a person who may release holds,
   * with a reason (`holdsOverridden`; R-9: else the recording is refused before this, in words). owr-s2-21: an account hold
   * no longer holds a shipment (running orders ship), so only the credit hold is overridden here.
   */
  readonly elsewhere?: { readonly holdsOverridden: boolean } | undefined
  /**
   * owr-ov-d2 (BLOCKS D43): the leaving command checked the customer's collection already, with the other leaving checks (as
   * a warning of the override kit, ddt.ts): it is not asked again here.
   */
  readonly collectionChecked?: boolean | undefined
  /** The door asked for the credit in this command already, before its questions: the check is written once. */
  readonly hardStopsChecked?: boolean | undefined
  /** When the goods left (the audit names it beside the recording time; stock and cost of sales post now, D5). */
  readonly shippedAt?: Date | undefined
}
// ---- end B-OP-032

/** What a check of the customer's credit is about when goods leave. */
export const creditOf = (shipment: ShipmentHeader): GateInput => ({ step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, label: `Shipment ${shipment.number}`, companyId: shipment.companyId, partyIds: [shipment.partyId] })

function assertNoRepair(cells: Awaited<ReturnType<typeof shippedCells>>): void {
  const repairs = cells.filter((cell) => cell.repair)
  if (repairs.length > 0) throw new InvalidStateError([...new Set(repairs.map((cell) => repairCellWords(cell.workOrderNumber)))].join(' ') + ' Unpack the shipment and take that line off first.')
}

async function assertNoneClosedShort(tools: CommandTools, shipmentId: string): Promise<void> {
  const closed = closedShortAtShipProblems(await closedShortLinesOf(tools.tx, shipmentId))
  if (closed.length > 0) throw new InvalidStateError(closed.join(' '))
}

/**
 * What keeps the goods here whatever anybody says: a line that must come out of the shipment first, a rule of the market they go to. Before
 * Finance is asked for a yes about them: nobody says yes for goods that stay all the same. `whenShipped` looks at the garments again under
 * their locks.
 */
export async function goodsMayGoInCommand(tools: CommandTools, shipment: ShipmentHeader): Promise<void> {
  assertNoRepair(await shippedCells(tools.tx, shipment.id))
  await assertNoneClosedShort(tools, shipment.id)
  await shipmentGate(tools, shipment.id)
}

/**
 * The credit holds the goods no more: the app's own hold for it goes now. A payment tells it nothing, so it stood for up to half an hour on, and
 * goods that the page let go were refused at the last step.
 */
export const creditHoldGoesInCommand = async (tools: CommandTools, shipment: Pick<ShipmentHeader, 'id'>): Promise<void> => void (await syncSystemHoldsInCommand(tools, [shipment.id]))

/** The stops that whoever stands at the door can not answer, before the door asks anything: nobody types who took the goods only to hear that they stay. */
export async function hardStopsInCommand(tools: CommandTools, shipment: ShipmentHeader): Promise<void> {
  await goodsMayGoInCommand(tools, shipment)
  await creditGateInCommand(tools, creditOf(shipment))
  await creditHoldGoesInCommand(tools, shipment)
}

export async function whenShipped(tools: CommandTools, shipment: ShipmentHeader, options: LeaveOptions = {}): Promise<void> {
  const periodLockOverride = options.periodLockOverride
  const overridden = options.elsewhere?.holdsOverridden === true // B-OP-032 (R-9)
  // owr-s2-21 (the Owner, 2026-11-30: a customer hold stops only new orders): a held customer's running order leaves; B-W2b-290's
  // account-hold refusal here is gone. The credit gate below stays as it is.
  // B-W2b-395 (LOG-053): the customer collecting: who collected, the plate and the signed DDT first (409 in words).
  // B-OP-032: not for goods recorded as made elsewhere (they left with their paper DDT, signed outside Nexus).
  if (!options.elsewhere && !options.collectionChecked) await assertCollectedInCommand(tools, shipment)
  // B-W2b-304: over the credit limit where the company holds, the shipment waits for a yes (409 in words; the caller's
  // withCreditHolds writes the hold and asks for the yes after the rollback).
  if (!overridden && !options.hardStopsChecked) await creditGateInCommand(tools, creditOf(shipment))
  const tenantId = tenantOf(tools.context)
  const cells = await shippedCells(tools.tx, shipment.id)
  assertNoRepair(cells)
  await lockCells(tools.tx, tenantId, cells.map((cell) => cell.cellId))
  const orderLines = await tools.tx.shipmentLine.findMany({ where: { shipmentId: shipment.id }, select: { salesOrderLineId: true } })
  await lockOrderLinesForShipping(tools.tx, tenantId, orderLines.map((line) => line.salesOrderLineId))
  await assertNoneClosedShort(tools, shipment.id)
  const stock = await takeFromFinishedGoodsInCommand(tools, shipment, cells, periodLockOverride)
  const freight = await applyFreightInCommand(tools, shipment)
  const evidence = await markAwaitedInCommand(tools, shipment)
  tools.audit({
    action: 'shipping.left',
    recordType: 'Shipment',
    recordId: shipment.id,
    companyId: shipment.companyId,
    siteId: shipment.siteId,
    after: {
      cells: stock.takes.map((take) => ({ cellId: take.cellId, label: take.label, garments: take.garments, fromStock: take.fromStock, fromRelease: take.fromRelease, places: take.fromPlaces })),
      stockMoveIds: stock.moveIds,
      freightBasis: freight?.basis ?? null,
      transportEvidence: evidence,
      // B-OP-032 (D5): goods recorded as made elsewhere left on this day; their stock moved at the recording (tools.now).
      ...(options.elsewhere ? { madeElsewhere: true, shippedAt: (options.shippedAt ?? tools.now).toISOString(), recordedAt: tools.now.toISOString(), holdsOverridden: overridden } : {}),
    },
  })
}
