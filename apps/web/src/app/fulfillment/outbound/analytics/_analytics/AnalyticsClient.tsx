'use client'

/**
 * Outbound › Analytics (`/fulfillment/outbound/analytics`, plan U13; boards O29Analytics, O29AnalyticsPhone): how fast we
 * ship, how often we are late and what labels cost, over the last 7, 30 or 90 days.
 *
 *   Header   held Export CSV (Coming later: the read has no CSV export) · Refresh; neither on a phone (the phone board has none)
 *   Top      the window switch (7 · 30 · 90 days, `?days=` in the address) and the window's Rome days
 *   Tiles    Shipped · Median time to ship · Late rate · Average label cost (estimated) · Shipments with a cost: each with
 *            the change against the window before and its readings per day as a sparkline (visual pass, board O29)
 *   Banner   the server's cost check ("Cost check", Open shipping rules), dismissable
 *   Cards    Shipments per day (DS DayBars stacked on time / late; press a day for its numbers) across; then
 *            `AnalyticsTables.tsx`: Time to ship · Carriers · On time · Label cost by source · Packed by.
 *
 * Two reads, together: GET /api/fulfillment/outbound/analytics?days=N and ?days=2N — the second only for the window
 * before (the double window minus this one). On open, on a window switch and on Refresh (no live feed, R3 §3). A failed
 * second read only drops the deltas. The words and the maths are in `analyticsModel.ts` (tested).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Download, RefreshCw } from 'lucide-react'
import { Banner, Card, EmptyState, MetricStrip, useNarrow, type Metric } from '@/design-system/components'
import { DayBars } from '@/design-system/charts/day-bars'
import { Button, InfoTip, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { outboundHref } from '../../_lib/outboundRoutes'
import {
  ESTIMATED_TIP, EXPORT_HELD, PAGE_SUB, PAGE_SUB_PHONE, PAGE_TITLE, analyticsUrl, costInsight, dayDetail, daysQuery, parseDays,
  previousTotals, readFailedWords, tilesFor, trendView, windowOptions, windowWords, type AnalyticsAnswer, type AnalyticsDays,
} from './analyticsModel'
import { AnalyticsTables } from './AnalyticsTables'
import s from './analytics.module.css'

const ANALYTICS_PATH = outboundHref('analytics')

/** The "estimated" tag with its reason, reached by Tab and read as "estimated: …" (the Outbound TipTag pattern). */
function EstimatedTag() {
  return (
    <InfoTip tip={ESTIMATED_TIP}>
      <span className="nds-tag-tip" tabIndex={0} role="note" aria-label={`estimated: ${ESTIMATED_TIP}`}>
        <Tag tone="warning">estimated</Tag>
      </span>
    </InfoTip>
  )
}
const WINDOW_OPTIONS = windowOptions()

interface Loaded {
  days: AnalyticsDays
  answer: AnalyticsAnswer | null
  /** The same read over twice the days (the window before); null when it failed. */
  double: AnalyticsAnswer | null
  error: string | null
  /** The read was refused (403): no Try again. */
  refused: boolean
  /** When the answer was read (the window's dates). */
  readAt: number
}

/** After a failed read: the last numbers of this window with the time they were read, else none (read now). */
function keptOrNone(prev: Loaded | null, want: AnalyticsDays): Pick<Loaded, 'days' | 'answer' | 'double' | 'readAt'> {
  return prev?.days === want && prev.answer
    ? { days: want, answer: prev.answer, double: prev.double, readAt: prev.readAt }
    : { days: want, answer: null, double: null, readAt: Date.now() }
}

/** The window before: a failure only drops the deltas. */
async function readDouble(days: number, signal: AbortSignal): Promise<AnalyticsAnswer | null> {
  try {
    const res = await fetch(`${getBackendUrl()}${analyticsUrl(days * 2)}`, { cache: 'no-store', signal })
    return res.ok ? (await res.json() as AnalyticsAnswer) : null
  } catch {
    return null
  }
}

export default function AnalyticsClient() {
  const router = useRouter()
  const phone = useNarrow()
  const days = parseDays(useSearchParams()?.get('days'))
  const daysRef = useRef(days)
  daysRef.current = days

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [insightOn, setInsightOn] = useState(true)
  const abort = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    const want = daysRef.current
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    try {
      const doublePromise = readDouble(want, controller.signal)
      const res = await fetch(`${getBackendUrl()}${analyticsUrl(want)}`, { cache: 'no-store', signal: controller.signal })
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null
        if (controller.signal.aborted) return
        const error = readFailedWords(res.status, body?.error ?? null)
        // A failed refresh keeps the numbers it has (and says so).
        setLoaded((prev) => ({ ...keptOrNone(prev, want), error, refused: res.status === 403 }))
        return
      }
      const [answer, double] = await Promise.all([res.json() as Promise<AnalyticsAnswer>, doublePromise])
      if (controller.signal.aborted) return
      setLoaded({ days: want, answer, double, error: null, refused: false, readAt: Date.now() })
    } catch (e) {
      if (controller.signal.aborted) return
      const error = e instanceof Error ? e.message : 'The analytics read did not answer.'
      setLoaded((prev) => ({ ...keptOrNone(prev, want), error, refused: false }))
    }
  }, [])

  useEffect(() => { void load() }, [days, load])
  // A dismissed cost check comes back with another window; a pressed day is let go.
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => { setInsightOn(true); setPicked(null) }, [days])
  useEffect(() => () => abort.current?.abort(), [])

  const pickDays = useCallback((value: string) => {
    router.replace(`${ANALYTICS_PATH}${daysQuery(parseDays(value))}`, { scroll: false })
  }, [router])

  const current = loaded?.days === days ? loaded : null
  const answer = current?.answer ?? null
  const double = current?.double ?? null
  const tiles = useMemo<Metric[]>(() => (answer ? tilesFor(answer, previousTotals(answer, double)) : []).map((t) => ({
    label: t.estimated
      ? <>{t.label} <EstimatedTag /></>
      : t.label,
    value: t.value,
    hint: t.hint || undefined,
    accent: t.hot ? 'var(--nds-danger)' : undefined,
    delta: t.delta ? { value: t.delta.value, tone: t.delta.tone } : undefined,
    trend: t.trend ?? undefined,
  })), [answer, double])
  const trend = useMemo(() => (answer ? trendView(answer) : null), [answer])
  const pickedDay = picked ? answer?.trend.find((d) => d.date === picked) ?? null : null
  const insight = useMemo(() => (answer ? costInsight(answer) : null), [answer])

  const tryAgain = <Button size="sm" onClick={() => void load()}>Try again</Button>

  return (
    <OutboundFrame
      title={PAGE_TITLE}
      subtitle={phone ? PAGE_SUB_PHONE : PAGE_SUB}
      actions={(
        <>
          {!phone && (
            <Button size="sm" heldReason={EXPORT_HELD}>
              <Download size={13} aria-hidden /> Export CSV <Tag tone="neutral">Coming later</Tag>
            </Button>
          )}
          {!phone && (
            <Button size="sm" onClick={() => void load()}>
              <RefreshCw size={13} aria-hidden /> Refresh
            </Button>
          )}
        </>
      )}
    >
      <div className={s.page}>
        <div className={s.top}>
          <SegmentedControl size="sm" ariaLabel="Window" options={WINDOW_OPTIONS} value={String(days)} onChange={pickDays} />
          {answer && current && <span className={s.muted}>{windowWords(answer)}</span>}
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
                tone={insight.tone}
                title={insight.title}
                onDismiss={() => setInsightOn(false)}
                action={<Button size="sm" asChild><Link href={outboundHref('shippingRules')}>Open shipping rules</Link></Button>}
              >
                {insight.text} {insight.note}
              </Banner>
            )}
            <div className={s.grid}>
              <Card className={s.span} header="Shipments per day" description={trend.sub} headingLevel={3}>
                <DayBars
                  key={days}
                  label={trend.label}
                  days={trend.days}
                  start={trend.start}
                  end={trend.end}
                  height={phone ? 120 : 140}
                  keys={[
                    { id: 'onTime', label: 'On time', tone: 'cat-1' },
                    { id: 'late', label: 'Late', tone: 'bad' },
                    ...(trend.hasNone ? [{ id: 'none', label: 'No ship-by', tone: 'neutral' as const }] : []),
                  ]}
                  onPick={setPicked}
                  active={picked}
                  labels={{ idle: trend.foot }}
                />
                {pickedDay && <p className={s.foot} aria-live="polite">{dayDetail(pickedDay)}</p>}
              </Card>
              <AnalyticsTables answer={answer} phone={phone} />
            </div>
          </>
        )}
      </div>
    </OutboundFrame>
  )
}
