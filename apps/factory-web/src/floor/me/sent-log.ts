import { useSyncExternalStore } from 'react'
import { RECORD_MAX } from './record'

/**
 * owr-s5-20 step 14 (look F6; P/floor.js:88,106 floorMe `mine` + logRow: the last 12 actions, sent ones too — "✓✓ At the office") — the
 * actions this phone sent at once (online first: queue/online-first.ts), kept ON THIS DEVICE so Me's "My record" shows them after they
 * went, beside what waits in the queue. Never sent anywhere, never read by the office: no read record of a worker (the wall). Each entry
 * keeps only what the row says — its kind, the basket's code, an answer's step, when, and whose (Me shows the signed-in person's own) —
 * at most RECORD_MAX per person, the newest. A browser that refuses its storage keeps them for this page only.
 */

export interface SentEntry {
  /** The action's own id (the online try's client id). */
  readonly id: string
  readonly kind: string
  /** The basket's code the action named; null: none. */
  readonly code: string | null
  /** A call answer's step (SOLVED …); null: none. */
  readonly step: string | null
  readonly occurredAt: string
  readonly workerId: string
}

const KEY = 'fw-floor-sent-log'
let memory: readonly SentEntry[] | null = null
const listeners = new Set<() => void>()

function stored(): readonly SentEntry[] {
  if (memory) return memory
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    memory = Array.isArray(parsed) ? parsed.filter((entry): entry is SentEntry => !!entry && typeof entry === 'object' && typeof (entry as SentEntry).id === 'string' && typeof (entry as SentEntry).workerId === 'string' && typeof (entry as SentEntry).occurredAt === 'string') : []
  } catch {
    memory = []
  }
  return memory
}

/** Each person's newest RECORD_MAX, newest first (an entry kept once by its id). */
export function keptSentOf(entries: readonly SentEntry[]): SentEntry[] {
  const seen = new Set<string>()
  const count = new Map<string, number>()
  return [...entries]
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    .filter((entry) => {
      if (seen.has(entry.id)) return false
      seen.add(entry.id)
      const n = (count.get(entry.workerId) ?? 0) + 1
      count.set(entry.workerId, n)
      return n <= RECORD_MAX
    })
}

/** An action that went at once: kept on this device for My record (its words only: kind, basket code, step). */
export function addSent(entry: SentEntry): void {
  memory = keptSentOf([entry, ...stored()])
  try {
    window.localStorage.setItem(KEY, JSON.stringify(memory))
  } catch {
    // no storage: kept for this page only
  }
  for (const listener of listeners) listener()
}

/** The entry an online action keeps (the payload's basket code and an answer's step; nothing else of it). */
export function sentEntryOf(kind: string, payload: Readonly<Record<string, unknown>>, id: string, workerId: string, at: Date): SentEntry {
  return { id, kind, code: typeof payload.code === 'string' && payload.code.trim() !== '' ? payload.code : null, step: typeof payload.step === 'string' ? payload.step : null, occurredAt: at.toISOString(), workerId }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const NONE: readonly SentEntry[] = []

/** The sent log on this device (every person's; Me keeps the signed-in person's own). */
export const useSentLog = (): readonly SentEntry[] => useSyncExternalStore(subscribe, stored, () => NONE)
