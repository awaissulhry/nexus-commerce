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
import { useCallback, useEffect, useState } from 'react'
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

async function readMetrics(code: CarrierCode, days: number, fresh: boolean): Promise<CarrierMetrics> {
  const res = await fetch(`${getBackendUrl()}${metricsPath(code, days, fresh)}`, { cache: 'no-store' })
  const body = (await res.json().catch(() => null)) as (CarrierMetrics & { error?: string }) | null
  if (!res.ok || !body) throw new Error(body?.error ?? `Nexus answered ${res.status}.`)
  return body
}

export function MetricsTab({ code, say }: { code: CarrierCode; say: (n: Notice | null) => void }) {
  const [days, setDays] = useState<MetricWindow>(30)
  const [data, setData] = useState<CarrierMetrics | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)

  const read = useCallback(async (fresh: boolean) => {
    setReading(true)
    setError(null)
    try {
      setData(await readMetrics(code, days, fresh))
      return null
    } catch (e) {
      const words = e instanceof Error ? e.message : 'The numbers did not answer.'
      setError(words)
      return words
    } finally {
      setReading(false)
    }
  }, [code, days])
  useEffect(() => { void read(false) }, [read])

  const refresh = async () => {
    if (reading) return
    say(null)
    const failed = await read(true)
    say(freshNotice(!failed, failed))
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
          <MetricStrip minTileWidth={120} metrics={metricTiles(shown).map((t) => ({ label: t.label, value: t.value }))} />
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
