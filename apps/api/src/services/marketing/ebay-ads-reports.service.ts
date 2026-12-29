import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * E2 (eBay Ads) — the async report pipeline (create → poll → download →
 * parse → ingest), implementing the ads-core ReportTaskDriver contract.
 *
 * Verified constraints baked in: one funding model per task; CPS tasks
 * enumerate campaignIds (≤1,000), CPC may run account-wide; TSV_GZIP only.
 * Upserts are absolute, so a rerun is safe. eBay corrects sales and fees for
 * 72 hours more (its "Reconciliation Period"): the last four days are read
 * again every night, an older day only once. Unknown TSV
 * columns are preserved in `extra` (fail-loud when NO known column maps —
 * never silently ingest garbage). A listing in two campaigns or ad groups has
 * more than one row in a report: they are added up, and the row keeps the part
 * of each (ebay-ads-report-parts.ts).
 *
 * One task = ONE market. eBay makes a report for a single marketplace, so the
 * scheduler asks once for each market the account has campaigns in, and every
 * row is stored under the market of its campaign. What it costs, per market:
 *   each day   4 tasks (the last four days) for each kind of campaign (Gene-
 *              ral, Priority), + 1 for keywords and 1 per Priority campaign
 *              for search terms;
 *   each task  3 calls as a rule (ask, look if it is ready, fetch), against
 *              the 200 report calls eBay allows an hour (we stop at 180);
 *   once       a market that was never read gets its last 28 days, at most
 *              NEXUS_EBAY_ADS_BACKFILL_TASKS_PER_RUN (40) tasks a night;
 *   once       an old day that Nexus kept only a part of (ebay-ads-short-days.ts),
 *              at most NEXUS_EBAY_ADS_SHORT_DAYS_PER_RUN (20) a night.
 */

import { gunzipSync } from 'node:zlib'
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { pollOrder, isReportTaskOpen } from '../ads-core/report-task-pipeline.js'
import {
  getActiveEbayAdsAuth,
  createReportTask,
  getReportTask,
  downloadReport,
  getReportMetadata,
  EbayAdsQuotaError,
  EbayReportRefusedError,
} from './ebay-ads-api.service.js'
import { countAllFees, mayWriteDay } from './ebay-ads-campaign-day.js'
import { marketCurrency, marketCurrencyRows } from '../pim/market-currency.js'
import { storedFxRate } from '../fx-rate.service.js'
import { getsLower, listingRows, namesAll, onePerKey } from './ebay-ads-report-parts.js'
import { NOT_GIVEN, shortDays } from './ebay-ads-short-days.js'

// ── TSV parsing (pure, unit-tested) ─────────────────────────────────────────

/** Known header → fact-column mapping (live metadata vocabulary, verified
 *  2026-07-03). NB the trap: CPS `sales` and CPC `cpc_attributed_sales` are
 *  COUNTS; the money columns are `sale_amount` / `cpc_sale_amount_*`. */
export const HEADER_MAP: Record<string, string> = {
  // dimensions
  campaign_id: 'campaign_id',
  listing_id: 'listing_id',
  item_id: 'listing_id',
  keyword_id: 'keyword_id',
  seller_keyword_id: 'keyword_id',
  search_query: 'search_query', // ER1 — SEARCH_QUERY_PERFORMANCE_REPORT (CPC); ad_group_id stays unmapped → lands in extra
  date: 'date',
  day: 'date',
  // counts
  impressions: 'impressions',
  cpc_impressions: 'impressions',
  clicks: 'clicks',
  cpc_clicks: 'clicks',
  ctr: 'ctr',
  cpc_ctr: 'ctr',
  sales: 'sold_qty',
  cpc_attributed_sales: 'sold_qty',
  quantity_sold: 'sold_qty',
  cpc_quantity_sold: 'sold_qty',
  sold_quantity: 'sold_qty',
  // money
  avg_cost_per_click: 'avg_cpc',
  cost_per_click: 'avg_cpc',
  cost_per_click_listingsite_currency: 'avg_cpc',
  cpc_average_cost_per_click: 'avg_cpc',
  ad_fees: 'ad_fees',
  cpc_ad_fees: 'ad_fees',
  cpc_ad_fees_listingsite_currency: 'ad_fees',
  cost: 'ad_fees',
  sale_amount: 'sales',
  cpc_sale_amount: 'sales',
  cpc_sale_amount_listingsite_currency: 'sales',
}

export interface ParsedReportRow {
  entityId: string
  entityType: 'CAMPAIGN' | 'LISTING' | 'KEYWORD' | 'SEARCH_QUERY'
  date: string // YYYY-MM-DD
  impressions: number
  clicks: number
  ctr: number | null
  avgCpcCents: number | null
  adFeesCents: number
  salesCents: number
  soldQty: number
  /** The currency eBay printed on the amounts (`GBP 2.40`); null when it printed none. */
  currency: string | null
  extra: Record<string, string> | null
}

/** eBay money cells arrive locale-formatted with a currency prefix — the IT
 *  site emits `EUR 1.234,56` (comma decimal). Handle both conventions. */
export const moneyToCents = (v: string | undefined): number => {
  if (!v) return 0
  let s = String(v).replace(/[^\d.,\-]/g, '')
  if (!s) return 0
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.') // 1.234,56 → 1234.56
  else s = s.replace(/,/g, '') // 1,234.56 → 1234.56
  const n = Number(s)
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}
/** The currency code in front of a money cell: `EUR 1.234,56` → EUR. Null when the cell has none. */
export const moneyCurrency = (v: string | undefined): string | null => v?.trim().match(/^([A-Z]{3})\b/)?.[1] ?? null
const toInt = (v: string | undefined): number => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n) : 0
}

/**
 * Parse a TSV report into fact rows. Returns null when the schema is
 * unrecognizable — no entity column, or no date column AND no fallbackDate.
 * (eBay's LISTING reports reject the `day` dimension despite metadata
 * listing it, so single-day tasks pass their window date as fallbackDate.)
 */
export function parseReportTsv(tsv: string, fallbackDate?: string): ParsedReportRow[] | null {
  const lines = tsv.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (lines.length < 1) return []
  const rawHeaders = lines[0]!.split('\t').map((h) => h.trim())
  const norm = rawHeaders.map((h) => h.toLowerCase().replace(/\s+/g, '_'))
  const mapped = norm.map((h) => HEADER_MAP[h] ?? null)

  const idxOf = (key: string) => mapped.indexOf(key)
  // ER1: search_query outranks campaign_id (search rows carry campaign lineage)
  const entityIdx = ['listing_id', 'keyword_id', 'search_query', 'campaign_id'].map((k) => ({ k, i: idxOf(k) })).find((e) => e.i >= 0)
  const dateIdx = idxOf('date')
  if (!entityIdx || (dateIdx < 0 && !fallbackDate)) return null
  const entityType = entityIdx.k === 'listing_id' ? 'LISTING' : entityIdx.k === 'keyword_id' ? 'KEYWORD' : entityIdx.k === 'search_query' ? 'SEARCH_QUERY' : 'CAMPAIGN'

  const rows: ParsedReportRow[] = []
  for (const line of lines.slice(1)) {
    const cells = line.split('\t')
    const cell = (key: string): string | undefined => {
      const i = idxOf(key)
      return i >= 0 ? cells[i]?.trim() : undefined
    }
    const entityId = cells[entityIdx.i]?.trim()
    const dateRaw = dateIdx >= 0 ? cells[dateIdx]?.trim() : fallbackDate
    if (!entityId || !dateRaw) continue
    const date = dateRaw.slice(0, 10)
    const extra: Record<string, string> = {}
    norm.forEach((h, i) => {
      const cellVal = cells[i]?.trim()
      if (cellVal == null || cellVal === '') return
      // unmapped columns AND non-entity dimension columns (lineage) both kept
      const isSecondaryDim = mapped[i] !== null && i !== entityIdx.i && ['campaign_id', 'listing_id', 'keyword_id'].includes(mapped[i]!)
      if (mapped[i] === null || isSecondaryDim) extra[h] = cellVal
    })
    const ctrRaw = cell('ctr')
    rows.push({
      entityId,
      entityType,
      date,
      impressions: toInt(cell('impressions')),
      clicks: toInt(cell('clicks')),
      ctr: ctrRaw != null && ctrRaw !== '' ? Number(ctrRaw.replace('%', '')) : null,
      avgCpcCents: cell('avg_cpc') ? moneyToCents(cell('avg_cpc')) : null,
      adFeesCents: moneyToCents(cell('ad_fees')),
      salesCents: moneyToCents(cell('sales')),
      soldQty: toInt(cell('sold_qty')),
      currency: moneyCurrency(cell('ad_fees')) ?? moneyCurrency(cell('sales')) ?? moneyCurrency(cell('avg_cpc')),
      extra: Object.keys(extra).length ? extra : null,
    })
  }
  return rows
}

// ── Scheduler ────────────────────────────────────────────────────────────────

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const daysAgo = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d }

export interface ScheduleReport {
  created: number
  skippedOpen: number
  /** The markets this run looked after. */
  markets: string[]
  /** Past days of a market that wait for the next run (the limit for one run was reached). */
  pastDaysLeft: number
  /** Old days that Nexus kept only a part of: asked again by this run, the ones eBay no longer gives, and the ones that wait. */
  shortDays: { asked: number; notGiven: number; left: number }
  errors: string[]
}

/** eBay hard limit (error 35090): a report task spans at most 7 days. */
export function chunkDateWindow(fromYmd: string, toYmd: string, maxDays = 7): { from: string; to: string }[] {
  // maxDays < 1 makes the cursor fail to advance and the loop spin forever.
  // Currently unreachable (SEARCH_QUERY declares chunkDays: 0 but takes the
  // perCampaign branch); guard it so that stays a bug we cannot ship. (E8.0-6)
  if (!Number.isFinite(maxDays) || maxDays < 1) {
    throw new Error(`chunkDateWindow: maxDays must be >= 1, got ${maxDays}`)
  }
  const chunks: { from: string; to: string }[] = []
  let cursor = new Date(`${fromYmd}T00:00:00Z`)
  const end = new Date(`${toYmd}T00:00:00Z`)
  while (cursor <= end) {
    const chunkEnd = new Date(cursor)
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + maxDays - 1)
    const to = chunkEnd <= end ? chunkEnd : end
    chunks.push({ from: ymd(cursor), to: ymd(to) })
    cursor = new Date(to)
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return chunks
}

/** A report on listings knows no days (error 35107), so one task reads one day. Keywords know days: up to 7 in a task. */
const LISTING_REPORT = 'LISTING_PERFORMANCE_REPORT'
const KEYWORD_REPORT = 'KEYWORD_PERFORMANCE_REPORT'
const SEARCH_REPORT = 'SEARCH_QUERY_PERFORMANCE_REPORT'
/** The last four days come first in every run, for all markets, and are read again every day: eBay still corrects them. */
const TRAILING_DAYS = 4
/** Search terms come as one total over this many days, for one campaign at a time. */
const SEARCH_WINDOW_DAYS = 30
/** eBay counts a sale up to 30 days after a click: a campaign can still cost money this long after it ended. */
const SALES_AFTER_END_DAYS = 30
/** A past day whose report failed this often is left alone. */
const MAX_FAILED_TRIES = 2
/** eBay takes at most 1,000 campaigns in one task. */
const MAX_CAMPAIGNS_PER_TASK = 1000

// Dimensions verified against live ad_report_metadata + error 35119's minimum sets, which differ BY FUNDING MODEL (CPC
// grains require the campaign_id + ad_group_id lineage; CPS accepts entity+day). There is no CAMPAIGN_PERFORMANCE_REPORT
// task: its minimum dimensions force listing lineage onto it anyway, so the LISTING report IS the atomic truth, and
// campaign-grain facts + the CampaignMetric rollup are DERIVED from listing rows at ingest.
const LISTING_DIMENSIONS = (fundingModel: string) =>
  fundingModel === 'COST_PER_CLICK' ? ['campaign_id', 'ad_group_id', 'listing_id'] : ['campaign_id', 'listing_id']
const KEYWORD_DIMENSIONS = ['campaign_id', 'ad_group_id', 'seller_keyword_id', 'keyword_match_type', 'day']
const SEARCH_DIMENSIONS = ['campaign_id', 'ad_group_id', 'search_query']

// Desired metric sets per funding model (live metadata vocabulary; the scheduler still intersects with what metadata
// actually offers).
const DESIRED_METRICS: Record<string, string[]> = {
  COST_PER_SALE: ['impressions', 'clicks', 'ctr', 'ad_fees', 'sale_amount', 'sales'],
  COST_PER_CLICK: [
    'cpc_impressions', 'cpc_clicks', 'cpc_ctr',
    'cpc_ad_fees_listingsite_currency', 'cpc_sale_amount_listingsite_currency',
    'cpc_attributed_sales', 'cost_per_click_listingsite_currency',
  ],
}

interface ScheduledCampaign { externalCampaignId: string; fundingModel: string | null; marketplace: string; status: string; endDate: Date | null }
/** The campaigns of one market that pay the same way: what one report task can be about. */
export interface EbayReportGroup { marketplace: string; fundingModel: string; campaigns: ScheduledCampaign[] }

/** Pure: the groups to read, in a fixed order. A group whose campaigns all ended long before `from` has nothing to say. */
export function ebayReportGroups(campaigns: ScheduledCampaign[], from: Date): EbayReportGroup[] {
  const lastCost = new Date(from.getTime() - SALES_AFTER_END_DAYS * 86_400_000)
  const groups = new Map<string, EbayReportGroup>()
  for (const c of campaigns) {
    const fundingModel = c.fundingModel ?? 'COST_PER_SALE'
    const key = `${c.marketplace}|${fundingModel}`
    const group = groups.get(key) ?? { marketplace: c.marketplace, fundingModel, campaigns: [] }
    group.campaigns.push(c)
    groups.set(key, group)
  }
  const over = (c: ScheduledCampaign) => c.status === 'ENDED' && c.endDate != null && c.endDate < lastCost
  return [...groups.values()]
    .filter((g) => DESIRED_METRICS[g.fundingModel] && !g.campaigns.every(over))
    // General before Priority, as before; then by market, so that every run asks in the same order.
    .sort((a, b) => b.fundingModel.localeCompare(a.fundingModel) || a.marketplace.localeCompare(b.marketplace))
}

const utcDay = (day: string) => new Date(`${day}T00:00:00Z`)
/** The past nights' tasks that did their work, or still may. */
const LIVE_TASK = ['PENDING', 'IN_PROGRESS', 'SUCCESS', 'INGESTED']

/**
 * Daily task creation: for every market of the account, each kind of campaign and each grain. The last four days first,
 * for all markets; then the past days a market was never read for (NEXUS_EBAY_ADS_BACKFILL_DAYS, default 28), the newest
 * first and within the limit for one run. Idempotent on one day: a day of the calendar is asked at most once a day.
 */
export async function scheduleEbayReportTasks(): Promise<ScheduleReport> {
  const report: ScheduleReport = { created: 0, skippedOpen: 0, markets: [], pastDaysLeft: 0, shortDays: { asked: 0, notGiven: 0, left: 0 }, errors: [] }
  const auth = await getActiveEbayAdsAuth()
  if (!auth) { report.errors.push('no active eBay connection'); return report }

  const every = await prisma.ebayCampaign.findMany({
    select: { externalCampaignId: true, fundingModel: true, marketplace: true, status: true, endDate: true, channelConnectionId: true },
  })
  if (every.length === 0) { report.errors.push('no campaigns synced yet — run entity sync first'); return report }
  // A task is asked for and fetched with one account's token: another account's campaigns would fail the whole task.
  const own = every.filter((c) => c.channelConnectionId === auth.connectionId)
  const known = new Set(own.map((c) => c.externalCampaignId))
  const foreign = new Set(every.filter((c) => !known.has(c.externalCampaignId)).map((c) => c.externalCampaignId)).size
  if (foreign) report.errors.push(`${foreign} campaign${foreign === 1 ? '' : 's'} of another eBay account not read: reports are read for the main account only`)

  // Only a clean-up: when it fails, tonight's numbers are read all the same.
  await moveFactsToTheirMarket().catch((e: unknown) => { report.errors.push(`numbers not moved to their market: ${(e as Error).message}`) })

  const backfillDays = Math.max(TRAILING_DAYS, Number(process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS ?? 28))
  const trailingFrom = ymd(daysAgo(TRAILING_DAYS))
  const windowTo = ymd(daysAgo(1))
  const groups = ebayReportGroups(own, utcDay(trailingFrom))
  report.markets = [...new Set(groups.map((g) => g.marketplace))].sort()

  // What was asked before. A task of the time before "one task = one market" names all its markets, and eBay was asked
  // for the first of them: it counts for that one.
  const asked = await prisma.ebayAdsReportTask.findMany({
    where: { dateTo: { gte: utcDay(ymd(daysAgo(backfillDays))) } },
    select: { reportType: true, fundingModel: true, marketplaces: true, campaignIds: true, dateFrom: true, dateTo: true, status: true, createdAt: true },
  })
  const taskKey = (reportType: string, g: { marketplace: string; fundingModel: string }, from: string, to: string, campaign = '') =>
    [reportType, g.marketplace, g.fundingModel, from, to, campaign].join('|')
  const today = ymd(new Date())
  /** Read on an earlier day, while eBay still corrects it: asked once more. */
  const mayHaveChanged = (t: (typeof asked)[number]) =>
    t.reportType === LISTING_REPORT && t.status === 'INGESTED' && ymd(t.dateFrom) >= trailingFrom && ymd(t.createdAt) < today
  const live = new Set<string>()
  const failed = new Map<string, number>()
  const readKeywords = new Set<string>()
  for (const t of asked) {
    const g = { marketplace: t.marketplaces[0] ?? 'EBAY_IT', fundingModel: t.fundingModel }
    const key = taskKey(t.reportType, g, ymd(t.dateFrom), ymd(t.dateTo), t.reportType === SEARCH_REPORT ? t.campaignIds[0] : '')
    if (LIVE_TASK.includes(t.status)) {
      if (!mayHaveChanged(t)) live.add(key)
      if (t.reportType === KEYWORD_REPORT) readKeywords.add(g.marketplace)
    } else failed.set(key, (failed.get(key) ?? 0) + 1)
  }

  // Metric keys: our desired set, cut to what eBay's metadata offers. Asked once per report type and run.
  const metricsByType = new Map<string, Set<string>>()
  const metricKeysFor = async (reportType: string, fundingModel: string): Promise<string[]> => {
    if (!metricsByType.has(reportType)) {
      const raw = await getReportMetadata(auth.token, reportType).catch(() => null)
      const meta = ((raw as { reportMetadata?: Record<string, unknown> } | null)?.reportMetadata ?? raw) as { metricMetadata?: { metricKey?: string; key?: string }[] } | null
      metricsByType.set(reportType, new Set((meta?.metricMetadata ?? []).map((m) => m.metricKey ?? m.key ?? '').filter(Boolean)))
    }
    const available = metricsByType.get(reportType)!
    const desired = DESIRED_METRICS[fundingModel] ?? []
    return available.size ? desired.filter((k) => available.has(k)) : desired
  }

  let outOfCalls = false
  /** One task at eBay and its row here. False: eBay refused it (the reason is in `errors`). */
  const ask = async (reportType: string, g: EbayReportGroup, from: string, to: string, dimensionKeys: string[], campaignIds: string[], campaign = '', oldDay = false): Promise<boolean> => {
    const key = taskKey(reportType, g, from, to, campaign)
    if (live.has(key) && !oldDay) { report.skippedOpen++; return true }
    const what = `${reportType}/${g.fundingModel}/${g.marketplace}${campaign ? `/${campaign}` : ''} ${from}..${to}`
    try {
      const metricKeys = await metricKeysFor(reportType, g.fundingModel)
      if (metricKeys.length === 0) { report.errors.push(`${what}: no usable metrics in metadata`); return false }
      const dimensions = dimensionKeys.map((dimensionKey) => ({ dimensionKey }))
      const externalTaskId = await createReportTask(auth.token, {
        reportType, fundingModel: g.fundingModel, dateFrom: from, dateTo: to, marketplaceId: g.marketplace, campaignIds, dimensions, metricKeys,
      })
      await prisma.ebayAdsReportTask.create({
        data: {
          reportType, fundingModel: g.fundingModel, marketplaces: [g.marketplace], campaignIds,
          dateFrom: utcDay(from), dateTo: utcDay(to),
          dimensions: dimensions as object, metrics: metricKeys as unknown as object,
          externalTaskId, status: 'PENDING',
        },
      })
      live.add(key)
      report.created++
      return true
    } catch (e) {
      if (e instanceof EbayAdsQuotaError) outOfCalls = true
      if (oldDay && e instanceof EbayReportRefusedError) {
        // Written down, so that no other night asks for it.
        await prisma.ebayAdsReportTask.create({ data: { reportType, fundingModel: g.fundingModel, marketplaces: [g.marketplace], campaignIds, dateFrom: utcDay(from), dateTo: utcDay(to), dimensions: [], metrics: [], status: 'FAILED', failureReason: `${NOT_GIVEN}: ${e.message}`.slice(0, 500) } })
        report.shortDays.notGiven++
        return false
      }
      report.errors.push(`${what}: ${(e as Error).message}`)
      return false
    }
  }
  /** General names its campaigns (eBay asks for them); Priority names none and gets every campaign of the market. */
  const campaignIdsOf = (g: EbayReportGroup) =>
    g.fundingModel === 'COST_PER_SALE' ? g.campaigns.map((c) => c.externalCampaignId).slice(0, MAX_CAMPAIGNS_PER_TASK) : []
  const askListings = (g: EbayReportGroup, day: string) => ask(LISTING_REPORT, g, day, day, LISTING_DIMENSIONS(g.fundingModel), campaignIdsOf(g))

  const refused = new Set<EbayReportGroup>()
  for (const g of groups) {
    if (g.fundingModel === 'COST_PER_SALE' && g.campaigns.length > MAX_CAMPAIGNS_PER_TASK) {
      report.errors.push(`${g.marketplace}: ${g.campaigns.length} General campaigns, only ${MAX_CAMPAIGNS_PER_TASK} are read`)
    }
    for (const day of chunkDateWindow(trailingFrom, windowTo, 1)) {
      if (outOfCalls) break
      if (!(await askListings(g, day.from)) && !outOfCalls) refused.add(g)
    }
    if (g.fundingModel !== 'COST_PER_CLICK') continue
    const keywordsFrom = readKeywords.has(g.marketplace) ? trailingFrom : ymd(daysAgo(backfillDays))
    for (const w of chunkDateWindow(keywordsFrom, windowTo, 7)) {
      if (outOfCalls) break
      await ask(KEYWORD_REPORT, g, w.from, w.to, KEYWORD_DIMENSIONS, [])
    }
    for (const c of g.campaigns) {
      if (outOfCalls) break
      await ask(SEARCH_REPORT, g, ymd(daysAgo(SEARCH_WINDOW_DAYS)), windowTo, SEARCH_DIMENSIONS, [c.externalCampaignId], c.externalCampaignId)
    }
  }

  // Past days nobody read yet: a market that joined, or nights without a run. The newest day of every market first.
  const perRun = Math.max(0, Number(process.env.NEXUS_EBAY_ADS_BACKFILL_TASKS_PER_RUN ?? 40))
  let asks = 0
  for (let n = TRAILING_DAYS + 1; n <= backfillDays; n++) {
    const day = ymd(daysAgo(n))
    for (const g of groups) {
      const key = taskKey(LISTING_REPORT, g, day, day)
      if (live.has(key) || refused.has(g) || (failed.get(key) ?? 0) >= MAX_FAILED_TRIES) continue
      if (outOfCalls || asks >= perRun) { report.pastDaysLeft++; continue }
      asks++
      if (await askListings(g, day)) continue
      if (outOfCalls) report.pastDaysLeft++
      else refused.add(g)
    }
  }

  // Last of all: old days that Nexus kept only a part of. What eBay refuses is not asked again, and the group waits for the next night:
  // days before a refused one are likely gone too.
  const mostShort = Math.max(0, Number(process.env.NEXUS_EBAY_ADS_SHORT_DAYS_PER_RUN ?? 20))
  const short = await shortDays(trailingFrom).catch((e: unknown): Awaited<ReturnType<typeof shortDays>> => { report.errors.push(`old days not looked at: ${(e as Error).message}`); return [] })
  const then = short.length ? ebayReportGroups(own, utcDay(short.at(-1)!.day)) : [], groupOf = (of: { marketplace: string; fundingModel: string }, list: EbayReportGroup[]) => list.find((g) => g.marketplace === of.marketplace && g.fundingModel === of.fundingModel)
  const waits = new Set(then.filter((g) => groupOf(g, [...refused])))
  let tries = 0
  for (const s of short) {
    const g = groupOf(s, then)
    if (!g) continue // no campaign of this account is left there: nobody can ask for it
    if (outOfCalls || tries >= mostShort || waits.has(g)) { report.shortDays.left++; continue }
    tries++
    const gone = report.shortDays.notGiven
    if (await ask(LISTING_REPORT, g, s.day, s.day, LISTING_DIMENSIONS(g.fundingModel), campaignIdsOf(g), '', true)) { report.shortDays.asked++; continue }
    waits.add(g)
    if (report.shortDays.notGiven === gone) report.shortDays.left++
  }
  logger.info('[E2][ebay-ads] report scheduling complete', report as unknown as Record<string, unknown>)
  return report
}

/**
 * Stored numbers belong to the market of their campaign. A task of the time before "one task = one market" stored all
 * its rows under its first market; such a row moves to its own market here, or goes when the right row is there already
 * (else a day would count twice). Finds nothing on a clean table, so it runs before every schedule.
 */
async function moveFactsToTheirMarket(): Promise<void> {
  const campaignOf = `CASE WHEN p."entityType" = 'CAMPAIGN' THEN p."entityId" ELSE p.extra->>'campaign_id' END`
  const wrong = `c."workspaceId" = p."workspaceId" AND c."externalCampaignId" = ${campaignOf} AND c.marketplace <> p.marketplace`
  const dropped = await prisma.$executeRawUnsafe(`
    DELETE FROM "EbayAdsDailyPerformance" p USING "EbayCampaign" c
     WHERE ${wrong} AND EXISTS (
       SELECT 1 FROM "EbayAdsDailyPerformance" q
        WHERE q."workspaceId" = p."workspaceId" AND q.marketplace = c.marketplace AND q."fundingModel" = p."fundingModel"
          AND q."entityType" = p."entityType" AND q."entityId" = p."entityId" AND q.date = p.date)`)
  const moved = await prisma.$executeRawUnsafe(`UPDATE "EbayAdsDailyPerformance" p SET marketplace = c.marketplace FROM "EbayCampaign" c WHERE ${wrong}`)
  // The rollup of all channels has one row per campaign and day, so there a row only changes its market.
  await prisma.$executeRawUnsafe(`
    UPDATE "CampaignMetric" m SET marketplace = c.marketplace FROM "EbayCampaign" c
     WHERE m.channel = 'EBAY' AND m."entityType" = 'CAMPAIGN' AND c."workspaceId" = m."workspaceId" AND c."externalCampaignId" = m."entityId" AND c.marketplace <> m.marketplace`)
  if (moved || dropped) logger.warn('[E2][ebay-ads] numbers moved to the market of their campaign', { moved, dropped })
}

// ── Poller + ingester ────────────────────────────────────────────────────────

const EBAY_TASK_STATUS: Record<string, string> = {
  PENDING: 'PENDING',
  IN_PROGRESS: 'IN_PROGRESS',
  PROCESSING: 'IN_PROGRESS',
  SUCCESS: 'SUCCESS',
  COMPLETED: 'SUCCESS',
  FAILED: 'FAILED',
  EXPIRED: 'EXPIRED',
}

interface CampaignHome { marketplace: string; budgetCurrency: string | null }
/** The market (and budget currency) of each campaign, by eBay's campaign id. */
async function campaignHomes(ids: Array<string | undefined>): Promise<Map<string, CampaignHome>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))]
  if (!wanted.length) return new Map()
  const rows = await prisma.ebayCampaign.findMany({
    where: { externalCampaignId: { in: wanted } },
    select: { externalCampaignId: true, marketplace: true, budgetCurrency: true },
  })
  return new Map(rows.map((c) => [c.externalCampaignId, c]))
}

/**
 * The currency of each market in one report: what eBay printed on that market's amounts; else the currency the market is
 * set up with; else the one its campaigns have a budget in. A market with none of them stops the report: money without a
 * known currency is never stored as euro.
 */
async function reportCurrencies(rows: Array<{ marketplace: string; row: ParsedReportRow }>, homes: CampaignHome[]): Promise<(marketplace: string) => string> {
  const found = new Map<string, string>()
  for (const { marketplace, row } of rows) if (row.currency && !found.has(marketplace)) found.set(marketplace, row.currency)
  const open = [...new Set(rows.map((r) => r.marketplace))].filter((m) => !found.has(m))
  if (open.length) {
    const configured = await marketCurrencyRows('EBAY')
    for (const m of open) {
      const budget = homes.find((h) => h.marketplace === m && h.budgetCurrency)?.budgetCurrency
      try { found.set(m, marketCurrency('EBAY', m, configured)) } catch (e) { if (budget) found.set(m, budget); else throw new UnknownCurrencyError((e as Error).message) }
    }
  }
  return (marketplace) => found.get(marketplace)!
}
class UnknownCurrencyError extends Error {}

export interface PollReport { polled: number; succeeded: number; ingested: number; rows: number; failed: number; errors: string[] }

export async function pollAndIngestEbayReports(limit = 10): Promise<PollReport> {
  const report: PollReport = { polled: 0, succeeded: 0, ingested: 0, rows: 0, failed: 0, errors: [] }
  const auth = await getActiveEbayAdsAuth()
  if (!auth) { report.errors.push('no active eBay connection'); return report }

  const open = await prisma.ebayAdsReportTask.findMany({
    where: { status: { in: ['PENDING', 'IN_PROGRESS', 'SUCCESS'] } },
  })
  const toPoll = pollOrder(open.filter((t) => isReportTaskOpen(t.status as never))).slice(0, limit)

  for (const task of toPoll) {
    if (!task.externalTaskId) continue
    report.polled++
    try {
      const dto = await getReportTask(auth.token, task.externalTaskId)
      const mapped = EBAY_TASK_STATUS[dto.reportTaskStatus ?? ''] ?? 'IN_PROGRESS'
      await prisma.ebayAdsReportTask.update({
        where: { id: task.id },
        data: {
          status: mapped,
          reportHref: dto.reportHref ?? task.reportHref,
          attempts: { increment: 1 },
          lastPolledAt: new Date(),
          failureReason: mapped === 'FAILED' ? (dto.reportTaskStatusMessage ?? 'eBay reported FAILED') : null,
        },
      })
      if (mapped === 'SUCCESS') report.succeeded++
      if (mapped === 'FAILED') report.failed++
    } catch (e) {
      report.errors.push(`poll ${task.externalTaskId}: ${(e as Error).message}`)
    }
  }

  // Ingest every SUCCESS task with an href
  const ready = await prisma.ebayAdsReportTask.findMany({ where: { status: 'SUCCESS', reportHref: { not: null } } })
  for (const task of ready) {
    try {
      const raw = await downloadReport(auth.token, task.reportHref!)
      const tsv = gunzipSync(raw).toString('utf8')
      const singleDay = task.dateFrom.getTime() === task.dateTo.getTime()
      // ER1: search-query tasks are window totals (no day dim) — date them at
      // the window END so "latest snapshot" queries are natural.
      const isSearch = task.reportType === 'SEARCH_QUERY_PERFORMANCE_REPORT'
      const rows = parseReportTsv(tsv, singleDay ? task.dateFrom.toISOString().slice(0, 10) : isSearch ? task.dateTo.toISOString().slice(0, 10) : undefined)
      if (rows === null) {
        await prisma.ebayAdsReportTask.update({ where: { id: task.id }, data: { status: 'FAILED', failureReason: 'unrecognized TSV schema (no entity/date column)' } })
        report.failed++
        logger.error(`[E2][ebay-ads] report ${task.id} has unrecognized schema — FAILED loud, nothing ingested`)
        continue
      }
      const now = new Date()
      // Campaign-grain derivation: aggregate this task's listing rows by
      // their campaign_id lineage (kept in extra). A task = one day × one
      // funding model, so per-campaign sums are absolute ⇒ rerun-safe.
      // ER1: search-query rows never derive campaign facts (they'd double-count
      // on top of the listing-derived campaign grain) and get a composite
      // entityId — the same query can exist in several campaigns.
      for (const r of rows) {
        if (r.entityType !== 'SEARCH_QUERY') continue
        const cid = r.extra?.campaign_id ?? task.campaignIds[0] ?? ''
        r.extra = { ...(r.extra ?? {}), search_query: r.entityId }
        r.entityId = `${cid}::${r.entityId}`.slice(0, 500)
      }
      // The market of a number is the market of its campaign; the task's own market only where the campaign is not known.
      const campaignOf = (r: ParsedReportRow) => (r.entityType === 'CAMPAIGN' ? r.entityId : r.extra?.campaign_id ?? (r.entityType === 'SEARCH_QUERY' ? task.campaignIds[0] : undefined))
      const homes = await campaignHomes(rows.map(campaignOf))
      const marketOf = (cid: string | undefined) => homes.get(cid ?? '')?.marketplace ?? task.marketplaces[0] ?? 'EBAY_IT'
      const currencyOf = await reportCurrencies(rows.map((r) => ({ marketplace: marketOf(campaignOf(r)), row: r })), [...homes.values()])
      const byCampaign = new Map<string, { date: string; impressions: number; clicks: number; adFeesCents: number; salesCents: number; soldQty: number }>()
      for (const r of rows) {
        if (r.entityType === 'SEARCH_QUERY') continue
        const cid = r.entityType === 'CAMPAIGN' ? r.entityId : r.extra?.campaign_id
        if (!cid) continue
        const k = `${cid}|${r.date}`
        const agg = byCampaign.get(k) ?? { date: r.date, impressions: 0, clicks: 0, adFeesCents: 0, salesCents: 0, soldQty: 0 }
        agg.impressions += r.impressions
        agg.clicks += r.clicks
        agg.adFeesCents += r.adFeesCents
        agg.salesCents += r.salesCents
        agg.soldQty += r.soldQty
        byCampaign.set(k, agg)
      }
      const market = (r: ParsedReportRow) => marketOf(campaignOf(r))
      // A report on listings speaks for the campaigns that are in it, and for the others it was asked about: General names them, Priority asks
      // for all that this account has in the market. An empty one says nothing.
      const own = { marketplace: task.marketplaces[0] ?? 'EBAY_IT', fundingModel: task.fundingModel, date: task.dateFrom }
      // eBay corrects a day for 72 hours. What a later read no longer has was not taken back: eBay does not keep it any more, and it stays here.
      const settled = task.createdAt.getTime() - task.dateTo.getTime() > (TRAILING_DAYS + 1) * 86_400_000
      const isListings = task.reportType === LISTING_REPORT && singleDay && rows.length > 0
      const askedFor = new Set(!isListings || settled ? [] : task.campaignIds.length ? task.campaignIds
        : (await prisma.ebayCampaign.findMany({ where: { channelConnectionId: auth.connectionId, marketplace: own.marketplace }, select: { externalCampaignId: true } })).map((c) => c.externalCampaignId))
      const speaksFor = (cid: string) => byCampaign.has(`${cid}|${ymd(task.dateFrom)}`) || askedFor.has(cid)
      const stored = isListings ? await prisma.ebayAdsDailyPerformance.findMany({ where: { ...own, entityType: 'LISTING' } }) : []
      const listings = isListings ? listingRows(rows, stored, market, speaksFor) : onePerKey(rows, market)
      if (settled && stored.length) {
        const had = await prisma.ebayAdsDailyPerformance.findMany({ where: { fundingModel: own.fundingModel, date: own.date, entityType: { in: ['LISTING', 'CAMPAIGN'] } } })
        const campaigns = [...byCampaign].map(([k, agg]) => ({ ...agg, marketplace: marketOf(k.split('|')[0]), entityType: 'CAMPAIGN', entityId: k.split('|')[0]! }))
        const lower = getsLower(had, [...listings, ...campaigns])
        if (lower) {
          await prisma.ebayAdsReportTask.update({ where: { id: task.id }, data: { status: 'FAILED', downloadedAt: now, failureReason: `${NOT_GIVEN} in full: ${lower} would get lower. Nothing was changed.` } })
          report.failed++
          continue
        }
      }
      for (const r of listings) {
        const marketplace = r.marketplace
        const key = { marketplace, fundingModel: task.fundingModel, entityType: r.entityType, entityId: r.entityId, date: new Date(`${r.date}T00:00:00Z`) }
        const data = {
          impressions: r.impressions,
          clicks: r.clicks,
          ctr: r.ctr != null ? r.ctr.toFixed(5) : null,
          avgCostPerClickCents: r.avgCpcCents,
          adFeesCents: r.adFeesCents,
          salesCents: r.salesCents,
          soldQty: r.soldQty,
          currency: r.currency ?? currencyOf(marketplace),
          // Always written: the parts of an earlier read must not stay beside the numbers of this one.
          extra: (r.extra as Prisma.InputJsonObject | null) ?? Prisma.DbNull,
          reportTaskId: task.id,
          reportedAt: now,
        }
        await prisma.ebayAdsDailyPerformance.upsert({
          where: { marketplace_fundingModel_entityType_entityId_date: workspaceKey(key) },
          create: { ...key, ...data },
          update: data,
        })
      }
      // Derived campaign-grain facts + cross-channel rollup (native money, and the same in euro where a rate is stored).
      // A row that names no campaign is missing in these sums: then the fees of a campaign may go up, and never down.
      const whole = !isListings || namesAll(rows)
      const fees = new Map(whole ? [] : (await prisma.ebayAdsDailyPerformance.findMany({ where: { fundingModel: own.fundingModel, date: own.date, entityType: 'CAMPAIGN' }, select: { entityId: true, adFeesCents: true } })).map((c) => [c.entityId, c.adFeesCents]))
      for (const [k, agg] of byCampaign) {
        const cid = k.split('|')[0]!
        if ((fees.get(cid) ?? 0) > agg.adFeesCents) continue
        const cDate = new Date(`${agg.date}T00:00:00Z`)
        const marketplace = marketOf(cid)
        const currency = currencyOf(marketplace)
        const cKey = { marketplace, fundingModel: task.fundingModel, entityType: 'CAMPAIGN', entityId: cid, date: cDate }
        const may = await mayWriteDay(cKey, task.reportType, agg.adFeesCents, now)
        if (!may) continue
        const cData = {
          impressions: agg.impressions, clicks: agg.clicks,
          adFeesCents: agg.adFeesCents, salesCents: agg.salesCents, soldQty: agg.soldQty,
          currency, reportTaskId: task.id, reportedAt: now, ...may,
        }
        const perEuro = await storedFxRate(prisma, 'EUR', currency, cDate)
        const mData = {
          marketplace, reportedAt: now,
          impressions: agg.impressions, clicks: agg.clicks,
          costMicros: BigInt(agg.adFeesCents) * 10_000n,
          // Never one to one: without a rate the euro amount is not known.
          costEurCents: perEuro ? BigInt(Math.round(agg.adFeesCents / perEuro)) : null,
          currencyCode: currency, sales7dCents: agg.salesCents, attributionModel: 'ebay-any-click',
        }
        await prisma.ebayAdsDailyPerformance.upsert({
          where: { marketplace_fundingModel_entityType_entityId_date: workspaceKey(cKey) },
          create: { ...cKey, ...cData },
          update: cData,
        })
        await prisma.campaignMetric.upsert({
          where: { channel_entityType_entityId_date: workspaceKey({ channel: 'EBAY', entityType: 'CAMPAIGN', entityId: cid, date: cDate }) },
          create: { channel: 'EBAY', entityType: 'CAMPAIGN', entityId: cid, date: cDate, ...mData },
          update: mData,
        })
      }
      // A campaign that a corrected report no longer has: its day is nothing now, as the parts of its listings are. Only a number that a
      // report on listings wrote: what the report on keywords says of a campaign is not this one's to take back. And only when every row
      // names its campaign: a file without that column must not hide what was spent from the month limit.
      if (isListings && whole) {
        const stood = (await prisma.ebayAdsDailyPerformance.findMany({ where: { ...own, entityType: 'CAMPAIGN', reportedAt: { lt: now } }, select: { entityId: true, reportTaskId: true } })).filter((c) => speaksFor(c.entityId) && !byCampaign.has(`${c.entityId}|${ymd(task.dateFrom)}`))
        const mine = new Set((await prisma.ebayAdsReportTask.findMany({ where: { id: { in: stood.flatMap((c) => c.reportTaskId ?? []) }, reportType: LISTING_REPORT }, select: { id: true } })).map((t) => t.id))
        const gone = stood.filter((c) => c.reportTaskId && mine.has(c.reportTaskId)).map((c) => c.entityId)
        if (gone.length) {
          const none = { impressions: 0, clicks: 0, reportedAt: now }
          await prisma.ebayAdsDailyPerformance.updateMany({ where: { ...own, entityType: 'CAMPAIGN', entityId: { in: gone } }, data: { ...none, adFeesCents: 0, salesCents: 0, soldQty: 0, reportTaskId: task.id } })
          await prisma.campaignMetric.updateMany({ where: { channel: 'EBAY', entityType: 'CAMPAIGN', entityId: { in: gone }, date: task.dateFrom }, data: { ...none, costMicros: 0n, costEurCents: 0n, sales7dCents: 0 } })
        }
      }
      await prisma.ebayAdsReportTask.update({
        where: { id: task.id },
        data: { status: 'INGESTED', downloadedAt: now, ingestedAt: now, rowsIngested: rows.length },
      })
      report.ingested++
      report.rows += rows.length
    } catch (e) {
      report.errors.push(`ingest ${task.id}: ${(e as Error).message}`)
      // An unknown currency does not heal by fetching the same report again every three minutes.
      const status = e instanceof UnknownCurrencyError ? { status: 'FAILED' } : {}
      await prisma.ebayAdsReportTask.update({ where: { id: task.id }, data: { ...status, failureReason: (e as Error).message.slice(0, 500) } }).catch(() => {})
    }
  }

  // New spend is the only thing that brings a market over its month limit: the check that stops eBay runs here, at once, and
  // does not wait for the hour or for somebody to open a page.
  if (report.ingested > 0) {
    await countAllFees().catch((e: unknown) => report.errors.push(`fees of Priority: ${e instanceof Error ? e.message : String(e)}`))
    const { checkSpendCeilings } = await import('./ebay-ads-automation.service.js')
    await checkSpendCeilings().catch((e: unknown) => report.errors.push(`spend limits: ${e instanceof Error ? e.message : String(e)}`))
  }
  if (report.polled + report.ingested > 0) {
    logger.info('[E2][ebay-ads] report poll/ingest', report as unknown as Record<string, unknown>)
  }
  return report
}
