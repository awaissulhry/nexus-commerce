'use client'

/**
 * What the page Negative targeting reads. First the rows a person can do something about: chips, tiles and list count the same
 * rows. The stopped ones (for "saved about") and the number of all rows come when the page stands; all rows and the words when
 * their list is opened. The server reads one market, or every market: with several picked, the rest is left out here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAdsSync } from '../_shared/adsBus'
import type { ScopeFilter } from '../_shared/scopeFilter/useScopeFilter'
import type { WordItem } from './waste/useWasteTasks'
import { readRows, readStopped, readWords } from './waste/wasteApi'
import { bySpend, rowOf, type Row } from './waste/rows'
import { newestFirst, stoppedOf, type StoppedItem } from './waste/stopped'
import type { RowsAnswer, StoppedAnswer } from './waste/wasteTypes'
import type { WordsAnswer } from './words/wordsTypes'

/** Words that waste stand first, then the ones that something holds; the rest by its money. */
const NEED: Readonly<Record<WordItem['v']['state'], number>> = { WASTING: 0, PARTLY_BLOCKED: 0, HELD: 1, PROTECTED: 1, BLOCKED: 1, NOT_WASTING: 2 }
const byNeed = (a: WordItem, b: WordItem): number => NEED[a.v.state] - NEED[b.v.state] || (b.v.d.spendCents ?? 0) - (a.v.d.spendCents ?? 0) || b.v.d.clicks - a.v.d.clicks || a.v.word.localeCompare(b.v.word)

type Whole<A> = A & { cut: boolean }
interface One<A> { a: A | null; error: string | null; reading: boolean; at: number | null; load: () => Promise<void> }
/** One list, read when `on`; a read that a newer one passed is dropped. What was read for another choice never stands here. */
function useOne<A>(on: boolean, key: string, read: () => Promise<A>): One<A> {
  const [got, setGot] = useState<{ key: string; a: A; at: number } | null>(null), [error, setError] = useState<{ key: string; words: string } | null>(null), [reading, setReading] = useState(false), ticket = useRef(0), how = useRef(read); how.current = read
  const load = useCallback(async () => {
    if (!on) return
    const mine = ++ticket.current
    setReading(true)
    try { const a = await how.current(); if (mine === ticket.current) { setGot({ key, a, at: Date.now() }); setError(null) } } catch (e) { if (mine === ticket.current) setError({ key, words: (e as Error).message }) } finally { if (mine === ticket.current) setReading(false) }
  }, [on, key])
  useEffect(() => { void load() }, [load])
  const now = got?.key === key ? got : null
  return { a: now?.a ?? null, error: error?.key === key ? error.words : null, reading, at: now?.at ?? null, load }
}

export interface Negatives {
  work: One<Whole<RowsAnswer>>; all: One<Whole<RowsAnswer>>; stopped: One<Whole<StoppedAnswer>>; words: One<Whole<WordsAnswer>>
  /** The rows a person can do something about, and every other one that was read. Null while they are read the first time. */
  rows: Row[] | null; halted: StoppedItem[] | null; list: WordItem[] | null
  /** How many rows there are in all; null while nobody knows. */
  total: number | null
  /** Reads again what is on the page. */
  load: () => Promise<void>
}
export function useNegatives({ on, market, several, filter, need, blockOf, paused }: {
  on: boolean; /** "IT", or "all". */ market: string; /** Some markets of all. */ several: string[] | null; filter: ScopeFilter
  need: { all: boolean; words: boolean; stopped: boolean }; blockOf: (market: string) => string | null; paused: boolean
}): Negatives {
  const lists = filter.api, go = on && !filter.pending, base = JSON.stringify([market, lists]), q = { market, lists }
  const work = useOne(go, base, () => readRows({ ...q, show: 'work' })), stands = !!work.a || !!work.error
  // A list that was opened once stays read as long as the choice is the same.
  const [seen, setSeen] = useState({ key: '', all: false, words: false }), was = seen.key === base ? seen : { key: base, all: false, words: false }
  useEffect(() => { if ((need.all && !was.all) || (need.words && !was.words) || seen.key !== base) setSeen({ key: base, all: was.all || need.all, words: was.words || need.words }) }) // eslint-disable-line react-hooks/exhaustive-deps
  const wantAll = need.all || was.all, all = useOne(go && wantAll, base, () => readRows({ ...q, show: 'all' })), stopped = useOne(go && (need.stopped || stands), base, () => readStopped(q)), words = useOne(go && (need.words || was.words), base, () => readWords(q))
  const count = useOne(go && !!work.a && !wantAll && !several, base, () => readRows({ ...q, show: 'all' }, 1).then((a) => a.total))
  const load = useCallback(async () => { await Promise.all([work.load(), all.load(), stopped.load(), words.load()]) }, [work.load, all.load, stopped.load, words.load])
  useAdsSync(['ads.rule.changed', 'ads.bid.changed'], () => { void load() }, paused || !go)
  // The numbers of the day: every half hour, while the page is looked at and nothing is open.
  useEffect(() => { if (!go) return; const t = window.setInterval(() => { if (!paused && document.visibilityState === 'visible') void load() }, 30 * 60_000); return () => window.clearInterval(t) }, [go, paused, load])

  const mine = useCallback((m: string) => !several || several.includes(m), [several])
  // The rows to work on win over the same rows in "All": they are read together, and only they hold the questions.
  const rows = useMemo(() => (work.a ? [...new Map([...(all.a?.rows ?? []), ...work.a.rows].map((w) => [w.id, w])).values()].filter((w) => mine(w.market)).map((w) => rowOf(w, blockOf(w.market))).sort(bySpend) : null), [work.a, all.a, mine, blockOf])
  const halted = useMemo(() => stopped.a?.rows.filter((s) => mine(s.market)).map((s) => stoppedOf(s, blockOf(s.market))).sort(newestFirst) ?? null, [stopped.a, mine, blockOf])
  const list = useMemo(() => words.a?.rows.filter((v) => mine(v.market)).map((v): WordItem => ({ id: v.id, v, block: blockOf(v.market) })).sort(byNeed) ?? null, [words.a, mine, blockOf])
  return { work, all, stopped, words, rows, halted, list, total: all.a ? null : count.a, load }
}
