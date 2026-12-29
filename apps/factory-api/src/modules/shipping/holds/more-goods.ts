import { addedAfterYes, addedWords, COUNTED_AGAIN_WORDS, OFF_AGAIN_WORDS, whoSaidYes } from '@nexus/factory-domain/shipping/holds/system'
import { inForce } from '@nexus/factory-domain/shipping/holds/holds'
import type { CommandTools } from '../../../core/command'
import { withdrawPending } from '../../../platform/approvals/engine'
import { creditAllowsInCommand, newestCheck, planCredit, standingYes } from '../../sales/credit/check'
import { creditOf } from '../shipments/credit-of'
import { lockShipmentRow, placeHoldInCommand, readHolds, releaseHoldInCommand, type HoldRow, type LockedShipment } from './store'

/**
 * A yes to goods held for credit covers what was there when it was said. Pieces that a person puts on the shipment afterwards (by hand, from another
 * shipment that had no yes) need a new one: the app holds it again and says how many. Taken off again, the first yes stands as before: fewer pieces
 * never need one. Pieces that a customer's package was already waiting for go along (../packages/settle.ts asks nothing here).
 */
const aboutOf = (shipment: LockedShipment) => ({ step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId }) as const

/** The app's own hold for credit in force, and how many pieces its words count. */
async function addedHoldOf(tools: CommandTools, shipmentId: string): Promise<{ readonly row: HoldRow; readonly pieces: number } | null> {
  const row = (await readHolds(tools.tx, [shipmentId])).find((hold) => inForce(hold) && hold.reason === 'CREDIT' && hold.placedById === null)
  const pieces = row ? addedAfterYes(row.words) : null
  return row && pieces !== null ? { row, pieces } : null
}

async function countAgain(tools: CommandTools, shipment: LockedShipment, row: HoldRow, pieces: number): Promise<void> {
  await releaseHoldInCommand(tools, shipment, row, { words: COUNTED_AGAIN_WORDS, bySystem: true })
  await placeHoldInCommand(tools, shipment, { reason: 'CREDIT', words: addedWords(pieces), bySystem: true })
}

/** Inside a command that puts `pieces` more on the shipment by a person's hand. */
export async function moreAfterYesInCommand(tools: CommandTools, shipmentId: string, pieces: number): Promise<void> {
  if (pieces <= 0) return
  const shipment = await lockShipmentRow(tools.tx, shipmentId)
  const waiting = await addedHoldOf(tools, shipment.id)
  if (waiting) return countAgain(tools, shipment, waiting.row, waiting.pieces + pieces)
  if (!(await standingYes(tools.tx, aboutOf(shipment)))) return
  const plan = await planCredit(tools.tx, { step: 'SHIPMENT', partyId: shipment.partyId, companyId: shipment.companyId, now: tools.now, askers: [] })
  // The credit is fine by itself now: the pieces go by that, and the old yes is past.
  if (plan?.result !== 'HOLD') return creditAllowsInCommand(tools, creditOf(shipment), true)
  await placeHoldInCommand(tools, shipment, { reason: 'CREDIT', words: addedWords(pieces), bySystem: true })
}

/** The app's own hold for credit that a yes let go, while that yes stands: a split takes it along. */
export async function yesRowOf(tools: CommandTools, shipment: { readonly id: string; readonly partyId: string }): Promise<HoldRow | null> {
  if (!(await standingYes(tools.tx, { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId }))) return null
  return (await readHolds(tools.tx, [shipment.id])).find((hold) => hold.reason === 'CREDIT' && hold.placedById === null && whoSaidYes(hold.releaseWords) !== null) ?? null
}

/** Inside a command that takes `pieces` off it. */
export async function fewerAfterYesInCommand(tools: CommandTools, shipmentId: string, pieces: number): Promise<void> {
  if (pieces <= 0) return
  const shipment = await lockShipmentRow(tools.tx, shipmentId)
  const waiting = await addedHoldOf(tools, shipment.id)
  if (!waiting) return
  if (waiting.pieces > pieces) return countAgain(tools, shipment, waiting.row, waiting.pieces - pieces)
  // The yes that was asked about them is needed no more.
  const last = await newestCheck(tools.tx, aboutOf(shipment))
  if (last?.pendingTaskId) await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: last.id, byId: null, words: OFF_AGAIN_WORDS })
  await releaseHoldInCommand(tools, shipment, waiting.row, { words: OFF_AGAIN_WORDS, bySystem: true })
}
