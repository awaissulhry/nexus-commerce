'use client'

/** Live: what the shop says at this moment (an order, a lost Buy Box, a finished file …), as it happens. Kept only while the page is open. */
import { useEffect, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { Drawer, Timeline } from '@/design-system/components'
import { Button, FilterChip } from '@/design-system/primitives'
import { url } from '../_lib/api'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { clock } from '../_lib/words'
import s from '../activity/activity.module.css'

const EVENTS: Record<string, { words: string; tone: 'success' | 'info' | 'danger' | 'warning' | 'neutral' }> = {
  'order.created': { words: 'New order', tone: 'success' }, 'order.updated': { words: 'Order changed', tone: 'info' }, 'order.cancelled': { words: 'Order cancelled', tone: 'danger' }, 'return.created': { words: 'New return', tone: 'warning' },
  'sync.dlq.threshold': { words: 'Many changes failed', tone: 'danger' }, 'competitive.buyBoxLost': { words: 'Buy Box lost', tone: 'warning' }, 'listing.suppressed': { words: 'Listing taken off by the channel', tone: 'danger' },
  'feed.processing.finished': { words: 'A file is done', tone: 'info' }, 'account.health.changed': { words: 'Account health changed', tone: 'danger' }, 'analytics.salesReport.refreshed': { words: 'Sales numbers are new', tone: 'neutral' },
}
const KEPT = 200
export interface LiveEvent { id: string; type: string; at: number; data: unknown }
export interface LiveFeed { events: LiveEvent[]; connected: boolean }

export function useLiveEvents(on: boolean, onEvent: () => void): LiveFeed {
  const [events, setEvents] = useState<LiveEvent[]>([]), [connected, setConnected] = useState(false)
  const call = useRef(onEvent)
  call.current = onEvent
  useEffect(() => {
    if (!on || !streamsEnabled()) { setConnected(false); return }
    const source = new EventSource(url('/orders/events'))
    source.onopen = () => setConnected(true)
    source.onerror = () => setConnected(false)
    for (const type of Object.keys(EVENTS)) source.addEventListener(type, (e: MessageEvent<string>) => {
      let data: unknown = e.data
      try { data = JSON.parse(e.data) } catch { /* plain words */ }
      const at = typeof (data as { ts?: unknown })?.ts === 'number' ? (data as { ts: number }).ts : Date.now()
      setEvents((all) => [{ id: crypto.randomUUID(), type, at, data }, ...all].slice(0, KEPT))
      call.current()
    })
    return () => source.close()
  }, [on])
  return { events, connected }
}

const detailOf = (data: unknown): string => {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  return [d.channel, d.marketplace, d.channelOrderId ?? d.orderId ?? d.sku ?? d.jobName].filter((v): v is string => typeof v === 'string' && v !== '').join(' · ')
}
export function LiveEvents({ events: { events, connected }, paused, onClose, onDone }: { events: LiveFeed; paused: boolean; onClose: () => void; onDone: (words: string) => void }) {
  const [only, setOnly] = useState<string | null>(null)
  // It stands open on arrival: it must not take the focus from the page.
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const timer = window.setTimeout(() => { if (box.current?.closest('aside')?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur() }, 80); return () => window.clearTimeout(timer) }, [])
  const seen = [...new Set(events.map((e) => e.type))], shown = events.filter((e) => !only || e.type === only)
  const copy = async (e: LiveEvent) => { try { await navigator.clipboard.writeText(JSON.stringify(e.data, null, 2)); onDone('Copied.') } catch { onDone('The browser did not allow it.') } }
  return (
    <Drawer open mode="embedded" onClose={onClose} title="As it happens" subtitle={paused ? 'Paused' : connected ? 'New things stand on top' : 'Not connected. The list still reads every 5 seconds'}>
      <div ref={box} className={s.detail}>
        {seen.length > 1 && <span className={s.verdictDo}>{seen.map((type) => <FilterChip key={type} pressed={only === type} onClick={() => setOnly(only === type ? null : type)}>{EVENTS[type].words}</FilterChip>)}</span>}
        {shown.length === 0 ? <p className={s.empty}>Nothing yet. An order, a return or a lost Buy Box appears here at once.</p>
          : <Timeline label="Live events" steps={shown.map((e) => ({ key: e.id, label: EVENTS[e.type]?.words ?? e.type, tone: EVENTS[e.type]?.tone ?? 'neutral', when: `${clock(new Date(e.at))}:${String(new Date(e.at).getSeconds()).padStart(2, '0')}`, detail: detailOf(e.data) || undefined, action: <Button size="xs" variant="quiet" aria-label={`Copy ${EVENTS[e.type]?.words ?? e.type}`} onClick={() => void copy(e)}><Copy size={12} aria-hidden /></Button> }))} />}
      </div>
    </Drawer>
  )
}
