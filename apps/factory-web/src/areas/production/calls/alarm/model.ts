import { isPerPersonCode } from '@nexus/factory-domain/production/calls/place'
import { mustRing, RING } from '@nexus/factory-domain/production/calls/phone-ring'
import type { Call } from '../api'

/**
 * The alarm on the open pages of the office (pure): a person is hurt on the floor and nobody has answered for half a minute, or somebody said
 * that they come and nobody is there. It stands over the page until somebody comes; it is of this moment, so a call that is old by now stays
 * in the list only.
 */
export interface HurtAlarm {
  readonly call: Call
  /** Somebody said that they come, and nobody is there. */
  readonly nobodyThere: boolean
  /** It comes back when this changes: closed here once is not closed for the next time nobody is there. */
  readonly key: string
}

/** The one to show now, and when to look again by the clock (null: only when a call changes). */
export function hurtAlarmOf(calls: readonly Call[], closed: ReadonlySet<string>, now: Date): { readonly alarm: HurtAlarm | null; readonly lookAt: number | null } {
  let lookAt: number | null = null
  const later = (at: number) => {
    if (at > now.getTime() && (lookAt === null || at < lookAt)) lookAt = at
  }
  let alarm: HurtAlarm | null = null
  // The longest waiting first: whoever comes goes there first.
  for (const call of [...calls].sort((a, b) => a.sentAt.localeCompare(b.sentAt))) {
    if (!isPerPersonCode(call.type.code) || !call.open) continue
    const sent = Date.parse(call.sentAt)
    const comingAt = call.onTheWayAt === null ? null : new Date(call.onTheWayAt)
    const must = mustRing({ code: call.type.code, status: call.status, pressedAt: new Date(sent), comingAt }, now)
    const from = must.nobodyThere ? (comingAt?.getTime() ?? sent) : sent
    if (now.getTime() - from > RING.forMs) continue
    if (must.wakesAt) later(must.wakesAt.getTime())
    if (!must.now) continue
    if (!must.nobodyThere && now.getTime() - sent < RING.unansweredMs) {
      later(sent + RING.unansweredMs)
      continue
    }
    const key = `${call.id}:${must.nobodyThere ? (call.onTheWayAt ?? '') : 'first'}`
    if (alarm === null && !closed.has(key)) alarm = { call, nobodyThere: must.nobodyThere, key }
  }
  return { alarm, lookAt }
}

/** "1:05" since it was sent. */
export const elapsedOf = (sentAt: string, now: number): string => {
  const seconds = Math.max(0, Math.floor((now - Date.parse(sentAt)) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
