'use client'

/**
 * What the Ad Manager reads, and when:
 *
 *   lines      the page of the list. The old lines stay on screen while the next ones are read; an answer that comes back
 *              after a newer question is dropped. The last answers are kept, so "Back" shows a page at once and reads it again.
 *   compare    the days before, only after the list stands there (it colours nothing: it is the hover word of a number)
 *   tabs       how many lines each level has
 *   summary    the tiles and the days
 *   places     the money table: all places of the business in the window
 *
 * After a change of this screen every read asks past the five minutes the API keeps its answers.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AdsManagerAnswer, AdsManagerChoices, AdsManagerCompareAnswer, AdsManagerLine, AdsManagerTabs } from '@nexus/shared/ads-manager'
import type { AdsPlacesAnswer, AdsPlacesSummary } from '@nexus/shared/ads-places'
import { getBackendUrl } from '@/lib/backend-url'
import type { Where } from '../../_frame'
import { NO_LINE, serverWords } from '../../_shared/serverWords'
import { linesQuery, type Days, type ManagerView } from './view'

export class ReadError extends Error { constructor(message: string, readonly status: number) { super(message) } }

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  // The browser's own words for "no line" ("Failed to fetch") say nothing to a person. A read that the page stopped itself stays what it is.
  const r = await fetch(`${getBackendUrl()}/api${path}`, { cache: 'no-store', signal }).catch((e: unknown) => { throw signal?.aborted ? e : new ReadError(NO_LINE, 0) })
  const body = (await r.json().catch(() => null)) as (T & { error?: unknown }) | null
  if (!r.ok || body === null) throw new ReadError(r.status === 403 ? 'You may not see this' : r.ok ? 'Nexus gave no answer that can be read' : serverWords(body?.error, { status: r.status }), r.status)
  return body
}

/** How long the API may answer from memory after a change (the lists: five minutes). */
const KEPT_MS = 300_000
let changedAt = 0
/** This screen changed something: its next reads must not come from memory. */
export function noteChange(): void { changedAt = Date.now(); kept.clear() }
export const mustReadNow = (now = Date.now()): boolean => changedAt > 0 && now - changedAt < KEPT_MS

const kept = new Map<string, { at: number; body: unknown }>()
function keep(key: string, body: unknown): void {
  kept.delete(key); kept.set(key, { at: Date.now(), body })
  while (kept.size > 24) kept.delete(kept.keys().next().value!)
}

export interface Read<T> {
  data: T | null
  /** The answer on screen belongs to an older question: the next one is on its way. */
  waiting: boolean
  error: string | null
  /** The server knows no such thing (404): not a fault of the reading. */
  missing?: boolean
  /** The server said that this person may not see it (403). Any other error is a fault of the reading. */
  denied?: boolean
  /** When `data` was read. */
  at: number | null
  again: (fresh?: boolean) => void
}

/** One read by its path. `path` null: not now. */
export function useRead<T>(path: string | null, o: { /** Show nothing instead of the answer to another question. */ strict?: boolean } = {}): Read<T> {
  const [round, setRound] = useState(0)
  const [got, setGot] = useState<{ path: string; data: T; at: number } | null>(null)
  const [failed, setFailed] = useState<{ path: string; error: string; missing: boolean; denied: boolean } | null>(null)
  const fresh = useRef(false)
  useEffect(() => {
    if (!path) return
    const had = kept.get(path) as { at: number; body: T } | undefined
    if (had) setGot({ path, data: had.body, at: had.at })
    const stop = new AbortController()
    const now = fresh.current || mustReadNow()
    fresh.current = false
    getJson<T>(now && /\/(manager\/lines|one\/\w+\/)/.test(path) ? `${path}&fresh=1` : path, stop.signal)
      .then((data) => { keep(path, data); setGot({ path, data, at: Date.now() }); setFailed(null) })
      .catch((e: unknown) => { if (!stop.signal.aborted) setFailed({ path, error: e instanceof Error ? e.message : String(e), missing: e instanceof ReadError && e.status === 404, denied: e instanceof ReadError && e.status === 403 }) })
    return () => stop.abort()
  }, [path, round])
  const again = useCallback((now = true) => { fresh.current = now; setRound((n) => n + 1) }, [])
  const mine = got && (got.path === path || !o.strict) ? got : null
  return useMemo(() => ({
    data: path ? mine?.data ?? null : null, waiting: !!path && mine?.path !== path && failed?.path !== path, error: failed && failed.path === path ? failed.error : null, missing: failed?.path === path && failed.missing, denied: failed?.path === path && failed.denied, at: mine?.path === path ? mine.at : null, again,
  }), [path, mine, failed, again])
}

/** Something was written somewhere else on the page (`stamp` moved): this read is asked again. */
export function useAgain(read: Pick<Read<unknown>, 'again'>, stamp: number | undefined): void {
  const first = useRef(stamp), { again } = read
  useEffect(() => { if (stamp !== first.current) { first.current = stamp; again() } }, [stamp, again])
}

/**
 * The choice of places as the question to the API. When the list of places comes in, "Amazon and eBay" may turn out to be
 * everything the business has: the same places in other words. Then nothing is asked a second time.
 */
export function useSteadyQuery(where: Pick<Where, 'query' | 'list'>): Record<string, string> {
  const kept = useRef<Record<string, string> | null>(null)
  const next = JSON.stringify(where.query)
  return useMemo(() => {
    const query = JSON.parse(next) as Record<string, string>, places = where.list.answer?.places
    if (kept.current && places && placesOf(kept.current, places) === placesOf(query, places)) return kept.current
    kept.current = query
    return query
  }, [next, where.list.answer])
}
function placesOf(q: Record<string, string>, places: ReadonlyArray<{ id: string; channel: string; market: string | null }>): string {
  const list = (s: string | undefined) => (s ? new Set(s.toLowerCase().split(',')) : null)
  const [at, channels, markets] = [list(q.at), list(q.channels), list(q.markets)]
  return places.filter((p) => (at ? at.has(p.id.toLowerCase()) : (!channels || channels.has(p.channel.toLowerCase())) && (!markets || (p.market != null && markets.has(p.market.toLowerCase()))))).map((p) => p.id).join()
}

const withDays = (p: URLSearchParams, days: Days | null) => { if (days) { p.set('from', days.from); p.set('to', days.to) } return p }

export const linesPath = (view: ManagerView, where: Record<string, string>): string => `/advertising/manager/lines?${linesQuery(view, where)}`
export const useLines = (view: ManagerView, where: Record<string, string>, ready: boolean): Read<AdsManagerAnswer> => {
  const path = ready ? linesPath(view, where) : null
  const read = useRead<AdsManagerAnswer>(path)
  // The answer of another level cannot stand in this level's columns, not even for a moment.
  const fits = read.data?.level === view.level
  return useMemo(() => (fits ? read : { ...read, data: null, waiting: !!path && !read.error }), [read, fits, path])
}

/** Asked once the lines stand there and nothing else is on its way. */
export function useCompare(answer: AdsManagerAnswer | null, view: ManagerView, where: Record<string, string>, quiet: boolean): AdsManagerCompareAnswer | null {
  const keys = useMemo(() => (answer?.lines ?? []).map((l: AdsManagerLine) => l.key).join(','), [answer])
  const [path, setPath] = useState<string | null>(null)
  const want = answer && quiet && keys ? (() => { const p = linesQuery(view, where); p.set('keys', keys); return `/advertising/manager/compare?${p}` })() : null
  useEffect(() => { const t = window.setTimeout(() => setPath(want), 250); return () => window.clearTimeout(t) }, [want])
  return useRead<AdsManagerCompareAnswer>(path === want ? path : null, { strict: true }).data
}

const choice = (where: Record<string, string>, days: Days | null, more: Record<string, string> = {}) => withDays(new URLSearchParams({ ...where, ...more }), days).toString()
export const useTabs = (where: Record<string, string>, days: Days | null, ready: boolean) => useRead<AdsManagerTabs>(ready ? `/advertising/manager/tabs?${choice(where, days)}` : null)
export const useSummary = (where: Record<string, string>, days: Days | null, split: string, ready: boolean) => useRead<AdsPlacesSummary>(ready ? `/advertising/places/summary?${choice(where, days, split === 'none' ? {} : { split })}` : null)
/** The page of one campaign, ad group or portfolio (`/advertising/one/…`). */
export const onePath = (path: string, days: Days | null): string => `/advertising/one/${path}?${withDays(new URLSearchParams(), days)}`
export const usePlacesIn = (days: Days | null, ready: boolean) => useRead<AdsPlacesAnswer>(ready ? `/advertising/places${days ? `?${withDays(new URLSearchParams(), days)}` : ''}` : null)
/** The names for the filters, once somebody opens one, or a filter is on. */
export const useChoices = (where: Record<string, string>, wanted: boolean) => useRead<AdsManagerChoices>(wanted ? `/advertising/manager/choices?${new URLSearchParams(where)}` : null)
