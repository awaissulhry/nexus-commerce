/**
 * The way back of a change that a person just sent, line by line: while it waits it is stopped, and after that the old value
 * is sent again. How long a change waits is said in one place for all ads pages; an answer that names the time itself
 * (`stopUntil`) is believed first.
 */
import { WAIT_MINUTES } from '../../campaigns/_manager/changes'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call } from '../../rules-automation/dayparting/_data/api'
import type { Line } from './parts'
import { stopRefused, type StopSaid } from './press'
import type { Results } from './Review'

/** "20 seconds", "5 minutes": how long there is to stop these. Pure. */
export function waitSaid(lines: ReadonlyArray<Pick<Line, 'stopUntil'>> = [], now = Date.now()): string {
  const until = lines.flatMap((l) => (l.stopUntil ? [Date.parse(l.stopUntil)] : [])).filter(Number.isFinite), s = until.length ? Math.max(0, Math.round((Math.min(...until) - now) / 1000)) : WAIT_MINUTES * 60
  return s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`
}
/** Before the click: how a budget typed here goes (the server's short wait of a person's change), and how one that Nexus gives back goes. */
export const PERSON_SECONDS = 20
export const WAITS_SHORT = `It waits ${PERSON_SECONDS} seconds before it goes to Amazon`, WAITS = `It waits ${waitSaid()} before it goes to Amazon`

type Way = Pick<Line, 'queueId' | 'actionLogId' | 'pressId'>
/** These presses could not be stopped any more: pressed once more, their old values are sent. */
const late = new Set<string>()
export async function wayBack(ways: Readonly<Record<string, Way | undefined>>, what: string, event: Parameters<typeof emitAdsChange>[0], send: typeof call = call): Promise<Results> {
  const out: Results = {}
  // Several lines can be one write (three places of one campaign): it goes back once, and all its lines say the same.
  const done = new Map<string, Promise<Results[string]>>()
  const stops = new Map<string, ReturnType<typeof send<StopSaid>>>()
  const one = async (w: Way): Promise<Results[string]> => {
    if (w.pressId && !late.has(w.pressId)) {
      const id = w.pressId; if (!stops.has(id)) stops.set(id, send<StopSaid>('POST', 'mutations/stop', { pressId: id }))
      const r = await stops.get(id)!
      if (r.ok) return { ok: true, words: `Stopped: ${what} stays as it was`, verb: 'stopped' }
      if (r.body?.error === 'one_has_left' || r.body?.error === 'nothing_to_stop') late.add(id)
      return { ok: false, words: stopRefused(r.body, w.queueId, r.error) }
    }
    if (!w.pressId && w.queueId && (await send<{ ok?: boolean }>('DELETE', `mutations/${encodeURIComponent(w.queueId)}`)).ok) return { ok: true, words: `Stopped: ${what} stays as it was`, verb: 'stopped' }
    if (!w.actionLogId) return { ok: false, words: 'It has gone already. Take it back in the change log' }
    const r = await send<{ reversed?: number; skipped?: number; reason?: string }>('POST', `changes/${encodeURIComponent(w.actionLogId)}/undo`, {})
    return r.ok && r.body?.reversed && !r.body.skipped ? { ok: true, words: `Taken back: ${what} of before is on its way`, verb: 'taken back' } : { ok: false, words: r.body?.reversed ? `Only a part went back${r.body.reason ? `: ${r.body.reason}` : ''}` : r.body?.reason || r.error || 'It was not taken back' }
  }
  await Promise.all(Object.entries(ways).map(async ([key, w]) => { if (!w) return; const id = w.queueId ?? w.actionLogId ?? key; if (!done.has(id)) done.set(id, one(w)); out[key] = await done.get(id)! }))
  emitAdsChange(event)
  return out
}
