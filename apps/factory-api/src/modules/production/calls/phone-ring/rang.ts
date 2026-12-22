import { rangOf, type RangFacts } from '@nexus/factory-domain/production/calls/phone-ring'
import type { Reader } from '../store'

/** What is counted of a ring. */
export const RING_ROW = { phoneAlarmId: true, lastSentAt: true, shownAt: true } as const

/** What the alarm of a call did on the phones so far; null: it did not ring. */
export async function rangFor(db: Reader, siteId: string, callId: string): Promise<RangFacts | null> {
  const alarm = await db.callAlarm.findFirst({ where: { siteId, callId }, select: { rounds: true, rings: { select: RING_ROW } } })
  return alarm === null || (alarm.rounds === 0 && alarm.rings.length === 0) ? null : rangOf(alarm.rings)
}
