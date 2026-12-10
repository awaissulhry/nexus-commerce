'use client'

/**
 * Outbound › Analytics (`/fulfillment/outbound/analytics`, plan U13, PR 1 of 2; board O29Analytics): how fast we ship, how
 * often we are late and what labels cost, over the last 7, 30 or 90 days.
 *
 *   Header   held Export CSV (Coming later: the read has no CSV export) · Refresh
 *   Top      the window switch (7 · 30 · 90 days, `?days=` in the address) and the window's dates
 *   Tiles    Shipped · Median time to ship (p95 · p99) · Late rate · Average label cost (estimated) · Shipments with a cost
 *   Banner   the server's cost check ("Cost check", Open shipping rules), dismissable
 *   Cards    Shipments per day (the trend). The cost, carrier, on-time and packed-by tables land with ov2/analytics-tables-phone.
 *
 * One read: GET /api/fulfillment/outbound/analytics?days=; on open, on a window switch and on Refresh (the analytics read
 * has no live feed, R3 §3). The words and the maths are in `analyticsModel.ts` (tested).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Download, RefreshCw } from 'lucide-react'
import { Banner, Card, EmptyState, MetricStrip, type Metric } from '@/design-system/components'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { outboundHref } from '../../_lib/outboundRoutes'
import {
  ESTIMATED_TIP, EXPORT_HELD, PAGE_SUB, PAGE_TITLE, analyticsUrl, costInsight, daysQuery, parseDays, readFailedWords,
  tilesFor, trendView, windowOptions, windowWords, type AnalyticsAnswer, type AnalyticsDays,
} from './analyticsModel'
import { ShipmentsChart } from './ShipmentsChart'
import s from './analytics.module.css'

const ANALYTICS_PATH = outboundHref('analytics')
const WINDOW_OPTIONS = windowOptions()

interface Loaded {
  days: AnalyticsDays
  answer: AnalyticsAnswer | null
  error: string | null
  /** The read was refused (403): no Try again. */
  refused: boolean
}

export default function AnalyticsClient() {
  const router = useRouter()
  const days = parseDays(useSearchParams()?.get('days'))
  const daysRef = useRef(days)
  daysRef.current = days

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [reading, setReading] = useState(false)
  const [insightOn, setInsightOn] = useState(true)
  const abort = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    const want = daysRef.current
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setReading(true)
    try {
      const res = await fetch(`${getBackendUrl()}${analyticsUrl(want)}`, { cache: 'no-store', signal: controller.signal })
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null
        if (controller.signal.aborted) return
        const error = readFailedWords(res.status, body?.error ?? null)
        // A failed refresh keeps the numbers it has (and says so).
        setLoaded((prev) => ({ days: want, answer: prev?.days === want ? prev.answer : null, error, refused: res.status === 403 }))
        return
      }
      const answer = await res.json() as AnalyticsAnswer
      if (controller.signal.aborted) return
      setLoaded({ days: want, answer, error: null, refused: false })
    } catch (e) {
      if (controller.signal.aborted) return
      const error = e instanceof Error ? e.message : 'The analytics read did not answer.'
      setLoaded((prev) => ({ days: want, answer: prev?.days === want ? prev.answer : null, error, refused: false }))
    } finally {
      if (abort.current === controller) setReading(false)
    }
  }, [])

  useEffect(() => { void load() }, [days, load])
  useEffect(() => () => abort.current?.abort(), [])

  const pickDays = useCallback((value: string) => {
    router.replace(`${ANALYTICS_PATH}${daysQuery(parseDays(value))}`, { scroll: false })
  }, [router])

  const current = loaded?.days === days ? loaded : null
  const answer = current?.answer ?? null
  const tiles = useMemo<Metric[]>(() => (answer ? tilesFor(answer, days) : []).map((t) => ({
    label: t.estimated
      ? <>{t.label} <Tag tone="warning" title={ESTIMATED_TIP}>estimated</Tag></>
      : t.label,
    value: t.value,
    hint: t.hint,
    accent: t.hot ? 'var(--nds-danger)' : undefined,
  })), [answer, days])
  const trend = useMemo(() => (answer ? trendView(answer) : null), [answer])
  const insight = useMemo(() => (answer ? costInsight(answer) : null), [answer])

  const tryAgain = <Button size="sm" onClick={() => void load()}>Try again</Button>

  return (
    <OutboundFrame
      title={PAGE_TITLE}
      subtitle={PAGE_SUB}
      actions={(
        <>
          <Button size="sm" heldReason={EXPORT_HELD}>
            <Download size={13} aria-hidden /> Export CSV <Tag tone="neutral">Coming later</Tag>
          </Button>
          <Button size="sm" onClick={() => void load()} heldReason={reading ? 'Reading…' : undefined}>
            <RefreshCw size={13} aria-hidden /> Refresh
          </Button>
        </>
      )}
    >
      <div className={s.page}>
        <div className={s.top}>
          <SegmentedControl size="sm" ariaLabel="Window" options={WINDOW_OPTIONS} value={String(days)} onChange={pickDays} />
          {answer && <span className={s.muted}>{windowWords(answer.trend)}</span>}
        </div>

        {current?.error && answer && (
          <Banner tone="danger" title="Analytics could not be read" action={current.refused ? undefined : tryAgain}>
            {current.error} The numbers below are from the last read.
          </Banner>
        )}

        {!answer && current?.error ? (
          <EmptyState
            icon={<AlertTriangle size={20} aria-hidden />}
            title="Could not read the analytics"
            description={current.refused ? current.error : `${current.error} Try again in a moment.`}
            action={current.refused ? undefined : tryAgain}
          />
        ) : !answer || !trend ? (
          <div className={s.loading} aria-busy="true" aria-label="Reading the analytics">
            <Skeleton height={86} />
            <Skeleton height={190} />
          </div>
        ) : (
          <>
            <MetricStrip metrics={tiles} minTileWidth={170} />
            {insight && insightOn && (
              <Banner
                tone="info"
                title={insight.title}
                onDismiss={() => setInsightOn(false)}
                action={<Button size="sm" asChild><Link href={outboundHref('shippingRules')}>Open shipping rules</Link></Button>}
              >
                {insight.text} {insight.note}
              </Banner>
            )}
            <div className={s.grid}>
              <Card className={s.span} header="Shipments per day" description={trend.sub} headingLevel={3}>
                <ShipmentsChart key={days} view={trend} />
              </Card>
            </div>
          </>
        )}
      </div>
    </OutboundFrame>
  )
}
