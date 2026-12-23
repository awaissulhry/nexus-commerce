import { isPerPersonCode } from '@nexus/factory-domain/production/calls/place'
import { RING } from '@nexus/factory-domain/production/calls/phone-ring'
import { RING_EVERY_MS } from '@nexus/factory-domain/production/calls/ring'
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

/** The page of a call closed under this key stays closed; it comes back when somebody comes, or when everybody is called anew. */
export const callKeyOf = (call: Pick<Call, 'id' | 'ring'>): string => `${call.id}:${call.ring?.comingAt ?? 'first'}:${call.ring?.count ?? 0}`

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
    // No sign of life for long, and no phone rings for it (a factory without the keys): it stays in the list only.
    if (call.old && !call.ring?.rings) continue
    const comingAt = call.ring?.comingAt ?? null
    if (comingAt !== null && call.ring?.here) continue
    const nobodyThere = comingAt !== null
    const due = nobodyThere ? Date.parse(comingAt) + RING_EVERY_MS : Date.parse(call.sentAt) + RING.unansweredMs
    if (now.getTime() < due) {
      later(due)
      continue
    }
    // Everybody was called anew: it stands there again, though it was closed here.
    const key = callKeyOf(call)
    if (alarm === null && !closed.has(key)) alarm = { call, nobodyThere, key }
  }
  return { alarm, lookAt }
}

/** Whose turn it is on the page. `another`: this call took the page at once from a different one, and its button stands where the other one's was. */
export interface Turn {
  readonly id: string
  readonly another: boolean
}

/** The turn after `before`, when the page shows this call now (null: it shows none). */
export function nextTurn(before: Turn | null, id: string | null): Turn | null {
  if (id === null) return null
  return before?.id === id ? before : { id, another: before !== null }
}

/** Of the calls this person goes to, those that are still open: a call that is over has nothing to say any more. */
export function stillOpen<T extends { readonly id: string }>(coming: readonly T[], calls: readonly Pick<Call, 'id' | 'open'>[]): readonly T[] {
  const left = coming.filter((one) => calls.some((call) => call.id === one.id && call.open))
  return left.length === coming.length ? coming : left
}

/** The call's own window stood there for less than this: nobody has read it. */
export const READ_MS = 10_000

/** After "I am coming" the page of the call opens. `from`: the page they were on; `since`: when they were on the page of the calls; null: not yet. */
export interface Going {
  readonly from: string
  readonly since: number | null
}

/** Where they are on their way to the call: not there yet, there, away again before anybody could read it (also back to where they came from), or away later. */
export function goingNow(going: Going, path: string, callsPath: string, at: number): 'NOT_YET' | 'THERE' | 'UNREAD' | 'READ' {
  if (path === callsPath) return 'THERE'
  if (going.since === null) return path === going.from ? 'NOT_YET' : 'UNREAD'
  return at - going.since < READ_MS ? 'UNREAD' : 'READ'
}

/** Somebody said that they come, and nobody is there yet: who said it and left the call's window at once must read it again. */
export const stillComing = (calls: readonly Call[], id: string): boolean => calls.some((call) => call.id === id && call.open && call.ring?.here !== true && call.ring?.comingAt != null)

/** "1:05" since it was sent. */
export const elapsedOf = (sentAt: string, now: number): string => {
  const seconds = Math.max(0, Math.floor((now - Date.parse(sentAt)) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
