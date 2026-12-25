'use client'

import { useCallback, useEffect, useState } from 'react'
import { useOrderEventsRefresh as useInsightsLiveRefresh } from '@/hooks/use-order-events-refresh'
import Link from '@/lib/workspaces/Link'
import { useSearchParams } from 'next/navigation'
import { ChevronLeft, Sparkles, Target, ZapOff } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import {
  InsightsHeader,
  KPICard,
  TableWithSparkline,
  TrendChart,
  formatCurrency,
  formatNum,
  formatPct,
  readFilterState,
  trendColor,
  type InsightsFilterState,
  type TableColumn,
} from '@/components/insights'
import { cn } from '@/lib/utils'
import { getBackendUrl } from '@/lib/backend-url'
import { fileUrl } from '@/lib/file-url'

interface ForecastTrendPoint {
  date: string
  forecast: number
  lower80: number
  upper80: number
}

interface ForecastSkuRow {
  sku: string
  productName: string | null
  brand: string | null
  forecast30: number
  forecast60: number
  forecast90: number
  lower30: number
  upper30: number
  projectedRevenue30: number
  available: number
  daysToStockout: number | null
  needsReorder: boolean
  signalsActive: string[]
  modelRegime: string | null
}

interface AccuracyBucket {
  modelRegime: string
  rowCount: number
  mape: number | null
  meanAbsError: number
  withinBandPct: number
}

interface ForecastReport {
  generatedAt: string
  horizonStart: string
  horizonEnd: string
  totals: {
    forecast30: number
    forecast60: number
    forecast90: number
    projectedRevenue30: number
    stockoutRiskCount: number
    skuCount: number
  }
  trend: ForecastTrendPoint[]
  topSkus: ForecastSkuRow[]
  stockoutWatch: ForecastSkuRow[]
  accuracyOverall: AccuracyBucket
  accuracyByModel: AccuracyBucket[]
}

/** How a forecast was calculated, in words; the server sends codes. */
const WAY_WORDS: Record<string, string> = { COLD_START: 'New product, few sales', TRAILING_MEAN_FALLBACK: 'Average of the last weeks', TRAILING_MEAN: 'Average of the last weeks', HOLT_LINEAR: 'With the trend', HOLT_WINTERS: 'With trend and season' }

function buildQuery(state: InsightsFilterState): URLSearchParams {
  const p = new URLSearchParams()
  if (state.window) p.set('window', state.window)
  if (state.from) p.set('from', state.from)
  if (state.to) p.set('to', state.to)
  if (state.compare) p.set('compare', state.compare)
  if (state.channels.length) p.set('channels', state.channels.join(','))
  if (state.markets.length) p.set('markets', state.markets.join(','))
  if (state.brands.length) p.set('brands', state.brands.join(','))
  return p
}

export default function ForecastClient() {
  const params = useSearchParams()
  const filterState = readFilterState(
    new URLSearchParams(params?.toString() ?? ''),
  )
  const [report, setReport] = useState<ForecastReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  // AL.1 — live refresh on order events (debounced 2s)
  const bumpNonce = useCallback(() => setNonce((n) => n + 1), [])
  useInsightsLiveRefresh(bumpNonce)

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (report) setRefreshing(true)
      try {
        const qs = buildQuery(filterState).toString()
        const res = await fetch(
          `${getBackendUrl()}/api/insights/forecast?${qs}`,
          { credentials: 'include' },
        )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json: ForecastReport = await res.json()
        if (!cancelled) {
          setReport(json)
          setError(null)
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed')
      } finally {
        if (!cancelled) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    }
    load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    filterState.window,
    filterState.from,
    filterState.to,
    filterState.compare,
    filterState.channels.join(','),
    filterState.markets.join(','),
    filterState.brands.join(','),
    nonce,
  ])

  function downloadCsv() {
    const qs = buildQuery(filterState)
    qs.set('format', 'csv')
    window.open(
      fileUrl(`/api/insights/forecast?${qs.toString()}`),
      '_blank',
    )
  }

  const rowColumns: TableColumn<ForecastSkuRow>[] = [
    {
      key: 'sku',
      label: 'SKU',
      align: 'left',
      accessor: (r) => (
        <Link
          href={`/products/${encodeURIComponent(r.sku)}`}
          className="font-mono text-[11px] hover:text-blue-600"
        >
          {r.sku}
        </Link>
      ),
      format: 'text',
      width: '120px',
    },
    {
      key: 'name',
      label: 'Name',
      align: 'left',
      accessor: (r) => (
        <span className="block truncate max-w-[200px]" title={r.productName ?? ''}>
          {r.productName ?? '—'}
        </span>
      ),
      format: 'text',
    },
    {
      key: 'f30',
      label: '30 days',
      align: 'right',
      accessor: (r) => (
        <span className="tabular-nums">
          <span className="font-semibold">{formatNum(r.forecast30)}</span>
          <span className="text-[10px] text-tertiary ml-1">
            ({r.lower30}–{r.upper30})
          </span>
        </span>
      ),
      format: 'text',
      width: '140px',
    },
    {
      key: 'f60',
      label: '60 days',
      align: 'right',
      accessor: (r) => r.forecast60,
      format: 'number',
      width: '70px',
    },
    {
      key: 'f90',
      label: '90 days',
      align: 'right',
      accessor: (r) => r.forecast90,
      format: 'number',
      width: '70px',
    },
    {
      key: 'revenue',
      label: 'Sales, 30 days',
      align: 'right',
      accessor: (r) => r.projectedRevenue30,
      format: 'currency',
    },
    {
      key: 'stock',
      label: 'Stock',
      align: 'right',
      accessor: (r) => r.available,
      format: 'number',
      width: '70px',
    },
    {
      key: 'dts',
      label: 'Gone in',
      align: 'right',
      accessor: (r) =>
        r.daysToStockout == null ? '—' : (
          <span
            className={cn(
              'tabular-nums',
              r.daysToStockout < 7
                ? 'text-rose-600 dark:text-rose-400 font-bold'
                : r.daysToStockout < 21
                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                  : '',
            )}
          >
            {Math.round(r.daysToStockout)} days
          </span>
        ),
      format: 'text',
      width: '90px',
    },
    {
      key: 'signals',
      label: 'Counted in',
      align: 'left',
      accessor: (r) =>
        r.signalsActive.length === 0 ? (
          <span className="text-tertiary">—</span>
        ) : (
          <div className="flex items-center gap-0.5 flex-wrap">
            {r.signalsActive.map((s) => (
              <span
                key={s}
                className="inline-flex items-center px-1 py-0.5 rounded text-[9px] font-mono bg-sunken text-link"
                title={`${s} signal applied`}
              >
                {s}
              </span>
            ))}
          </div>
        ),
      format: 'text',
      width: '110px',
    },
  ]

  return (
    <div className="p-4 md:px-6">
      <div className="mb-2">
        <Link
          href="/insights"
          className="inline-flex items-center gap-1 text-xs text-tertiary hover:text-primary"
        >
          <ChevronLeft className="w-3 h-3" />
          Insights
        </Link>
      </div>
      <InsightsHeader
        title="Forecast"
        description="What will sell in the next 90 days, what runs out, and how good the forecast was."
        filterState={filterState}
        refreshing={refreshing}
        onRefresh={() => setNonce((n) => n + 1)}
        onExport={downloadCsv}
        exportLabel="Export CSV"
      />

      {error && (
        <div className="mb-4 rounded-md border border-rose-200 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
        <KPICard
          label="Pieces, next 30 days"
          value={report ? formatNum(report.totals.forecast30) : loading ? '…' : '—'}
          accent="emerald"
        />
        <KPICard
          label="Next 60 days"
          value={report ? formatNum(report.totals.forecast60) : loading ? '…' : '—'}
          accent="blue"
        />
        <KPICard
          label="Next 90 days"
          value={report ? formatNum(report.totals.forecast90) : loading ? '…' : '—'}
          accent="violet"
        />
        <KPICard
          label="Sales, next 30 days"
          value={
            report
              ? formatCurrency(report.totals.projectedRevenue30, 'EUR')
              : loading
                ? '…'
                : '—'
          }
          accent="emerald"
        />
        <KPICard
          label="Sizes that run out"
          value={
            report ? formatNum(report.totals.stockoutRiskCount) : loading ? '…' : '—'
          }
          accent="rose"
          invertDelta
          secondary="in less than 21 days"
        />
        <KPICard
          label="Forecast was wrong by"
          value={
            report?.accuracyOverall.mape != null
              ? formatPct(report.accuracyOverall.mape)
              : loading
                ? '…'
                : '—'
          }
          accent="amber"
          invertDelta
          secondary={
            report?.accuracyOverall.withinBandPct != null
              ? `${formatPct(report.accuracyOverall.withinBandPct)} inside the expected range`
              : undefined
          }
        />
      </div>

      <Card
        title="Pieces per day, next 90 days"
        description="The dashed lines: 8 of 10 days end between them"
        className="mb-3"
        noPadding
      >
        <div className="p-4">
          {report && report.trend.length > 0 ? (
            <TrendChart
              data={report.trend.map((p) => ({
                date: p.date,
                forecast: p.forecast,
                lower80: p.lower80,
                upper80: p.upper80,
              }))}
              series={[
                {
                  key: 'upper80',
                  label: 'Highest expected',
                  color: trendColor(2),
                  dashed: true,
                  format: 'number',
                },
                {
                  key: 'forecast',
                  label: 'Forecast',
                  color: trendColor(0),
                  format: 'number',
                },
                {
                  key: 'lower80',
                  label: 'Lowest expected',
                  color: trendColor(2),
                  dashed: true,
                  format: 'number',
                },
              ]}
              variant="area"
              height={280}
              showLegend
            />
          ) : (
            <div className="h-[280px] flex items-center justify-center text-tertiary text-sm">
              {loading
                ? 'Reading…'
                : 'No forecast yet. It is made in the night.'}
            </div>
          )}
        </div>
      </Card>

      {report && report.stockoutWatch.length > 0 && (
        <Card
          title={
            <span className="inline-flex items-center gap-1.5">
              <ZapOff className="w-4 h-4 text-rose-500" />
              Runs out soon
            </span>
          }
          description="Gone in 21 days or less when they sell as expected"
          className="mb-3"
        >
          <TableWithSparkline
            rows={report.stockoutWatch}
            columns={rowColumns}
            currency="EUR"
            rowKey={(r) => r.sku}
            dense
          />
        </Card>
      )}

      <Card
        title="What will sell most"
        description="Most pieces in the next 30 days first"
        className="mb-3"
      >
        {report ? (
          <TableWithSparkline
            rows={report.topSkus}
            columns={rowColumns}
            currency="EUR"
            rowKey={(r) => r.sku}
            dense
            emptyLabel="No forecast yet"
          />
        ) : (
          <div className="text-sm text-tertiary py-6 text-center">
            {loading ? 'Reading…' : ''}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Card
          title={
            <span className="inline-flex items-center gap-1.5">
              <Target className="w-4 h-4 text-blue-500" />
              How good was it? Last 30 days
            </span>
          }
          description="The forecast beside what really sold"
        >
          {report ? (
            <dl className="space-y-1.5 text-sm">
              <Row
                label="Days and sizes compared"
                value={formatNum(report.accuracyOverall.rowCount)}
              />
              <Row
                label="Wrong by, on average"
                value={
                  report.accuracyOverall.mape != null
                    ? formatPct(report.accuracyOverall.mape)
                    : '—'
                }
                bold
              />
              <Row
                label="Pieces beside it, on average"
                value={`${formatNum(report.accuracyOverall.meanAbsError)} pieces`}
              />
              <Row
                label="Inside the expected range"
                value={formatPct(report.accuracyOverall.withinBandPct)}
              />
            </dl>
          ) : (
            <div className="text-sm text-tertiary py-6 text-center">
              {loading ? 'Reading…' : ''}
            </div>
          )}
        </Card>

        <Card
          title={
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-tertiary" />
              How good is each way to calculate?
            </span>
          }
          description="New products, the average of the last weeks, and the season"
        >
          {report && report.accuracyByModel.length > 0 ? (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-default">
                  <th className="text-left text-[11px] uppercase tracking-wider font-medium text-tertiary px-2 py-1.5">
                    Way
                  </th>
                  <th className="text-right text-[11px] uppercase tracking-wider font-medium text-tertiary px-2 py-1.5">
                    Compared
                  </th>
                  <th className="text-right text-[11px] uppercase tracking-wider font-medium text-tertiary px-2 py-1.5">
                    Wrong by
                  </th>
                  <th className="text-right text-[11px] uppercase tracking-wider font-medium text-tertiary px-2 py-1.5">
                    Inside the range
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.accuracyByModel.map((row) => (
                  <tr
                    key={row.modelRegime}
                    className="border-b border-subtle last:border-b-0"
                  >
                    <td className="px-2 py-1.5">
                      {WAY_WORDS[row.modelRegime] ?? row.modelRegime}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatNum(row.rowCount)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {row.mape != null ? formatPct(row.mape) : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {formatPct(row.withinBandPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="text-sm text-tertiary py-6 text-center">
              {loading ? 'Reading…' : 'Nothing to compare yet. It is worked out in the night.'}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}

function Row({
  label,
  value,
  bold,
}: {
  label: string
  value: string
  bold?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-subtle last:border-b-0 py-1">
      <dt className="text-tertiary">{label}</dt>
      <dd
        className={cn(
          'tabular-nums',
          bold
            ? 'font-semibold text-primary'
            : 'text-secondary',
        )}
      >
        {value}
      </dd>
    </div>
  )
}
