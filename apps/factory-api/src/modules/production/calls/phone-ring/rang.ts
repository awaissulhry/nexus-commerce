import { rangOf, ringKindOf, type RangFacts } from '@nexus/factory-domain/production/calls/phone-ring'
import type { Reader } from '../store'

/** What is counted of a ring. */
export const RING_ROW = { phoneAlarmId: true, lastSentAt: true, shownAt: true, outcome: true, updatedAt: true } as const

/** What the alarm of a call did on the phones so far; null: it did not ring. */
export async function rangFor(db: Reader, siteId: string, callId: string): Promise<RangFacts | null> {
  const alarm = await db.callAlarm.findFirst({ where: { siteId, callId }, select: { rounds: true, startedAt: true, lastRoundAt: true, endedAt: true, call: { select: { type: { select: { code: true } } } }, rings: { select: { ...RING_ROW, createdAt: true } } } })
  if (alarm === null || (alarm.rounds === 0 && alarm.rings.length === 0)) return null
  // The first ring is on its way: no push service has answered yet, so nothing is known, and nobody is told that no phone was reached.
  if (alarm.rings.length > 0 && alarm.rings.every((ring) => ring.outcome === 'FAILED' && ring.lastSentAt === null && ring.updatedAt.getTime() === ring.createdAt.getTime())) return null
  return rangOf(alarm.rings, { kind: ringKindOf(alarm.call.type.code), startedAt: alarm.startedAt, lastRoundAt: alarm.lastRoundAt, endedAt: alarm.endedAt })
}
