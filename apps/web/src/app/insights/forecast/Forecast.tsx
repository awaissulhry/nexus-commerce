'use client'

/**
 * Insights › Forecast: what will sell in the next 90 days, what runs out, and how good the forecast was. New build of 25 December 2026;
 * every number, chart and column of the page before is here. The choice of a period is gone, because it changed nothing: a forecast
 * always begins today. The name of a product opened an address that did not exist; now it opens the product in the list.
 */
import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'next/navigation'
import { InsightsHeader, readFilterState } from '@/components/insights'
import { formatCurrency, formatNum, formatPct } from '@/components/insights/format'
import { DayBars } from '@/design-system/charts/day-bars'
import { Banner, EmptyState, MetricStrip, SummaryTable } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useOrderEventsRefresh } from '@/hooks/use-order-events-refresh'
import { fileUrl } from '@/lib/file-url'
import Link from '@/lib/workspaces/Link'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { useRead } from '../../channels/_lib/api'
import { Box } from '../_parts/parts'
import { dayOf, filterQuery, forecastDays, goneTone, signalWords, wayWords, type ForecastReport, type ForecastRow } from '../_lib/oldReports'
import f from '../_parts/insights.module.css'
import c from '../_parts/reports.module.css'

const none = <span className={f.quiet}>—</span>
const COLUMNS: PlainColumn<ForecastRow>[] = [
  { id: 'name', head: 'Product', grow: 1.6, min: 220, phone: 'title', by: (r) => r.productName ?? r.sku, draw: (r) => <span className={c.two}><Link className={c.link} href={`/products?search=${encodeURIComponent(r.sku)}`}>{r.productName ?? r.sku}</Link><small className={c.mono}>{r.sku}</small></span> },
  { id: 'd30', head: '30 days', width: 140, number: true, help: 'Pieces; in brackets the lowest and the highest expected', by: (r) => r.forecast30, draw: (r) => <>{formatNum(r.forecast30)} <small className={f.quiet}>({r.lower30}–{r.upper30})</small></> },
  { id: 'd60', head: '60 days', width: 90, number: true, by: (r) => r.forecast60, draw: (r) => formatNum(r.forecast60) },
  { id: 'd90', head: '90 days', width: 90, number: true, by: (r) => r.forecast90, draw: (r) => formatNum(r.forecast90) },
  { id: 'sales', head: 'Sales, 30 days', width: 124, number: true, by: (r) => r.projectedRevenue30, draw: (r) => formatCurrency(r.projectedRevenue30, 'EUR') },
  { id: 'stock', head: 'Available', width: 96, number: true, by: (r) => r.available, draw: (r) => formatNum(r.available) },
  { id: 'gone', head: 'Gone in', width: 110, number: true, by: (r) => r.daysToStockout, draw: (r) => { const tone = goneTone(r.daysToStockout); return r.daysToStockout === null ? none : <span className={tone ? c[tone] : undefined}>{Math.round(r.daysToStockout)} days</span> } },
  { id: 'with', head: 'Counted in', grow: 0.8, min: 130, help: 'What the forecast took into account beside the sales', draw: (r) => (r.signalsActive.length ? <span className={c.tags}>{r.signalsActive.map((one) => <Tag key={one}>{signalWords(one)}</Tag>)}</span> : none) },
]
const notYet = <EmptyState title="No forecast yet" description="It is made in the night." />

export function Forecast() {
  const params = useSearchParams(), text = params?.toString() ?? '', filter = useMemo(() => readFilterState(new URLSearchParams(text)), [text]), query = filterQuery({ ...filter, window: 'today', from: null, to: null })
  const read = useRead<ForecastReport>(`/insights/forecast?${query}`, 60_000), r = read.data, reload = read.reload, again = useCallback(() => { void reload() }, [reload])
  useOrderEventsRefresh(again)
  const days = useMemo(() => r && forecastDays(r.trend), [r]), a = r?.accuracyOverall
  return (
    <div className={f.page}>
      <InsightsHeader title="Forecast" description="What will sell in the next 90 days, what runs out, and how good the forecast was." noPeriod filterState={filter} refreshing={read.reading} onRefresh={again} onExport={() => window.open(fileUrl(`/api/insights/forecast?${query}&format=csv`), '_blank')} />
      {read.error && <Banner tone="danger" title={r ? 'Could not read again. You see what was read before.' : 'The forecast could not be read'} action={<Button size="sm" onClick={again}>Try again</Button>}>{read.error}</Banner>}
      {!r && !read.error && <><Skeleton height={84} /><Skeleton height={200} /><Skeleton height={300} /></>}
      {r && a && days && <>
        <MetricStrip size="sm" metrics={[
          { label: 'Pieces, next 30 days', value: formatNum(r.totals.forecast30), hint: `${formatNum(r.totals.skuCount)} sizes` }, { label: 'Next 60 days', value: formatNum(r.totals.forecast60) }, { label: 'Next 90 days', value: formatNum(r.totals.forecast90) },
          { label: 'Sales, next 30 days', value: formatCurrency(r.totals.projectedRevenue30, 'EUR') }, { label: 'Sizes that run out', value: formatNum(r.totals.stockoutRiskCount), hint: 'in less than 21 days', accent: r.totals.stockoutRiskCount ? 'var(--nds-danger)' : undefined },
          { label: 'Forecast was wrong by', value: formatPct(a.mape), hint: a.rowCount ? `${formatPct(a.withinBandPct)} inside the expected range` : 'nothing to compare yet' },
        ]} />
        <Box title="Pieces for each day, next 90 days" sub="8 of 10 times the truth of a day is between its lowest and its highest number">
          {days.length ? <DayBars label="Pieces expected for each day" days={days} start={dayOf(days[0].id)} end={dayOf(days[days.length - 1].id)} height={150} /> : notYet}
        </Box>
        {r.stockoutWatch.length > 0 && <Box title="Runs out soon" sub="Gone in 21 days or less when they sell as expected" pad={false}><PlainList inCard label="Runs out soon" noun={['size', 'sizes']} rows={r.stockoutWatch} rowId={(one) => one.sku} columns={COLUMNS} size={25} empty={null} /></Box>}
        <Box title="What will sell most" sub="Most pieces in the next 30 days first" pad={false}><PlainList inCard label="What will sell most" noun={['size', 'sizes']} rows={r.topSkus} rowId={(one) => one.sku} columns={COLUMNS} size={25} empty={notYet} /></Box>
        <div className={c.pair}>
          <Box title="How good was it?" sub="The last 30 days: the forecast beside what really sold">
            <SummaryTable label="How good was the forecast" columns={['What', 'Number']} rows={[
              { id: 'n', cells: ['Days and sizes compared', formatNum(a.rowCount)] }, { id: 'w', cells: ['Wrong by, on average', <b key="w">{formatPct(a.mape)}</b>] },
              { id: 'p', cells: ['Pieces beside it, on average', a.rowCount ? a.meanAbsError.toLocaleString('en-GB') : none] }, { id: 'r', cells: ['Inside the expected range', a.rowCount ? formatPct(a.withinBandPct) : none] },
            ]} />
          </Box>
          <Box title="How good is each way to calculate?" sub="New products, the average of the last weeks, and the season">
            {r.accuracyByModel.length ? <SummaryTable label="Each way to calculate" columns={['Way', 'Compared', 'Wrong by', 'Inside the range']} align={['left', 'right', 'right', 'right']} widths={['40%']} rows={r.accuracyByModel.map((one) => ({ id: one.modelRegime, cells: [wayWords(one.modelRegime), formatNum(one.rowCount), formatPct(one.mape), formatPct(one.withinBandPct)] }))} />
              : <EmptyState title="Nothing to compare yet" description="It is worked out in the night." />}
          </Box>
        </div>
      </>}
    </div>
  )
}
