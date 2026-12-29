import { rangOf, ringKindOf, type RangFacts, type RingKind } from '@nexus/factory-domain/production/calls/phone-ring'
import { serverClock } from '../../../../core/time'
import type { Reader } from '../store'
import { phonesPastShift } from './phones'
import { callerIdOf, ofHearers } from './whose'

/** What is counted of a ring. */
export const RING_ROW = { phoneAlarmId: true, lastSentAt: true, shownAt: true, outcome: true, updatedAt: true, awayAt: true } as const

/** What the alarm of a call did on the phones so far; null: it did not ring. */
export async function rangFor(db: Reader, siteId: string, callId: string, now: Date = serverClock.now()): Promise<RangFacts | null> {
  const call = await db.helpCall.findFirst({ where: { siteId, id: callId }, select: { workerId: true, deviceId: true } })
  if (call === null) return null
  const alarm = await db.callAlarm.findFirst({ where: { siteId, callId }, select: { rounds: true, startedAt: true, lastRoundAt: true, endedAt: true, call: { select: { type: { select: { code: true } } } }, rings: { where: ofHearers(await callerIdOf(db, call)), select: { ...RING_ROW, createdAt: true } } } })
  if (alarm === null || (alarm.rounds === 0 && alarm.rings.length === 0)) return null
  // The first ring is on its way: no push service has answered yet, so nothing is known, and nobody is told that no phone was reached.
  if (alarm.rings.length > 0 && alarm.rings.every((ring) => ring.outcome === 'FAILED' && ring.lastSentAt === null && ring.updatedAt.getTime() === ring.createdAt.getTime())) return null
  const kind = ringKindOf(alarm.call.type.code)
  return rangOf(alarm.rings, { kind, startedAt: alarm.startedAt, lastRoundAt: alarm.lastRoundAt, endedAt: alarm.endedAt }, await pastOf(db, siteId, kind, alarm.rings, now))
}

/** The phones of these lines whose person's shift is over (./phones.ts): only for a person hurt they rang at all. */
export const pastOf = async (db: Reader, siteId: string, kind: RingKind, lines: readonly { readonly phoneAlarmId: string | null }[], now: Date): Promise<ReadonlySet<string>> =>
  kind === 'HURT' ? phonesPastShift(db, siteId, lines.map((line) => line.phoneAlarmId), now) : new Set()
