import { toUtcIso } from '@nexus/factory-domain/core/time'
import { countOf, goesAlong, joined, minus, newPieces, people, putOn, splitOff, takenOff, waitedElsewhere, yesEnds, type Comes, type Covers, type Pieces } from '@nexus/factory-domain/shipping/holds/covers'
import { addedAfterYes, addedWords, COUNTED_AGAIN_WORDS, LIFT_WORDS, OFF_AGAIN_WORDS, whoSaidYes, yesWords } from '@nexus/factory-domain/shipping/holds/system'
import { inForce } from '@nexus/factory-domain/shipping/holds/holds'
import type { CommandTools } from '../../../core/command'
import { withdrawPending } from '../../../platform/approvals/engine'
import { askAnewInCommand, creditAllowsInCommand, newestCheck, planCredit, standingYes } from '../../sales/credit/check'
import { coversWithAskers, outsideOffice, piecesOn, readCovers, writeCovers } from '../../sales/credit/covers'
import { creditOf } from '../shipments/credit-of'
import { lockShipmentRow, placeHoldInCommand, readHolds, releaseHoldInCommand, type HoldRow, type LockedShipment } from './store'

/**
 * Pieces come onto a shipment, leave it, or go to another one, inside the command that moves them (its lines are changed already). A yes to goods held
 * for credit covers the pieces it was said to (../../sales/credit/covers.ts): others that a person puts there need a new one, so the app holds the
 * shipment again and says how many; off again, the yes stands as before. What a customer's package was waiting for goes along (../packages/settle.ts).
 *
 *   putOnInCommand      a person puts pieces on it, or raises a number; or the app does, for a package that waits for them
 *   takenOffInCommand   pieces come off it (`forget`: its package does not send them any more)
 *   splitCoversInCommand, moveCoversInCommand
 *                       pieces go to a new shipment, or onto another one
 *   settleYesInCommand  the app's hold as the yes stands now; also when a person's own hold for credit is released: what was put there meanwhile waits
 */

const actorIdOf = (tools: CommandTools): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)
const aboutOf = (shipment: LockedShipment) => ({ step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId }) as const

/** Who stands behind pieces that come from somewhere, and the no that stood on them there. */
export interface CameFrom {
  readonly people: readonly (string | null)[]
  readonly no: string | null
}

/** `from`: who sends them, beside who acts. Answers what of the package's waiting went along. */
export async function putOnInCommand(tools: CommandTools, shipmentId: string, added: Pieces, comes: Comes = 'HAND', from: CameFrom = { people: [], no: null }): Promise<Pieces> {
  if (countOf(added) === 0) return {}
  const shipment = await lockShipmentRow(tools.tx, shipmentId)
  const covers = await readCovers(tools.tx, shipment.id, { on: added })
  // A question that waits was asked about fewer pieces: it is asked anew about all of them, by who put these there; and who asked before still asks.
  const waiting = comes === 'HAND' || covers.yes ? await askersOf(tools, shipment) : null
  const by = actorIdOf(tools)
  const next = putOn(covers, added, [...(waiting ?? []), ...from.people, by], toUtcIso(tools.now), comes, from.no)
  if (next !== covers) await writeCovers(tools, shipment, next)
  await settleYesInCommand(tools, shipment.id)
  if (waiting && next.putAt !== covers.putAt) await askedAnew(tools, shipment, waiting, by)
  return minus(covers.waits, next.waits)
}

/** Answers what of them a yes covered: the same goods in their place are nothing new to a yes. And who stood behind the others. */
export async function takenOffInCommand(tools: CommandTools, shipmentId: string, removed: Pieces, forget = false): Promise<{ readonly covered: Pieces } & CameFrom> {
  if (countOf(removed) === 0) return { covered: {}, people: [], no: null }
  const shipment = await lockShipmentRow(tools.tx, shipmentId)
  const covers = await readCovers(tools.tx, shipment.id, { off: removed })
  const { before, since, no } = await coversWithAskers(tools.tx, shipment.id, { off: removed })
  const next = takenOff(covers, await piecesOn(tools.tx, shipment.id), removed, forget)
  if (next !== covers) await writeCovers(tools, shipment, next)
  await settleYesInCommand(tools, shipment.id)
  return { covered: minus(covers.pieces, next.pieces), people: people(before, since), no }
}

/** What its package waited for came on another of its shipments. */
export async function waitedElsewhereInCommand(tools: CommandTools, shipmentId: string, came: Pieces): Promise<void> {
  const shipment = await lockShipmentRow(tools.tx, shipmentId)
  const covers = await readCovers(tools.tx, shipment.id)
  const next = waitedElsewhere(covers, came)
  if (next !== covers) await writeCovers(tools, shipment, next)
}

/** Pieces of `parentId` went to new shipments of their own. */
export async function splitCoversInCommand(tools: CommandTools, parentId: string, parts: readonly { readonly id: string; readonly goes: Pieces }[]): Promise<void> {
  const parent = await lockShipmentRow(tools.tx, parentId)
  const before = await coversWithAskers(tools.tx, parent.id, { off: parts.reduce<Pieces>((sum, part) => plusOf(sum, part.goes), {}) })
  const stays = await piecesOn(tools.tx, parent.id)
  let from: Covers = before
  for (const part of parts) {
    const child = await lockShipmentRow(tools.tx, part.id)
    const shared = goesAlong(from, stays, part.goes)
    // Its people come along: whoever split it off put nothing there.
    await writeCovers(tools, child, splitOff(before, part.goes, shared.covered))
    from = shared.from
    await settleYesInCommand(tools, child.id)
  }
  if (before.yes) await writeCovers(tools, parent, from)
  await settleYesInCommand(tools, parent.id)
}
const plusOf = (a: Pieces, b: Pieces): Pieces => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => [key, (a[key] ?? 0) + (b[key] ?? 0)]))

/** Pieces of `sourceId` went onto `targetId` (`merged`: all of them, and the source is no more). */
export async function moveCoversInCommand(tools: CommandTools, sourceId: string, targetId: string, goes: Pieces, merged: boolean): Promise<void> {
  const source = await lockShipmentRow(tools.tx, sourceId)
  const target = await lockShipmentRow(tools.tx, targetId)
  const at = toUtcIso(tools.now)
  const by = actorIdOf(tools)
  const before = await coversWithAskers(tools.tx, source.id, { off: goes })
  const onto = await readCovers(tools.tx, target.id, { on: goes })
  const { from, covered } = goesAlong(before, await piecesOn(tools.tx, source.id), goes)
  const next = joined(onto, before, goes, covered, by, at)
  // Nothing new to its yes: a question that waits there stays as it is.
  const waiting = next.putAt === onto.putAt ? null : await askersOf(tools, target)
  await writeCovers(tools, source, merged && from.yes ? yesEnds(from, at) : from)
  await writeCovers(tools, target, waiting ? { ...next, since: people(waiting, next.since) } : next)
  if (!merged) await settleYesInCommand(tools, source.id)
  await settleYesInCommand(tools, target.id)
  if (waiting) await askedAnew(tools, target, waiting, by)
}

/** In the name of who put the pieces there; of who asked before, when that was a customer (their pick of another piece), or the app itself. */
async function askedAnew(tools: CommandTools, shipment: LockedShipment, waiting: readonly (string | null)[], by: string | null): Promise<void> {
  const requester = by !== null && !(await outsideOffice(tools.tx, [by])).has(by) ? by : (waiting.at(-1) ?? null)
  if (requester) await askAnewInCommand(tools, creditOf(shipment), requester)
}

/** Who stands behind the question that waits about it, who it is asked by last (null: none waits). */
async function askersOf(tools: CommandTools, shipment: LockedShipment): Promise<(string | null)[] | null> {
  const last = await newestCheck(tools.tx, aboutOf(shipment))
  if (!last?.pendingTaskId) return null
  const task = await tools.tx.approvalTask.findUniqueOrThrow({ where: { id: last.pendingTaskId }, select: { requestedById: true, createdById: true } })
  return [task.createdById, task.requestedById]
}

/** The app's own hold for credit as the yes stands now. Nothing without a yes: the app holds goods over the limit by itself (./system.ts). */
export async function settleYesInCommand(tools: CommandTools, shipmentId: string): Promise<void> {
  const shipment = await lockShipmentRow(tools.tx, shipmentId)
  const covers = await readCovers(tools.tx, shipment.id)
  if (!covers.yes) return
  const pieces = countOf(newPieces(await piecesOn(tools.tx, shipment.id), covers))
  const live = (await readHolds(tools.tx, [shipment.id])).find((hold) => inForce(hold) && hold.reason === 'CREDIT')
  // A person's own hold for credit keeps everything here; what waits is asked for when that one goes.
  if (live && live.placedById !== null) return
  if (pieces === 0) {
    if (!live || addedAfterYes(live.words) === null) return
    // The yes that was asked about them is needed no more.
    const last = await newestCheck(tools.tx, aboutOf(shipment))
    if (last?.pendingTaskId) await withdrawPending(tools, { kind: 'CREDIT_OVERRIDE', recordId: last.id, byId: null, words: OFF_AGAIN_WORDS })
    return releaseHoldInCommand(tools, shipment, live, { words: OFF_AGAIN_WORDS, bySystem: true })
  }
  if (live && live.words === addedWords(pieces)) return
  const plan = await planCredit(tools.tx, { step: 'SHIPMENT', partyId: shipment.partyId, companyId: shipment.companyId, now: tools.now, askers: [] })
  // The credit is fine by itself now: the pieces go by that, and the old yes is past.
  if (plan?.result !== 'HOLD') {
    await creditAllowsInCommand(tools, creditOf(shipment), true)
    if (live) await releaseHoldInCommand(tools, shipment, live, { words: LIFT_WORDS.CREDIT, bySystem: true })
    return
  }
  // The hold that the yes let go may still stand for a moment: it goes by that yes, and this one comes for what is new.
  if (live) await releaseHoldInCommand(tools, shipment, live, { words: addedAfterYes(live.words) === null ? await saidWords(tools, covers) : COUNTED_AGAIN_WORDS, bySystem: true })
  await placeHoldInCommand(tools, shipment, { reason: 'CREDIT', words: addedWords(pieces), bySystem: true })
}

async function saidWords(tools: CommandTools, covers: Covers): Promise<string> {
  const by = covers.yes?.by ? await tools.tx.user.findUnique({ where: { id: covers.yes.by }, select: { displayName: true } }) : null
  return by ? yesWords(by.displayName) : LIFT_WORDS.CREDIT
}

/** The app's own hold for credit that a yes let go, while that yes stands: a split shows it on the new shipment too. */
export async function yesRowOf(tools: CommandTools, shipment: { readonly id: string; readonly partyId: string }): Promise<HoldRow | null> {
  if (!(await standingYes(tools.tx, { step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, partyId: shipment.partyId }))) return null
  return (await readHolds(tools.tx, [shipment.id])).find((hold) => hold.reason === 'CREDIT' && hold.placedById === null && whoSaidYes(hold.releaseWords) !== null) ?? null
}
