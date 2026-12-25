/**
 * One press of a person, as the server counts it: it has an id of its own, all its lines wait together, and one "Stop" takes
 * them all back or none. A page names the press itself, so it can still say which one it was when an answer is lost.
 */
import type { Line } from './parts'

/** What every write of a person asks: the short wait, and the id of this press. */
export const newPress = () => ({ stopWindow: 'person' as const, pressId: crypto.randomUUID() })

export interface PressSaid {
  pressId?: string; stopUntil?: string | null; stopped?: boolean
  error?: string | null; message?: string
  /** The server had this id already: what became of that press. Nothing was done a second time. */
  press?: { open: boolean; stopped: boolean; lines: number; stopUntil: string | null } | null
}
/** The lines of an answer, each with the press it belongs to. A press that was stopped while it was being sent sent nothing. Pure. */
export function linesOfPress<L extends Line>(said: (PressSaid & { lines?: readonly L[] }) | null): L[] | null {
  if (!said?.lines) return null
  if (said.stopped) return said.lines.map((l) => ({ ...l, ok: false, error: 'Stopped before it went: nothing changed' }))
  return said.lines.map((l) => (l.ok && said.pressId ? { ...l, pressId: said.pressId, ...(said.stopUntil ? { stopUntil: said.stopUntil } : {}) } : l))
}
/** The answer to a press the server knows already, in words; null: it is another answer. Pure. */
export function knownPress(said: PressSaid | null): { ok: boolean; words: string } | null {
  if (said?.error !== 'press_id_used') return null
  const p = said.press
  return !p ? { ok: false, words: said.message ?? 'Nexus has this press already: nothing was sent twice' }
    : p.stopped ? { ok: false, words: 'It was stopped: nothing changed' } : { ok: true, words: p.open ? 'It is being sent now' : 'It was sent the first time: nothing was sent twice' }
}

export interface StopSaid { ok?: boolean; error?: string | null; message?: string; tooLate?: ReadonlyArray<{ outboundQueueId: string; reason: string }> }
/** Why a stop did not work, for one line: its own reason first, then the one of the press. Pure. */
export const stopRefused = (said: StopSaid | null, queueId: string | null | undefined, fallback: string): string =>
  said?.tooLate?.find((t) => t.outboundQueueId === queueId)?.reason ?? said?.message ?? fallback
