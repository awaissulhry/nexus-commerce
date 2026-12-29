import { isOldCall, type Comer, type HurtCall } from '@nexus/factory-domain/production/calls/ring'
import type { Reader } from './store'

type Row = HurtCall & { readonly id: string; readonly perPerson: boolean; readonly comers: readonly Comer[] }

/**
 * A call for a person hurt with the moment somebody who came or was there took it back: a sign of life (factory-domain calls/ring signOf). Only their open words
 * stand on the call, so it would be an old one in the second they go: who called would read nothing of their call any more, their next press would make a
 * second one, and it would ring every ten minutes only. Asked for the calls that would be old now, and those are few.
 */
export async function withLeft<Call extends Row>(db: Reader, calls: readonly Call[], now: Date): Promise<Call[]> {
  const old = calls.filter((call) => call.perPerson && isOldCall(call, call.comers, now)).map((call) => call.id)
  if (old.length === 0) return [...calls]
  const went = await db.helpCallComer.groupBy({ by: ['callId'], where: { callId: { in: old }, ended: 'WITHDREW' }, _max: { endedAt: true } })
  const at = new Map(went.map((one) => [one.callId, one._max.endedAt]))
  return calls.map((call) => (at.has(call.id) ? { ...call, leftAt: at.get(call.id) ?? null } : call))
}
