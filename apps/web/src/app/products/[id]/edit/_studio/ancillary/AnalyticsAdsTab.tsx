'use client'

/**
 * Performance (master scope): sales, stock, quality, reviews, prices and ads of the whole product — for a family, of its
 * variants together. One channel's own page is `ScopedPerformance`.
 *
 * Two facts decide how it reads:
 *   - Sales, stock and prices are kept per VARIANT. The server sums them for a family (`product-analytics.service.ts`);
 *     ads are kept per variant ASIN and are read per product, so a family names the way to each variant instead.
 *   - Three reads feed the page (figures, daily trend, ads). Each says its own failure in its own place with "Try again":
 *     a failed ads read never says "No ads are running", a failed trend never says "not enough days".
 */
import { useCallback, useEffect, useMemo, useState } from 'react'

import { Card, MetricStrip, PerformanceGraph, type ChartSeries } from '@/design-system/components'
import { NexusGrid, numericColumn } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Pill } from '@/design-system/primitives'
import type { ColDef } from '@/design-system/grid'
import { channelLabel } from '@/app/listings/_readiness/marketChips'

// One error client for the whole lane. Deliberately not a second copy: `apiGet` already turns a
// non-JSON body, a network failure and a server message into one discriminated result, and two
// copies of that logic drift.
import { apiGet, type ApiResult } from '../images/api'
import { useStudioProduct, useStudioScope } from '../contracts'
import { adsHeadline, adsQuery, money, readAds, readEfficiency, termCurrency } from './analytics/readAds'
import {
  marketWords, moneyText, readAvailable, readDaysOfInventory, readPriceRows, readReviews, readSales, readStockoutRisk, readTrend, stockSplit,
  type PriceRowReading,
} from './analytics/readAnalytics'
import type { AdCampaign, AdSearchTerm, AnalyticsPayload, ChannelSales, ProductAdsPayload, TrendPoint } from './analytics/types'
import { PerformancePage, PerformanceSkeleton, ReadFailed, revenueTile, TABLE_MAX, VariantsCard } from './performanceParts'
import styles from './analytics.module.css'
import { ScopedPerformance } from './ScopedPerformance'

/** Tall enough to read a dozen rows at a glance, short enough that the page stays navigable. */
const GRID_HEIGHT = 460

/** Hoisted, not inline: an object literal in JSX is a new identity every render, and AG re-runs its whole column model for
 *  each one (`check-grid-option-identity`). */
const DEFAULT_COL_DEF = { sortable: true, resizable: true } as const

const CHANNEL_COLUMNS: Column<ChannelSales>[] = [
  { key: 'channel', label: 'Channel', sortable: true, sortValue: (r) => channelLabel(r.channel), render: (r) => channelLabel(r.channel) },
  { key: 'market', label: 'Market', sortable: true, sortValue: (r) => marketWords(r.marketplace), render: (r) => marketWords(r.marketplace) },
  { key: 'units', label: 'Units sold', numeric: true, sortable: true, sortValue: (r) => r.units, render: (r) => r.units.toLocaleString('en-GB') },
  { key: 'orders', label: 'Orders', numeric: true, sortable: true, sortValue: (r) => r.orders, render: (r) => r.orders.toLocaleString('en-GB') },
  { key: 'revenue', label: 'Revenue', numeric: true, sortable: true, sortValue: (r) => r.revenue, render: (r) => moneyText(r.revenue, r.currency) },
]

/** The Buy box column is drawn only when Nexus has read one: a column of "none read" on every row says nothing. */
const priceColumns = (withBuyBox: boolean): Column<PriceRowReading>[] => [
  { key: 'channel', label: 'Channel', render: (r) => r.channel },
  { key: 'market', label: 'Market', render: (r) => r.market },
  { key: 'listing', label: 'Listing', render: (r) => r.listing },
  { key: 'price', label: 'Price', numeric: true, render: (r) => r.price },
  ...(withBuyBox ? [{ key: 'buyBox', label: 'Buy box', numeric: true, render: (r: PriceRowReading) => r.buyBox ?? 'Not read' }] : []),
]

const UNITS: ChartSeries = { key: 'units', label: 'Units sold per day', color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar' }
const AVERAGE: ChartSeries = { key: 'average', label: 'Average of 7 days', color: 'var(--nds-viz-cat-2)', axis: 'left' }

function Efficiency({ row }: { row: { spendCents: number; adSalesCents: number; acos: number | null } }) {
  const e = readEfficiency(row)
  // "No sales" is the worst outcome on the table and must not look like the best — so it is a
  // warning, never a dash and never "0%".
  if (e.kind === 'spentNoSales') return <Pill tone="warning">{e.label}</Pill>
  if (e.kind === 'noSpend') return <span className="nds-muted">{e.label}</span>
  return <span>{e.label}</span>
}

export function AnalyticsAdsTab() {
  const { scope } = useStudioScope()
  return scope === 'master' ? <ProductPerformance /> : <ScopedPerformance />
}

/** The three answers of one window, together, so the numbers on screen always belong to one choice of days. */
interface Answers {
  days: string
  figures: ApiResult<{ analytics: AnalyticsPayload }>
  trend: ApiResult<{ trend: TrendPoint[] }>
  ads: ApiResult<ProductAdsPayload>
}

function ProductPerformance() {
  const product = useStudioProduct()
  const { locale } = useStudioScope()
  const [days, setDays] = useState('30')
  const [answers, setAnswers] = useState<Answers | null>(null)
  const [nonce, setNonce] = useState(0)
  const retry = useCallback(() => setNonce((n) => n + 1), [])
  const [settled, setSettled] = useState<string | null>(null)
  const key = `${days}:${nonce}`

  useEffect(() => {
    const controller = new AbortController()
    const window = Number(days)
    void Promise.all([
      apiGet<{ analytics: AnalyticsPayload }>(`/api/products/${product.id}/analytics?days=${window}`, controller.signal),
      apiGet<{ trend: TrendPoint[] }>(`/api/products/${product.id}/analytics/trend?days=${window}`, controller.signal),
      apiGet<ProductAdsPayload>(`/api/advertising/product-ads?${adsQuery({ productId: product.id, sku: product.sku, asin: product.asin, windowDays: window })}`, controller.signal),
    ]).then(([figures, trend, ads]) => {
      if (controller.signal.aborted) return
      setAnswers({ days, figures, trend, ads })
      setSettled(key)
    })
    return () => controller.abort()
  }, [product.id, product.sku, product.asin, days, key])

  const analytics = answers?.figures.ok ? answers.figures.data?.analytics ?? null : null
  const sales = useMemo(() => (analytics ? readSales(analytics) : null), [analytics])
  const trend = useMemo(() => readTrend(answers?.trend.ok ? answers.trend.data?.trend ?? [] : []), [answers])
  const priceRows = useMemo(() => (analytics ? readPriceRows(analytics.pricing) : []), [analytics])
  const pricesWithBuyBox = priceRows.some((r) => r.buyBox !== null)
  const pricing = useMemo(() => priceColumns(pricesWithBuyBox), [pricesWithBuyBox])
  const ads = useMemo(() => readAds(answers?.ads.ok ? answers.ads.data ?? null : null, answers && !answers.ads.ok ? answers.ads.message : null), [answers])
  const variantHref = useCallback((id: string) => `/products/${encodeURIComponent(id)}/edit/studio?tab=analytics${locale ? `&locale=${encodeURIComponent(locale)}` : ''}`, [locale])

  const campaignColumns = useMemo<ColDef<AdCampaign>[]>(() => [
    { field: 'name', headerName: 'Campaign', flex: 1, minWidth: 220 },
    { field: 'marketplace', headerName: 'Market', width: 105 },
    { field: 'status', headerName: 'Status', width: 115, valueFormatter: (p) => sentence(p.value as string | null) },
    { field: 'impressions', headerName: 'Impressions', width: 140, ...numericColumn },
    { field: 'clicks', headerName: 'Clicks', width: 105, ...numericColumn },
    { field: 'orders', headerName: 'Orders', width: 105, ...numericColumn },
    {
      headerName: 'Spend', width: 120, ...numericColumn,
      valueGetter: (p) => (p.data ? p.data.spendCents / 100 : 0),
      valueFormatter: (p) => money(Math.round((p.value as number) * 100), p.data?.currencyCode ?? null),
    },
    {
      headerName: 'Ad sales', width: 120, ...numericColumn,
      valueGetter: (p) => (p.data ? p.data.adSalesCents / 100 : 0),
      valueFormatter: (p) => money(Math.round((p.value as number) * 100), p.data?.currencyCode ?? null),
    },
    {
      headerName: 'ACOS', width: 110, ...numericColumn,
      // 🔴 Sorts on a number but renders the reading: a null ACOS with real spend is "No sales",
      // which is not 0% and must not sort as though it were the best row in the table.
      valueGetter: (p) => (p.data && p.data.spendCents > 0 && p.data.adSalesCents <= 0
        ? Number.POSITIVE_INFINITY
        : p.data?.acos ?? null),
      cellRenderer: (p: { data?: AdCampaign }) => (p.data ? <Efficiency row={p.data} /> : null),
    },
  ], [])

  const campaigns = ads.campaigns
  const termColumns = useMemo<ColDef<AdSearchTerm>[]>(() => [
    { field: 'query', headerName: 'Search term', flex: 1, minWidth: 240 },
    { field: 'matchType', headerName: 'Match', width: 105, valueFormatter: (p) => sentence(p.value as string | null) },
    { field: 'marketplace', headerName: 'Market', width: 105 },
    { field: 'impressions', headerName: 'Impressions', width: 140, ...numericColumn },
    { field: 'clicks', headerName: 'Clicks', width: 105, ...numericColumn },
    { field: 'orders', headerName: 'Orders', width: 105, ...numericColumn },
    {
      headerName: 'Spend', width: 120, ...numericColumn,
      valueGetter: (p) => (p.data ? p.data.spendCents / 100 : 0),
      valueFormatter: (p) => money(Math.round((p.value as number) * 100), p.data ? termCurrency(p.data, campaigns) : null),
    },
    {
      headerName: 'ACOS', width: 110, ...numericColumn,
      valueGetter: (p) => (p.data && p.data.spendCents > 0 && p.data.adSalesCents <= 0
        ? Number.POSITIVE_INFINITY
        : p.data?.acos ?? null),
      cellRenderer: (p: { data?: AdSearchTerm }) => (p.data ? <Efficiency row={p.data} /> : null),
    },
  ], [campaigns])

  const inventory = analytics?.inventory
  const available = readAvailable(inventory?.totalAvailable)
  const cover = readDaysOfInventory(inventory?.daysOfInventory ?? null)
  const risk = readStockoutRisk(inventory?.stockoutRisk ?? '')
  const reviews = readReviews(analytics?.reviews)
  const family = (analytics?.variantCount ?? 0) > 0
  const split = inventory ? stockSplit(inventory.ownAvailable, inventory.amazonAvailable) : null

  return (
    <PerformancePage title="Performance · all channels" days={days} onDays={setDays} reading={answers !== null && settled !== key}>
      {!answers && <PerformanceSkeleton />}
      {answers && !answers.figures.ok && <ReadFailed what="Sales, stock and prices could not be read" reason={answers.figures.message} onRetry={retry} />}
      {answers?.figures.ok && !analytics && <ReadFailed what="Sales, stock and prices are not known" reason="The server sent no numbers for this product. That is not a zero." onRetry={retry} />}

      {analytics && <>
        <Card header="Sales" headingLevel={3} description={family ? `This product and its ${analytics.variantCount} ${analytics.variantCount === 1 ? 'variant' : 'variants'}, on every channel.` : 'This product, on every channel.'}>
          {sales?.kind === 'measured' ? (
            <div className={styles.stack}>
              <MetricStrip size="sm" metrics={[
                { label: 'Units sold', value: sales.units.toLocaleString('en-GB'), hint: `${sales.avgDailyUnits.toFixed(1)} a day` },
                { label: 'Revenue', ...revenueTile(sales.revenue) },
                { label: 'Orders', value: sales.orders.toLocaleString('en-GB') },
                { label: 'Days out of stock', value: sales.stockoutDays === null ? 'Not known' : sales.stockoutDays, hint: family && sales.stockoutDays ? 'at least one variant' : undefined },
              ]} />
              {answers && !answers.trend.ok
                ? <ReadFailed what="The sales per day could not be read" reason={answers.trend.message} onRetry={retry} />
                : trend.empty
                  ? <p className={styles.note}>There are not enough days with a sale to draw a chart.</p>
                  : <PerformanceGraph data={trend.rows} xKey="day" left={UNITS} right={AVERAGE} height={200} />}
              <DataGrid size="sm" ariaLabel="Sales per channel and market" rows={analytics.sales.byChannel} rowKey={(r) => `${r.channel}:${r.marketplace ?? ''}`} columns={CHANNEL_COLUMNS} maxHeight={TABLE_MAX} />
            </div>
          ) : <p className={styles.text}>{sales?.note}</p>}
        </Card>

        <div className={styles.row}>
          <Card header="Stock" headingLevel={3}>
            <MetricStrip size="sm" metrics={[
              { label: 'Available', value: available.text, hint: available.known ? split ?? undefined : 'Nexus has no stock count for it' },
              { label: 'Lasts about', value: cover.text, hint: cover.known ? 'at this speed of sale' : 'needs sales and stock' },
              { label: 'Risk to run out', value: <Pill tone={risk.tone}>{risk.label}</Pill> },
            ]} />
          </Card>
          <Card header="Quality" headingLevel={3}>
            {analytics.quality.latestScore === null
              ? <p className={styles.text}>Nexus has no quality score for this product yet.</p>
              : <MetricStrip size="sm" metrics={[{ label: 'Latest score', value: analytics.quality.latestScore, hint: 'of 100' },
                ...(analytics.quality.byChannel.length > 1 ? analytics.quality.byChannel.map((c) => ({ label: channelLabel(c.channel), value: c.score ?? 'Not known' })) : [])]} />}
          </Card>
          <Card header="Reviews" headingLevel={3}>
            {reviews.empty
              ? <p className={styles.text}>There are no reviews of this product in Nexus.</p>
              : <MetricStrip size="sm" metrics={reviews.stats.map((row) => ({ label: row.label, value: row.value }))} />}
          </Card>
        </div>

        <VariantsCard rows={analytics.variants} hrefOf={variantHref} days={answers!.days} showStock />

        <Card header="Prices" headingLevel={3} description={family ? 'From the lowest to the highest variant, on each listing.' : 'On each listing of this product.'}>
          {priceRows.length === 0
            ? <p className={styles.text}>This product is not listed anywhere yet, so there is no price.</p>
            : <div className={styles.stack}>
              <DataGrid size="sm" ariaLabel="Prices per listing" rows={priceRows} rowKey={(r) => r.key} columns={pricing} maxHeight={TABLE_MAX} />
              {!pricesWithBuyBox && <p className={styles.note}>Nexus has read no buy box price in the last 7 days.</p>}
            </div>}
        </Card>
      </>}

      {answers && <Card header="Ads" headingLevel={3} headerAction={ads.hasAds ? <span className={styles.pills}>
        <Pill tone="neutral">{campaigns.length} {campaigns.length === 1 ? 'campaign' : 'campaigns'}</Pill>
        {ads.spendingNothingBack > 0 && <Pill tone="warning">{ads.spendingNothingBack} sold nothing</Pill>}
      </span> : undefined}>
        <div className={styles.stack}>
          {ads.failed !== null
            ? <ReadFailed what="The ads could not be read" reason={`${adsHeadline(ads)} ${ads.failed}`} onRetry={retry} />
            : <p className={styles.text}>{adsHeadline(ads, { isParent: product.isParent })}</p>}
          {ads.hasAds && ads.money.map((m) => (
            <MetricStrip key={m.currency ?? 'unknown'} metrics={[
              { label: 'Spend', value: money(m.spendCents, m.currency) },
              { label: 'Ad sales', value: money(m.adSalesCents, m.currency) },
              { label: 'ACOS', value: m.acos === null ? 'No sales' : `${m.acos.toFixed(1)}%` },
              ...(ads.summary && ads.money.length === 1 ? [{ label: 'Ads', value: ads.summary.productAdCount.toLocaleString('en-GB') }] : []),
            ]} />
          ))}
          {campaigns.length > 0 && <>
            <h4 className={styles.subhead}>Campaigns</h4>
            {/* A height, not `autoHeight`: 74 campaigns measured 3,675 px and pushed the rest of the page out of reach. */}
            <NexusGrid<AdCampaign> rowData={campaigns} columnDefs={campaignColumns} height={GRID_HEIGHT} defaultColDef={DEFAULT_COL_DEF} />
          </>}
          {ads.searchTerms.length > 0 && <>
            <h4 className={styles.subhead}>Top search terms</h4>
            <NexusGrid<AdSearchTerm> rowData={ads.searchTerms} columnDefs={termColumns} domLayout="autoHeight" defaultColDef={DEFAULT_COL_DEF} />
          </>}
        </div>
      </Card>}
    </PerformancePage>
  )
}

/** `ENABLED` → `Enabled`: a code is not a word on a screen. */
const sentence = (code: string | null | undefined) => (code ? code.charAt(0).toUpperCase() + code.slice(1).toLowerCase().replace(/_/g, ' ') : '—')
