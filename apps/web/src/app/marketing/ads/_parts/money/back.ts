/**
 * The way back of a change that a person just sent, line by line: while it waits it is stopped, and after that the old value
 * is sent again. How long a change waits is said in one place for all ads pages; an answer that names the time itself
 * (`stopUntil`) is believed first.
 */
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call } from '../../rules-automation/dayparting/_data/api'
import type { Line } from './parts'
import { stopRefused, type StopSaid } from './press'
import type { Results } from './Review'

/** How long a change of a person waits (the server's `stop-window.ts`). */
export const PERSON_SECONDS = 20
/** "20 seconds": how long there is to stop these; the server's own time counts first. Pure. */
export function waitSaid(lines: ReadonlyArray<Pick<Line, 'stopUntil'>> = [], now = Date.now()): string {
  const until = lines.flatMap((l) => (l.stopUntil ? [Date.parse(l.stopUntil)] : [])).filter(Number.isFinite), s = until.length ? Math.max(0, Math.round((Math.min(...until) - now) / 1000)) : PERSON_SECONDS
  // The two clocks may differ: longer than the wait is never true.
  return `${Math.min(s, PERSON_SECONDS)} seconds`
}
/** Before the click. */
export const WAITS_SHORT = `It waits ${PERSON_SECONDS} seconds before it goes to Amazon`

type Way = Pick<Line, 'queueId' | 'actionLogId' | 'pressId'>
/** These presses could not be stopped any more: pressed once more, their old values are sent. */
const late = new Set<string>()
export async function wayBack(ways: Readonly<Record<string, Way | undefined>>, event: Parameters<typeof emitAdsChange>[0], send: typeof call = call): Promise<Results> {
  const out: Results = {}
  // Several lines can be one write (three places of one campaign): it goes back once, and all its lines say the same.
  const done = new Map<string, Promise<Results[string]>>()
  const stops = new Map<string, ReturnType<typeof send<StopSaid>>>()
  const one = async (w: Way): Promise<Results[string]> => {
    if (w.pressId && !late.has(w.pressId)) {
      const id = w.pressId; if (!stops.has(id)) stops.set(id, send<StopSaid>('POST', 'mutations/stop', { pressId: id }))
      const r = await stops.get(id)!
      if (r.ok) return { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' }
      if (r.body?.error === 'one_has_left' || r.body?.error === 'nothing_to_stop') late.add(id)
      // Not too late, only no yes (not saved, not found yet): "Stop" can be pressed again.
      return { ok: false, words: stopRefused(r.body, w.queueId, r.error), ...(late.has(id) ? {} : { verb: 'again' }) }
    }
    if (!w.pressId && w.queueId && (await send<{ ok?: boolean }>('DELETE', `mutations/${encodeURIComponent(w.queueId)}`)).ok) return { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' }
    if (!w.actionLogId) return { ok: false, words: 'It has gone already. Take it back in the change log' }
    const r = await send<{ reversed?: number; skipped?: number; reason?: string }>('POST', `changes/${encodeURIComponent(w.actionLogId)}/undo`, {})
    return r.ok && r.body?.reversed && !r.body.skipped ? { ok: true, words: 'Taken back, on its way', verb: 'taken back' } : { ok: false, words: r.body?.reversed ? `Only a part went back${r.body.reason ? `: ${r.body.reason}` : ''}` : r.body?.reason || r.error || 'It was not taken back' }
  }
  await Promise.all(Object.entries(ways).map(async ([key, w]) => { if (!w) return; const id = w.queueId ?? w.actionLogId ?? key; if (!done.has(id)) done.set(id, one(w)); out[key] = await done.get(id)! }))
  emitAdsChange(event)
  return out
}
