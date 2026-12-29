'use client'

/** The rest of an order, read when a person opens Money and papers or History: the channel's own facts, the settlement, the routing. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { get } from '../../messages/_lib/api'
import type { DetailOrder, Financials, RoutingNames } from './detail/orderDetail'
import { ORDER_CHANGED } from './useOrder'

export interface Detail { order: DetailOrder | null; financials: Financials | null; names: RoutingNames; error: string | null; again: () => void }

export function useDetail(id: string): Detail {
  const [read, setRead] = useState<Omit<Detail, 'again'> & { id: string }>({ id, order: null, financials: null, names: { state: 'reading' }, error: null })
  const turn = useRef(0)
  const path = `/orders/${encodeURIComponent(id)}`
  const load = useCallback(async () => {
    const mine = ++turn.current
    const [order, financials] = await Promise.all([get<DetailOrder>(path), get<Financials>(`${path}/financials`)])
    if (mine !== turn.current) return
    setRead((old) => ({ id, order: order.data ?? (old.id === id ? old.order : null), financials: financials.data, names: old.id === id ? old.names : { state: 'reading' }, error: order.data ? null : order.error }))
    if (!order.data?.routingDecisions?.length) return
    const rules = await get<{ rules?: Array<{ id: string; name: string }>; warehouses?: Array<{ id: string; code: string; name: string }> }>('/fulfillment/routing-rules')
    if (mine !== turn.current) return
    const names: RoutingNames = rules.data ? { state: 'read', rules: new Map((rules.data.rules ?? []).map((r) => [r.id, r.name])), warehouses: new Map((rules.data.warehouses ?? []).map((w) => [w.id, { code: w.code, name: w.name }])) } : { state: 'failed' }
    setRead((old) => (old.id === id ? { ...old, names } : old))
  }, [id, path])
  useEffect(() => { void load() }, [load])
  useInvalidationChannel([...ORDER_CHANGED], (event) => { const about = event.meta?.orderId; if (typeof about !== 'string' || about === id) void load() })
  return { ...(read.id === id ? read : { order: null, financials: null, names: { state: 'reading' as const }, error: null }), again: () => void load() }
}
