'use client'

/**
 * What a person just did to the rows of a list of searches (harvest, block, pause, yes, no, skip, take back): the row says it at
 * once and keeps its place, and one line above the list says what went, how long it can be stopped, and what did not go with the
 * reason. For the pages Keyword harvest and Negative targeting; each brings its words and its calls.
 */
import { useCallback, useRef, useState } from 'react'
import { stopAll } from '../../_parts/press'
import { useStopClock, type Stopped } from '../../_parts/stopChange'
import { secondsLeft, stopSays, type Queued } from '../../_parts/stopTime'

/** What can be stopped, and the rows it stops: one request can hold many. */
export interface Stop extends Queued { rows: string[] }
export interface RowSaid { ok: boolean; words: string }
export interface Answer {
  rows: Record<string, RowSaid>
  /** What can still be stopped, and until when. `queueId` names the way. */
  queued: Stop[]
  /** Requests that wait for the code of an authenticator app before they go. */
  codes: string[]
  /** The answer was lost, and the server had the press already. */
  known?: true
}
export interface ActWords { busy: string; row: string; said: (n: number, name: string) => string }
/** What just happened to a row; it covers the row's own state until another list is opened. */
export interface ActOf<R, K extends string> { kind: K; row: R; words: string; busy?: boolean; stopAt?: number; /** Only this row hangs on it: its button may stop it. */ stop?: Stop; /** Puts it back when nothing went to the shop. */ back?: boolean }
export interface Back { label: string; run: () => Promise<Record<string, RowSaid>>; done: string }
export interface News { tone: 'success' | 'warning'; words: string; no: string[]; queued: Stop[]; back?: Back }

/** "3 searches: …", one reason once. Pure. */
export function refusalsOf<R extends { id: string }>(rows: readonly R[], said: Readonly<Record<string, RowSaid>>, nameOf: (r: R) => string, many: (n: number) => string): string[] {
  const by = new Map<string, string[]>()
  for (const r of rows) { const s = said[r.id]; if (s && !s.ok) by.set(s.words, [...(by.get(s.words) ?? []), nameOf(r)]) }
  return [...by].map(([why, names]) => `${names.length > 2 ? many(names.length) : names.map((n) => `“${n}”`).join(' and ')}: ${why}`)
}

export interface ActsPage<R, K extends string> {
  words: Record<K, ActWords>
  nameOf: (r: R) => string
  /** "3 searches". */
  many: (n: number) => string
  /** How one that no press holds is stopped. */
  stopOne: (queueId: string) => Promise<Stopped>
  /** Said after a stop that came too late: where it can be taken back. */
  late: string
  /** Read the rows again. */
  after: () => Promise<unknown>
  /** A request that waits for a code: the page asks for it. */
  onCodes?: (ids: string[], rows: R[], kind: K) => void
}

export function useActs<R extends { id: string }, K extends string>(page: ActsPage<R, K>) {
  type Act = ActOf<R, K>
  const [acts, setActs] = useState<Readonly<Record<string, Act>>>({}), [news, setNews] = useState<News | null>(null), [busy, setBusy] = useState(false), [stopping, setStopping] = useState(false)
  const now = useStopClock(news?.queued ?? []), at = useRef(page); at.current = page

  const put = useCallback((rows: readonly R[], of: (r: R) => Act | null) => setActs((a) => { const n = { ...a }; for (const r of rows) { const x = of(r); if (x) n[r.id] = x; else delete n[r.id] } return n }), [])
  const clear = useCallback(() => { setActs({}); setNews(null) }, [])
  const refusals = (rows: readonly R[], said: Readonly<Record<string, RowSaid>>) => refusalsOf(rows, said, at.current.nameOf, at.current.many)
  /** Copies words, one on a line, and says it; the browser may refuse it. */
  const copy = useCallback(async (words: readonly string[]) => {
    const ok = await (navigator.clipboard?.writeText(words.join('\n')) ?? Promise.reject(new Error('none'))).then(() => true, () => false)
    const said: News = { tone: ok ? 'success' : 'warning', words: ok ? `${words.length === 1 ? `“${words[0]}” is` : `${at.current.many(words.length)} are`} copied.` : 'Not copied.', no: ok ? [] : ['Your browser does not allow it here.'], queued: [] }
    // A line with a "Stop" that still works is never taken away.
    setNews((n) => (n?.queued.some((q) => q.stopAt > Date.now()) ? n : said))
  }, [])

  /** The answer of a request, in the rows and in the line above them. */
  const tell = useCallback(async (kind: K, rows: readonly R[], out: Answer, more: { word?: string; back?: Back } = {}) => {
    const { words, nameOf, after, onCodes } = at.current
    const good = rows.filter((r) => out.rows[r.id]?.ok), stopOf = new Map(out.queued.flatMap((q) => q.rows.map((id) => [id, q] as const)))
    put(rows, (r) => { if (!out.rows[r.id]?.ok) return null; const q = stopOf.get(r.id); return { kind, row: r, words: more.word ?? words[kind].row, ...(q ? { stopAt: q.stopAt, ...(q.rows.length === 1 ? { stop: q } : {}) } : {}), ...(more.back ? { back: true } : {}) } })
    const no = refusals(rows, out.rows)
    setNews({ tone: no.length ? 'warning' : 'success', words: good.length && out.known ? 'Nexus got it, and nothing was sent twice. The list shows what waits.' : good.length ? words[kind].said(good.length, `“${nameOf(good[0]!)}”`) : '', no, queued: out.queued, ...(good.length && more.back ? { back: more.back } : {}) })
    if (out.codes.length) onCodes?.(out.codes, [...rows], kind)
    await after()
  }, [put]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Sends it: the rows say "Sending…" at once. `look`: it cannot go without a look first, so the rows are free again. */
  const run = useCallback(async (kind: K, rows: readonly R[], send: () => Promise<Answer | 'look'>, more?: { word?: string; back?: Back }): Promise<Answer | 'look' | null> => {
    if (!rows.length) return null
    setNews(null); setBusy(true); put(rows, (r) => ({ kind, row: r, words: at.current.words[kind].busy, busy: true }))
    const out = await send()
    setBusy(false)
    if (out === 'look') { put(rows, () => null); return out }
    await tell(kind, rows, out, more)
    return out
  }, [put, tell])

  /** Stops what still waits: all of the line, or what hangs on one row. */
  const stop = useCallback(async (list: readonly Stop[]) => {
    if (stopping || !list.length) return
    setStopping(true)
    const stops = await stopAll(list, at.current.stopOne), said = list.map((q) => ({ q, out: stops.get(q.queueId)! })), good = said.filter((x) => x.out.ok), late = said.filter((x) => !x.out.ok), ids = new Set(good.flatMap((x) => x.q.rows))
    setStopping(false)
    setActs((a) => Object.fromEntries(Object.entries(a).filter(([id]) => !ids.has(id))))
    setNews((n) => { const rest = (n?.queued ?? []).filter((q) => !list.includes(q) || !!stops.get(q.queueId)?.again); return { tone: late.length ? 'warning' : 'success', words: good.length ? `${ids.size > 1 ? `${ids.size} stopped` : 'Stopped'}: nothing was sent.` : '', no: [...new Set(late.map((x) => (x.out.again ? x.out.words : `${x.out.words.replace(/\.$/, '')}. ${at.current.late}`)))], queued: rest } })
    await at.current.after()
  }, [stopping])

  const undoSaid = async (rows: readonly R[], back: Back) => {
    setBusy(true)
    const out = await back.run(), no = refusals(rows, out)
    setBusy(false); setActs((a) => Object.fromEntries(Object.entries(a).filter(([id]) => !out[id]?.ok))); setNews({ tone: no.length ? 'warning' : 'success', words: Object.values(out).some((x) => x.ok) ? back.done : '', no, queued: [] })
    await at.current.after()
  }

  const can = (news?.queued ?? []).filter((q) => q.stopAt > now), went = Object.keys(acts).length
  /** "You can stop them for 14 seconds." */
  const time = can.length ? stopSays(new Set(can.flatMap((q) => q.rows)).size, secondsLeft(Math.max(...can.map((q) => q.stopAt)), now), new Set((news?.queued ?? []).flatMap((q) => q.rows)).size) : null
  return { acts, news, time, now, can, busy, stopping, clear, copy, stop, tell, run, undoSaid, dropNews: () => setNews(null), went }
}
export type Acts<R extends { id: string }, K extends string> = ReturnType<typeof useActs<R, K>>
