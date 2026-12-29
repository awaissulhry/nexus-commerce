'use client'

/**
 * The frame of Returns: the shared area frame with the low band (To do · Scan in · All returns · Claims · Why they come back · Rules).
 * It holds what the pages share: the numbers beside the tabs, one "read again" for all of them, the one return window and the order
 * window (a return leads to its order without leaving the page), and the small messages ("Approved. Undo").
 */
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ReturnTabs } from '@nexus/shared/returns'
import { ToastProvider } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useRouter } from '@/lib/workspaces/navigation'
import { AreaShell } from '../../_area/AreaShell'
import { useAnswer } from '../../../insights/_lib/useAnswer'
import { useNow } from '../../../messages/_lib/useNow'
import { OrderWindowHost } from '../../../orders/_window/OrderWindowHost'
import { useOrderStream } from '../../../orders/_lib/useOrderStream'
import { useReturnActs, type ReturnActs } from '../_asks/useReturnActs'
import { DESK } from '../_lib/api'
import { RETURNS_AREA, returnsHref } from '../_lib/returnsRoutes'
import { openReturn } from '../_window/returnDoor'
import { ReturnWindowHost } from '../_window/ReturnWindowHost'
import { RETURN_CHANGED } from '../_window/useReturn'
import './returns-frame.css'

interface Shared {
  tabs: ReturnTabs | null
  /** Grows when every list must be read again. */
  tick: number
  refresh: () => void
  live: boolean
  authed: boolean
  has: (right: string) => boolean
  now: Date
  /** The questions of the lists: one set for the area. */
  acts: ReturnActs
}
const Context = createContext<Shared | null>(null)
export function useReturns(): Shared {
  const shared = useContext(Context)
  if (!shared) throw new Error('A page of Returns stands inside ReturnsShell (returns/layout.tsx).')
  return shared
}

function Provider({ children }: { children?: ReactNode }) {
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((n) => n + 1), [])
  const counts = useAnswer<ReturnTabs>(authed ? `${DESK}/count` : null, tick)
  const live = useOrderStream(authed, refresh)
  const now = useNow(30_000)
  const acts = useReturnActs({ onMade: (id) => openReturn(id) })
  // Something was pressed here, or in another tab of this browser.
  useInvalidationChannel([...RETURN_CHANGED], refresh)
  const value = useMemo<Shared>(() => ({ tabs: counts.data, tick, refresh, live, authed, has: (right) => !authed || has(right), now, acts }), [counts.data, tick, refresh, live, authed, has, now, acts])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

/** The commands of Cmd+K, and the old addresses that ask for a new return (`?new=1&orderId=`). */
function Doors() {
  const { acts } = useReturns()
  const router = useRouter()
  const { make } = acts
  useEffect(() => {
    const add = () => make()
    const way = () => router.push(returnsHref('todo', { step: 'way' }))
    const find = () => window.dispatchEvent(new CustomEvent('nexus:focus-search'))
    window.addEventListener('nexus:returns:new', add)
    window.addEventListener('nexus:returns:filter-pending', way)
    window.addEventListener('nexus:returns:focus-search', find)
    return () => { window.removeEventListener('nexus:returns:new', add); window.removeEventListener('nexus:returns:filter-pending', way); window.removeEventListener('nexus:returns:focus-search', find) }
  }, [make, router])
  useEffect(() => {
    const url = new URL(window.location.href)
    const order = url.searchParams.get('orderId')
    if (url.searchParams.get('new') !== '1' && !order) return
    url.searchParams.delete('new'); url.searchParams.delete('orderId')
    window.history.replaceState(null, '', `${url.pathname}${url.search}`)
    make(order)
  }, [make])
  return null
}

function Frame({ children }: { children?: ReactNode }) {
  const { tabs, acts } = useReturns()
  return (
    <AreaShell area={RETURNS_AREA} counts={{ todo: tabs?.todo ?? undefined, check: tabs?.check ?? undefined, claims: tabs?.claims ?? undefined }} host={<><ReturnWindowHost /><OrderWindowHost />{acts.windows}<Doors /></>}>
      <div data-returns-area="" style={{ display: 'contents' }}>{children}</div>
    </AreaShell>
  )
}

export function ReturnsShell({ children }: { children?: ReactNode }) {
  return (
    <ToastProvider>
      <GridDensityProvider value="compact"><Suspense><Provider><Frame>{children}</Frame></Provider></Suspense></GridDensityProvider>
    </ToastProvider>
  )
}
