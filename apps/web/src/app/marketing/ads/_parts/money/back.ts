/**
 * One press of a person on a money page and its way back, line by line. The press, its answer and the stop are the ones of
 * all ads pages (`_parts/press.ts`, `_parts/stopTime.ts`); here every line of an answer gets what "Stop" and "Take back" need.
 */
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call } from '../../rules-automation/dayparting/_data/api'
import { askedBacks, type BackYes } from '../../_shared/askedBack'
import { plainWords } from '../../_shared/serverWords'
import { newPress, pressIn, queuedIn, sendPress, stopAll } from '../press'
import { secondsLeft, waitWords, type Queued } from '../stopTime'
import type { Line } from './parts'
import type { Results } from './Review'

/** Before the click. */
export const WAITS_SHORT = `It waits ${waitWords()} before it goes to Amazon`
/** After it: "Goes in 20 seconds", or what the server says itself; `gone` when nothing waits. */
export const wentWords = (l: Pick<Line, 'queue' | 'note'>, gone: string, now = Date.now()): string => l.note ?? (l.queue ? `Goes in ${waitWords(secondsLeft(l.queue.stopAt, now))}` : gone)

/** The lines of an answer. A press that was stopped while it was being sent sent nothing, and says who stopped it. Pure. */
export function linesIn<L extends Line>(body: unknown, now = Date.now()): L[] | null {
  const lines = (body as { lines?: readonly L[] } | null)?.lines, press = pressIn(body, now)
  if (!Array.isArray(lines)) return null
  return lines.map((l: L): L => {
    if (!l.ok || l.same) return l
    if (press?.stopped) return { ...l, ok: false, error: press.why }
    // Some writes wait without a place of their own in the queue: the press names them.
    const queue = queuedIn(press, { outboundQueueId: l.queueId, stopUntil: l.stopUntil }, now) ?? (press?.stopAt ? { queueId: `press:${press.pressId}`, pressId: press.pressId, stopAt: press.stopAt } : null)
    return { ...l, ...(queue ? { queue } : {}), ...(press?.note ? { note: press.note } : {}) }
  })
}
/** Sends one press. No lines: every line of it gets `all` (it was refused as a whole, or the server had this press already). */
export async function sendLines<L extends Line>(path: string, body: Record<string, unknown>): Promise<{ lines: L[] | null; all: { ok: boolean; words: string; queue?: Queued } }> {
  const no = 'Nexus did not answer. Look at the change log before you send it again.'
  try {
    const a = await sendPress(`/api/advertising/${path}`, body, newPress()), b = a.body as { error?: string; message?: string } | null
    if (a.known) return { lines: null, all: a.known }
    return { lines: a.status < 400 ? linesIn<L>(a.body) : null, all: { ok: false, words: b?.message?.trim() || b?.error?.trim() || (a.status === 403 ? 'You may not do this. Ask the owner of the business.' : no) } }
  } catch { return { lines: null, all: { ok: false, words: no } } }
}

type Way = Pick<Line, 'queue' | 'actionLogId'>
export type Ways = Readonly<Record<string, Way | undefined>>
/** What of these can still be stopped. */
export const queued = (ways: Ways): Queued[] => Object.values(ways).flatMap((w) => w?.queue ?? [])
export const waysOf = (lines: readonly Line[]): Record<string, Way> => Object.fromEntries(lines.filter((l) => l.ok && !l.same && (l.queue || l.actionLogId)).map((l) => [l.id, l]))

const undo = (id: string, yes: BackYes) => call<{ reversed?: number; skipped?: number; reason?: string }>('POST', `changes/${encodeURIComponent(id)}/undo`, yes)
/**
 * `stop`: only the stop is asked, and a refusal says why. Else the old value is sent again; what still waits is stopped
 * first, so nothing goes out only to come back. A write with many lines (three places of one campaign) goes back once.
 */
export async function wayBack(ways: Ways, event: Parameters<typeof emitAdsChange>[0], stop: boolean): Promise<Results> {
  const out: Results = {}, stops = await stopAll(queued(ways)), goes = new Map<string, string | null>()
  const said = (r: Awaited<ReturnType<typeof undo>> | undefined): Results[string] => {
    if (!r) return { ok: false, words: 'It has gone already. Take it back in the change log' }
    return r.ok && r.body?.reversed && !r.body.skipped ? { ok: true, words: 'Taken back, on its way', verb: 'taken back' } : { ok: false, words: r.body?.reversed ? `Only a part went back${r.body.reason ? `: ${plainWords(r.body.reason)}` : ''}` : plainWords(r.body?.reason || r.error) || 'It was not taken back' }
  }
  for (const [key, w] of Object.entries(ways)) {
    if (!w) continue
    const s = w.queue ? stops.get(w.queue.queueId) : undefined
    // Not too late, only no yes (not saved, no answer): the same button can be pressed again.
    if (s?.ok) { out[key] = { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' }; continue }
    if (s && (stop || s.again)) { out[key] = { ok: false, words: s.words, ...(s.again ? { verb: 'again' } : {}) }; continue }
    goes.set(key, w.actionLogId ?? null)
  }
  // One undo for a write of many lines, and one question for all that go past a limit of the person.
  const undone = await askedBacks([...new Set([...goes.values()].flatMap((id) => id ?? []))], undo)
  for (const [key, id] of goes) out[key] = said(id ? undone.get(id) : undefined)
  emitAdsChange(event)
  return out
}
