/**
 * RPT.3 — the report registry: one declarative spec per runnable report.
 *
 * Two rules this file exists to enforce, both from the RPT plan's consistency
 * guarantees (docs/2026-08-04-ads-reporting-rpt.md §4.3):
 *
 * 1. ONE METRIC REGISTRY. ACOS is defined once, here, as SQL. Every caller — the
 *    grid, the totals row, and (RPT.4) the CSV and XLSX writers — runs that same
 *    expression. There is no second definition anywhere that could drift.
 *
 * 2. DERIVED METRICS ARE COMPUTED, NEVER SUMMED. ACOS, CTR, CPC, ROAS and CVR are
 *    ratios: summing them across rows is meaningless, and averaging them is wrong
 *    (it weights a 3-impression row equally with a 30,000-impression one). Each is
 *    expressed as an aggregate over the underlying sums, so it stays correct at
 *    every grouping AND in the totals row, which is computed by running the same
 *    expressions over the whole filtered set rather than by folding the page.
 */

import { MARKETPLACE_ID_TO_CODE } from '../../utils/marketplace-code.js'
import { excludeAmsDailySql } from '../ads-core/ams-daily.js'
import { SQP_ROWS_ONCE } from './sqp-once.js'

/** How the client should render a value. The server never formats. */
export type ColumnFormat = 'text' | 'date' | 'int' | 'money' | 'pct' | 'ratio' | 'hour'

export interface ColumnMeta {
  /** The one who asks may not see it: it is empty in every row, and that is no missing number. */
  hidden?: boolean
  id: string
  label: string
  kind: 'dimension' | 'metric'
  format: ColumnFormat
  align: 'left' | 'right'
  /** Longer explanation surfaced as a header tooltip. */
  help?: string
}

interface Dimension extends ColumnMeta {
  kind: 'dimension'
  /** SQL expression producing the value; also used verbatim in GROUP BY. */
  sql: string
}

interface Metric extends ColumnMeta {
  kind: 'metric'
  /** Aggregate SQL. Must be valid both grouped and ungrouped (totals). */
  sql: string
}

/**
 * Which direction is an improvement — used ONLY to colour a period-over-period
 * delta. Spend is deliberately `null`: spending more is neither good nor bad on
 * its own, and painting it red would editorialise. ACOS and CPC are 'lower',
 * everything else 'higher'. Getting this wrong is worse than omitting it — a
 * green +20% ACOS actively misleads.
 */
export type BetterWhen = 'higher' | 'lower' | null
export const METRIC_DIRECTION: Record<string, BetterWhen> = {
  impressions: 'higher', clicks: 'higher', sales: 'higher', orders: 'higher',
  units: 'higher', purchases: 'higher', roas: 'higher', ctr: 'higher', cvr: 'higher',
  volume: 'higher', impressionsBrand: 'higher', clicksBrand: 'higher',
  purchasesBrand: 'higher', impressionShare: 'higher', clickShare: 'higher',
  cartAddShare: 'higher', purchaseShare: 'higher', topOfSearchIS: 'higher',
  netProductSales: 'higher', netProceedsTotal: 'higher', unitsOrdered: 'higher',
  awarenessIndex: 'higher', considerationIndex: 'higher', salesIndex: 'higher',
  brandCustomers: 'higher', addToCarts: 'higher', customerConversionRate: 'higher',
  // BM.1 — Brand Metrics. Only OUR figures get a direction; the category median
  // and top performers deliberately get none, because a rising category median is
  // neither our win nor our loss and colouring it would say otherwise. A missing
  // key resolves to null in the summary service, which is the safe default.
  highValueCustomers: 'higher', brandedSearchesAndDetailPageViews: 'higher',
  newToBrandCustomerRate: 'higher',
  engagedShopperRateLow: 'higher', engagedShopperRateHigh: 'higher',
  roeAddToCarts: 'higher', roeBrandCustomers: 'higher', roeHighValueCustomers: 'higher',
  roeViewedDetailPage: 'higher', roeBrandedSearchesAndDetailPageViews: 'higher',
  // Deliberately absent, not overlooked: `viewedDetailPageOnly` and
  // `brandedSearchesOnly` count shoppers who engaged and went NO FURTHER. More of
  // them is reach without conversion — genuinely ambiguous, and this file's own
  // rule is that guessing a direction is worse than omitting one.
  // SPC.2 — same-SKU sales rising is good; HALO is deliberately null. Halo revenue
  // is real, but more of it is not automatically better: it can equally mean the ad
  // is failing to sell the product it advertises. Same reasoning as the two
  // Brand Metrics counters above — guessing a direction is worse than omitting one.
  salesSameSku: 'higher', ordersSameSku: 'higher', unitsSameSku: 'higher',
  sameSkuShare: 'higher', budget: null, budgetUsed: null, salesHalo: null,
  acos: 'lower', cpc: 'lower', feesTotal: 'lower', costOfGoodsSold: 'lower',
  cost: null, adsTotal: null,
}

/**
 * Shared ads metrics over a table exposing impressions / clicks / costMicros /
 * sales7dCents / orders7d / units7d. `t` is the aliased table.
 *
 * NULL rather than 0 on a zero denominator: a campaign with no clicks has an
 * UNDEFINED CPC, not a CPC of nothing. Rendering it as €0.00 would read as
 * "free clicks" and pollute any sort.
 */
/**
 * SPC.2 — the three attribution windows beyond 7 days, as ordinary columns.
 *
 * Amazon returns sales, orders and units at 1, 7, 14 and 30 days on the same row.
 * These are added as SELECTABLE COLUMNS rather than by re-pointing what `sales`
 * means: the default reading of this report stays the 7-day figure, so every saved
 * report, scheduled email and shared link written before today still means exactly
 * what it meant. Turning the window into a control that re-points `sales`, `acos`
 * and the rest is a deliberate, visible change to what a number on screen means,
 * and it is the operator's call to make rather than one to slip in here.
 *
 * 🔴 No COALESCE on any of them. These columns are nullable with no default
 * precisely so that "not requested for this row" stays distinguishable from
 * "Amazon said zero" — 1,092 campaign rows predate Amazon's 95-day retention wall
 * and can never be filled, and they must read as an em-dash rather than as a month
 * of zero sales.
 */
const WINDOWS = [
  { w: '1d', label: '1-day', sales: 'sales1dCents', orders: 'orders1d', units: 'units1d',
    same: 'salesSameSku1dCents', sameOrders: 'ordersSameSku1d', sameUnits: 'unitsSameSku1d' },
  { w: '14d', label: '14-day', sales: 'sales14dCents', orders: 'orders14d', units: 'units14d',
    same: 'salesSameSku14dCents', sameOrders: 'ordersSameSku14d', sameUnits: 'unitsSameSku14d' },
  { w: '30d', label: '30-day', sales: 'sales30dCents', orders: 'orders30d', units: 'units30d',
    same: 'salesSameSku30dCents', sameOrders: 'ordersSameSku30d', sameUnits: 'unitsSameSku30d' },
] as const

/**
 * Exported so the drill-down hierarchy can reuse the SAME expressions rather than declare a
 * second ACOS. It is already parameterised by table alias, which is the whole reason it can be
 * shared: any query that aliases the fact table `p` gets byte-identical arithmetic to the report
 * grid, the totals row and the export. One metric registry is an engine invariant — a tree whose
 * ACOS disagreed with the report's would be two definitions wearing one name.
 */
export function coreMetrics(t: string, opts: { units?: boolean } = {}): Metric[] {
  const cost = `SUM(${t}."costMicros")::numeric / 1000000.0`
  const sales = `SUM(COALESCE(${t}."sales7dCents", 0))::numeric / 100.0`
  const clicks = `SUM(${t}."clicks")::numeric`
  const imps = `SUM(${t}."impressions")::numeric`
  const orders = `SUM(COALESCE(${t}."orders7d", 0))::numeric`
  const m = (id: string, label: string, format: ColumnFormat, sql: string, help?: string): Metric =>
    ({ id, label, kind: 'metric', format, align: 'right', sql, help })

  const out: Metric[] = [
    m('impressions', 'Impressions', 'int', `SUM(${t}."impressions")::bigint`),
    m('clicks', 'Clicks', 'int', `SUM(${t}."clicks")::bigint`),
    m('cost', 'Spend', 'money', cost),
    m('sales', 'Sales', 'money', sales, 'Attributed sales in the 7-day window.'),
    m('orders', 'Orders', 'int', `SUM(COALESCE(${t}."orders7d", 0))::bigint`),
  ]
  if (opts.units !== false) {
    out.push(m('units', 'Units', 'int', `SUM(COALESCE(${t}."units7d", 0))::bigint`))
  }
  out.push(
    m('ctr', 'CTR', 'pct', `CASE WHEN ${imps} > 0 THEN ${clicks} / ${imps} END`, 'Clicks ÷ impressions.'),
    m('cpc', 'CPC', 'money', `CASE WHEN ${clicks} > 0 THEN (${cost}) / ${clicks} END`, 'Spend ÷ clicks.'),
    m('acos', 'ACOS', 'pct', `CASE WHEN (${sales}) > 0 THEN (${cost}) / (${sales}) END`,
      'Spend ÷ attributed sales. Undefined when there are no sales — shown as “—”, never 0%.'),
    m('roas', 'ROAS', 'ratio', `CASE WHEN (${cost}) > 0 THEN (${sales}) / (${cost}) END`, 'Sales ÷ spend.'),
    m('cvr', 'CVR', 'pct', `CASE WHEN ${clicks} > 0 THEN ${orders} / ${clicks} END`, 'Orders ÷ clicks.'),
  )
  return out
}

const dim = (
  id: string, label: string, sql: string, format: ColumnFormat = 'text', help?: string,
): Dimension => ({
  id, label, kind: 'dimension', format, align: format === 'int' || format === 'hour' ? 'right' : 'left', sql, help,
})

/**
 * BM.1 — a Brand Metrics value read out of the raw payload.
 *
 * `AmazonAdsBrandBuildingMetric.metrics` is a jsonb column holding Amazon's map
 * verbatim (the ingest keeps it whole so a new Amazon field needs no migration).
 * Eleven of its keys were promoted to typed columns; the other 37 have only ever
 * been storage. This is how the rest of them reach the registry without one.
 *
 * Two facts this depends on, both measured across all 117 production rows rather
 * than assumed:
 *   · the column is `jsonb`, so `->>` is available and cheap;
 *   · EVERY value is a numeric STRING ("12", "0.6668", "548.23") — zero
 *     exceptions — so `::numeric` cannot throw. See the contract note in
 *     ads-brand-metrics.service.ts, trap 1.
 *
 * Keys are our own constants and never request input, so interpolating them is
 * safe; nothing here can reach user text.
 */
const bmJson = (key: string) => `(p."metrics"->>'${key}')::numeric`

/**
 * BM.1 — one benchmarked figure: ours, the category median, and the category's
 * top performers. Amazon sends all three for the same metric, on the same row.
 *
 * ── Why the benchmark takes the SAME aggregate as the metric it benchmarks ────
 *
 * A window holds several weeks. Our own count is SUMmed across them, so the
 * comparable median is the SUM of the weekly medians — not their average, which
 * would compare eight weeks of ours against one week of theirs and report us
 * doing 8× better than we are. Rates and ratios average on both sides for the
 * same reason. The pairing is the point: whatever we do to our number, we do to
 * the two it is being read against.
 *
 * ── No COALESCE, deliberately ─────────────────────────────────────────────────
 *
 * `SUM(COALESCE(x, 0))` over rows that are ALL absent returns 0, and 0 is a real
 * value for every metric here — Amazon omits what it cannot compute. Coverage is
 * genuinely uneven (branded searches appear on 22 of 117 rows, brand customers on
 * 77), so a fabricated zero would be common rather than theoretical. Plain SUM
 * returns NULL, which the client renders as an em-dash.
 */
export interface BenchmarkTrio {
  /** Metric id stem. The median and top get `<id>Median` and `<id>Top`. */
  id: string
  label: string
  format: ColumnFormat
  agg: 'sum' | 'avg'
  /** SQL for OUR value — a promoted column where one exists, else the payload. */
  own: string
  /**
   * The key OUR value lives under in Amazon's raw `metrics` payload.
   *
   * `own` is SQL and reads the promoted column where one exists, because a typed column beats
   * a jsonb cast inside an aggregate. A consumer that already holds the row in JavaScript —
   * the node-safe brand endpoint does — needs the payload key instead, and deriving it from the
   * SQL string would be a second, guessable spelling of the same fact. Two of these keys break
   * Amazon's own pattern (see the notes on `topKey` below), which is exactly why neither side
   * may infer it.
   */
  ownKey: string
  /** Payload keys for the two benchmarks. */
  medianKey: string
  topKey: string
  help?: string
}

function benchmarkTrio(t: BenchmarkTrio): Metric[] {
  const agg = (expr: string) => (t.agg === 'sum' ? `SUM(${expr})` : `AVG(${expr})`)
  const cast = t.format === 'int' ? '::bigint' : ''
  const m = (id: string, label: string, sql: string, help?: string): Metric =>
    ({ id, label, kind: 'metric', format: t.format, align: 'right', sql, help })
  return [
    m(t.id, t.label, `${agg(t.own)}${cast}`, t.help),
    m(`${t.id}Median`, `${t.label} — category median`, `${agg(bmJson(t.medianKey))}${cast}`,
      `The median brand in this category node, as Amazon computes it. Context for “${t.label}”, not our own performance.`),
    m(`${t.id}Top`, `${t.label} — category top`, `${agg(bmJson(t.topKey))}${cast}`,
      `The category's top performers. Context for “${t.label}”, not our own performance.`),
  ]
}

/**
 * BM.1 — the thirteen benchmarked Brand Metrics figures.
 *
 * 🔴 Two of Amazon's key names break their own pattern, and both were verified
 * against all 117 rows rather than inferred. Guessing either produces a column
 * that is silently null forever:
 *   · add-to-carts' top performers is `addToCartsCategoryPerformers` — no "Top",
 *     unlike the other twelve.
 *   · detail-page ROE is `viewedDetailPageOnlyReturnOnEngagement` for ours but
 *     `viewedDetailPageROECategoryMedian` for the benchmark — the "Only" is
 *     dropped on the benchmark side.
 */
export const BRAND_BENCHMARKS: BenchmarkTrio[] = [
  // ── engagement and conversion ───────────────────────────────────────────────
  {
    id: 'addToCarts', label: 'Add to carts', format: 'int', agg: 'sum',
    own: 'p."addToCarts"',
    ownKey: 'addToCarts',
    medianKey: 'addToCartsCategoryMedian',
    topKey: 'addToCartsCategoryPerformers', // 🔴 not ...CategoryTopPerformers
  },
  {
    id: 'brandCustomers', label: 'Brand customers', format: 'int', agg: 'sum',
    own: 'p."brandCustomers"',
    ownKey: 'brandCustomers',
    medianKey: 'brandCustomersCategoryMedian',
    topKey: 'brandCustomersCategoryTopPerformers',
  },
  {
    id: 'highValueCustomers', label: 'High-value customers', format: 'int', agg: 'sum',
    own: 'p."highValueCustomers"',
    ownKey: 'highValueCustomers',
    medianKey: 'highValueCustomersCategoryMedian',
    topKey: 'highValueCustomersCategoryTopPerformers',
  },
  {
    id: 'viewedDetailPageOnly', label: 'Viewed detail page only', format: 'int', agg: 'sum',
    own: 'p."viewedDetailPageOnly"',
    ownKey: 'viewedDetailPageOnly',
    medianKey: 'viewedDetailPageCategoryMedian',
    topKey: 'viewedDetailPageCategoryTopPerformers',
    help: 'Shoppers who reached the detail page and went no further. More of them is not automatically better — it is reach without conversion.',
  },
  {
    id: 'brandedSearchesOnly', label: 'Branded searches only', format: 'int', agg: 'sum',
    own: 'p."brandedSearchesOnly"',
    ownKey: 'brandedSearchesOnly',
    medianKey: 'brandedSearchesCategoryMedian',
    topKey: 'brandedSearchesCategoryTopPerformers',
    help: 'Searched the brand and viewed nothing. Present on 22 of 117 rows — an em-dash here means Amazon sent no figure, not zero.',
  },
  {
    id: 'brandedSearchesAndDetailPageViews', label: 'Branded search + detail page', format: 'int', agg: 'sum',
    own: 'p."brandedSearchesAndDetailPageViews"',
    ownKey: 'brandedSearchesAndDetailPageViews',
    medianKey: 'brandedSearchesAndDetailPageViewsCategoryMedian',
    topKey: 'brandedSearchesAndDetailPageViewsCategoryTopPerformers',
  },
  {
    id: 'customerConversionRate', label: 'Customer CVR', format: 'pct', agg: 'avg',
    own: 'p."customerConversionRate"',
    ownKey: 'customerConversionRate',
    medianKey: 'customerConversionRateCategoryMedian',
    topKey: 'customerConversionRateCategoryTopPerformers',
  },
  {
    id: 'newToBrandCustomerRate', label: 'New-to-brand rate', format: 'pct', agg: 'avg',
    own: 'p."newToBrandCustomerRate"',
    ownKey: 'newToBrandCustomerRate',
    medianKey: 'newToBrandCustomerRateCategoryMedian',
    topKey: 'newToBrandCustomerRateCategoryTopPerformers',
    help: 'Share of brand customers who had not bought from the brand before. Brand-level, and unrelated to the ad-level new-to-brand fields, which are Sponsored Brands and Display only.',
  },

  // ── return on engagement ────────────────────────────────────────────────────
  // Ratios, so they average. Amazon sends own/median/top for five engagement
  // types; Helium 10's card shows two figures and no benchmark at all.
  {
    id: 'roeAddToCarts', label: 'ROE · add to carts', format: 'ratio', agg: 'avg',
    own: bmJson('addToCartsReturnOnEngagement'),
    ownKey: 'addToCartsReturnOnEngagement',
    medianKey: 'addToCartsROECategoryMedian',
    topKey: 'addToCartsROECategoryTopPerformers',
  },
  {
    id: 'roeBrandCustomers', label: 'ROE · brand customers', format: 'ratio', agg: 'avg',
    own: bmJson('brandCustomersReturnOnEngagement'),
    ownKey: 'brandCustomersReturnOnEngagement',
    medianKey: 'brandCustomersROECategoryMedian',
    topKey: 'brandCustomersROECategoryTopPerformers',
  },
  {
    id: 'roeHighValueCustomers', label: 'ROE · high-value customers', format: 'ratio', agg: 'avg',
    own: bmJson('highValueCustomersReturnOnEngagement'),
    ownKey: 'highValueCustomersReturnOnEngagement',
    medianKey: 'highValueCustomersROECategoryMedian',
    topKey: 'highValueCustomersROECategoryTopPerformers',
  },
  {
    id: 'roeViewedDetailPage', label: 'ROE · detail page views', format: 'ratio', agg: 'avg',
    own: bmJson('viewedDetailPageOnlyReturnOnEngagement'), // 🔴 "Only" on ours…
    ownKey: 'viewedDetailPageOnlyReturnOnEngagement',
    medianKey: 'viewedDetailPageROECategoryMedian',        // …and not on the benchmark
    topKey: 'viewedDetailPageROECategoryTopPerformers',
  },
  {
    id: 'roeBrandedSearchesAndDetailPageViews', label: 'ROE · branded search + detail page', format: 'ratio', agg: 'avg',
    own: bmJson('brandedSearchesAndDetailPageViewsReturnOnEngagement'),
    ownKey: 'brandedSearchesAndDetailPageViewsReturnOnEngagement',
    medianKey: 'brandedSearchesAndDetailPageViewsROECategoryMedian',
    topKey: 'brandedSearchesAndDetailPageViewsROECategoryTopPerformers',
  },
]

/**
 * BM.1 — shopper engagement rate, which Amazon sends as a BOUNDED RANGE.
 *
 * 🔴 It is not a point value and must never be rendered as one. Amazon gives a
 * lower and an upper bound for ours, for the category median and for the top
 * performers — six numbers. Averaging them into "2.5%" would invent a precision
 * Amazon deliberately withheld. Helium 10's own card reads "0-0%", which is the
 * same acknowledgement.
 *
 * 🔴 And these are ALREADY IN PERCENT UNITS — measured range 0 to 22.5 across
 * production rows, where a 0..1 rate could not exceed 1. So the format is
 * `ratio`, not `pct`: `pct` multiplies by 100 and would render 22.5 as 2,250%.
 * Every other rate in this spec (CVR, new-to-brand) IS 0..1 and correctly uses
 * `pct`. The two live side by side, which is exactly how a unit bug gets shipped.
 */
export const BRAND_BAND_KEYS = [
  ['engagedShopperRateLow', 'Shopper engagement rate — low (%)', 'engagedShopperRateLowerBound'],
  ['engagedShopperRateHigh', 'Shopper engagement rate — high (%)', 'engagedShopperRateUpperBound'],
  ['engagedShopperRateMedianLow', 'Shopper engagement — category median low (%)', 'engagedShopperRateCategoryMedianLowerBound'],
  ['engagedShopperRateMedianHigh', 'Shopper engagement — category median high (%)', 'engagedShopperRateCategoryMedianUpperBound'],
  ['engagedShopperRateTopLow', 'Shopper engagement — category top low (%)', 'engagedShopperRateCategoryTopPerformersLowerBound'],
  ['engagedShopperRateTopHigh', 'Shopper engagement — category top high (%)', 'engagedShopperRateCategoryTopPerformersUpperBound'],
] as const

/** The three composite scores Amazon publishes beside the benchmarks. Not percentiles — see BM.0. */
export const BRAND_INDEX_KEYS = ['awarenessIndex', 'considerationIndex', 'salesIndex'] as const

const ENGAGEMENT_BAND: Metric[] = (BRAND_BAND_KEYS).map(([id, label, key]) => ({
  id, label, kind: 'metric' as const, format: 'ratio' as const, align: 'right' as const,
  sql: `AVG(${bmJson(key)})`,
  help: 'Already a percentage — Amazon reports engagement as a bounded range, never a single figure.',
}))

export type { Metric }

export interface ReportSpec {
  id: string
  title: string
  /** FROM clause, including any joins. `p` is always the fact table. */
  from: string
  /** Date column used by the range filter, qualified. */
  dateCol: string
  /** A line can have one sum for several days: this is its last one. It counts only when all its days are chosen. */
  lastDayCol?: string
  /** What else must hold for a line in the chosen days: they come as they stand in the question (`$1::date`), or null when none are chosen. */
  whereIn?: (from: string | null, to: string | null) => string
  /** Marketplace column, qualified. Null when the table has none. */
  marketCol: string | null
  /** Ad-product column, qualified, when the table distinguishes them. */
  adProductCol: string | null
  /** Always-applied predicates (e.g. only campaign rows). */
  fixedWhere: string[]
  /** Columns the free-text search box matches against. */
  searchCols: string[]
  /**
   * RPX.1 — suppress the pinned Total row, with the reason stated in `noTotalsReason`.
   *
   * Only for grains where a whole-set aggregate is WRONG rather than merely coarse. Brand
   * Metrics is the one: its rows repeat the same brand-week at several category depths, so
   * every sum over them multiplies. Never set this to hide a slow query.
   */
  noTotals?: boolean
  noTotalsReason?: string
  dimensions: Dimension[]
  metrics: Metric[]
  /** Dimension ids forming the natural grain — the default grouping. */
  defaultGroupBy: string[]
  /** Column ids shown before the operator chooses. */
  defaultColumns: string[]
  defaultSort: { col: string; dir: 'asc' | 'desc' }
  /** Currency for money columns. Every Xavia ads table is EUR today. */
  currency: string
  /** False when rows are per-row aggregation windows rather than a time series. */
  timeSeries?: boolean
  /** One line a week: `dateCol` is the start of the week, and most days have none. */
  weekly?: boolean
  /**
   * The reports of Amazon that fill it (`reportTypeId`), null: the campaign reports. A day that one of them sent and that has no line is a
   * real zero, not a late day. Left out: nothing tells which days were sent, so only a day with a line is known.
   */
  readBy?: readonly string[] | null
}

/**
 * Marketplace, normalised in SQL.
 *
 * 183 placement rows store raw SP-API marketplace ids (A1PA6795UKMFR9 …) instead
 * of country codes. Folding them only for display would not be enough here: the
 * same column is the GROUP BY key and the filter target, so without this the
 * operator sees eight markets for four, and filtering to "DE" silently drops the
 * 121 rows filed under its raw id.
 *
 * The CASE is generated from the shared MARKETPLACE_ID_TO_CODE map, so it stays
 * in step with the rest of the app. Values are our own constants, never request
 * input, so interpolating them is safe.
 */
const MARKET_CASE_BODY = Object.entries(MARKETPLACE_ID_TO_CODE)
  .filter(([id]) => !id.includes('_')) // skip forward-compat alias keys
  .map(([id, code]) => `WHEN '${id}' THEN '${code}'`)
  .join(' ')

export function marketExpr(col: string): string {
  return `(CASE ${col} ${MARKET_CASE_BODY} ELSE UPPER(${col}) END)`
}

/**
 * D3 (2026-10-10) — Top-of-search IS over a group of rows: the impression-weighted average, computed by Nexus,
 * of the top-of-search impression share Amazon reports per campaign and day — the rule of placement-grid's
 * `weightedIS` (the plain mean only when no reading carries impressions). Rows with no reported share are left
 * out of both sides, never counted as 0. It was `MAX(...)`: the best single campaign-day in the range.
 */
function weightedTopOfSearchIsSql(t: string): string {
  const has = `${t}."topOfSearchIS" IS NOT NULL`
  return `CASE WHEN SUM(${t}."impressions") FILTER (WHERE ${has}) > 0`
    + ` THEN SUM(${t}."topOfSearchIS" * ${t}."impressions") FILTER (WHERE ${has})::numeric / SUM(${t}."impressions") FILTER (WHERE ${has})`
    + ` ELSE AVG(${t}."topOfSearchIS") END`
}
const TOS_IS_LABEL = 'Top-of-search IS (weighted avg, Nexus)'
const TOS_IS_HELP = 'Weighted avg (Nexus) of Amazon’s daily campaign shares: Amazon reports the top-of-search impression share per '
  + 'campaign and day; Nexus averages the days and campaigns in the row, weighted by impressions. Campaign level, not a '
  + 'keyword’s share. Days with no reported share are left out, never counted as 0.'

/**
 * D2 (2026-10-10) — the rows the Search Query Performance report reads: weekly (`reportPeriod = 'WEEK'`) ASIN
 * rows only, each carrying its query's market totals for that week as the MAX over the query's rows (`q…`), and
 * the key of that (market, week, query) as `qKey`. The market columns repeat on every ASIN row of a query, so a
 * plain SUM multiplied them by the number of our ASINs (volume ×N, every share ÷N); `onceSum` adds each
 * (market, week, query) total ONCE, at any grouping and in the totals row. The rows are the ones every page reads (sqp-once.ts).
 */
const SQP_FROM = `${SQP_ROWS_ONCE} p`
/** Σ over the distinct (market, week, query) keys in the group of that key's market total — each counted once. */
const onceSum = (col: string) => `(SELECT SUM(e.value::numeric) FROM jsonb_each_text(jsonb_object_agg(p."qKey", p."${col}")) e)`
const sqpShareSql = (ours: string, totalCol: string) =>
  `CASE WHEN ${onceSum(totalCol)} > 0 THEN SUM(p."${ours}")::numeric / ${onceSum(totalCol)} END`
const SQP_SHARE_HELP = (what: string) => `Computed by Nexus from Amazon’s weekly Brand Analytics counts: our ASINs’ ${what} ÷ the `
  + `query’s total ${what}, each query’s weekly total counted once. Empty when Amazon reported no total, never 0%. Two of our `
  + 'ASINs in one search both count, so a row over several ASINs is an upper bound.'

/** Campaign name resolved by externalCampaignId ALONE — see the AF-series rule. */
const CAMPAIGN_JOIN = 'LEFT JOIN "Campaign" c ON c."externalCampaignId" = p."entityId"'
const CAMPAIGN_JOIN_BY_FIELD = (field: string) =>
  `LEFT JOIN "Campaign" c ON c."externalCampaignId" = p."${field}"`

const DAILY = 'AmazonAdsDailyPerformance'

/**
 * SPC.2 — everything the widened spCampaigns request made readable.
 *
 * Only for the campaign report: the targeting, search-term and advertised-product
 * reports offer the same-SKU split too, but they are not requested yet, and a
 * column that is null on every row of a report teaches the operator that the page
 * is broken. They join when their own ingest does.
 *
 * The one derived pair worth stating plainly: Amazon offers no `otherSku` column at
 * campaign grain, so HALO is `total − sameSku`. That is a subtraction of two sums,
 * which stays correct at every grouping and in the totals row — unlike a ratio,
 * which has to be recomputed. `sameSkuShare` IS a ratio, so it is expressed over
 * the sums rather than averaged.
 */
function spcCampaignMetrics(t: string): Metric[] {
  const m = (id: string, label: string, format: ColumnFormat, sql: string, help?: string): Metric =>
    ({ id, label, kind: 'metric', format, align: 'right', sql, help })
  const money = (col: string) => `SUM(${t}."${col}")::numeric / 100.0`
  const count = (col: string) => `SUM(${t}."${col}")::bigint`

  const total7 = `SUM(${t}."sales7dCents")::numeric`
  const same7 = `SUM(${t}."salesSameSku7dCents")::numeric`

  const out: Metric[] = [
    // ── same-SKU vs halo, at the default 7-day window ───────────────────────
    m('salesSameSku', 'Sales · same SKU', 'money', money('salesSameSku7dCents'),
      'Sales of the product the ad actually advertises, 7-day window. The plain Sales column counts these AND anything else of ours the shopper bought.'),
    m('salesHalo', 'Sales · halo', 'money',
      `(SUM(${t}."sales7dCents") - SUM(${t}."salesSameSku7dCents"))::numeric / 100.0`,
      'Sales the ad led to of OTHER products of ours — total minus same-SKU. Real revenue, but a different decision from the advertised product selling.'),
    m('sameSkuShare', 'Same-SKU share', 'pct',
      `CASE WHEN ${total7} > 0 THEN ${same7} / ${total7} END`,
      'Share of attributed sales that were the advertised product. Recomputed from the underlying sums at every grouping, never averaged.'),
    m('ordersSameSku', 'Orders · same SKU', 'int', count('ordersSameSku7d')),
    m('unitsSameSku', 'Units · same SKU', 'int', count('unitsSameSku7d')),

    // ── Amazon's impression share, at campaign grain, averaged by Nexus (D3) ─
    m('topOfSearchIS', TOS_IS_LABEL, 'pct', weightedTopOfSearchIsSql(t), TOS_IS_HELP),

    // ── the campaign's settings on that day ─────────────────────────────────
    m('budget', 'Budget', 'money', `MAX(${t}."campaignBudgetCents")::numeric / 100.0`,
      'The daily budget as Amazon held it on that day — not today’s budget. MAX within a group because it is a per-day setting, not a quantity to add up.'),
    m('budgetUsed', 'Budget used', 'pct',
      `CASE WHEN SUM(${t}."campaignBudgetCents") > 0
            THEN (SUM(${t}."costMicros")::numeric / 10000.0) / SUM(${t}."campaignBudgetCents")::numeric END`,
      'Spend ÷ the budget in force that day, summed across the days in view. Computable over history for the first time — until now we could only compare today’s spend against today’s budget.'),
  ]

  // The other three windows. Generated so a fourth can never be added to one
  // measure and forgotten on the others.
  for (const w of WINDOWS) {
    out.push(
      m(`sales${w.w}`, `Sales · ${w.label}`, 'money', money(w.sales),
        `Attributed sales in the ${w.label} window. Empty on rows older than Amazon’s 95-day retention, which can never be filled.`),
      m(`orders${w.w}`, `Orders · ${w.label}`, 'int', count(w.orders)),
      m(`units${w.w}`, `Units · ${w.label}`, 'int', count(w.units)),
      m(`salesSameSku${w.w}`, `Sales · same SKU · ${w.label}`, 'money', money(w.same)),
    )
  }
  return out
}

/**
 * 🔴 AX2.3 — exclude the Marketing Stream's daily rows from every aggregate.
 *
 * Amazon Marketing Stream used to upsert the DAILY table as well as the hourly
 * one, under `profileId: 'ams'`, producing a second parallel set of rows for
 * campaign-days the report pipeline already owned. Ingestion stopped doing that
 * and the ~659 rows already written are excluded AT READ TIME rather than deleted,
 * via the `reportRunId` marker — five services already do this. **The reporting
 * engine never adopted it**, and it aggregates the same table.
 *
 * Measured on prod 2026-08-20, IT campaign report, 2026-05-21 → 2026-07-27:
 *   with the duplicates    5,501,397 impressions · €4,557.87 spend · €12,395.80 sales
 *   without them           3,846,669 impressions · €3,240.51 spend · €9,051.47 sales
 * — a **40% over-report of spend** and 37% of sales, on the report the whole console
 * is built from. 81 of those rows also carry NEGATIVE impressions (AMS sends
 * corrections as deltas), so they are not even a defensible second measurement.
 *
 * `IS DISTINCT FROM`, not `<>`: `reportRunId` is nullable and `NULL <> 'x'` is NULL,
 * which would silently drop every legitimate row that has no run id.
 */
const EXCLUDE_AMS_DAILY_SQL = excludeAmsDailySql('p')

function dailyPerfSpec(
  id: string, title: string, fixedWhere: string[], extraDims: Dimension[] = [],
): ReportSpec {
  return {
    id,
    title,
    from: `"${DAILY}" p ${CAMPAIGN_JOIN}`,
    dateCol: 'p."date"',
    marketCol: marketExpr('p."marketplace"'),
    adProductCol: 'p."adProduct"',
    fixedWhere: [...fixedWhere, EXCLUDE_AMS_DAILY_SQL],
    readBy: null,
    searchCols: ['c."name"', 'p."entityId"'],
    dimensions: [
      dim('date', 'Date', 'p."date"', 'date'),
      dim('campaign', 'Campaign', 'COALESCE(c."name", p."entityId")'),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
      dim('adProduct', 'Ad product', 'p."adProduct"'),
      dim('entityId', 'Amazon ID', 'p."entityId"'),
      ...extraDims,
    ],
    metrics: coreMetrics('p'),
    defaultGroupBy: ['campaign', 'marketplace'],
    defaultColumns: ['campaign', 'marketplace', 'impressions', 'clicks', 'cost', 'sales', 'orders', 'acos', 'roas'],
    defaultSort: { col: 'cost', dir: 'desc' },
    currency: 'EUR',
  }
}

export const REPORT_SPECS: Record<string, ReportSpec> = {
  campaign: (() => {
    const base = dailyPerfSpec('campaign', 'Campaign performance', [`p."entityType" = 'CAMPAIGN'`])
    return {
      ...base,
      // SPC.2 — the widened column set. `defaultColumns` is untouched, so the grid
      // opens exactly as it did; these are reached through Customize.
      metrics: [...base.metrics, ...spcCampaignMetrics('p')],
      dimensions: [
        ...base.dimensions,
        // The name and status Amazon sent for that day. The existing `campaign`
        // dimension resolves through a join to our own Campaign table and falls back
        // to the raw id for the 13.7% of rows we hold no campaign for; this one is
        // what Amazon itself called it, and it is also a historical fact — a campaign
        // renamed last week was still called something else in June.
        dim('campaignNameAmazon', 'Campaign (as Amazon named it)', 'p."entityName"', 'text',
          'The name on Amazon’s own row for that day, rather than the current name from our campaign table.'),
        dim('campaignStatusThen', 'Status (that day)', 'p."entityStatus"', 'text',
          'The campaign’s status on that day, not now. A campaign paused yesterday was still enabled last month.'),
      ],
      searchCols: [...base.searchCols, 'p."entityName"'],
    }
  })(),

  'advertised-product': {
    ...dailyPerfSpec('advertised-product', 'Advertised product performance', [`p."entityType" = 'PRODUCT_AD'`]),
    readBy: ['spAdvertisedProduct'],
    // Product ads carry no campaignId on the fact row, so resolve ASIN/SKU through
    // the locally-tracked ad instead.
    from: `"${DAILY}" p LEFT JOIN "AdProductAd" a ON a."id" = p."localEntityId"`,
    searchCols: ['a."asin"', 'a."sku"', 'p."entityId"'],
    dimensions: [
      dim('date', 'Date', 'p."date"', 'date'),
      dim('asin', 'ASIN', 'COALESCE(a."asin", p."entityId")'),
      dim('sku', 'SKU', 'a."sku"'),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
      dim('adProduct', 'Ad product', 'p."adProduct"'),
      dim('entityId', 'Amazon ad ID', 'p."entityId"'),
    ],
    defaultGroupBy: ['asin', 'marketplace'],
    defaultColumns: ['asin', 'sku', 'marketplace', 'impressions', 'clicks', 'cost', 'sales', 'orders', 'acos', 'roas'],
  },

  // RPT — targeting performance. Ingested via the spTargeting report; rows land
  // as entityType='AD_TARGET' joined to the local AdTarget by externalTargetId,
  // which is what makes the keyword TEXT (not just Amazon's id) reportable.
  targeting: {
    ...dailyPerfSpec('targeting', 'Targeting & keyword performance', [`p."entityType" = 'AD_TARGET'`]),
    readBy: ['spTargeting'],
    from: `"${DAILY}" p LEFT JOIN "AdTarget" t ON t."id" = p."localEntityId"`,
    searchCols: ['t."expressionValue"', 'p."entityId"'],
    dimensions: [
      dim('date', 'Date', 'p."date"', 'date'),
      dim('target', 'Target', 'COALESCE(t."expressionValue", p."entityId")'),
      dim('kind', 'Type', `COALESCE(t."kind", 'UNKNOWN')`, 'text',
        'KEYWORD, PRODUCT, AUTO … — an auto clause is generated by Amazon, not by us.'),
      dim('matchType', 'Match type', `COALESCE(t."expressionType", '—')`),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
      dim('entityId', 'Amazon target ID', 'p."entityId"'),
    ],
    defaultGroupBy: ['target', 'marketplace'],
    defaultColumns: ['target', 'kind', 'marketplace', 'impressions', 'clicks', 'cost', 'sales', 'orders', 'acos', 'roas'],
  },

  'sb-sd': {
    ...dailyPerfSpec('sb-sd', 'Sponsored Brands & Display', [
      `p."adProduct" IN ('SPONSORED_BRANDS', 'SPONSORED_DISPLAY')`,
    ]),
    defaultGroupBy: ['campaign', 'adProduct', 'marketplace'],
    defaultColumns: ['campaign', 'adProduct', 'marketplace', 'impressions', 'clicks', 'cost', 'sales', 'orders', 'acos'],
  },

  'search-term': {
    id: 'search-term',
    title: 'Search terms',
    from: `"AmazonAdsSearchTerm" p ${CAMPAIGN_JOIN_BY_FIELD('campaignId')}`,
    dateCol: 'p."date"',
    marketCol: marketExpr('p."marketplace"'),
    adProductCol: 'p."adProduct"',
    fixedWhere: [],
    readBy: ['spSearchTerm', 'sbSearchTerm'],
    searchCols: ['p."query"', 'c."name"'],
    dimensions: [
      dim('date', 'Date', 'p."date"', 'date'),
      dim('query', 'Search term', 'p."query"'),
      dim('campaign', 'Campaign', 'COALESCE(c."name", p."campaignId")'),
      dim('matchType', 'Match type', 'p."matchType"'),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
    ],
    metrics: coreMetrics('p', { units: false }),
    defaultGroupBy: ['query'],
    defaultColumns: ['query', 'matchType', 'impressions', 'clicks', 'cost', 'sales', 'orders', 'ctr', 'cvr', 'acos'],
    defaultSort: { col: 'cost', dir: 'desc' },
    currency: 'EUR',
  },

  placement: {
    id: 'placement',
    title: 'Placement performance',
    from: `"AmazonAdsPlacementReport" p ${CAMPAIGN_JOIN_BY_FIELD('campaignId')}`,
    dateCol: 'p."date"',
    marketCol: marketExpr('p."marketplace"'),
    adProductCol: 'p."adProduct"',
    fixedWhere: [],
    searchCols: ['c."name"', 'p."placement"'],
    dimensions: [
      dim('date', 'Date', 'p."date"', 'date'),
      dim('placement', 'Placement', 'p."placement"'),
      dim('campaign', 'Campaign', 'COALESCE(c."name", p."campaignId")'),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
    ],
    metrics: [
      ...coreMetrics('p', { units: false }),
      {
        id: 'topOfSearchIS', label: TOS_IS_LABEL, kind: 'metric', format: 'pct', align: 'right',
        // Amazon reports this per campaign-day on the TOP row only (the other placements carry none and are left
        // out); D3 — impression-weighted over the campaign-days in the group, not the best single one (MAX).
        sql: weightedTopOfSearchIsSql('p'),
        help: `${TOS_IS_HELP} Recorded on the top-of-search row only.`,
      },
    ],
    defaultGroupBy: ['placement'],
    defaultColumns: ['placement', 'impressions', 'clicks', 'cost', 'sales', 'orders', 'ctr', 'acos', 'topOfSearchIS'],
    defaultSort: { col: 'cost', dir: 'desc' },
    currency: 'EUR',
  },

  hourly: {
    id: 'hourly',
    title: 'Hourly performance',
    from: `"AmazonAdsHourlyPerformance" p ${CAMPAIGN_JOIN}`,
    dateCol: 'p."date"',
    marketCol: marketExpr('p."marketplace"'),
    adProductCol: 'p."adProduct"',
    fixedWhere: [],
    searchCols: ['c."name"', 'p."entityId"'],
    dimensions: [
      dim('date', 'Date', 'p."date"', 'date'),
      dim('hour', 'Hour (UTC)', 'p."hour"', 'hour', 'Hour of day in UTC, as Amazon Marketing Stream delivers it.'),
      dim('campaign', 'Campaign', 'COALESCE(c."name", p."entityId")'),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
    ],
    metrics: coreMetrics('p'),
    defaultGroupBy: ['hour'],
    defaultColumns: ['hour', 'impressions', 'clicks', 'cost', 'sales', 'orders', 'ctr', 'cvr', 'acos'],
    defaultSort: { col: 'hour', dir: 'asc' },
    currency: 'EUR',
  },

  sqp: {
    id: 'sqp',
    title: 'Search Query Performance',
    // D2 — weekly ASIN rows with each query's market totals once-able; see SQP_FROM.
    from: SQP_FROM,
    dateCol: 'p."startDate"',
    weekly: true,
    marketCol: marketExpr('p."marketplace"'),
    adProductCol: null,
    fixedWhere: [],
    searchCols: ['p."searchQuery"', 'p."asin"'],
    dimensions: [
      dim('startDate', 'Week of', 'p."startDate"', 'date'),
      dim('searchQuery', 'Search query', 'p."searchQuery"'),
      dim('asin', 'ASIN', 'p."asin"'),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
    ],
    metrics: [
      // D2 — the market columns are each (market, week, query)'s MAX, added once per key (`onceSum`); our own
      // columns are per-ASIN counts and SUM. Shares are recomputed from those counts, never averaged or read
      // from the stored share columns.
      { id: 'volume', label: 'Query volume', kind: 'metric', format: 'int', align: 'right', sql: `${onceSum('qVolume')}::bigint`, help: 'Amazon’s search volume for the query (Brand Analytics, weekly) across the whole marketplace, counted once per query, week and market and summed over the weeks in view.' },
      { id: 'impressionsTotal', label: 'Impressions (market)', kind: 'metric', format: 'int', align: 'right', sql: `${onceSum('qImpressions')}::bigint`, help: 'The query’s total search-results impressions (Brand Analytics, weekly), counted once per query, week and market.' },
      { id: 'impressionsBrand', label: 'Impressions (ours)', kind: 'metric', format: 'int', align: 'right', sql: 'SUM(p."impressionsBrand")::bigint' },
      { id: 'impressionShare', label: 'Impression share', kind: 'metric', format: 'pct', align: 'right', sql: sqpShareSql('impressionsBrand', 'qImpressions'), help: SQP_SHARE_HELP('impressions') },
      { id: 'clicksBrand', label: 'Clicks (ours)', kind: 'metric', format: 'int', align: 'right', sql: 'SUM(p."clicksBrand")::bigint' },
      { id: 'clickShare', label: 'Click share', kind: 'metric', format: 'pct', align: 'right', sql: sqpShareSql('clicksBrand', 'qClicks'), help: SQP_SHARE_HELP('clicks') },
      { id: 'cartAddShare', label: 'Cart-add share', kind: 'metric', format: 'pct', align: 'right', sql: sqpShareSql('cartAddsBrand', 'qCartAdds'), help: SQP_SHARE_HELP('cart adds') },
      { id: 'purchasesBrand', label: 'Purchases (ours)', kind: 'metric', format: 'int', align: 'right', sql: 'SUM(p."purchasesBrand")::bigint' },
      { id: 'purchaseShare', label: 'Purchase share', kind: 'metric', format: 'pct', align: 'right', sql: sqpShareSql('purchasesBrand', 'qPurchases'), help: SQP_SHARE_HELP('purchases') },
    ],
    defaultGroupBy: ['searchQuery'],
    defaultColumns: ['searchQuery', 'volume', 'impressionsBrand', 'impressionShare', 'clickShare', 'purchasesBrand', 'purchaseShare'],
    defaultSort: { col: 'volume', dir: 'desc' },
    currency: 'EUR',
  },

  'brand-metrics': {
    id: 'brand-metrics',
    title: 'Brand Metrics',
    from: '"AmazonAdsBrandBuildingMetric" p',
    dateCol: 'p."computationDate"',
    weekly: true,
    marketCol: marketExpr('p."marketplace"'),
    adProductCol: null,
    fixedWhere: [],
    searchCols: ['p."brandName"', 'p."categoryNodeName"'],
    dimensions: [
      dim('computationDate', 'Week of', 'p."computationDate"', 'date'),
      dim('brandName', 'Brand', 'p."brandName"'),
      // The grain genuinely includes the category node — Amazon returns the same
      // brand-week at several category depths, each with its own benchmark.
      dim('categoryNodeName', 'Category node', 'p."categoryNodeName"', 'text',
        'Amazon returns the same brand-week at several category depths. Dropping this dimension double-counts.'),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
    ],
    metrics: [
      { id: 'awarenessIndex', label: 'Awareness index', kind: 'metric', format: 'ratio', align: 'right', sql: 'AVG(p."awarenessIndex")' },
      { id: 'considerationIndex', label: 'Consideration index', kind: 'metric', format: 'ratio', align: 'right', sql: 'AVG(p."considerationIndex")' },
      { id: 'salesIndex', label: 'Sales index', kind: 'metric', format: 'ratio', align: 'right', sql: 'AVG(p."salesIndex")' },
      // BM.1 — 39 metrics from 13 trios. `brandCustomers`, `addToCarts` and
      // `customerConversionRate` were already here as bare figures and are now
      // generated with their two benchmarks, so their ids and labels are
      // unchanged and every saved report keeps working. The only difference to
      // the three that existed is that the two SUMs lost a `COALESCE(x, 0)`
      // which turned "Amazon sent nothing" into a real-looking zero.
      ...BRAND_BENCHMARKS.flatMap(benchmarkTrio),
      ...ENGAGEMENT_BAND,
    ],
    defaultGroupBy: ['computationDate', 'categoryNodeName', 'marketplace'],
    defaultColumns: ['computationDate', 'marketplace', 'categoryNodeName', 'awarenessIndex', 'considerationIndex', 'salesIndex', 'brandCustomers'],
    defaultSort: { col: 'computationDate', dir: 'desc' },
    currency: 'EUR',
    noTotals: true,
    noTotalsReason: 'Amazon reports the same brand-week at several category depths, so these rows cannot be added up — a total would count the same shoppers once per depth. Use the Brand tab, which reads one node at a time.',
  },

  economics: {
    id: 'economics',
    title: 'Amazon economics — net proceeds',
    from: '"AmazonEconomicsDaily" p',
    dateCol: 'p."date"',
    marketCol: marketExpr('p."marketplace"'),
    adProductCol: null,
    fixedWhere: [],
    searchCols: ['p."childAsin"', 'p."msku"', 'p."parentAsin"'],
    dimensions: [
      dim('date', 'Date', 'p."date"', 'date'),
      dim('childAsin', 'ASIN', 'p."childAsin"'),
      dim('msku', 'SKU', 'p."msku"'),
      dim('marketplace', 'Market', marketExpr('p."marketplace"')),
    ],
    metrics: [
      { id: 'unitsOrdered', label: 'Units', kind: 'metric', format: 'int', align: 'right', sql: 'SUM(COALESCE(p."unitsOrdered", 0))::bigint' },
      { id: 'netProductSales', label: 'Net sales', kind: 'metric', format: 'money', align: 'right', sql: 'SUM(COALESCE(p."netProductSales", 0))' },
      { id: 'feesTotal', label: 'Fees', kind: 'metric', format: 'money', align: 'right', sql: 'SUM(COALESCE(p."feesTotal", 0))' },
      { id: 'adsTotal', label: 'Ads', kind: 'metric', format: 'money', align: 'right', sql: 'SUM(COALESCE(p."adsTotal", 0))' },
      { id: 'costOfGoodsSold', label: 'COGS', kind: 'metric', format: 'money', align: 'right', sql: 'SUM(COALESCE(p."costOfGoodsSold", 0))' },
      {
        id: 'netProceedsTotal', label: 'Net proceeds', kind: 'metric', format: 'money', align: 'right',
        sql: 'SUM(COALESCE(p."netProceedsTotal", 0))',
        help: 'Amazon’s authoritative profitability figure. Do NOT derive it by subtracting the fee and ad columns — that array is unlabelled and incomplete, measured ~10% short.',
      },
    ],
    defaultGroupBy: ['childAsin'],
    defaultColumns: ['childAsin', 'msku', 'unitsOrdered', 'netProductSales', 'feesTotal', 'adsTotal', 'netProceedsTotal'],
    defaultSort: { col: 'netProceedsTotal', dir: 'desc' },
    currency: 'EUR',
  },
}

// RPT.7 — imported console data, readable through the SAME runner, exporter and
// scheduler as every API-sourced report. Only COMMITTED imports are visible, so a
// preview an operator abandoned never shows up as data.
//
// Its window columns are deliberately exposed as dimensions: these rows are
// LIFETIME AGGREGATES over per-row spans, not a daily series, and hiding that
// would invite someone to sum across overlapping windows.
/** What names a line of a file, beside its campaign and market. A file has only the columns that were asked for: `knows` = one of its lines has it. */
const NAMES = ['adGroupId', 'adId', 'targetId', 'searchTerm', 'placement', 'asin', 'sku', 'targeting', 'matchType'] as const
type Name = (typeof NAMES)[number]
/** The lines of the files (`which`: of i, the file), each with what its file knows. */
const linesOf = (which: string): string => `(SELECT r.*, i."committedAt" AS "readAt", k.* FROM "AdsConsoleRow" r JOIN "AdsConsoleImport" i ON i."id" = r."importId"
  JOIN (SELECT "importId" AS "ofFile", ${NAMES.map((n) => `BOOL_OR("${n}" IS NOT NULL) AS "knows_${n}"`).join(', ')} FROM "AdsConsoleRow" GROUP BY 1) k ON k."ofFile" = r."importId" WHERE ${which})`
const READ_IN = linesOf(`i."status" = 'COMMITTED'`)
const eq = (a: string, b: string, n: Name): string => `COALESCE(${a}."${n}", '') = COALESCE(${b}."${n}", '')`, both = (a: string, b: string, n: Name): string => `${a}."knows_${n}" = ${b}."knows_${n}"`
/** The number of the ad names its product, and the number of a target its keyword. Only without that number the words decide. */
const BY_NUMBER = [['adId', ['asin', 'sku']], ['targetId', ['targeting', 'matchType']]] as const, ROWS = ['adGroupId', 'adId', 'targetId', 'searchTerm', 'placement'] as const
/** Two lines are about the same thing: all that names one names the other, and both files know as much. */
const sameThing = (a: string, b: string): string => [`${a}."campaignId" = ${b}."campaignId"`, `${a}."marketplace" = ${b}."marketplace"`, ...ROWS.flatMap((n) => [eq(a, b, n), both(a, b, n)]),
  ...BY_NUMBER.map(([id, words]) => `(${a}."${id}" IS NOT NULL OR (${words.flatMap((n) => [eq(a, b, n), both(a, b, n)]).join(' AND ')}))`)].join(' AND ')
/** They are surely about two things: a name that both have is not the same. What neither says is neither. */
const otherThing = (a: string, b: string): string => [`${a}."campaignId" <> ${b}."campaignId"`, `(${a}."marketplace" <> ${b}."marketplace" AND 'UNKNOWN' NOT IN (${a}."marketplace", ${b}."marketplace"))`, ...ROWS.map((n) => `(${a}."knows_${n}" AND ${b}."knows_${n}" AND NOT ${eq(a, b, n)})`),
  ...BY_NUMBER.flatMap(([id, words]) => words.map((n) => `(${a}."${n}" <> ${b}."${n}" AND (${a}."${id}" IS NULL OR ${b}."${id}" IS NULL))`))].map((x) => `COALESCE(${x}, false)`).join(' OR ')
const sharesDays = (a: string, b: string): string => `${a}."windowStart" <= ${b}."windowEnd" AND ${a}."windowEnd" >= ${b}."windowStart"`
/**
 * Nobody can know if they are the same: one file has a column that the other one lacks (the product, a keyword, a place), or a line came
 * without it. Then both count, and the page says it. Only lines of two files: the lines of one file add up.
 */
const nobodyKnows = (a: string, b: string): string => `${a}."importId" <> ${b}."importId" AND ${a}."campaignId" = ${b}."campaignId" AND ${sharesDays(a, b)} AND NOT (${sameThing(a, b)}) AND NOT (${otherThing(a, b)})`
/**
 * A file can be read in twice, a newer one can have corrected numbers, and a later one can reach further: a line steps back when a newer
 * line of the same thing holds all its days, but only for one that is shown in the chosen days itself. A line has one sum for all its days,
 * so it is shown only when all of them are chosen (`lastDayCol`). Nothing is deleted.
 */
const notReplaced = (from: string | null, to: string | null): string => `NOT EXISTS (SELECT 1 FROM ${READ_IN} n WHERE ${sameThing('p', 'n')} AND n."windowStart" <= p."windowStart" AND n."windowEnd" >= p."windowEnd"
  AND (n."readAt", n."importId") > (p."readAt", p."importId")${from ? ` AND n."windowStart" >= ${from}` : ''}${to ? ` AND n."windowEnd" <= ${to}` : ''})`
const IN_MARKETS = `($3::text[] IS NULL OR p."marketplace" = ANY($3::text[]))`, SPAN = (first: string, last: string): string => `TO_CHAR(MIN(${first}), 'YYYY-MM-DD') AS "from", TO_CHAR(MAX(${last}), 'YYYY-MM-DD') AS "to"`
const SHOWN = `WITH t AS MATERIALIZED (SELECT p.* FROM ${READ_IN} p WHERE p."windowStart" >= $1::date AND p."windowEnd" <= $2::date AND ${IN_MARKETS} AND ${notReplaced('$1::date', '$2::date')})`
/** What a reader of the files must know of the days they chose ($1 to $2, markets $3). Read by `consoleDays`. */
export const CONSOLE_DAYS = {
  /** Shown lines of several days that share only some of them: both count, or a day would be lost, so these days are in the sums twice. */
  shared: `${SHOWN}
    SELECT COUNT(DISTINCT a."id")::int AS lines, ${SPAN('GREATEST(a."windowStart", b."windowStart")', 'LEAST(a."windowEnd", b."windowEnd")')} FROM t a JOIN t b ON ${sameThing('a', 'b')} AND a."id" <> b."id" AND ${sharesDays('a', 'b')}`,
  /** Shown lines of two files that can be the same thing, and nobody can know it. */
  unsure: `${SHOWN} SELECT COUNT(*)::int AS lines, ${SPAN('a."windowStart"', 'a."windowEnd"')} FROM t a WHERE EXISTS (SELECT 1 FROM t b WHERE ${nobodyKnows('a', 'b')})`,
  /** Lines that have some of the chosen days and others too: their one sum cannot be split, so they are not shown. */
  notWhole: `SELECT COUNT(*)::int AS lines, ${SPAN('p."windowStart"', 'p."windowEnd"')} FROM ${READ_IN} p WHERE p."windowStart" <= $2::date AND p."windowEnd" >= $1::date AND NOT (p."windowStart" >= $1::date AND p."windowEnd" <= $2::date) AND ${IN_MARKETS} AND ${notReplaced(null, null)}`,
} as const
/** A file that waits for a yes ($1), beside all that is read in: by the same rule as the report, so the look and the report never say two things. */
export const CONSOLE_LOOK = `WITH x AS MATERIALIZED (SELECT * FROM ${linesOf('i."id" = $1')} l), c AS MATERIALIZED (SELECT p.* FROM ${READ_IN} p WHERE ${notReplaced(null, null)}),
  seen AS MATERIALIZED (SELECT x.*, c."id" AS "was", (x."impressions", x."clicks", x."costCents", x."salesCents", x."purchases") = (c."impressions", c."clicks", c."costCents", c."salesCents", c."purchases") AS "equal"
    FROM x LEFT JOIN c ON ${sameThing('x', 'c')} AND x."windowStart" = c."windowStart" AND x."windowEnd" = c."windowEnd")
  SELECT COUNT(*) FILTER (WHERE "was" IS NULL)::int AS "rowsNew", COUNT(*) FILTER (WHERE "equal")::int AS "rowsUnchanged", COUNT(*) FILTER (WHERE NOT "equal")::int AS "rowsConflicting",
    COUNT(*) FILTER (WHERE NOT "equal" AND COALESCE("adId", "asin", "sku") IS NULL)::int AS "rowsNameless",
    (SELECT COUNT(*)::int FROM seen s WHERE s."was" IS NULL AND EXISTS (SELECT 1 FROM c WHERE ${sameThing('s', 'c')} AND ${sharesDays('s', 'c')} AND NOT (c."windowStart" >= s."windowStart" AND c."windowEnd" <= s."windowEnd"))) AS "rowsShared",
    (SELECT COUNT(*)::int FROM seen s WHERE EXISTS (SELECT 1 FROM c WHERE ${nobodyKnows('s', 'c')})) AS "rowsUnsure" FROM seen`
REPORT_SPECS['console-import'] = {
  id: 'console-import',
  title: 'Imported Amazon console report',
  from: `${READ_IN} p`,
  dateCol: 'p."windowStart"',
  lastDayCol: 'p."windowEnd"',
  whereIn: notReplaced,
  marketCol: 'p."marketplace"',
  adProductCol: 'p."adProduct"',
  fixedWhere: [],
  searchCols: ['p."searchTerm"', 'p."campaignName"', 'p."asin"', 'p."sku"'],
  dimensions: [
    dim('searchTerm', 'Search term', 'p."searchTerm"'),
    dim('placement', 'Placement', 'p."placement"'),
    dim('campaignName', 'Campaign', 'COALESCE(p."campaignName", p."campaignId")'),
    dim('asin', 'ASIN', 'p."asin"'),
    dim('sku', 'SKU', 'p."sku"'),
    dim('matchType', 'Match type', 'p."matchType"'),
    dim('marketplace', 'Market', 'p."marketplace"'),
    dim('windowStart', 'Window start', 'p."windowStart"', 'date',
      'Each row aggregates its own window. Rows across overlapping windows must never be summed as a time series.'),
    dim('windowEnd', 'Window end', 'p."windowEnd"', 'date'),
  ],
  metrics: [
    { id: 'impressions', label: 'Impressions', kind: 'metric', format: 'int', align: 'right', sql: 'SUM(p."impressions")::bigint' },
    { id: 'clicks', label: 'Clicks', kind: 'metric', format: 'int', align: 'right', sql: 'SUM(p."clicks")::bigint' },
    { id: 'cost', label: 'Spend', kind: 'metric', format: 'money', align: 'right', sql: 'SUM(p."costCents")::numeric / 100.0' },
    { id: 'sales', label: 'Sales', kind: 'metric', format: 'money', align: 'right', sql: 'SUM(p."salesCents")::numeric / 100.0' },
    { id: 'purchases', label: 'Purchases', kind: 'metric', format: 'int', align: 'right', sql: 'SUM(p."purchases")::bigint' },
    { id: 'ctr', label: 'CTR', kind: 'metric', format: 'pct', align: 'right', sql: 'CASE WHEN SUM(p."impressions") > 0 THEN SUM(p."clicks")::numeric / SUM(p."impressions") END' },
    { id: 'cpc', label: 'CPC', kind: 'metric', format: 'money', align: 'right', sql: 'CASE WHEN SUM(p."clicks") > 0 THEN (SUM(p."costCents")::numeric / 100.0) / SUM(p."clicks") END' },
    { id: 'acos', label: 'ACOS', kind: 'metric', format: 'pct', align: 'right', sql: 'CASE WHEN SUM(p."salesCents") > 0 THEN SUM(p."costCents")::numeric / SUM(p."salesCents") END' },
  ],
  defaultGroupBy: ['searchTerm'],
  defaultColumns: ['searchTerm', 'impressions', 'clicks', 'cost', 'sales', 'purchases', 'ctr', 'acos'],
  defaultSort: { col: 'cost', dir: 'desc' },
  currency: 'EUR',
  // Each row aggregates its OWN window, so bucketing them into a timeline would
  // draw a trend that does not exist. The summary surface reads this and shows
  // KPI tiles without a chart rather than inventing one.
  timeSeries: false,
}

export const RUNNABLE_REPORT_IDS = Object.keys(REPORT_SPECS)

/** All selectable columns for a report, dimensions first. */
export function specColumns(spec: ReportSpec): ColumnMeta[] {
  return [
    ...spec.dimensions.map(({ sql: _sql, ...meta }) => meta),
    ...spec.metrics.map(({ sql: _sql, ...meta }) => meta),
  ]
}
