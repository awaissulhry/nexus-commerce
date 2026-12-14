/**
 * LiveNote's rules (ISR v2, 2026-12-14; boards I01–I07, S01–S19, R01–R19, states S14 / R02 / I48): which state the
 * "Updated 10:42 · live" note is in, and its words. Framework-free; the component draws it.
 *
 * Which state wins, first match:
 *   1. no time yet          → `reading` (a read runs) or `unread`
 *   2. `offline`            → "Updated 10:42 · offline"         (amber dot, board I48)
 *   3. `failed`             → "Updated 09:12 · refresh failed"  (amber dot, board R02)
 *   4. older than 2 min     → "Updated 10:12 · 30 min old"      (amber dot, board S14)
 *   5. `live`               → "Updated 10:42 · live"            (green dot)
 *   6. otherwise (polling)  → "Updated 10:41 · checking every 30 s" (amber dot, board S14 "Live updates lost")
 * Times are Europe/Rome HH:MM; a time on another Rome day than `now` gets its date: "13 Dec 10:12".
 */
import type { LiveNoteLabels } from './LiveNoteLabels'

export const LIVE_NOTE_STALE_MS = 2 * 60_000
export const LIVE_NOTE_POLL_SECONDS = 30
export const LIVE_NOTE_ZONE = 'Europe/Rome'

export type LiveNoteKind = 'reading' | 'unread' | 'offline' | 'failed' | 'stale' | 'live' | 'polling'
export type LiveNoteTone = 'good' | 'warn' | 'none'

export interface LiveNoteInput {
  /** When the shown numbers were read: ms, a Date or an ISO string. Null before the first answer. */
  updatedAt: number | Date | string | null | undefined
  /** Server events arrive (the stream is connected). */
  live: boolean
  /** The last refresh failed (the numbers stay). */
  failed?: boolean
  /** The device has no network. */
  offline?: boolean
  /** A read runs now. */
  reading?: boolean
  /** The clock; null before the page mounted (nothing is stale then, so the server and first render agree). */
  now: number | null
  staleMs?: number
}

export interface LiveNoteState {
  kind: LiveNoteKind
  tone: LiveNoteTone
  /** The ms time, or null. */
  at: number | null
  /** How old the numbers are, whole minutes (0 when not known). */
  ageMinutes: number
}

/** A time as ms, or null when missing or not a time. */
export function liveNoteTime(value: LiveNoteInput['updatedAt']): number | null {
  if (value == null) return null
  const ms = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : value
  return Number.isFinite(ms) ? ms : null
}

export function liveNoteState({ updatedAt, live, failed, offline, reading, now, staleMs = LIVE_NOTE_STALE_MS }: LiveNoteInput): LiveNoteState {
  const at = liveNoteTime(updatedAt)
  if (at === null) return { kind: reading ? 'reading' : 'unread', tone: 'none', at: null, ageMinutes: 0 }
  const age = now === null ? 0 : Math.max(0, now - at)
  const ageMinutes = Math.floor(age / 60_000)
  if (offline) return { kind: 'offline', tone: 'warn', at, ageMinutes }
  if (failed) return { kind: 'failed', tone: 'warn', at, ageMinutes }
  if (age > staleMs) return { kind: 'stale', tone: 'warn', at, ageMinutes }
  if (live) return { kind: 'live', tone: 'good', at, ageMinutes }
  return { kind: 'polling', tone: 'warn', at, ageMinutes }
}

const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: LIVE_NOTE_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: LIVE_NOTE_ZONE, day: 'numeric', month: 'short' })
const dayKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: LIVE_NOTE_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** "10:42" in Europe/Rome; "13 Dec 10:42" when `at` is on another Rome day than `now`. */
export function romeClock(at: number, now: number | null): string {
  const time = clockFmt.format(at)
  if (now === null || dayKeyFmt.format(at) === dayKeyFmt.format(now)) return time
  return `${dayFmt.format(at)} ${time}`
}

export interface LiveNoteWords {
  /** The visible words: "Updated 10:42 · live". */
  text: string
  /** The hover words. */
  title: string
}

export function liveNoteWords(state: LiveNoteState, labels: LiveNoteLabels, now: number | null, pollSeconds = LIVE_NOTE_POLL_SECONDS): LiveNoteWords {
  if (state.at === null) {
    const text = state.kind === 'reading' ? labels.reading : labels.notRead
    return { text, title: text }
  }
  const time = romeClock(state.at, now)
  const lead = labels.updated(time)
  switch (state.kind) {
    case 'offline':
      return { text: `${lead} · ${labels.offline}`, title: labels.offlineTitle }
    case 'failed':
      return { text: `${lead} · ${labels.failed}`, title: labels.failedTitle(time) }
    case 'stale':
      return { text: `${lead} · ${labels.stale(state.ageMinutes)}`, title: labels.staleTitle(time) }
    case 'live':
      return { text: `${lead} · ${labels.live}`, title: labels.liveTitle(pollSeconds) }
    default:
      return { text: `${lead} · ${labels.polling(pollSeconds)}`, title: labels.pollingTitle(pollSeconds) }
  }
}
