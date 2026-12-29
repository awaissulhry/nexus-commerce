import { isPerPersonCode } from '@nexus/factory-domain/production/calls/place'
import { RING } from '@nexus/factory-domain/production/calls/phone-ring'
import { RING_EVERY_MS, SHIFT_MS } from '@nexus/factory-domain/production/calls/ring'
import type { Call } from '../api'

/**
 * The alarm on the open pages of the office (pure): a person is hurt on the floor and nobody has answered for half a minute (at once, when no phone of
 * the floor has the call: then there is nobody to wait for), or somebody said
 * that they come and nobody is there. It stands over the page until somebody comes, or until this person puts it aside: then it is one red line at the
 * top of every page, and covers the page again when it rings anew or says something else.
 */
export interface HurtAlarm {
  readonly call: Call
  /** Somebody said that they come, and nobody is there. */
  readonly nobodyThere: boolean
  /** It comes back when this changes: closed here once is not closed for the next time nobody is there. */
  readonly key: string
}

/** Where the person is; null: nobody knows it yet. */
export const placeOf = (call: Pick<Call, 'saidPlace' | 'station'>): string | null => (call.saidPlace ? call.saidPlace.name : `${call.station?.name} · ${call.station?.code}`)

/** The words of the page as a short number: enough to see that they changed, and nobody's name is kept with it. */
const markOf = (call: Pick<Call, 'saidPlace' | 'station' | 'calledBy'>): string => {
  let mark = 5381
  for (const letter of `${placeOf(call)}|${call.calledBy ?? ''}`) mark = (mark * 33 + letter.codePointAt(0)!) >>> 0
  return mark.toString(36)
}

/** The page of a call closed under this key stays closed; it comes back when somebody comes, when everybody is called anew, or when it says another place or name. */
export const callKeyOf = (call: Pick<Call, 'id' | 'ring' | 'saidPlace' | 'station' | 'calledBy'>): string => `${call.id}:${call.ring?.comingAt ?? 'first'}:${call.ring?.count ?? 0}:${markOf(call)}`
/** The call that a key is of. */
export const callOfKey = (key: string): string => key.slice(0, key.indexOf(':'))

/** When a call covers this page at the latest, by this machine's own clock; one entry for "nobody has answered" and one for each time somebody said that they come. */
export type LoudAt = ReadonlyMap<string, number>
const loudKey = (call: Pick<Call, 'id' | 'ring'>): string => `${call.id}|${call.ring?.comingAt ?? ''}`

/**
 * What was read, for the page's own clock: the wait begins at the latest when the call is first read here, for this machine's clock may be minutes behind the
 * server's. No phone of the floor has it: at once, and that stays, also when a phone takes a later ring: it may lie in a drawer, and a siren that stops by itself
 * tells everybody that it is over.
 */
export function loudAtOf(before: LoudAt, calls: readonly Call[], now: number): LoudAt {
  const open = calls.filter((call) => isPerPersonCode(call.type.code) && call.open)
  const next = new Map([...before].filter(([key]) => open.some((call) => key.startsWith(`${call.id}|`))))
  for (const call of open) {
    const key = loudKey(call)
    const waits = call.ring?.comingAt ? RING_EVERY_MS : RING.unansweredMs
    next.set(key, call.ring?.noPhone ? 0 : Math.min(next.get(key) ?? Infinity, now + waits))
  }
  return next
}

/**
 * The one to show now over the whole page, those this person put aside (`lines`: at the top of every page while they are open), and when to look again
 * by the clock (null: only when a call changes). `closed`: the keys they put aside. `loudAt`: at the latest then (`loudAtOf`).
 */
export function hurtAlarmOf(calls: readonly Call[], closed: ReadonlySet<string>, now: Date, loudAt: LoudAt = new Map()): { readonly alarm: HurtAlarm | null; readonly lines: readonly HurtAlarm[]; readonly lookAt: number | null } {
  const lines: HurtAlarm[] = []
  const known = new Set([...closed].map(callOfKey))
  let lookAt: number | null = null
  const later = (at: number) => {
    if (at > now.getTime() && (lookAt === null || at < lookAt)) lookAt = at
  }
  let alarm: HurtAlarm | null = null
  // The longest waiting first: whoever comes goes there first.
  for (const call of [...calls].sort((a, b) => a.sentAt.localeCompare(b.sentAt))) {
    if (!isPerPersonCode(call.type.code) || !call.open) continue
    // No sign of life for long, and no phone rings for it: it covers no page any more. Who put it aside keeps its line, for the others it is in the list.
    const silent = (call.old ?? false) && !call.ring?.rings
    if (silent && !known.has(call.id)) continue
    const comingAt = call.ring?.comingAt ?? null
    if (comingAt !== null && call.ring?.here) continue
    const nobodyThere = comingAt !== null
    const due = Math.min(nobodyThere ? Date.parse(comingAt) + RING_EVERY_MS : Date.parse(call.sentAt) + RING.unansweredMs, loudAt.get(loudKey(call)) ?? Infinity)
    if (now.getTime() < due) {
      later(due)
      continue
    }
    // Everybody was called anew: it stands there again, though it was closed here.
    const key = callKeyOf(call)
    if (silent || closed.has(key)) lines.push({ call, nobodyThere, key })
    else if (alarm === null) alarm = { call, nobodyThere, key }
  }
  // Only the first few are drawn: a call of now stands before one that is old, and one that still rings before one that rings nowhere, whichever waits longer.
  const rank = ({ call }: HurtAlarm): number => (!call.old ? 0 : isForgotten(call, now.getTime()) ? 2 : 1)
  return { alarm, lines: lines.sort((a, b) => rank(a) - rank(b)), lookAt }
}

/**
 * No sign of life for longer than a shift: it rings nowhere any more (calls/ring isForgotten), and nobody closed it. Until then the person may have fainted and
 * everybody is still called, so its end is said in its own window, where all that is known of it is read.
 */
export const isForgotten = (call: Pick<Call, 'old' | 'aliveAt' | 'sentAt'>, now: number): boolean => (call.old ?? false) && now - Date.parse(call.aliveAt ?? call.sentAt) > SHIFT_MS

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

/** How long nobody has answered, for a line that is read again and again: whole minutes, and hours when there are any. */
export function waitedOf(sentAt: string, now: number): { readonly key: 'line.minutes' | 'line.hours'; readonly params: { readonly h: number; readonly m: number } } {
  const minutes = Math.max(1, Math.round((now - Date.parse(sentAt)) / 60_000))
  return { key: minutes < 60 ? 'line.minutes' : 'line.hours', params: { h: Math.floor(minutes / 60), m: minutes % 60 } }
}

/** "1:05" since it was sent. */
export const elapsedOf = (sentAt: string, now: number): string => {
  const seconds = Math.max(0, Math.floor((now - Date.parse(sentAt)) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
