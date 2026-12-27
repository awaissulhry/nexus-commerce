'use client'

/**
 * The frame of the three Pricing pages: the shared area frame with the low band. It holds what they share: the numbers on the
 * tabs, "read again" (`tick`), the live stream of listings, and the small messages at the bottom ("Leaves in 30 seconds. Undo").
 */
import { PageMark } from '@/app/_shared/PageMark'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { ToastProvider, useNarrow } from '@/design-system/components'
import { useAuth } from '@/lib/auth/AuthProvider'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { useInvalidationChannel, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { AreaShell } from '../../fulfillment/_area/AreaShell'
import type { TabsAnswer } from '../_lib/answers'
import { at, get } from '../_lib/api'
import { PRICING_AREA } from '../_lib/pricingRoutes'
import './pricing-frame.css'

interface Shared {
  narrow: boolean
  ready: boolean
  /** Grows when everything must be read again. */
  tick: number
  /** Read again now: ↻, and after a change made here. */
  refresh: () => void
  live: boolean
  /** Why this person cannot do it; null = they can. */
  heldEdit: string | null
  heldRules: string | null
  heldCosts: string | null
  /** A page that read fresher numbers gives them to the tabs. */
  setCounts: (counts: Partial<TabsAnswer>) => void
}
const Context = createContext<Shared | null>(null)
export function usePricingArea(): Shared {
  const shared = useContext(Context)
  if (!shared) throw new Error('A page of Pricing stands inside PricingShell (pricing/layout.tsx).')
  return shared
}

/** A price that changed anywhere: a channel took it, a person typed it in the Studio, a sheet was saved. */
const CHANGES: InvalidationType[] = ['listing.updated', 'listing.created', 'listing.deleted', 'channel-pricing.updated', 'product.updated']
/** Many changes at once make one read. */
const SETTLE = 4_000
const EVERY = 60_000

function Frame({ children }: { children?: ReactNode }) {
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const narrow = useNarrow()
  const [counts, setAll] = useState<Partial<TabsAnswer>>({})
  const [tick, setTick] = useState(0)
  const { connected } = useListingEvents(authed && streamsEnabled())
  const refresh = useCallback(() => setTick((n) => n + 1), [])
  const setCounts = useCallback((next: Partial<TabsAnswer>) => setAll((was) => (Object.entries(next).every(([k, v]) => was[k as keyof TabsAnswer] === v) ? was : { ...was, ...next })), [])

  const timer = useRef<number | null>(null)
  useInvalidationChannel(CHANGES, () => { timer.current ??= window.setTimeout(() => { timer.current = null; refresh() }, SETTLE) })
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])

  useEffect(() => {
    if (!authed) return
    let gone = false
    const read = async () => { const answer = await get<TabsAnswer>(at('/tabs')); if (!gone && answer.data) setAll(answer.data) }
    void read()
    const again = window.setInterval(() => { if (!document.hidden) void read() }, EVERY)
    return () => { gone = true; window.clearInterval(again) }
  }, [authed, tick])

  // A phone shows two of the three tabs: the open one comes into sight (the strip scrolls, never the page).
  const known = counts.prices !== undefined, path = usePathname(), box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!narrow) return; const tab = box.current?.closest('.nds-area-frame')?.querySelector<HTMLElement>('.nds-tabs [aria-current="page"]'); if (tab?.parentElement) tab.parentElement.scrollLeft = tab.offsetLeft - 24 }, [narrow, path, known])

  const held = useCallback((permission: string, words: string) => (!authed || has(permission) ? null : `You do not have the right to ${words}. Ask an owner.`), [authed, has])
  const value = useMemo<Shared>(() => ({
    narrow, ready: authed, tick, refresh, live: connected, setCounts,
    heldEdit: held('pricing.edit', 'change prices'), heldRules: held('pricing.rules.manage', 'change price rules'), heldCosts: held('pricing.costs.edit', 'change costs'),
  }), [narrow, authed, tick, refresh, connected, setCounts, held])
  return <Context.Provider value={value}><AreaShell area={PRICING_AREA} counts={counts}><div ref={box} data-pricing-area="" style={{ display: 'contents' }}><PageMark is="blue-states" />{children}</div></AreaShell></Context.Provider>
}

export function PricingShell({ children }: { children?: ReactNode }) {
  return <ToastProvider duration={6_000}><Frame>{children}</Frame></ToastProvider>
}
