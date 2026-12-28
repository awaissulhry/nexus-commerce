'use client'

/**
 * Insights › Buyers in numbers: who comes back, what they spend, and where they are. New build of 25 December 2026 with the parts of the
 * four tabs beside it; every number, chart and column of the page before is here. A failed read keeps what was read before.
 */
import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'next/navigation'
import { InsightsHeader, readFilterState } from '@/components/insights'
import { formatCurrency, formatDay, formatNum, formatPct } from '@/components/insights/format'
import { Banner, EmptyState, MetricStrip, ProgressBar, SummaryTable } from '@/design-system/components'
import { BarList } from '@/design-system/charts/bar-list'
import { Button, Skeleton } from '@/design-system/primitives'
import { useOrderEventsRefresh } from '@/hooks/use-order-events-refresh'
import { fileUrl } from '@/lib/file-url'
import Link from '@/lib/workspaces/Link'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { useRead } from '../../channels/_lib/api'
import { BUYER_KINDS } from '../../customers/segments/groupsModel'
import { COUNTRY_NAMES } from '../../_shared/app-nav'
import { Box } from '../_parts/parts'
import { cohortView, filterQuery, shareStep, type CustomerReport, type TopCustomer } from '../_lib/oldReports'
import f from '../_parts/insights.module.css'
import c from '../_parts/reports.module.css'

const kindWord = (key: string | null) => BUYER_KINDS.find((one) => one.value === key)?.label ?? key ?? '—'
const BEST: PlainColumn<TopCustomer>[] = [
  { id: 'who', head: 'Buyer', grow: 1.6, min: 220, phone: 'title', by: (b) => b.name ?? b.email, draw: (b) => <span className={c.two}><Link className={c.link} href={`/orders/buyers?buyer=${encodeURIComponent(b.id)}`}>{b.name ?? b.email}</Link>{b.name && <small>{b.email}</small>}</span> },
  { id: 'spent', head: 'Spent in all', width: 130, number: true, first: 'desc', by: (b) => b.totalSpent, draw: (b) => formatCurrency(b.totalSpent, 'EUR') },
  { id: 'orders', head: 'Orders', width: 90, number: true, by: (b) => b.totalOrders, draw: (b) => formatNum(b.totalOrders) },
  { id: 'kind', head: 'Kind of buyer', width: 160, by: (b) => kindWord(b.rfmLabel), draw: (b) => kindWord(b.rfmLabel) },
  { id: 'last', head: 'Last order', width: 130, by: (b) => b.lastOrderAt, draw: (b) => (b.lastOrderAt ? formatDay(b.lastOrderAt) : '—') },
]
const nobody = <EmptyState title="No buyers in this time" />

export function BuyersInNumbers() {
  const params = useSearchParams(), text = params?.toString() ?? '', filter = useMemo(() => readFilterState(new URLSearchParams(text)), [text]), query = filterQuery(filter)
  const read = useRead<CustomerReport>(`/insights/customers?${query}`, 60_000), r = read.data, reload = read.reload, again = useCallback(() => { void reload() }, [reload])
  useOrderEventsRefresh(again)
  const cohort = useMemo(() => r && cohortView(r.cohort), [r])
  const t = r?.totals, money = (t?.revenueNew ?? 0) + (t?.revenueReturning ?? 0), old = money > 0 ? ((t?.revenueReturning ?? 0) / money) * 100 : null
  return (
    <div className={f.page}>
      <InsightsHeader title="Buyers in numbers" description="Who comes back, what they spend, and where they are." filterState={filter} refreshing={read.reading} onRefresh={again} onExport={() => window.open(fileUrl(`/api/insights/customers?${query}&format=csv`), '_blank')} />
      {read.error && <Banner tone="danger" title={r ? 'Could not read again. You see what was read before.' : 'Buyers in numbers could not be read'} action={<Button size="sm" onClick={again}>Try again</Button>}>{read.error}</Banner>}
      {!r && !read.error && <><Skeleton height={84} /><Skeleton height={260} /><Skeleton height={260} /></>}
      {r && t && <>
        <MetricStrip size="sm" metrics={[
          { label: 'Buyers in this time', value: formatNum(t.activeCustomers) }, { label: 'New', value: formatNum(t.newCustomers) }, { label: 'Came back', value: formatNum(t.returningCustomers) },
          { label: 'Bought again', value: formatPct(t.repeatRatePct) }, { label: 'One buyer brings', value: formatCurrency(t.avgLifetimeValue, 'EUR'), hint: 'in all their orders' },
          { label: 'Orders of one buyer', value: t.avgOrdersPerCustomer === null ? '—' : t.avgOrdersPerCustomer.toFixed(2), hint: 'in this time' },
          { label: 'The best 10 %', value: t.concentrationTop10Pct === null ? '—' : formatPct(t.concentrationTop10Pct * 100), hint: 'bring this part of the sales' },
        ]} />
        <div className={c.three}>
          <Box title="Kinds of buyers" sub="By their last order, how often and how much">
            {r.rfm.length ? <BarList label="Buyers of each kind" format={formatNum} items={r.rfm.map((one) => ({ id: one.key, label: kindWord(one.key), sub: formatCurrency(one.totalSpend, 'EUR'), value: one.count }))} /> : nobody}
          </Box>
          <Box title="What a buyer has spent in all" sub="Number of buyers">
            {r.ltvBands.length ? <BarList label="Buyers by what they spent" format={formatNum} items={r.ltvBands.map((one) => ({ id: one.bandKey, label: one.label, sub: formatCurrency(one.totalSpendCents / 100, 'EUR'), value: one.count }))} /> : nobody}
          </Box>
          <Box title="New and old buyers" sub="Their part of the sales">
            {old === null ? nobody : <div className={c.parts}>{[{ label: 'Bought before', value: t.revenueReturning, share: old }, { label: 'New', value: t.revenueNew, share: 100 - old }].map((one) => (
              <div key={one.label}><span><b>{one.label}</b><b>{formatCurrency(one.value, 'EUR')}</b></span><ProgressBar ariaLabel={`${one.label}: part of the sales`} value={one.share} tone="unknown" /><small>{formatPct(one.share)} of the sales</small></div>
            ))}</div>}
          </Box>
        </div>
        <Box title="Who comes back" sub="One row for the buyers of one month: how many of them bought again 1, 2, 3 … months later">
          {cohort?.rows.length ? <div className={c.scroll}><SummaryTable label="Who comes back" widths={['110px', '76px']} columns={['First order in', 'Buyers', ...cohort.columns]} align={['left', ...Array.from({ length: cohort.columns.length + 1 }, () => 'right' as const)]}
            rows={cohort.rows.map((one, i) => ({ id: one.month, cells: [one.month, formatNum(one.buyers), ...cohort.data[i].map((v, n) => (v === null ? <span key={n} className={c.share} title="Not yet">·</span> : <span key={n} className={c.share} data-step={shareStep(v)}>{v.toFixed(0)} %</span>))] }))} /></div> : nobody}
        </Box>
        <div className={c.wideFirst}>
          <Box title="Best buyers" sub="The 25 that spent most in all" pad={false}><PlainList inCard label="Best buyers" noun={['buyer', 'buyers']} rows={r.topCustomers} rowId={(b) => b.id} columns={BEST} empty={nobody} /></Box>
          <Box title="Markets" sub="Sales of each market">
            {r.byGeography.length ? <BarList label="Sales of each market" format={(v) => formatCurrency(v, 'EUR')} items={r.byGeography.map((one) => ({ id: one.marketplace, label: COUNTRY_NAMES[one.marketplace] ?? one.marketplace, sub: `${formatNum(one.customers)} buyers`, value: one.revenue }))} /> : nobody}
          </Box>
        </div>
      </>}
    </div>
  )
}
