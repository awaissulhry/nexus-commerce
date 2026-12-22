import { newId } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { hereSince } from '@nexus/factory-domain/production/calls/ring'
import { sentAtOf, stepRefusal, type CallKind, type CallMove, type CallStatus } from '@nexus/factory-domain/production/calls/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { contextOf, refuse } from './access'
import { ringInCommand } from './ring'
import { callForReceipt, callAfter, callRecord, lockCall, readCall, scopeOfCall, statusOf } from './store'

/**
 * Who comes to a person hurt (factory-domain calls/ring; HelpCallComer). Several people may; nobody is refused because somebody else said it
 * first. Each says "I am coming" and "I am here", and "I cannot come" takes it back at any time: when nobody else comes, everybody hears the
 * call again at that moment. Said twice it is said once; "I am here" is said anew when the person called again since. What somebody else said meanwhile refuses nobody, so no version is asked.
 */
export type ComerMove = Extract<CallMove, 'ON_THE_WAY' | 'HERE' | 'NOT_COMING'>
export const isComerMove = (move: CallMove): move is ComerMove => move === 'ON_THE_WAY' || move === 'HERE' || move === 'NOT_COMING'

const NAMES: Record<ComerMove, `production.${string}`> = { ON_THE_WAY: 'production.comeToCall', HERE: 'production.hereAtCall', NOT_COMING: 'production.cannotComeToCall' }

/** The person said it already: nothing written. */
class SaidAlready extends Error {}

const latest = (...times: readonly (Date | null)[]): Date => new Date(Math.max(...times.map((at) => at?.getTime() ?? 0)))

export async function comeToHurt(caller: CommandCaller, callId: string, move: ComerMove, body: { readonly version?: number | undefined; readonly occurredAt?: string | undefined }, idempotencyKey?: string, saidAt: Date | null = null) {
  const context = contextOf(caller)
  const personId = context.actorId
  const occurredAt = context.audience === 'floor' && body.occurredAt ? parseInstant(body.occurredAt) : null
  const asItIs = async () => caller.withClient(async (db) => ({ call: await callRecord(db, (await readCall(db, callId))!, context, new Date()), replayed: true }))
  try {
    const { result, replayed } = await command(caller, { name: NAMES[move], idempotencyKey, input: { callId, move, ...body }, ...(occurredAt ? { deviceTime: occurredAt } : {}) }, async (tools: CommandTools) => {
      const { tx, now } = tools
      const call = (await lockCall(tx, callId))!
      const closed = stepRefusal({ status: call.status as CallStatus, sentAt: call.sentAt, seenAt: call.seenAt, onTheWayAt: call.onTheWayAt }, 'CANCELLED')
      if (closed) refuse(closed)
      const mine = call.comers.find((comer) => comer.personId === personId) ?? null
      if (move === 'ON_THE_WAY' ? mine : move === 'HERE' ? mine && hereSince(call, mine) : !mine) throw new SaidAlready()
      const at = latest(sentAtOf(saidAt ?? occurredAt, now), call.sentAt, call.seenAt, mine?.comingAt ?? null, mine?.hereAt ?? null)
      const where = { callId, personId, endedAt: null }
      if (move === 'NOT_COMING') await tx.helpCallComer.updateMany({ where, data: { endedAt: at, ended: 'WITHDREW', updatedAt: now } })
      else if (mine) await tx.helpCallComer.updateMany({ where, data: { hereAt: at, updatedAt: now } })
      else await tx.helpCallComer.create({ data: { id: newId(), siteId: call.siteId, callId, personId, comingAt: at, hereAt: move === 'HERE' ? at : null, createdAt: now, updatedAt: now }, select: { id: true } })
      // Who comes has seen it.
      const seen = call.seenAt === null && move !== 'NOT_COMING' ? { status: 'SEEN' as const, seenAt: at, seenById: personId } : {}
      await tx.helpCall.update({ where: { id: callId }, data: { ...seen, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      const after = (await readCall(tx, callId))!
      const scope = scopeOfCall(call)
      tools.audit({ recordType: 'HelpCall', recordId: callId, ...scope, before: { comers: call.comers.length }, after: { move, personId, at: toUtcIso(at), comers: after.comers.length } })
      tools.emit({
        type: 'help_call.answered',
        subject: callId,
        ...scope,
        payload: { callId, typeId: call.typeId, kind: call.type.kind as CallKind, stationId: call.stationId, lineId: call.lineId, step: move, status: statusOf(after), actor: 'RESPONDER', by: context.audience === 'floor' ? 'FLOOR' : 'OFFICE' },
      })
      // The last one who came cannot come: everybody hears it again now, not in two minutes.
      if (move === 'NOT_COMING' && after.comers.length === 0) await ringInCommand(tools, after, 'WITHDREW')
      return { call: await callForReceipt(tx, (await readCall(tx, callId))!, context, now) }
    })
    return { ...(await callAfter(caller, context, result)), replayed }
  } catch (error) {
    if (error instanceof SaidAlready) return asItIs()
    throw error
  }
}
