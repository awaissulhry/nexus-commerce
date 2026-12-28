'use client'

/**
 * The one holder of "Where am I looking?" for every advertising page (mounted once by the ads layout, so it stays while a
 * person walks from page to page). The rules are in `whereModel.ts`.
 *
 *   address first     `?chs=&mks=&at=&side=` wins, so a link opens on what it says.
 *   then memory       without them: the choice of this visit, else the one this person made last time in this business
 *                     (this browser), else Amazon and eBay in every market.
 *   remembered        only what the person picks. Opening somebody's link never changes what is remembered.
 *   written back      a pick replaces the address (no history step), so what is on screen can be copied.
 *
 * The list of places is read when the first part asks for it, not by a page that has no "where": the Ad Manager of today
 * pays nothing for it.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from '@/lib/workspaces/navigation'
import { useWorkspaceId } from '@/lib/workspaces/useWorkspace'
import { readPlaces, type AdsPlace, type AdsPlacesAnswer } from './places'
import {
  WHERE_PARAMS, WHERE_START, chosenPlace, hasPlace, onlyThis, parseStoredWhere, plainWhere, queryFor, resolveWhere, sameWhere, whereFromAddress, whereWords, withWhere,
  type WhereChoice, type WhereNow, type WhereSplit,
} from './whereModel'

export interface Where extends WhereNow {
  /** false until the remembered choice is known: do not read numbers before. */
  ready: boolean
  /** The choice as this business reads it ("every channel" is null, not a full list). */
  choice: WhereChoice
  /** How the page draws it: together, by channel, by market. */
  split: WhereSplit
  /** The choice for the API: `new URLSearchParams(where.query)`. */
  query: Record<string, string>
  /** "Amazon and eBay, all markets". */
  words: string
  /** Is this channel, or this channel in this market, chosen? */
  has: (channel: string, market?: string | null) => boolean
  /** Only this one channel is chosen. */
  only: (channel: string) => boolean
  /** The list of places: read, or why not. */
  list: { state: 'reading' | 'read' | 'failed'; answer: AdsPlacesAnswer | null; error: string | null; retry: () => void }
  /** Change where, or only the split. A new list of channels or markets ends a pick of single places. */
  set: (next: Partial<WhereChoice>) => void
  /** Everything, everywhere. The split stays. */
  clear: () => void
}

/** `asked`: the choice as it stands in the address and in memory; `start`: it is only the first one. */
const Ctx = createContext<(Where & { asked: WhereChoice; start: boolean; want: () => () => void; writeAddress: () => void }) | null>(null)
const NONE: readonly AdsPlace[] = []
const storageKey = (workspace: string) => `nexus.ads.where${workspace ? `.${workspace}` : ''}`

function remembered(workspace: string): WhereChoice | null {
  try {
    return parseStoredWhere(JSON.parse(window.localStorage.getItem(storageKey(workspace)) ?? 'null'))
  } catch {
    return null
  }
}

/** The part of an address that says where, as one string: two addresses with the same one ask for the same. */
const partOf = (params: URLSearchParams) => WHERE_PARAMS.map((k) => (params.has(k) ? `${k}=${params.get(k)}` : '')).filter(Boolean).join('&')

export function WhereProvider({ children }: { children: ReactNode }) {
  const params = useSearchParams()
  const workspace = useWorkspaceId() ?? ''
  const text = params?.toString() ?? ''
  const address = useMemo(() => { const q = new URLSearchParams(text); return { part: partOf(q), choice: whereFromAddress(q) } }, [text])

  // The choice this visit holds, and the address parts it belongs to: the one it was written to, and the one it replaces
  // (the router tells of a replaced address a moment later). Any other address with a "where" is a link: it wins.
  const [held, setHeld] = useState<{ workspace: string; choice: WhereChoice; at: string; was: string | null } | null>(null)
  const mine = held !== null && held.workspace === workspace && (address.part === '' || address.part === held.at || address.part === held.was)
  const [memory, setMemory] = useState<{ workspace: string; choice: WhereChoice | null } | null>(null)
  useEffect(() => { setMemory({ workspace, choice: remembered(workspace) }) }, [workspace])
  const known = memory?.workspace === workspace
  const asked = (mine ? held.choice : address.choice) ?? (known ? memory!.choice : null) ?? WHERE_START
  const ready = mine || address.choice !== null || known

  useEffect(() => {
    if (address.part === '' || !address.choice) return
    const link = { workspace, choice: address.choice, at: address.part, was: null }
    setHeld((h) => (!h || h.workspace !== workspace ? link : address.part === h.at ? (h.was === null ? h : { ...h, was: null }) : address.part === h.was ? h : link))
  }, [address, workspace])

  const latest = useRef({ asked, part: address.part })
  // Before the bar's own effect (`useWhereInAddress`) reads it.
  useLayoutEffect(() => { latest.current = { asked, part: address.part } })
  const write = useCallback((choice: WhereChoice) => {
    const query = withWhere(window.location.search, choice)
    const at = partOf(new URLSearchParams(query))
    setHeld({ workspace, choice, at, was: latest.current.part })
    latest.current = { ...latest.current, asked: choice }
    window.history.replaceState(null, '', `${window.location.pathname}?${query}${window.location.hash}`)
  }, [workspace])
  const set = useCallback((next: Partial<WhereChoice>) => {
    const now = latest.current.asked
    // A list picked while single places were chosen starts a new choice, not the one from before the places.
    const lists = 'channels' in next || 'markets' in next
    const choice: WhereChoice = { ...now, ...(lists && now.places ? { channels: null, markets: null, places: null } : {}), ...next }
    try { window.localStorage.setItem(storageKey(workspace), JSON.stringify(choice)) } catch { /* private window: kept for this visit */ }
    write(choice)
  }, [workspace, write])
  const clear = useCallback(() => set({ channels: null, markets: null, places: null }), [set])
  /** A page with the bar says in its address what it shows, when that is not simply the start. */
  const writeAddress = useCallback(() => { if (latest.current.part === '') write(latest.current.asked) }, [write])

  // ── the places ──
  const [wanted, setWanted] = useState(0)
  const want = useCallback(() => { setWanted((n) => n + 1); return () => setWanted((n) => n - 1) }, [])
  const [round, setRound] = useState(0)
  const [read, setRead] = useState<{ workspace: string; answer: AdsPlacesAnswer | null; error: string | null } | null>(null)
  const list = read?.workspace === workspace ? read : null
  const need = wanted > 0 && list === null
  useEffect(() => {
    if (!need) return
    const stop = new AbortController()
    readPlaces(stop.signal)
      .then((answer) => setRead({ workspace, answer, error: null }))
      .catch((e: unknown) => { if (!stop.signal.aborted) setRead({ workspace, answer: null, error: e instanceof Error ? e.message : String(e) }) })
    return () => stop.abort()
  }, [need, workspace, round])
  const retry = useCallback(() => { setRead(null); setRound((n) => n + 1) }, [])

  const places = list?.answer?.places ?? NONE
  const value = useMemo(() => {
    const choice = list?.answer ? plainWhere(asked, places) : asked
    const now = resolveWhere(asked, places)
    return {
      ...now,
      ready, choice, asked,
      start: sameWhere(asked, WHERE_START),
      split: asked.split,
      query: queryFor(asked, places),
      words: whereWords(choice, now, list?.answer?.channels ?? []),
      has: (channel: string, market?: string | null) => (list?.error && !list.answer ? chosenPlace(choice, channel, market) : hasPlace(now, channel, market)),
      only: (channel: string) => (now.channels.length ? now.channels.join() === channel.toLowerCase() : onlyThis(choice, channel.toLowerCase())),
      list: { state: list?.answer ? 'read' as const : list?.error ? 'failed' as const : 'reading' as const, answer: list?.answer ?? null, error: list?.error ?? null, retry },
      set, clear, want, writeAddress,
    }
  }, [asked, places, list, ready, retry, set, clear, want, writeAddress])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

function useCtx() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useWhere works inside the advertising layout (WhereProvider)')
  return ctx
}

/** Where the person looks, for a page that follows the choice. Give the page the bar too: `<AdsPage where>`. */
export function useWhere(): Where {
  const ctx = useCtx()
  const { want } = ctx
  useEffect(() => want(), [want])
  return ctx
}

/** For the bar: keeps the address true while it is on screen. */
export function useWhereInAddress(): void {
  const { ready, start, writeAddress } = useCtx()
  useEffect(() => { if (ready && !start) writeAddress() }, [ready, start, writeAddress])
}

/** Only this channel is chosen, as far as the choice itself says it: for the menu and the crumbs of every page, so nothing is read for it. */
export function useOnlyChannel(channel: string): boolean {
  const ctx = useContext(Ctx)
  return !!ctx?.ready && onlyThis(ctx.asked, channel)
}

/** The choice for links between advertising pages: null while it is not known, or is only the start. No reads. */
export function useWhereForLinks(): WhereChoice | null {
  const ctx = useContext(Ctx)
  return ctx?.ready && !ctx.start ? ctx.asked : null
}
