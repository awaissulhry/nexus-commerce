import type { QueueItem } from '../queue/model'

/**
 * owr-s5-4 F6 (look row F6; P/floor.js floorMe `mine` + logRow, P/fplus.js tickOf; design plan.md:787 "'My record' shows one tick (on
 * this phone) or two ticks (at the office)") — Me's "My record": this person's last 12 actions on THIS phone, newest first, from the
 * phone's own queue (floor/queue: what was kept on the phone and what the office recorded since). Nothing new on the server; another
 * person's actions and a discarded one never show (the queue keeps who did it; Statuto dei Lavoratori art. 4). Pure, so the tests
 * hold it.
 *
 * A row: what it was (the prototype's words: Basket · Problem · Photo · Quality check · Undone · Do this first · Will be late · Team
 * asks …), the basket's code when the action names one, where it went when that is known (Working · Paused · Done · Told · Solved;
 * P: a line from nothing shows only where it went), the time, and ONE tick (saved on this phone: waiting, or refused and kept) or TWO
 * ticks (at the office). A refused one says the office's reason under it (P: the row's warning line).
 */

/** The prototype's "the last 12" (P/floor.js floorMe `.slice(0, 12)`). */
export const RECORD_MAX = 12

export const RECORD_WHATS = ['basket', 'problem', 'photo', 'quality', 'moved', 'undone', 'first', 'late', 'teamAsk', 'teamMissing', 'tell', 'other'] as const
export type RecordWhat = (typeof RECORD_WHATS)[number]

export type RecordTo = 'working' | 'paused' | 'done' | 'told' | 'solved'

export interface RecordRow {
  /** The action's own id on this phone (the queue's client id). */
  readonly id: string
  readonly what: RecordWhat
  /** Where it went, when the action says it; null: only what it was. */
  readonly to: RecordTo | null
  /** The basket's code when the action names one (a bundle code); null: none. */
  readonly code: string | null
  /** When it was done, by this phone's clock (ISO). */
  readonly at: string
  /** One tick: saved on this phone (waiting, or refused and kept); two ticks: the office has it. */
  readonly ticks: 'phone' | 'office'
  /** The office's reason of a refusal (its own words); null: none. */
  readonly refusal: string | null
}

/** What a queued kind was, and where it went (the floor-sync kinds the phone's screens queue; anything else: "other"). */
export function recordWhatOf(kind: string, payload: Readonly<Record<string, unknown>>): { readonly what: RecordWhat; readonly to: RecordTo | null } {
  switch (kind) {
    case 'production.scan.start':
    case 'production.scan.resume':
      return { what: 'basket', to: 'working' }
    case 'production.scan.pause':
      return { what: 'basket', to: 'paused' }
    case 'production.scan.report':
      return { what: 'basket', to: 'done' }
    case 'production.scan.undo':
    case 'production.baskets.moveUndo':
      return { what: 'undone', to: null }
    case 'production.baskets.move':
      return { what: 'moved', to: null }
    case 'production.baskets.flag':
      return { what: 'first', to: null }
    case 'production.baskets.late':
      return { what: 'late', to: null }
    case 'production.checklist.tick':
      return { what: 'quality', to: null }
    case 'production.floorNote.post':
      return { what: 'photo', to: null }
    case 'andon.call.send':
      return { what: 'problem', to: 'told' }
    case 'andon.call.answer':
      return { what: 'problem', to: payload.step === 'SOLVED' ? 'solved' : null }
    case 'production.team.ask':
      return { what: 'teamAsk', to: null }
    case 'production.team.missing':
      return { what: 'teamMissing', to: null }
    case 'floor.suggestion':
      return { what: 'tell', to: null }
    default:
      return { what: 'other', to: null }
  }
}

/** The basket's code an action names (today's scans, ticks and timing carry `code`); null: none. */
const codeOf = (payload: Readonly<Record<string, unknown>>): string | null => (typeof payload.code === 'string' && payload.code.trim() !== '' ? payload.code : null)

/** This person's last 12 actions on this phone, newest first; never another person's, never a discarded one. */
export function myRecordOf(items: readonly Pick<QueueItem, 'clientEventId' | 'kind' | 'payload' | 'occurredAt' | 'workerId' | 'state' | 'refusal'>[], workerId: string | null): RecordRow[] {
  if (!workerId) return []
  return items
    .filter((item) => item.workerId === workerId && item.state !== 'discarded')
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    .slice(0, RECORD_MAX)
    .map((item) => ({
      id: item.clientEventId,
      ...recordWhatOf(item.kind, item.payload),
      code: codeOf(item.payload),
      at: item.occurredAt,
      ticks: item.state === 'recorded' ? 'office' : 'phone',
      refusal: item.state === 'refused' ? (item.refusal?.message ?? null) : null,
    }))
}
