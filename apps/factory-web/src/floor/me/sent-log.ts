import { CALL_SEND_KIND } from '@nexus/factory-domain/floor-sync/kinds'
import { useSyncExternalStore } from 'react'
import { RECORD_MAX, type RecordDept, type SentBasket } from './record'

/**
 * owr-s5-20 step 14 (look F6; P/floor.js:88,106 floorMe `mine` + logRow: the last 12 actions, sent ones too — "✓✓ At the office") — the
 * actions this phone sent at once (online first: queue/online-first.ts), kept ON THIS DEVICE so Me's "My record" shows them after they
 * went, beside what waits in the queue. Never sent anywhere, never read by the office: no read record of a worker (the wall). Each entry
 * keeps only what the row says — its kind, the basket's code, an answer's step (a call's type, a Done's / move's departments: owr-s5-24,
 * owr-s5-26), when, and whose (Me shows the signed-in person's own) —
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
  /** owr-s5-24 step 7: a help call's type code (its kind: "Damaged piece"), when the device knew it; absent: none (or an older entry). */
  readonly typeCode?: string
  /** owr-s5-26 step 2: a Done's / move's departments as the screen named them (from → to); absent: none (or an older entry). */
  readonly fromDept?: RecordDept
  readonly toDept?: RecordDept
  /** owr-s5-26 step 12: a Start's department, and a Change all move's baskets (code + where each was); absent: none. */
  readonly atDept?: RecordDept
  readonly baskets?: readonly SentBasket[]
  /** owr-s5-f2 (FLOOR finish audit row 4; P core.js:656): an ask's answerer as the worker picked it; absent: by its code. */
  readonly askTo?: 'DESIGNER' | 'TEAM_LEADER'
  /** owr-s5-f2 (P fplus.js:229 'Given to'): whom a basket was given to, as the Give window named the person; absent: none. */
  readonly givenTo?: string
  /** owr-s5-f2 (P fsteps.js:101 'Route changed'): the steps still to come before → after, as the route window showed them. */
  readonly routeFrom?: readonly RecordDept[]
  readonly routeTo?: readonly RecordDept[]
  readonly occurredAt: string
  readonly workerId: string
}

/**
 * owr-s5-24 step 7 (look F6 (2); P/floor.js:88 logRow, P/core.js:588 a problem's line "Problem B-0405 · Damaged piece") — what the
 * screen knew when it sent the action and its payload does not say (a help call names its basket and type by id only): the basket's
 * code and the call type's code. Kept on this device for My record only — never sent, never read by the office.
 */
export interface SentNote {
  readonly code?: string | null
  readonly typeCode?: string | null
  /**
   * owr-s5-26 step 2 (look F6 (3); P/core.js:577 done(), :584 move(): "Basket B-0405 · Cutting → Stitching") — a Done's or a step move's
   * departments, where it was and where it went, as the screen showed them (me/record.ts recordDeptOf: number + short name, or READY).
   */
  readonly fromDept?: RecordDept | null
  readonly toDept?: RecordDept | null
  /** owr-s5-26 step 12 (P/core.js:572 start(): the line is worded by the department): the department a Start was sent at, as shown. */
  readonly atDept?: RecordDept | null
  /** owr-s5-26 step 12 (P/fsteps.js:104 fMoveOne: one line per basket): a Change all move's baskets — each one's code and where it was. */
  readonly baskets?: readonly SentBasket[] | null
  /** owr-s5-f2: an ask's answerer the worker picked; the person a basket was given to; a route's steps before → after. */
  readonly askTo?: 'DESIGNER' | 'TEAM_LEADER' | null
  readonly givenTo?: string | null
  readonly routeFrom?: readonly RecordDept[] | null
  readonly routeTo?: readonly RecordDept[] | null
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

/** An action that went at once: kept on this device for My record (its words only: kind, basket code, step, a call's type code). */
export function addSent(entry: SentEntry): void {
  memory = keptSentOf([entry, ...stored()])
  try {
    window.localStorage.setItem(KEY, JSON.stringify(memory))
  } catch {
    // no storage: kept for this page only
  }
  for (const listener of listeners) listener()
}

/**
 * The entry an online action keeps (the payload's basket code and an answer's step; nothing else of it). owr-s5-24 step 7: `note` — the
 * basket's code when the payload names none, and a help call's type code (SentNote). owr-s5-26 step 2: a Done's / move's departments;
 * step 12: a Start's department, a Change all move's baskets.
 */
export function sentEntryOf(kind: string, payload: Readonly<Record<string, unknown>>, id: string, workerId: string, at: Date, note: SentNote = {}): SentEntry {
  // A call for help that goes by its code (a person hurt) names its kind there, never a basket.
  const own = typeof payload.code === 'string' && payload.code.trim() !== '' ? payload.code : null
  const call = kind === CALL_SEND_KIND
  const code = (call ? null : own) ?? (note.code?.trim() || null)
  const typeCode = note.typeCode?.trim() || (call ? own : null)
  return {
    id,
    kind,
    code,
    step: typeof payload.step === 'string' ? payload.step : null,
    ...(typeCode ? { typeCode } : {}),
    // owr-s5-26 step 2: the departments only when the screen gave them (an entry with none keeps its old shape)
    ...(note.fromDept ? { fromDept: note.fromDept } : {}),
    ...(note.toDept ? { toDept: note.toDept } : {}),
    // owr-s5-26 step 12: a Start's department, a Change all move's baskets — only when the screen gave them
    ...(note.atDept ? { atDept: note.atDept } : {}),
    ...(note.baskets && note.baskets.length > 0 ? { baskets: note.baskets } : {}),
    // owr-s5-f2: an ask's answerer, a give's person, a route's steps — only when the screen gave them
    ...(note.askTo ? { askTo: note.askTo } : {}),
    ...(note.givenTo && note.givenTo.trim() !== '' ? { givenTo: note.givenTo.trim() } : {}),
    ...(note.routeFrom && note.routeTo && note.routeTo.length > 0 ? { routeFrom: note.routeFrom, routeTo: note.routeTo } : {}),
    occurredAt: at.toISOString(),
    workerId,
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const NONE: readonly SentEntry[] = []

/** The sent log on this device (every person's; Me keeps the signed-in person's own). */
export const useSentLog = (): readonly SentEntry[] => useSyncExternalStore(subscribe, stored, () => NONE)
