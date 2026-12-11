'use client'

/**
 * Carrier window › Metrics (every carrier; board O31cCarrierMetrics):
 *
 *   7 days · 30 days · 90 days                              Read just now / Saved N h ago · kept up to 25 h · Refresh
 *   Shipments · Average cost · On time · Late · Delivered · Time to deliver   ('—' when not known)
 *   "Costs here are not converted to EUR yet"  Coming later
 *   By market (live read), or the board's sentence when the answer is the nightly kept numbers
 *   footer   all carriers side by side: Analytics (a link while that page is live)
 *
 * A window press reads GET /fulfillment/carriers/:code/metrics (the kept numbers when they are under 25 h old); Refresh
 * reads it again with ?fresh=1, straight from the shipments. Reads only: nothing is written.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue, MetricStrip } from '@/design-system/components'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { outboundHref, outboundRoute } from '../../_lib/outboundRoutes'
import type { CarrierCode, Notice } from './carrierWindowModel'
import {
  METRICS_WORDS, METRIC_WINDOWS, freshNotice, marketLines, metricTiles, metricsAge, metricsPath, type CarrierMetrics, type MetricWindow,
} from './pickupsMetricsModel'
import s from './carriers.module.css'

async function readMetrics(code: CarrierCode, days: number, fresh: boolean, signal: AbortSignal): Promise<CarrierMetrics> {
  const res = await fetch(`${getBackendUrl()}${metricsPath(code, days, fresh)}`, { cache: 'no-store', signal })
  const body = (await res.json().catch(() => null)) as (CarrierMetrics & { error?: string }) | null
  if (!res.ok || !body) throw new Error(body?.error ?? `Nexus answered ${res.status}.`)
  return body
}

export function MetricsTab({ code, say }: { code: CarrierCode; say: (n: Notice | null) => void }) {
  const [days, setDays] = useState<MetricWindow>(30)
  const [data, setData] = useState<CarrierMetrics | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  // Only the latest read may answer: a slower earlier one (another window, or a read Refresh replaced) is dropped.
  const latest = useRef<{ n: number; abort: AbortController | null }>({ n: 0, abort: null })

  /** Reads the window; 'stale' when a later read replaced this one (it then changes nothing and says nothing). */
  const read = useCallback(async (fresh: boolean): Promise<{ ok: true } | { ok: false; error: string } | 'stale'> => {
    latest.current.abort?.abort()
    const abort = new AbortController()
    const n = latest.current.n + 1
    latest.current = { n, abort }
    const current = () => latest.current.n === n
    setReading(true)
    setError(null)
    try {
      const answer = await readMetrics(code, days, fresh, abort.signal)
      if (!current() || answer.windowDays !== days) return 'stale'
      setData(answer)
      return { ok: true }
    } catch (e) {
      if (!current()) return 'stale'
      const words = e instanceof Error ? e.message : 'The numbers did not answer.'
      setError(words)
      return { ok: false, error: words }
    } finally {
      if (current()) setReading(false)
    }
  }, [code, days])
  useEffect(() => {
    void read(false)
    const slot = latest
    return () => { slot.current.abort?.abort() }
  }, [read])

  const refresh = async () => {
    if (reading) return
    say(null)
    const answer = await read(true)
    if (answer === 'stale') return
    say(freshNotice(answer.ok, answer.ok ? null : answer.error))
  }

  const shown = data && data.windowDays === days ? data : null
  const markets = shown ? marketLines(shown) : null
  const analytics = outboundRoute('analytics')

  return (
    <div className={s.body}>
      <div className={`${s.row} ${s.between}`}>
        <SegmentedControl
          size="sm"
          ariaLabel="Window"
          value={String(days)}
          options={METRIC_WINDOWS.map((n) => ({ value: String(n), label: `${n} days` }))}
          onChange={(v) => setDays(Number(v) as MetricWindow)}
        />
        <span className={s.row}>
          <span className={s.p}>{reading ? 'Reading…' : shown ? metricsAge(shown) : ''}</span>
          <Button size="sm" onClick={() => void refresh()} heldReason={reading ? 'Reading…' : null}>
            <RefreshCw size={13} aria-hidden /> Refresh
          </Button>
        </span>
      </div>
      {error ? (
        <Banner tone="danger" title="The numbers could not be read" action={<Button size="sm" onClick={() => void read(false)}>Try again</Button>}>{error}</Banner>
      ) : !shown ? (
        <p className={s.p}>Reading…</p>
      ) : shown.shipmentCount === 0 ? (
        <EmptyState title="No shipments" description={METRICS_WORDS.empty(days)} />
      ) : (
        <>
          <MetricStrip minTileWidth={120} metrics={metricTiles(shown).map((t) => ({ label: t.label, value: t.value, title: t.title }))} />
          <Banner tone="neutral" title={<>{METRICS_WORDS.costTitle} <Tag tone="neutral">Coming later</Tag></>}>{METRICS_WORDS.costBody}</Banner>
          <Card header="By market" headingLevel={3}>
            {markets
              ? <KeyValue columns={3} items={markets.map((m) => ({ label: m.label, value: m.value }))} />
              : <p className={s.p}>{METRICS_WORDS.stale}</p>}
          </Card>
        </>
      )}
      <p className={s.p}>
        All carriers side by side:{' '}
        {analytics.live ? <Link className="nds-cell-title-link" href={outboundHref('analytics')}>Analytics</Link> : 'Analytics'}.
      </p>
    </div>
  )
}
