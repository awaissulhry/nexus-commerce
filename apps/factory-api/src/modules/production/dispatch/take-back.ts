import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PRODUCTION_BASKETS_TAKE_BACK_OWN } from '@nexus/factory-domain/production/baskets/permissions'
import { DISPATCH_REFUSALS, type DispatchRefusal } from '@nexus/factory-domain/production/dispatch/rules'
import { UNDO_WINDOW_MS } from '@nexus/factory-domain/production/scans/rules'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { assertPersonDecides } from '../../people/privacy/decide'
import { systemView } from '../scans/access'
import { floorOf, knownSite, refuse } from './access'
import { giveDays, giveIsOver } from './gives'
import { emitChange, rowActs } from './assignments'
// S5 N26: who had which basket (the office's history): the take back is a NEW row naming the give it ends.
import { trackActs } from '../history/track'
import { assignmentRow, lockDay } from './store'

/**
 * Undo after a give nobody held (owr- lane, S5 the floor, owr-s5-2 step 2; plan.md § 1 "Floor"; design § 5zg "3. Undo", P/fsteps.js
 * undoLast `l.give`: the bar always has Undo, a give is taken back to nobody; the Owner's yes on D11 line 3):
 *
 *   POST /production/dispatch/assignments/:assignmentId/take-back   { version }   the floor device that made the give (Give to…,
 *        today's POST /production/dispatch/assignments) removes the give's row again, inside the Undo time (UNDO_WINDOW_MS, the
 *        floor's one Undo time, from the give) and only while nobody changed the row since (its version, still the give's own 1).
 *        Audited (who, when, the device), and today's REMOVED change (dispatch.assignment_changed) is emitted.
 *
 * Who: production.baskets.takeBackOwn (the team leader's floor role; never an office template), a floor device at its own site.
 * Which give is "its own": the give's audit row (action production.assignOperator on the row, written as the FLOOR with its device)
 * names the device — DispatchAssignment has no device column. Refusals in words (409 `refusal/<CODE>` + `fix`):
 *   NOT_YOURS   no floor give of THIS device (another phone's give, the office's, or no give at all)
 *   CHANGED     the row changed since the give (a reassign, a move) or is gone: it stays as it is
 *   TOO_LATE    the Undo time is over
 *   PAST_DAY    a day that is over stays as it was (today's rule)
 * A give that had a holder keeps today's Undo: the reassign back to that person (production.dispatch.manage).
 *
 * The floor database role deletes no DispatchAssignment ("the floor role deletes nothing", ./assignments.ts; pinned by
 * packages/factory-db floor-work-w2b.pg). So the floor's checks run first (the session, the right at its site, a person decides),
 * then the write runs in the tenant's system view (scans/access systemView, as the scans' first-work start does), and its audit row
 * names the floor's worker and device in its `after` (the row's actor is the system: no floor DELETE grant exists to write it as the
 * floor). One key per device and give: a second tap answers from the first one's receipt.
 */

const refusal = (code: string, message: string, fix: string): DispatchRefusal => Object.freeze({ code, message, fix })

export const TAKE_BACK_REFUSALS = Object.freeze({
  NOT_YOURS: refusal('NOT_YOURS', 'This give was not made on this phone: only the phone that gave the basket takes it back.', 'Ask your team leader.'),
  CHANGED: refusal('CHANGED', 'Somebody changed this give after you: it stays as it is.', 'Read the team again.'),
  TOO_LATE: refusal('TOO_LATE', `More than ${UNDO_WINDOW_MS / 60_000} minutes passed since the give: it is taken back only right after it.`, 'Give the basket to the right person.'),
})

/** The give, as its own audit row keeps it: how it came in, from which floor device, and when (server time). */
export interface GiveRecord {
  readonly audience: string
  readonly deviceId: string | null
  readonly at: Date
}

export interface TakeBackFacts {
  /** The row now (null: gone). */
  readonly row: { readonly version: number } | null
  /** The version the phone holds (the give's answer). */
  readonly sentVersion: number
  /** The give's audit row (null: the row was never given on the floor). */
  readonly give: GiveRecord | null
  readonly deviceId: string
  readonly now: Date
}

/** Why this device may not take the give back now, or null (see the file's head). Pure, so the unit test holds it. */
export function takeBackRefusal(facts: TakeBackFacts): DispatchRefusal | null {
  if (!facts.give || facts.give.audience !== 'FLOOR' || facts.give.deviceId !== facts.deviceId) return TAKE_BACK_REFUSALS.NOT_YOURS
  // Unchanged since the give: the give made the row at version 1; a reassign or a move raised it.
  if (!facts.row || facts.row.version !== facts.sentVersion || facts.row.version !== 1) return TAKE_BACK_REFUSALS.CHANGED
  if (facts.now.getTime() - facts.give.at.getTime() > UNDO_WINDOW_MS) return TAKE_BACK_REFUSALS.TOO_LATE
  return null
}

/** The action today's give writes its audit row under (./assignments.ts assignOperator: the command's name). */
const GIVE_ACTION = 'production.assignOperator'

/** POST /production/dispatch/assignments/:assignmentId/take-back (see the file's head). */
export async function takeBackGive(caller: CommandCaller, assignmentId: string, body: { readonly version: number }) {
  const context = floorOf(caller)
  // D.Lgs. 152/1997 art. 1-bis: a person decides, as in every dispatch write (the floor's signed-in person).
  assertPersonDecides(context, 'DISPATCH_ASSIGNMENT')
  const system = systemView(caller)
  // The right at the device's OWN site (a row of another site is not found below). owr-f1-s1: the row is read INSIDE the command, so
  // a second tap after the row went answers from the first one's receipt (read before the command, it answered 404).
  const site = await knownSite(caller, context, context.siteId, PRODUCTION_BASKETS_TAKE_BACK_OWN).catch(() => {
    throw new NotFoundError('Assignment not found.')
  })
  const days = await giveDays(caller, site.id, serverClock.now())
  const { result } = await command(
    system,
    { name: 'production.takeBackGive', idempotencyKey: `${context.deviceId}.take-back.${assignmentId}`, input: { assignmentId, version: body.version, deviceId: context.deviceId } },
    async (tools) => {
      const { tx, now } = tools
      const known = await assignmentRow(tx, assignmentId)
      // Another site's row is not found (the floor reaches its own site only).
      if (!known || known.siteId !== site.id) throw new NotFoundError('Assignment not found.')
      const day = known.workDate.toISOString().slice(0, 10)
      if (giveIsOver(day, days)) refuse(DISPATCH_REFUSALS.PAST_DAY)
      await lockDay(tx, context.tenantId, site.id, day)
      const row = await assignmentRow(tx, assignmentId)
      const give = await tx.auditLog.findFirst({
        where: { recordType: 'DispatchAssignment', recordId: assignmentId, action: GIVE_ACTION },
        orderBy: [{ at: 'asc' }, { id: 'asc' }],
        select: { audience: true, deviceId: true, at: true },
      })
      const refused = takeBackRefusal({ row, sentVersion: body.version, give, deviceId: context.deviceId, now })
      if (refused) refuse(refused)
      const taken = row!
      const { count } = await tx.dispatchAssignment.deleteMany({ where: { id: taken.id, version: taken.version } })
      if (count !== 1) refuse(TAKE_BACK_REFUSALS.CHANGED)
      tools.audit({
        action: 'production.takeBackGive',
        recordType: 'DispatchAssignment',
        recordId: taken.id,
        companyId: site.companyId,
        siteId: site.id,
        before: { workDate: day, stationId: taken.stationId, workOrderOperationId: taken.workOrderOperationId, bundleIds: [...taken.bundleIds], workerId: taken.workerId },
        after: { takenBack: true, byWorkerId: context.actorId, deviceId: context.deviceId, givenAt: toUtcIso(give!.at), at: toUtcIso(now) },
      })
      emitChange(tools, site, day, 'REMOVED', [taken], { workOrderId: taken.workOrderId, workOrderOperationId: taken.workOrderOperationId })
      // The command runs in the system view: who took it back is the floor's worker on its device (named where the site names workers).
      await trackActs(tools, rowActs(taken, 'TAKEN_BACK', null, { by: { workerId: context.actorId, deviceId: context.deviceId } }))
      return { removed: taken.id }
    },
  )
  return result
}
