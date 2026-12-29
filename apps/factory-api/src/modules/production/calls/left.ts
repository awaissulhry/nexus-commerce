import { leftAtOf, type HurtCall } from '@nexus/factory-domain/production/calls/ring'
import { isOpenCall } from '@nexus/factory-domain/production/calls/rules'
import type { Reader } from './store'

type Row = HurtCall & { readonly id: string; /** Absent: it is one, whoever asks reads no other kind. */ readonly perPerson?: boolean }

/**
 * Calls for a person hurt with the moment somebody who came or was there took it back: a sign of life (factory-domain calls/ring signOf). Only the open words
 * stand on a call, so without this it is an old one in the second they go: who called would read nothing of their call any more, their next press would make a
 * second one, it would ring every ten minutes only, and a desk could close what still rings. Everybody who asks how long a call lives reads it with this. Of the
 * open ones, and those are few.
 */
export async function withLeft<Call extends Row>(db: Pick<Reader, 'helpCallComer'>, calls: readonly Call[]): Promise<Call[]> {
  const open = calls.filter((call) => call.perPerson !== false && isOpenCall(call.status))
  if (open.length === 0) return [...calls]
  const went = await db.helpCallComer.findMany({ where: { callId: { in: open.map((call) => call.id) }, ended: 'WITHDREW', endedAt: { not: null } }, select: { callId: true, comingAt: true, endedAt: true } })
  const words = (call: Row) => went.flatMap((one) => (one.callId === call.id && one.endedAt !== null ? [{ comingAt: one.comingAt, endedAt: one.endedAt }] : []))
  return calls.map((call) => {
    const left = words(call)
    return left.length === 0 ? call : { ...call, leftAt: leftAtOf(call, left) }
  })
}
