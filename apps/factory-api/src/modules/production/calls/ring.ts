import { toUtcIso } from '@nexus/factory-domain/core/time'
import { givesWay, isOldCall, pressRings, ringDue, SHIFT_MS } from '@nexus/factory-domain/production/calls/ring'
import { OPEN_CALL_STATUSES, type CallKind } from '@nexus/factory-domain/production/calls/rules'
import { minutesOpen } from '@nexus/factory-domain/production/baskets/signals'
import { command, runCommand, type CommandCaller, type CommandSettings, type CommandTools, type CommandTx } from '../../../core/command'
import { systemView } from '../scans/access'
import { safetyCallsOf, type Presser } from './own'
import { lockCall, readCall, scopeOfCall, type CallRow, type Reader } from './store'
import { endWaitingInCommand } from './waiting'

/**
 * A call for a person hurt is never silent while nobody is there (the rules: factory-domain calls/ring).
 *
 *   ringInCommand      everybody who hears the call hears it again (the event the screens and the bell follow), inside a command
 *   pressedAgain       the person pressed again while their call is open
 *   giveWayInCommand   the system closes a call because their new one takes its place (an old one, or they are in another place now)
 *   lapseOldCalls      their calls of before with no sign of life for half an hour are closed by the system, so today's press is a new call
 *   ringHurtCalls      every minute: the calls where nobody is there two minutes after they rang (an old one: ten) (./escalation.ts runs it)
 */
export type RingCause = 'PRESSED' | 'TIME' | 'WITHDREW'

export async function ringInCommand(tools: CommandTools, call: CallRow, cause: RingCause, pressedAt?: Date): Promise<void> {
  const { tx, now } = tools
  const scope = scopeOfCall(call)
  const count = call.rungCount + 1
  const minutes = minutesOpen(call.sentAt, now)
  const later = (at: Date, ...times: readonly (Date | null)[]) => new Date(Math.max(at.getTime(), ...times.map((time) => time?.getTime() ?? 0)))
  const pressed = pressedAt ? { pressedAgainAt: later(pressedAt, call.sentAt, call.pressedAgainAt) } : {}
  // Nobody came in the first two minutes: that is said of the call once, as of every other kind.
  const escalated = cause === 'TIME' && call.escalatedAt === null ? { escalatedAt: now } : {}
  await tx.helpCall.update({ where: { id: call.id }, data: { ...pressed, ...escalated, rungAt: later(now, call.sentAt, call.rungAt), rungCount: count, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  tools.audit({ recordType: 'HelpCall', recordId: call.id, ...scope, before: { rungCount: call.rungCount }, after: { rungCount: count, cause, minutes, ...(pressed.pressedAgainAt ? { pressedAgainAt: toUtcIso(pressed.pressedAgainAt) } : {}) } })
  tools.emit({
    type: 'help_call.rung',
    subject: call.id,
    ...scope,
    payload: { callId: call.id, typeId: call.typeId, code: call.type.code, kind: call.type.kind as CallKind, stationId: call.stationId, lineId: call.lineId, responderTeamId: call.type.responderTeamId, cause, count, minutes },
  })
}

/** The call is solved or cancelled: whoever was coming comes no more. */
export async function closeComers(tx: CommandTx, call: Pick<CallRow, 'id' | 'comers'>, at: Date, now: Date): Promise<void> {
  if (call.comers.length > 0) await tx.helpCallComer.updateMany({ where: { callId: call.id, endedAt: null }, data: { endedAt: at, ended: 'CLOSED', updatedAt: now } })
}
/** No end of a call is before what somebody said of it. */
export const afterComers = (call: Pick<CallRow, 'comers'>, at: Date): Date => new Date(Math.max(at.getTime(), ...call.comers.map((comer) => (comer.hereAt ?? comer.comingAt).getTime())))

/** The system closes a call for a person hurt (locked by the caller), by nobody: their new call takes its place. */
export async function giveWayInCommand(tools: CommandTools, call: CallRow, reason: string): Promise<void> {
  const { tx, now } = tools
  const at = afterComers(call, now)
  // The first who came is written to the call's own times when it closes, as for every other end of it (./station.ts stepInCommand).
  const first = call.onTheWayAt === null ? call.comers[0] : undefined
  // Never before the times that stand there: a call that cannot be closed would swallow the press of today.
  const came = first && new Date(Math.max(first.comingAt.getTime(), call.sentAt.getTime(), call.seenAt?.getTime() ?? 0))
  await tx.helpCall.update({ where: { id: call.id }, data: { status: 'CANCELLED', ...(first ? { onTheWayAt: came, onTheWayById: first.personId } : {}), cancelledAt: at, cancelledById: null, lapsedAt: at, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  await closeComers(tx, call, at, now)
  const scope = scopeOfCall(call)
  tools.audit({ recordType: 'HelpCall', recordId: call.id, ...scope, before: { status: call.status }, after: { status: 'CANCELLED', lapsedAt: toUtcIso(at) }, reason })
  tools.emit({ type: 'help_call.changed', subject: call.id, ...scope, payload: { callId: call.id, stationId: call.stationId, lineId: call.lineId, change: 'LAPSED', outcomeRecordType: null } })
  await endWaitingInCommand(tools, { tenantId: (tools.context as { readonly tenantId: string }).tenantId, callId: call.id, at })
}

/** Nothing to do any more (seen behind the call's lock): nothing written. */
class NotNow extends Error {}

/** The person pressed again: everybody hears it again. The call as it is after that; null: it was the second tap of one press, or it closed. */
export async function pressedAgain(caller: CommandCaller, call: CallRow, pressedAt: Date, key: string): Promise<CallRow | null> {
  if (!pressRings(call, call.comers, pressedAt)) return null
  try {
    await command(caller, { name: 'production.pressCallAgain', idempotencyKey: key, input: { callId: call.id } }, async (tools) => {
      const now = await lockCall(tools.tx, call.id)
      if (!now || !pressRings(now, now.comers, pressedAt)) throw new NotNow()
      await ringInCommand(tools, now, 'PRESSED', pressedAt)
      return { callId: call.id }
    })
    return await caller.withClient((db) => readCall(db, call.id))
  } catch (error) {
    if (error instanceof NotNow) return null
    throw error
  }
}

/**
 * An old call never swallows the press of today: the person's open calls with no sign of life for half an hour are closed by the system, by
 * nobody ("not closed by anybody"), and the press is a new call. One that names nobody may be another person's, who still lies there: it stays
 * open and is rung again beside the new one (factory-domain `givesWay`). Each in its own command; one that cannot be closed stays. The answer: those
 * that were closed, which the new call names as led to it (./station.ts `RaiseInput.after`).
 */
export async function lapseOldCalls(caller: CommandCaller, who: Presser): Promise<readonly string[]> {
  const gone: string[] = []
  const open = await caller.withClient((db) => safetyCallsOf(db, who))
  for (const old of open.filter((call) => isOldCall(call, call.comers, who.pressedAt))) {
    try {
      const goes = givesWay(old, old.comers, who.pressedAt, who.workerId !== null)
      if (!goes && !pressRings(old, old.comers, who.pressedAt)) continue
      await command(systemView(caller), { name: goes ? 'production.lapseCall' : 'production.ringCallAgain', idempotencyKey: `${goes ? 'call-lapse' : `call-beside:${old.rungCount}`}:${old.id}`, input: { callId: old.id } }, async (tools) => {
        const call = await lockCall(tools.tx, old.id)
        if (!call || !isOldCall(call, call.comers, who.pressedAt)) throw new NotNow()
        if (!goes) {
          await ringInCommand(tools, call, 'TIME')
          return { callId: call.id }
        }
        await giveWayInCommand(tools, call, 'Not closed by anybody: the person called anew.')
        return { callId: call.id }
      })
      if (goes) gone.push(old.id)
    } catch {
      // It closed meanwhile, or could not be closed: the press goes on, and rings the open call again.
    }
  }
  return gone
}

/** The calls for a person hurt that are due to ring again at this moment, rung; how many (one tenant, its system's caller). */
export async function ringHurtCalls(caller: CommandCaller, settings: CommandSettings, onError: (error: unknown, callId: string) => void): Promise<{ readonly rung: number; readonly failed: number }> {
  const now = settings.clock.now()
  // Whatever keeps a call alive writes it, so a call nobody touched for longer rings no more.
  const since = new Date(now.getTime() - SHIFT_MS - 60_000)
  const ids = await caller.withClient((db: Reader) => db.helpCall.findMany({ where: { perPerson: true, status: { in: [...OPEN_CALL_STATUSES] }, updatedAt: { gte: since } }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], take: 500, select: { id: true } }))
  let rung = 0
  let failed = 0
  for (const { id } of ids) {
    const call = await caller.withClient((db) => readCall(db, id))
    if (!call || !ringDue(call, call.comers, now)) continue
    try {
      await runCommand(
        caller,
        { name: 'production.ringCallAgain', idempotencyKey: `call-ring:${id}:${call.rungCount + 1}`, input: { callId: id } },
        async (tools: CommandTools) => {
          const again = await lockCall(tools.tx, id)
          if (!again || !ringDue(again, again.comers, tools.now)) throw new NotNow()
          await ringInCommand(tools, again, 'TIME')
          return { callId: id }
        },
        settings,
      )
      rung++
    } catch (error) {
      if (error instanceof NotNow) continue
      failed++
      onError(error, id)
    }
  }
  return { rung, failed }
}
