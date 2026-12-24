'use client'

/**
 * The frame of Orders: the shared area frame with the low band (Needs you · All orders · Buyers). It holds what the three
 * pages share: the orders that wait (the number on the tab IS the list), the live stream of orders, the one order window and
 * the small messages ("Held. Undo").
 */
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { NeedsYouView } from '@nexus/shared/orders'
import { ToastProvider } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { AreaShell } from '../../fulfillment/_area/AreaShell'
import { useAnswer, type Read } from '../../insights/_lib/useAnswer'
import { ORDERS_AREA } from '../_lib/ordersRoutes'
import { ORDER_CHANGED } from '../_window/useOrder'
import { OrderWindowHost } from '../_window/OrderWindowHost'
import './orders-frame.css'

interface Shared {
  needs: Read<NeedsYouView> & { again: () => void }
  /** Grows when every list must be read again. */
  tick: number
  refresh: () => void
  /** New orders arrive by themselves. */
  live: boolean
  authed: boolean
  has: (right: string) => boolean
}
const Context = createContext<Shared | null>(null)
export function useOrders(): Shared {
  const shared = useContext(Context)
  if (!shared) throw new Error('A page of Orders stands inside OrdersShell (orders/layout.tsx).')
  return shared
}

const ORDER_EVENTS = ['order.created', 'order.updated', 'order.cancelled', 'return.created'] as const
/** Ten orders in one second are one read. */
const SETTLE = 800

function Provider({ children }: { children?: ReactNode }) {
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const [tick, setTick] = useState(0)
  const [live, setLive] = useState(false)
  const refresh = useCallback(() => setTick((n) => n + 1), [])
  const needs = useAnswer<NeedsYouView>(authed ? '/orders/needs-you?money=1' : null, tick)

  useEffect(() => {
    if (!authed || typeof EventSource === 'undefined' || !streamsEnabled()) return
    let timer: number | null = null
    const stream = new EventSource(`${getBackendUrl()}/api/orders/events`)
    stream.onopen = () => setLive(true)
    stream.onerror = () => setLive(false)
    const soon = () => { timer ??= window.setTimeout(() => { timer = null; refresh() }, SETTLE) }
    for (const type of ORDER_EVENTS) stream.addEventListener(type, soon)
    return () => { if (timer !== null) window.clearTimeout(timer); stream.close() }
  }, [authed, refresh])
  // Something was pressed here, or in another tab of this browser.
  useInvalidationChannel([...ORDER_CHANGED], refresh)

  const value = useMemo<Shared>(() => ({ needs, tick, refresh, live, authed, has: (right) => !authed || has(right) }), [needs, tick, refresh, live, authed, has])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

function Frame({ children }: { children?: ReactNode }) {
  const { needs } = useOrders()
  return (
    <AreaShell area={ORDERS_AREA} counts={{ needsYou: needs.data?.count }} host={<OrderWindowHost />}>
      <div data-orders-area="" style={{ display: 'contents' }}>{children}</div>
    </AreaShell>
  )
}

export function OrdersShell({ children }: { children?: ReactNode }) {
  return (
    <ToastProvider>
      <GridDensityProvider value="compact"><Suspense><Provider><Frame>{children}</Frame></Provider></Suspense></GridDensityProvider>
    </ToastProvider>
  )
}
