'use client'

/**
 * The searches of the choice, read whole, so the chips, the tiles and the list count the same rows. The lists that can be long
 * and that nobody works in every day (skipped, too few sales) are read when they are opened; until then the server's count stands.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAdsSync } from '../../_shared/adsBus'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'
import { readCandidates } from '../_shared/harvestApi'
import type { CandidateQuery, CandidatesAnswer } from '../_shared/types'
import { MORE_STATES, rowOf, type Row, type Show } from './searchModel'

// The server cuts a page from the whole list: two big ones instead of ten small ones is one count of the list instead of four.
const PAGE = 2500, PAGES = 2
/** The pages after the first, at most `PAGES` in all. */
export const morePages = (total: number, size = PAGE, max = PAGES): number[] => Array.from({ length: Math.max(0, Math.min(max, Math.ceil(Math.max(0, total) / size)) - 1) }, (_, i) => i + 2)
export async function readWhole(q: CandidateQuery): Promise<CandidatesAnswer & { cut: boolean }> {
  const first = await readCandidates({ ...q, page: 1, pageSize: PAGE, sort: '-orders' }), rest = await Promise.all(morePages(first.total).map((page) => readCandidates({ ...q, page, pageSize: PAGE, sort: '-orders' })))
  // A row that moved to another page while we read stands here once.
  const rows = new Map([first, ...rest].flatMap((a) => a.rows).map((r) => [r.id, r])), pictures = Object.assign({}, ...[first, ...rest].map((a) => a.pictures ?? {})) as Record<string, string>
  return { ...first, rows: [...rows.values()], pictures, cut: first.total > rows.size }
}
type Whole = Awaited<ReturnType<typeof readWhole>>

export interface Searches {
  rows: Row[] | null; /** The list that is open is still being read. */ wait: boolean; answer: Whole | null; error: string | null; reading: boolean; /** When it was read the last time. */ at: number | null
  /** The lists that are read whole. */ more: ReadonlySet<Show>; load: () => Promise<void>
}
export function useSearches({ on, market, filter, show, blockOf, paused }: { on: boolean; market: string; filter: ScopeFilter; show: Show; blockOf: (market: string) => string | null; paused: boolean }): Searches {
  const key = JSON.stringify([market, filter.api]), [read, setRead] = useState<{ key: string; a: Whole } | null>(null), [extra, setExtra] = useState<{ key: string; of: Partial<Record<Show, Whole>> }>({ key: '', of: {} }), [error, setError] = useState<string | null>(null), [reading, setReading] = useState(false), [at, setAt] = useState<number | null>(null)
  const ticket = useRef(0), lists = useRef(filter.api); lists.current = filter.api
  const opened = useRef<ReadonlySet<Show>>(new Set())
  const load = useCallback(async () => {
    if (!on || filter.pending) return
    const mine = ++ticket.current
    setReading(true)
    try {
      const wanted = [...opened.current], [a, ...more] = await Promise.all([readWhole({ market, lists: lists.current }), ...wanted.map((s) => readWhole({ market, lists: lists.current, state: MORE_STATES[s] }))])
      if (mine !== ticket.current) return
      setRead({ key, a: a! }); setExtra({ key, of: Object.fromEntries(wanted.map((s, i) => [s, more[i]])) }); setError(null); setAt(Date.now())
    } catch (e) { if (mine === ticket.current) setError((e as Error).message) } finally { if (mine === ticket.current) setReading(false) }
  }, [on, filter.pending, key, market])
  useEffect(() => { opened.current = new Set(); void load() }, [load])
  // A list that was not read yet, on the first press of its chip.
  const need = on && !!MORE_STATES[show] && !!read && read.key === key && !(extra.key === key && extra.of[show])
  useEffect(() => {
    if (!need) return
    let live = true
    opened.current = new Set([...opened.current, show])
    readWhole({ market, lists: lists.current, state: MORE_STATES[show] }).then((a) => { if (live) setExtra((x) => ({ key, of: { ...(x.key === key ? x.of : {}), [show]: a } })) }, (e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [need, show, key, market])
  useAdsSync(['ads.rule.changed', 'ads.bid.changed'], () => { void load() }, paused || !on)
  // The numbers of the day: every half hour, while the page is looked at and nothing is open.
  useEffect(() => { if (!on) return; const t = window.setInterval(() => { if (!paused && document.visibilityState === 'visible') void load() }, 30 * 60_000); return () => window.clearInterval(t) }, [on, paused, load])

  const now = read?.key === key ? read.a : null, more = useMemo(() => new Set(extra.key === key ? (Object.keys(extra.of) as Show[]) : []), [extra, key])
  const rows = useMemo(() => (now && !filter.pending ? [...new Map([now, ...(extra.key === key ? Object.values(extra.of) : [])].flatMap((a) => a!.rows).map((c) => [c.id, c])).values()].map((c) => rowOf(c, blockOf(c.market))) : null), [now, extra, key, blockOf, filter.pending])
  return { rows, wait: need && !error, answer: now, error, reading, at, more, load }
}
