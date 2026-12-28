'use client'

/**
 * The frame of Insights: the shared area frame with the low band. It holds what the four tabs share: the choice on top (period,
 * compare, channel, market; Tax has a channel and market of its own, _lib/choice.ts), the lists for it, the live stream of orders, and the small messages ("Note added. Undo").
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { ToastProvider, useNarrow, useToast } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { keptTab } from '@/lib/workspaces/kept'
import { AreaShell } from '../../fulfillment/_area/AreaShell'
import type { Choices } from '../_lib/answers'
import { get, tabPath } from '../_lib/api'
import { changed, CHOICE_KEYS, isTax, opened, readChoice, sameChoice, seenOn, START, WHOLE, writeChoice, type Choice, type Chosen } from '../_lib/choice'
import { INSIGHTS_AREA } from '../_lib/insightsRoutes'
import { UndoWords } from '../_parts/UndoWords'
import './insights-frame.css'

interface Shared {
  choice: Choice
  set: (next: Partial<Choice>) => void
  choices: Choices
  /** False until the address was read: nothing is asked before. */
  ready: boolean
  narrow: boolean
  /** Grows when everything must be read again. */
  tick: number
  refresh: () => void
  /** New orders arrive by themselves. */
  live: boolean
  /** The time zone of the business, as the last answer said it. */
  timeZone: string
  setTimeZone: (zone: string) => void
}
const Context = createContext<Shared | null>(null)
export function useInsights(): Shared {
  const shared = useContext(Context)
  if (!shared) throw new Error('A page of Insights stands inside InsightsShell (insights/layout.tsx).')
  return shared
}

const KEPT = 'insights:choice'
const ORDER_EVENTS = ['order.created', 'order.updated', 'order.cancelled', 'return.created']
/** Many orders at once make one read. */
const SETTLE = 4_000

function Provider({ children }: { children?: ReactNode }) {
  const { status } = useAuth()
  const authed = status === 'authed'
  const narrow = useNarrow()
  const [all, setAll] = useState<Chosen>({ choice: START, taxPart: WHOLE })
  const [ready, setReady] = useState(false)
  const [choices, setChoices] = useState<Choices>({ channels: [], markets: [] })
  const [tick, setTick] = useState(0)
  const [live, setLive] = useState(false)
  const [timeZone, setTimeZone] = useState('Europe/Rome')

  // Another tab of the page: a link that names a choice brings it ("Open" on a line of Overview); a plain link keeps the choice
  // of now; Back and forward show the page as it was, also when it had none. Read while rendering: the address of the page
  // that opens must be read before that page writes its own.
  const pathname = usePathname()
  const search = useSearchParams()
  const tax = isTax(pathname)
  const choice = useMemo(() => seenOn(all, tax), [all, tax])
  const [seen, setSeen] = useState(pathname)
  /** A link was pressed since the last page. Back and forward press none, and the router hears them before we could. */
  const linked = useRef(false)
  useEffect(() => {
    const press = (e: MouseEvent) => { if ((e.target as Element | null)?.closest?.('a[href]')) linked.current = true }
    document.addEventListener('click', press, true)
    return () => document.removeEventListener('click', press, true)
  }, [])
  useEffect(() => { linked.current = false }, [pathname])
  if (ready && pathname !== seen) {
    setSeen(pathname)
    setAll(opened(all, readChoice(search), { tax, keep: linked.current }))
  }

  useEffect(() => {
    let had: Partial<Choice> = {}
    try { had = JSON.parse(keptTab.get(KEPT) ?? '{}') as Partial<Choice> } catch { /* Nothing was kept. */ }
    setAll(opened({ choice: { ...START, ...had }, taxPart: WHOLE }, readChoice(new URLSearchParams(window.location.search)), { tax: isTax(window.location.pathname), keep: true }))
    setReady(true)
  }, [])
  useEffect(() => {
    if (!ready) return
    keptTab.set(KEPT, JSON.stringify(all.choice))
  }, [all.choice, ready])

  useEffect(() => {
    if (!authed) return
    let gone = false
    void get<Choices>(tabPath('/choices')).then((answer) => { if (!gone && answer.data) setChoices(answer.data) })
    return () => { gone = true }
  }, [authed])

  useEffect(() => {
    if (!authed || typeof EventSource === 'undefined' || !streamsEnabled()) return
    let timer: number | null = null
    const stream = new EventSource(`${getBackendUrl()}/api/orders/events`)
    stream.onopen = () => setLive(true)
    stream.onerror = () => setLive(false)
    const soon = () => { timer ??= window.setTimeout(() => { timer = null; setTick((n) => n + 1) }, SETTLE) }
    for (const type of ORDER_EVENTS) stream.addEventListener(type, soon)
    return () => { if (timer !== null) window.clearTimeout(timer); stream.close() }
  }, [authed])

  const set = useCallback((next: Partial<Choice>) => setAll((was) => { const now = changed(was, next, tax); return sameChoice(seenOn(was, tax), seenOn(now, tax)) ? was : now }), [tax])
  const refresh = useCallback(() => setTick((n) => n + 1), [])
  const value = useMemo<Shared>(() => ({ choice, set, choices, ready: ready && authed, narrow, tick, refresh, live, timeZone, setTimeZone }), [choice, set, choices, ready, authed, narrow, tick, refresh, live, timeZone])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

/** The choice stands in the address of the page on screen, beside the page's own words (`extra`). Replaced, never a step of Back. */
export function useAddress(extra: Record<string, string | null | undefined>): void {
  const { choice, ready } = useInsights()
  const own = JSON.stringify(extra)
  const keys = useRef(new Set<string>())
  useEffect(() => {
    if (!ready) return
    const params = new URLSearchParams(window.location.search)
    const words = JSON.parse(own) as Record<string, string | null | undefined>
    for (const key of [...CHOICE_KEYS, ...keys.current, ...Object.keys(words)]) params.delete(key)
    keys.current = new Set(Object.keys(words))
    for (const [key, value] of Object.entries({ ...writeChoice(choice), ...words })) if (value) params.set(key, value)
    const query = params.toString()
    const next = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', next)
  }, [choice, ready, own])
}

/** "Done. Undo": `undo` answers with a problem in words, or null. */
export function useOffer(): (words: string, undo?: () => Promise<string | null>) => void {
  const { toast } = useToast()
  return useCallback((words, undo) => toast(undo ? <UndoWords words={words} undo={undo} /> : words, 'success', { duration: undo ? 10_000 : 5_000 }), [toast])
}

export function InsightsShell({ children }: { children?: ReactNode }) {
  return (
    <ToastProvider>
      <GridDensityProvider value="compact">
        <Provider><AreaShell area={INSIGHTS_AREA}><div data-insights-area="" style={{ display: 'contents' }}>{children}</div></AreaShell></Provider>
      </GridDensityProvider>
    </ToastProvider>
  )
}
