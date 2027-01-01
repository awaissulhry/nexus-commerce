/**
 * BID BRAIN BB-3 — the loaders: what the brain needs to decide one market's bids, read once per run. Nothing here
 * writes. Called inside a business (the cron runs once per business; RLS keeps each to its own rows).
 *
 *   campaigns   every Sponsored Products campaign of the market (the pools need all of them); the brain decides only
 *               for those on the live-write allowlist
 *   evidence    one aggregate over AmazonAdsDailyPerformance at AD_TARGET grain: settled days only (ads-settled-window),
 *               up to 90 of them, each weighted with a 30-day half-life — in SQL, so one row per keyword crosses the wire
 *   freshness   the newest AD_TARGET report of the market's keywords' last 14 days: older than 48 hours is a brake
 *   run         the strategy per ad group, the campaign targets and account default, the holds (pins, a person's bid
 *               of the last 60 days, BidHold rows), enrollments, each keyword's last writer and the brain's last step
 *   BB-8        the overrides' sources (loadOverrideSources): each ad group's stock (ads-stock-risk.service.ts), what a
 *               playbook holds on each campaign, the break-even ACoS of the products advertised, a LAUNCH row's day,
 *               and for a keyword the brain last lowered by an override, the bid of its last decision before it
 *   BB-9        the rules' active inputs per campaign (loadDirectives: BidDirective rows not past `until`), each named by
 *               its rule
 *   BB-15       the nowcast's evidence (loadNowcastEvidence): the window ends yesterday, every keyword-day weighted by the
 *               maturity of its copy (the age it was pulled at) under its product's or its market's lag curve — read
 *               for the decisions only with NEXUS_BID_BRAIN_NOWCAST=on and a usable curve (nowcast.ts); off and shadow
 *               read the settled window above, unchanged
 *   BB-17       the intraday brakes of the campaigns it owns (intraday-load.ts: today's Marketing Stream hours against the
 *               day's planned spend, the lanes' CPC against their 14-day median, the budget against the best hours) — in
 *               the facts only with NEXUS_BID_BRAIN_INTRADAY=on; shadow reads and compares them, off reads nothing
 *   KAPI-B      each keyword's own goal and max and the Owner's lock of its bid (loadKeywordOwn: ONE query, on every run
 *               and every 15-minute tick, so a new max acts at once); a person's bid of the last 60 days no longer holds a
 *               keyword he handed back to the brain since (bid-grid.service.ts personBidTargetIds)
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { personBidTargetIds } from '../bid-grid.service.js'
import { readEnginePosture } from '../ads-engine-guard.js'
import { settledBounds } from '../ads-settled-window.js'
import { readOwnerTargets } from '../ads-target-acos-resolver.js'
import { strategyMarket } from '../ads-strategy/bids.js'
import { openStrategy } from '../ads-strategy/effective.js'
import { MAX_WINDOW_DAYS, type Evidence } from './estimator.js'
import { stockFactOf, type DirectiveRow, type AdGroupRow, type CampaignRow, type MarketRows, type PlaybookFact, type RunRows, type StockFact, type StrategyRead, type TargetRow } from './facts.js'
import { giveBackKey, LOWERING_LAYERS, ownOfStep, UNLOWERED_LAYERS, type DecisionLayer, type GiveBack } from './decide.js'
import { BRAIN_ACTOR } from './live.js'
import { ENGINE_FLOOR_CENTS } from './recipe.js'
import { readStockAdGroups } from '../ads-stock-risk.service.js'
import { breakevenByProduct, togetherOf } from '../ads-target-acos.service.js'
import { DEFAULT_STOP_BID_CENTS } from '../ads-strategy/fields.js'
import { PHASE_FLOOR_KIND } from '../ads-playbook/phase.js'
import { STOP_FLOOR_KIND } from '../ads-playbook/held.js'
import { loadPlanHours } from './plans.js'
import { loadServingBids } from './serving.js'
import { loadSpendGuard } from './spend-guard.js'
import { loadIntraday } from './intraday-load.js'
import { lanesMemory, readSavedLanes } from './stop-recipe.js'
import { LAG_AGES } from './lag-curve.js'
import { curveWords, nowcastCurves } from './lag-curve-store.js'
import { nowcastEvidence, nowcastMode, type NowcastEvidence, type NowcastGroup } from './nowcast.js'
import { campaignProducts } from './intraday-load.js'
import { describeProvenance, keywordRefTarget, resolveKeywordOwn, validateOverride, type OverrideRow, type Provenance } from '../brain/settings.js'
import type { KeywordOwnFacts } from './facts.js'

/** The markets the shadow decides for (Owner, 2026-10-07: shadow on IT and DE first). */
export const SHADOW_MARKETS = ['IT', 'DE'] as const
/** Report data older than this stops the brain (design §2 brakes). */
export const STALE_DATA_HOURS = 48

const isoDay = (d: Date) => d.toISOString().slice(0, 10)

/** Campaign.dynamicBidding.placementBidding as stored, the valid entries only. */
export function placementsOf(dynamicBidding: unknown): Array<{ placement: string; percentage: number }> {
  const list = ((dynamicBidding ?? {}) as { placementBidding?: unknown }).placementBidding
  return (Array.isArray(list) ? list : [])
    .filter((p): p is { placement: string; percentage: unknown } => typeof (p as { placement?: unknown })?.placement === 'string')
    .map((p) => ({ placement: p.placement, percentage: Number(p.percentage) }))
    .filter((p) => Number.isFinite(p.percentage))
}

/** One market's campaigns, ad groups, keywords, evidence and listing prices. */
/**
 * BB-7 review — `campaignIds` + `light`: a between-slots tick (the plan's hours of the campaigns the brain owns) reads
 * those campaigns only and no evidence: keyword goal bids move only on a new data day, at the full runs, so the tick
 * carries out overrides only (Min-bid floors, the give-backs after them, stops) and the placements (Neon reads).
 */
/**
 * BB-15 — `evidence`: 'nowcast' reads the nowcast's evidence (the window to yesterday, maturity-weighted) when the market has
 * a usable curve, else the settled window as before; the default follows NEXUS_BID_BRAIN_NOWCAST (only `on` reads it).
 * With the nowcast the rows carry its window and data day (yesterday), and `nowcast` says which curve and how young.
 */
export async function loadMarket(market: string, opts: { now?: Date; campaignIds?: ReadonlySet<string>; light?: boolean; evidence?: 'settled' | 'nowcast' } = {}): Promise<LoadedMarket> {
  const now = opts.now ?? new Date()
  const window = settledBounds(MAX_WINDOW_DAYS, 'SPONSORED_PRODUCTS', { now })
  const dataDay = isoDay(window.until)
  const all = await prisma.campaign.findMany({
    where: { adProduct: 'SPONSORED_PRODUCTS', marketplace: { not: null }, ...(opts.campaignIds ? { id: { in: [...opts.campaignIds] } } : {}) },
    select: {
      id: true, marketplace: true, status: true, liveBidWritesEnabled: true, pinBids: true, pinPlacement: true, pinnedBy: true, bidsSuppressedAt: true,
      bidsSuppressedFloorCents: true, bidsSuppressedBy: true, minBidCents: true, maxBidCents: true, dynamicBidding: true,
      biddingStrategy: true, suppressedFromPlacements: true, suppressedFromBiddingStrategy: true,
    },
  })
  const campaigns = new Map<string, CampaignRow>()
  for (const c of all) {
    if (strategyMarket(c.marketplace) !== market) continue
    campaigns.set(c.id, {
      id: c.id, status: String(c.status), pinBids: c.pinBids, pinPlacement: c.pinPlacement, pinnedBy: c.pinnedBy, bidsSuppressedAt: c.bidsSuppressedAt,
      bidsSuppressedFloorCents: c.bidsSuppressedFloorCents, bidsSuppressedBy: c.bidsSuppressedBy, minBidCents: c.minBidCents,
      maxBidCents: c.maxBidCents, ownTargetAcos: (c.dynamicBidding as { targetAcos?: unknown } | null)?.targetAcos, allowlisted: c.liveBidWritesEnabled,
      // BB-18 — how Amazon may lift the bid: its bidding strategy and the placement % in force.
      biddingStrategy: c.biddingStrategy ?? null,
      placements: placementsOf(c.dynamicBidding),
      // AB-2 — the stop recipe's memory: what a stop saved before it set the lanes to 0 % and switched the strategy.
      savedPlacements: readSavedLanes(c.suppressedFromPlacements, placementsOf(c.dynamicBidding)),
      placesMemory: lanesMemory(c.suppressedFromPlacements),
      savedStrategy: c.suppressedFromBiddingStrategy ?? null,
    })
  }
  const empty = { market, dataDay, campaigns, adGroups: new Map(), targets: [], evidence: new Map(), adSales30: new Map(), prices: new Map(), newestReportAt: null }
  if (![...campaigns.values()].some((c) => c.allowlisted)) return empty

  const groups = await prisma.adGroup.findMany({
    where: { campaignId: { in: [...campaigns.keys()] } },
    select: { id: true, campaignId: true, status: true, bidsSuppressedAt: true, bidsSuppressedFloorCents: true, bidsSuppressedBy: true },
  })
  const groupIds = groups.map((g) => g.id)
  const [targets, productAds] = await Promise.all([
    prisma.adTarget.findMany({
      where: { adGroupId: { in: groupIds }, isNegative: false, status: 'ENABLED', orphanedAt: null, retiredAt: null },
      select: { id: true, adGroupId: true, kind: true, expressionType: true, expressionValue: true, bidCents: true, suppressedFromBidCents: true },
    }),
    prisma.adProductAd.findMany({
      where: { adGroupId: { in: groupIds }, productId: { not: null } },
      select: { adGroupId: true, productId: true, product: { select: { parentId: true, basePrice: true } } },
    }),
  ])
  const families = new Map<string, Set<string>>()
  const productIdsOf = new Map<string, Set<string>>()
  const prices = new Map<string, number>()
  for (const pa of productAds) {
    const family = pa.product?.parentId ?? pa.productId!
    families.set(pa.adGroupId, (families.get(pa.adGroupId) ?? new Set()).add(family))
    productIdsOf.set(pa.adGroupId, (productIdsOf.get(pa.adGroupId) ?? new Set()).add(pa.productId!))
    const price = Math.round(Number(pa.product?.basePrice ?? 0) * 100)
    if (price > 0 && !prices.has(family)) prices.set(family, price)
  }
  const adGroups = new Map<string, AdGroupRow>(groups.map((g) => [g.id, {
    id: g.id, campaignId: g.campaignId, status: String(g.status), bidsSuppressedAt: g.bidsSuppressedAt,
    bidsSuppressedFloorCents: g.bidsSuppressedFloorCents, bidsSuppressedBy: g.bidsSuppressedBy, families: [...(families.get(g.id) ?? [])].sort(),
    productIds: [...(productIdsOf.get(g.id) ?? [])].sort(),
  }]))
  const targetIds = targets.map((t) => t.id)
  // BB-15 — the nowcast's evidence, only when asked (NEXUS_BID_BRAIN_NOWCAST=on) and the market has a usable curve.
  const wantNowcast = !opts.light && (opts.evidence ?? (nowcastMode() === 'on' ? 'nowcast' : 'settled')) === 'nowcast'
  // A failed read: the settled window, as before BB-15 (logged).
  const nc = wantNowcast
    ? await loadNowcastEvidence({ market, targets, adGroups }, { now, settledUntil: window.until }).catch((err) => {
      logger.warn('[bid-brain] nowcast evidence could not be read — the settled window is read instead', { market, error: err instanceof Error ? err.message : String(err) })
      return null
    })
    : null
  const [{ evidence, adSales30 }, newestReportAt] = await Promise.all([
    opts.light ? Promise.resolve({ evidence: new Map<string, Evidence>(), adSales30: new Map<string, number>() }) : nc ? Promise.resolve(nc) : loadEvidence(targetIds, window),
    newestReport(targetIds, now),
  ])
  if (nc) return { market, dataDay: nc.dataDay, campaigns, adGroups, targets, evidence, adSales30, prices, newestReportAt, window: nc.window, nowcast: { curve: nc.curve, youngShare: nc.youngShare, totals: nc.totals, settledDay: dataDay } }
  return { market, dataDay, campaigns, adGroups, targets, evidence, adSales30, prices, newestReportAt, ...(opts.light ? { light: true } : {}) }
}

/**
 * One market as loadMarket reads it. BB-15 — `window` / `nowcast`: present when the nowcast's evidence was read;
 * `nowcast.settledDay`: the settled window's data day of the same run (the step anchors keyed to it are re-keyed to the
 * nowcast's day, nowcast.ts nowcastLastSteps).
 */
export type LoadedMarket = MarketRows & {
  newestReportAt: Date | null
  window?: { since: Date; until: Date }
  nowcast?: { curve: string; youngShare: Map<string, number>; totals: NowcastEvidence['totals']; settledDay: string }
}

/** BB-15 — the nowcast's window: MAX_WINDOW_DAYS days ending yesterday (UTC). */
export function nowcastWindow(now: Date): { since: Date; until: Date } {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return { since: new Date(today - MAX_WINDOW_DAYS * 86_400_000), until: new Date(today - 1) }
}

/**
 * BB-15 — the nowcast's evidence of a market's keywords: AD_TARGET rows of the window that ends yesterday, decayed from
 * yesterday (30-day half-life), summed per keyword, pull age (`reportedAt` − the day's end: the copy the row holds now) and
 * youth (newer than the settled window's end) in SQL — a few rows per keyword cross the wire — then matured per keyword
 * under its product's curve (an ad group of one family with a curve of its own) else its market's (nowcast.ts). Null when
 * the market has no usable curve: the caller reads the settled window, as before BB-15.
 */
export async function loadNowcastEvidence(
  m: { market: string; targets: readonly TargetRow[]; adGroups: ReadonlyMap<string, AdGroupRow> },
  opts: { now: Date; settledUntil: Date },
): Promise<(NowcastEvidence & { dataDay: string; window: { since: Date; until: Date }; curve: string }) | null> {
  if (!m.targets.length) return null
  const curves = await nowcastCurves(m.market, opts.now)
  if (!curves) return null
  const window = nowcastWindow(opts.now)
  const until = isoDay(window.until)
  const rows = await prisma.$queryRaw<Array<{ id: string; age: number; young: boolean; clicks: number; orders: number; sales: number; cost: number; sales30: number }>>(Prisma.sql`
    SELECT d."localEntityId" AS id, d.age, d.young,
           SUM(d.clicks * d.w)::float8 AS clicks,
           SUM(COALESCE(d."orders7d", 0) * d.w)::float8 AS orders,
           SUM(COALESCE(d."sales7dCents", 0) * d.w)::float8 AS sales,
           SUM(d."costMicros"::float8 / 10000 * d.w)::float8 AS cost,
           SUM(CASE WHEN d.ago < 30 THEN COALESCE(d."sales7dCents", 0) ELSE 0 END)::float8 AS sales30
      FROM (SELECT p."localEntityId", p.clicks, p."orders7d", p."sales7dCents", p."costMicros",
                   (${until}::date - p.date) AS ago,
                   power(0.5, (${until}::date - p.date)::float8 / 30) AS w,
                   LEAST(${LAG_AGES}, GREATEST(0, p."reportedAt"::date - p.date - 1))::int AS age,
                   (p.date > ${isoDay(opts.settledUntil)}::date) AS young
              FROM "AmazonAdsDailyPerformance" p
             WHERE p."entityType" = 'AD_TARGET' AND p."adProduct" = 'SPONSORED_PRODUCTS'
               AND p."localEntityId" = ANY(${m.targets.map((t) => t.id)}::text[])
               AND p.date BETWEEN ${isoDay(window.since)}::date AND ${until}::date) d
     GROUP BY d."localEntityId", d.age, d.young`)
  const groups: NowcastGroup[] = rows.map((r) => ({
    targetId: r.id, pullAge: Number(r.age), young: !!r.young,
    clicks: Number(r.clicks), orders: Number(r.orders), salesCents: Number(r.sales), costCents: Number(r.cost), sales30: Number(r.sales30),
  }))
  const groupOf = new Map(m.targets.map((t) => [t.id, t.adGroupId]))
  const curveOf = (targetId: string) => {
    const families = m.adGroups.get(groupOf.get(targetId) ?? '')?.families ?? []
    return (families.length === 1 ? curves.products.get(families[0])?.shares : undefined) ?? curves.market.shares
  }
  const products = curves.products.size ? ` (+${curves.products.size} product curve${curves.products.size === 1 ? '' : 's'})` : ''
  return { ...nowcastEvidence(groups, curveOf), dataDay: until, window, curve: `${curveWords(curves.market)}${products}` }
}

/** The decayed sums per keyword over the settled window (one row per keyword with data). */
export async function loadEvidence(targetIds: readonly string[], window: { since: Date; until: Date }): Promise<{ evidence: Map<string, Evidence>; adSales30: Map<string, number> }> {
  if (!targetIds.length) return { evidence: new Map(), adSales30: new Map() }
  const rows = await prisma.$queryRaw<Array<{ id: string; clicks: number; orders: number; sales: number; cost: number; sales30: number }>>(Prisma.sql`
    SELECT d."localEntityId" AS id,
           SUM(d.clicks * d.w)::float8 AS clicks,
           SUM(COALESCE(d."orders7d", 0) * d.w)::float8 AS orders,
           SUM(COALESCE(d."sales7dCents", 0) * d.w)::float8 AS sales,
           SUM(d."costMicros"::float8 / 10000 * d.w)::float8 AS cost,
           SUM(CASE WHEN d.age < 30 THEN COALESCE(d."sales7dCents", 0) ELSE 0 END)::float8 AS sales30
      FROM (SELECT p."localEntityId", p.clicks, p."orders7d", p."sales7dCents", p."costMicros",
                   (${isoDay(window.until)}::date - p.date) AS age,
                   power(0.5, (${isoDay(window.until)}::date - p.date)::float8 / 30) AS w
              FROM "AmazonAdsDailyPerformance" p
             WHERE p."entityType" = 'AD_TARGET' AND p."adProduct" = 'SPONSORED_PRODUCTS'
               AND p."localEntityId" = ANY(${[...targetIds]}::text[])
               AND p.date BETWEEN ${isoDay(window.since)}::date AND ${isoDay(window.until)}::date) d
     GROUP BY d."localEntityId"`)
  return {
    evidence: new Map(rows.map((r) => [r.id, { clicks: Number(r.clicks), orders: Number(r.orders), salesCents: Number(r.sales), costCents: Number(r.cost) }])),
    adSales30: new Map(rows.map((r) => [r.id, Number(r.sales30)])),
  }
}

/**
 * BB-5 — TACoS: each family's Amazon sales in the market over the 30 settled days (DailySalesAggregate, every SKU of the
 * family: the parent and its variations), in cents. Read only when a strategy target of the market is a TACoS one.
 */
export async function loadFamilySales(market: string, families: readonly string[], until: Date): Promise<Map<string, number>> {
  if (!families.length) return new Map()
  const products = await prisma.product.findMany({ where: { OR: [{ id: { in: [...families] } }, { parentId: { in: [...families] } }] }, select: { id: true, sku: true, parentId: true } })
  const familyOfSku = new Map(products.map((p) => [p.sku, p.parentId && families.includes(p.parentId) ? p.parentId : p.id]))
  if (!familyOfSku.size) return new Map()
  const rows = await prisma.dailySalesAggregate.groupBy({
    by: ['sku'],
    where: { sku: { in: [...familyOfSku.keys()] }, channel: 'AMAZON', marketplace: market, day: { gt: new Date(until.getTime() - 30 * 86_400_000), lte: until } },
    _sum: { grossRevenue: true },
  })
  const out = new Map<string, number>()
  for (const r of rows) {
    const family = familyOfSku.get(r.sku)
    if (family) out.set(family, (out.get(family) ?? 0) + Math.round(Number(r._sum.grossRevenue ?? 0) * 100))
  }
  return out
}

/** The newest AD_TARGET report of these keywords' last 14 days (Amazon re-reports a day while its sales settle; null: none). */
async function newestReport(targetIds: readonly string[], now: Date): Promise<Date | null> {
  if (!targetIds.length) return null
  const since = new Date(now.getTime() - 14 * 86_400_000)
  const [row] = await prisma.$queryRaw<Array<{ at: Date | null }>>(Prisma.sql`
    SELECT MAX(p."reportedAt") AS at FROM "AmazonAdsDailyPerformance" p
     WHERE p."entityType" = 'AD_TARGET' AND p."localEntityId" = ANY(${[...targetIds]}::text[]) AND p.date >= ${isoDay(since)}::date`)
  return row?.at ?? null
}

/** The brakes on a whole market: the engine posture and the age of its data. */
export async function marketBrakes(newestReportAt: Date | null, now: Date): Promise<string[]> {
  const brakes: string[] = []
  const posture = await readEnginePosture()
  if (posture.posture === 'stopped') brakes.push(posture.why)
  if (!newestReportAt) brakes.push('no keyword report for the last 14 days')
  else if (now.getTime() - newestReportAt.getTime() > STALE_DATA_HOURS * 3_600_000) brakes.push(`data more than ${STALE_DATA_HOURS} hours old (newest report ${newestReportAt.toISOString()})`)
  return brakes
}

/** The strategy per ad group, as the brain reads it. */
export async function loadStrategy(market: string, adGroupIds: readonly string[], now: Date = new Date()): Promise<Map<string, StrategyRead>> {
  const out = new Map<string, StrategyRead>()
  const launchRows = new Map<string, string>()
  if (!adGroupIds.length) return out
  const view = await openStrategy(market)
  if (view.empty) return out
  for (const [id, e] of await view.forAdGroups(adGroupIds)) {
    const t = e.resolved.fields.get('target')?.value as { targetKind?: unknown; targetPct?: unknown; targetLoPct?: unknown; targetHiPct?: unknown } | undefined
    const target = t && (t.targetKind === 'ACOS' || t.targetKind === 'TACOS') && typeof t.targetPct === 'number' ? { kind: t.targetKind, pct: t.targetPct } as const : null
    // BB-5 — the band, in the target's own kind (either side may be empty).
    const side = (v: unknown) => (typeof v === 'number' ? v : null)
    const band = target && (side(t?.targetLoPct) != null || side(t?.targetHiPct) != null) ? { loPct: side(t?.targetLoPct), hiPct: side(t?.targetHiPct) } : null
    const goal = e.resolved.fields.get('goal')?.value
    out.set(id, {
      target,
      acosPct: e.values.targetAcosPct,
      band,
      goal: typeof goal === 'string' ? goal : null,
      minBidCents: e.values.minBidCents,
      maxBidCents: e.values.maxBidCents,
      maxChangePct: e.values.maxChangePct,
      // BB-8 — the stop bid (a stock or playbook floor lands there); a LAUNCH row's day is set below.
      stopBidCents: e.values.stop?.bidCents ?? null,
      ...(goal === 'LAUNCH' ? { launchDay: null } : {}),
      ...(target && e.resolved.fields.get('target')?.source?.level === 'product' ? { ownTarget: true as const } : {}),
    })
    const row = goal === 'LAUNCH' ? e.resolved.fields.get('goal')?.source?.strategyId : null
    if (row) launchRows.set(id, row)
  }
  // BB-8 — a LAUNCH product's day of its ramp: since the row that sets the goal last changed it to LAUNCH.
  if (launchRows.size) {
    const since = await launchSince([...new Set(launchRows.values())])
    for (const [id, row] of launchRows) {
      const at = since.get(row)
      if (at) out.get(id)!.launchDay = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 86_400_000))
    }
  }
  return out
}

/** BB-8 — per strategy row, when its goal last became LAUNCH (the newest version whose changes set it). */
export async function launchSince(strategyIds: readonly string[]): Promise<Map<string, Date>> {
  if (!strategyIds.length) return new Map()
  const versions = await prisma.adsStrategyVersion.findMany({
    where: { strategyId: { in: [...strategyIds] } },
    orderBy: { createdAt: 'desc' },
    select: { strategyId: true, changes: true, values: true, op: true, createdAt: true },
  })
  const out = new Map<string, Date>()
  for (const v of versions) {
    if (out.has(v.strategyId)) continue
    const changes = Array.isArray(v.changes) ? (v.changes as Array<{ field?: unknown; to?: unknown }>) : []
    const goalTo = changes.find((c) => c?.field === 'goal')?.to
    if (goalTo === 'LAUNCH' || (goalTo == null && (v.values as { goal?: unknown } | null)?.goal === 'LAUNCH' && v.op === 'create')) out.set(v.strategyId, v.createdAt)
  }
  return out
}

/** BB-8 — the overrides' sources for the allowlisted campaigns of one market (see the header). */
export async function loadOverrideSources(
  m: MarketRows,
  q: { campaignIds: readonly string[]; groupIds: readonly string[]; strategy: ReadonlyMap<string, StrategyRead>; previous: ReadonlyMap<string, PreviousDecision>; marketplaces: readonly string[] },
): Promise<Pick<RunRows, 'stock' | 'playbook' | 'lowered' | 'breakEven' | 'breakEvenToday'>> {
  const stopOf = (adGroupId: string) => q.strategy.get(adGroupId)?.stopBidCents ?? DEFAULT_STOP_BID_CENTS
  const [stock, playbook, lowered, breakEven] = await Promise.all([
    loadStockFacts(q.campaignIds, stopOf),
    loadPlaybookFacts(m, q.campaignIds, q.groupIds, stopOf),
    loadLowered(q.previous),
    loadBreakEven(m, q.groupIds, q.marketplaces),
  ])
  return { stock, playbook, lowered, ...breakEven }
}

async function loadStockFacts(campaignIds: readonly string[], stopOf: (adGroupId: string) => number): Promise<Map<string, StockFact>> {
  const out = new Map<string, StockFact>()
  if (!campaignIds.length) return out
  const { adGroups } = await readStockAdGroups({ campaignIds })
  for (const g of adGroups) {
    const f = stockFactOf(g, stopOf(g.id))
    if (f) out.set(g.id, f)
  }
  return out
}

/**
 * What a playbook holds on each campaign: a slot it BUILT while the playbook does not run (stopped → a STOP, never
 * started → its PHASE floor); a slot its phase floors (PHASE_FLOOR_KIND); a floor its STOP took over (STOP_FLOOR_KIND).
 * The floor: the campaign's own stamp, else the lowest stop bid of its ad groups.
 */
async function loadPlaybookFacts(m: MarketRows, campaignIds: readonly string[], groupIds: readonly string[], stopOf: (adGroupId: string) => number): Promise<Map<string, PlaybookFact>> {
  const out = new Map<string, PlaybookFact>()
  if (!campaignIds.length) return out
  const links = await prisma.adsPlaybookLink.findMany({
    where: { refId: { in: [...campaignIds] }, OR: [{ kind: 'slot', origin: 'built' }, { kind: PHASE_FLOOR_KIND }, { kind: STOP_FLOOR_KIND }] },
    select: { kind: true, refId: true, playbookId: true },
  })
  if (!links.length) return out
  const books = new Map((await prisma.adsPlaybook.findMany({ where: { id: { in: [...new Set(links.map((l) => l.playbookId))] } }, select: { id: true, label: true, state: true } })).map((b) => [b.id, b]))
  const groupsOf = new Map<string, string[]>()
  for (const id of groupIds) {
    const g = m.adGroups.get(id)
    if (g) groupsOf.set(g.campaignId, [...(groupsOf.get(g.campaignId) ?? []), id])
  }
  const floorOf = (campaignId: string) => {
    const stops = (groupsOf.get(campaignId) ?? []).map(stopOf)
    return m.campaigns.get(campaignId)?.bidsSuppressedFloorCents ?? (stops.length ? Math.min(...stops) : DEFAULT_STOP_BID_CENTS)
  }
  const rank = { stopped: 3, notStarted: 2, phaseFloor: 1 } as const
  for (const l of links) {
    const book = books.get(l.playbookId)
    if (!book) continue
    const kind: PlaybookFact['kind'] | null = l.kind === STOP_FLOOR_KIND
      ? 'stopped'
      : l.kind === PHASE_FLOOR_KIND
        ? 'phaseFloor'
        : book.state === 'RUNNING' ? null : book.state === 'STOPPED' ? 'stopped' : 'notStarted'
    if (!kind) continue
    const had = out.get(l.refId)
    if (had && rank[had.kind] >= rank[kind]) continue
    out.set(l.refId, { kind, floorCents: floorOf(l.refId), label: book.label })
  }
  return out
}

/**
 * For each keyword the brain last lowered by an override: that override and the bid of its last decision before it.
 * BB-7 review — a give-back that WROTE is a candidate too (heldCents = the floor it left): refused at the gate, the bid
 * still sits at the floor and the next run gives it back again. `wrote`: the brain itself wrote a floor on this keyword
 * since its last decision no override lowered — its saved bid (`suppressedFromBidCents`) is then the brain's own record
 * (facts.ts), never a stop of someone else's.
 */
export async function loadLowered(previous: ReadonlyMap<string, PreviousDecision>): Promise<Map<string, { layer: DecisionLayer; heldCents: number; beforeCents: number | null; wrote: boolean; retryDataDay: string | null; foundCents: number | null; giveBack: GiveBack | null }>> {
  const out = new Map<string, { layer: DecisionLayer; heldCents: number; beforeCents: number | null; wrote: boolean; retryDataDay: string | null; foundCents: number | null; giveBack: GiveBack | null }>()
  // A give-back that found no bid to go back to (a restore hold) still waits for one: it stays a candidate.
  const ids = [...previous].filter(([, p]) => (LOWERING_LAYERS as readonly string[]).includes(p.layer) || p.layer === 'restore').map(([id]) => id)
  if (!ids.length) return out
  // The bid before: a decision no override lowered (a give-back that wrote counts; one that held at the floor does not).
  // BB-21 — a LIVE probe's arm too: a Min-bid hour's give-back returns to the day's arm, not to the bid before the probe.
  // BB-20 — an explore or revive step too (batch 3 review): a brake after it steps from the explored bid, not from the one before.
  // Lane 5 review fix — and a share move; bid-page fix 10-10 — the money brake's step down and the plan's hour move too
  // (decide.ts UNLOWERED_LAYERS, the one list).
  const kept = [...UNLOWERED_LAYERS] as string[]
  // A bid that stands at an older decision (standsAt): what came after that one did not arrive, so it is no bid from before.
  const older = ids.flatMap((id) => { const p = previous.get(id)!; return p.stands ? [{ id, at: p.createdAt.toISOString() }] : [] })
  const upTo = (a: 'd' | 'k') => (older.length ? Prisma.sql`AND NOT EXISTS (SELECT 1 FROM unnest(${older.map((o) => o.id)}::text[], ${older.map((o) => o.at)}::text[]::timestamp[]) AS p(id, at) WHERE p.id = ${Prisma.raw(a)}."targetId" AND ${Prisma.raw(a)}."createdAt" > p.at)` : Prisma.empty)
  // Review fix 10-10 (3) — a LIVE write that did not land (refused, deferred, would-apply) set no bid: it is skipped, and the
  // newest decision whose bid landed is the bid before (its `currentCents` may be a floor: never the bid before).
  const rows = await prisma.$queryRaw<Array<{ targetId: string; decidedCents: number; currentCents: number; layer: string; action: string; mode: string; sent: string | null; beforeHour: unknown; ownBefore: unknown; restoreBefore: unknown; went: number | null; failedLater: boolean }>>(Prisma.sql`
    SELECT DISTINCT ON (d."targetId") d."targetId", d."decidedCents", d."currentCents", d.layer, d.action, d.mode, d.evidence -> 'sent' ->> 'sent' AS sent,
           d.evidence -> 'beforeHour' AS "beforeHour", d.evidence -> 'ownBefore' AS "ownBefore", d.evidence -> 'restoreBefore' AS "restoreBefore", ${WENT} AS went, ${Prisma.raw(failedLaterSql('d'))} AS "failedLater"
      FROM "BidBrainDecision" d
     WHERE d."targetId" = ANY(${ids}::text[]) AND (d.layer = ANY(${kept}::text[]) OR (d.layer = 'restore' AND d.action = 'write')) AND ${landed('d')} ${upTo('d')}
     ORDER BY d."targetId", d."createdAt" DESC`)
  const before = new Map(rows.flatMap((r) => { const b = bidSetBy(r); return b != null ? [[r.targetId, b] as const] : [] }))
  // Bid-page fix 10-10 — the newest give-back a run with evidence decided since that decision (the floor's own runs).
  const memoRows = await prisma.$queryRaw<Array<{ targetId: string; giveBack: unknown }>>(Prisma.sql`
    SELECT DISTINCT ON (d."targetId") d."targetId", d.evidence -> 'giveBack' AS "giveBack"
      FROM "BidBrainDecision" d
      LEFT JOIN (SELECT k."targetId", max(k."createdAt") AS at FROM "BidBrainDecision" k
                  WHERE k."targetId" = ANY(${ids}::text[]) AND (k.layer = ANY(${kept}::text[]) OR (k.layer = 'restore' AND k.action = 'write')) AND ${landed('k')} ${upTo('k')}
                  GROUP BY k."targetId") last ON last."targetId" = d."targetId"
     WHERE d."targetId" = ANY(${ids}::text[]) AND jsonb_typeof(d.evidence -> 'giveBack') = 'object' AND (last.at IS NULL OR d."createdAt" > last.at) ${upTo('d')}
     ORDER BY d."targetId", d."createdAt" DESC`)
  const memo = new Map(memoRows.flatMap((r) => { const g = readGiveBack(r.giveBack); return g ? [[r.targetId, g] as const] : [] }))
  // Did the brain write a floor since the last decision no override lowered (a give-back that wrote counts as one)?
  const lowering = [...LOWERING_LAYERS] as string[]
  // Pre-go-live — and the bid its first floor found (that floor decision's currentCents): under auto-undo's pin the give-back
  // goes no higher than it.
  const wroteRows = await prisma.$queryRaw<Array<{ targetId: string; found: number | null }>>(Prisma.sql`
    SELECT d."targetId", (array_agg(d."currentCents" ORDER BY d."createdAt") FILTER (WHERE d.layer = ANY(${lowering}::text[])))[1] AS found
      FROM "BidBrainDecision" d
      LEFT JOIN (SELECT k."targetId", max(k."createdAt") AS at FROM "BidBrainDecision" k
                  WHERE k."targetId" = ANY(${ids}::text[]) AND k.layer = ANY(${kept}::text[]) AND ${landed('k')} ${upTo('k')}
                  GROUP BY k."targetId") last ON last."targetId" = d."targetId"
     WHERE d."targetId" = ANY(${ids}::text[]) AND d.action = 'write' AND (d.layer = ANY(${lowering}::text[]) OR d.layer = 'restore')
       AND (last.at IS NULL OR d."createdAt" > last.at) ${upTo('d')}
     GROUP BY d."targetId"`)
  const wrote = new Set(wroteRows.map((r) => r.targetId))
  const found = new Map(wroteRows.filter((r) => r.found != null).map((r) => [r.targetId, Number(r.found)]))
  for (const id of ids) {
    const p = previous.get(id)!
    // A give-back that wrote left the keyword at `currentCents` (its floor) if the gate refused it.
    const held = p.layer === 'restore' && p.action === 'write' ? p.currentCents
      // From a floor to a higher one: until now the write was lifted to the engines' own lowest bid (live-writer.ts isExactWrite).
      : p.action === 'write' && p.decidedCents > p.currentCents ? Math.max(p.decidedCents, ENGINE_FLOOR_CENTS) : p.decidedCents
    // Pre-go-live — a give-back the gate refused: the data day it was refused on (its retry that day is not logged again).
    const retryDataDay = p.layer === 'restore' && p.action === 'write' && p.sent === 'refused' ? p.dataDay ?? null : null
    out.set(id, { layer: p.layer as DecisionLayer, heldCents: held, beforeCents: before.get(id) ?? null, wrote: wrote.has(id), retryDataDay, foundCents: found.get(id) ?? null, giveBack: memo.get(id) ?? null })
  }
  return out
}

/**
 * Review fix 10-10 (3) — a decision whose bid landed (or set none): not a LIVE write that was refused, deferred by the caps
 * or would-apply under SUGGEST. A give-back always counts (refused, it is the bid to give back again: bidSetBy). So does a move of the plan's hour that
 * names the brain's own bid: that is what comes back, whatever became of the hour's lower one. SQL, `a` the table's alias.
 */
const landed = (a: 'd' | 'k') => Prisma.raw(`NOT (${a}.action = 'write' AND ${a}.layer <> 'restore' AND NOT (${a}.layer = 'plan_hour' AND COALESCE(jsonb_typeof(${a}.evidence -> 'beforeHour'), '') = 'number') AND ${a}.mode = 'LIVE' AND (COALESCE(${a}.evidence -> 'sent' ->> 'sent', 'queued') NOT IN ('queued', 'unchanged') OR ${failedLaterSql(a)}))`)

/**
 * Re-review minor — a queued write that failed later in the queue (FAILED, CANCELLED, replaced before it was sent): its
 * typed mutation by its queue row says so. Such a write set no bid at Amazon either. SQL, `a` the table's alias.
 */
const failedLaterSql = (a: 'd' | 'k') => `EXISTS (SELECT 1 FROM "AdMutation" m WHERE m."entityType" = 'AD_TARGET' AND m."entityId" = ${a}."targetId" AND m.field = 'bid' AND m."outboundQueueId" = ${a}.evidence -> 'sent' ->> 'outboundQueueId' AND m.state IN ('FAILED', 'CANCELLED', 'SUPERSEDED'))`

/**
 * The bid a kept decision left (loadLowered reads only those whose bid landed): its decided bid; Owner decision A — the
 * brain's own bid when the plan's hour held it below; review fix 10-10 (3) — a give-back that did not land: the bid before
 * it (its goal raise never landed; without one recorded, the bid it asked for, given back again). The brain's own one (`ownBefore`): `restoreBefore` is the
 * bid that stood when the floor came, and in an hour that held the bid lower that is the hour's. Pure.
 */
export function bidSetBy(d: { decidedCents: number; currentCents: number; layer: string; action: string; mode: string; sent: string | null; beforeHour?: unknown; ownBefore?: unknown; restoreBefore?: unknown; went?: number | null; failedLater?: boolean }): number | null {
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null)
  const unlanded = d.action === 'write' && d.mode === 'LIVE' && ((d.sent != null && d.sent !== 'queued' && d.sent !== 'unchanged') || d.failedLater === true)
  // Owner decision A (10-10) — held below the brain's own bid by the plan's hour: the brain's own bid is the bid before.
  const own = num(d.beforeHour)
  // Any other write that did not land set no bid (the query leaves it out; null here too).
  if (unlanded && d.layer !== 'restore' && !(d.layer === 'plan_hour' && own != null)) return null
  if (unlanded && num(d.ownBefore) != null) return num(d.ownBefore)
  if (own != null) return own
  if (unlanded) return num(d.restoreBefore) ?? d.decidedCents
  // A step of a climb (`went`) is not the own bid; one that climbs from nowhere low is the bid that really went.
  return d.went == null || d.layer === 'restore' ? d.decidedCents : ownOfStep({ layer: d.layer, wish: d.decidedCents, went: d.went, before: num(d.ownBefore) }) ?? d.went
}

/** Owner decision A (10-10) — each keyword whose newest decision the plan's hour held below the brain's own bid. Pure. */
export function planHeldOf(previous: ReadonlyMap<string, PreviousDecision>): Map<string, { cents: number; fromCents: number; beforeCents: number }> {
  const out = new Map<string, { cents: number; fromCents: number; beforeCents: number }>()
  for (const [id, p] of previous) if (p.beforeHour != null) out.set(id, { cents: p.went ?? p.decidedCents, fromCents: p.currentCents, beforeCents: p.beforeHour })
  return out
}

/** Bid-page fix 10-10 — a stored give-back (`evidence.giveBack`), checked; null when absent or malformed. Pure. */
export function readGiveBack(v: unknown): GiveBack | null {
  if (!v || typeof v !== 'object') return null
  const g = v as Record<string, unknown>
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  if (typeof g.dataDay !== 'string' || !num(g.fromCents) || !num(g.cents) || typeof g.why !== 'string') return null
  const s = g.step as Record<string, unknown> | null | undefined
  const step = s && typeof s === 'object' && typeof s.dataDay === 'string' && num(s.fromCents) && num(s.toCents) ? { dataDay: s.dataDay, fromCents: s.fromCents as number, toCents: s.toCents as number } : null
  return { dataDay: g.dataDay, fromCents: g.fromCents as number, cents: g.cents as number, goalBidCents: num(g.goalBidCents) ? (g.goalBidCents as number) : null, step, why: g.why }
}

/**
 * Each ad group's break-even ACoS: its products' (with usable profit data) together, `togetherOf`. `breakEvenToday`: the
 * number of today, only for the ad groups where the one in force is another number.
 */
async function loadBreakEven(m: MarketRows, groupIds: readonly string[], marketplaces: readonly string[]): Promise<{ breakEven: Map<string, number>; breakEvenToday?: Map<string, number> }> {
  const breakEven = new Map<string, number>(), breakEvenToday = new Map<string, number>()
  const products = [...new Set(groupIds.flatMap((id) => m.adGroups.get(id)?.productIds ?? []))]
  if (!products.length) return { breakEven }
  const be = await breakevenByProduct(products, marketplaces)
  if (!be.size) return { breakEven }
  const round = (x: number) => Math.round(x * 10_000) / 10_000
  for (const id of groupIds) {
    const limit = togetherOf((m.adGroups.get(id)?.productIds ?? []).flatMap((p) => be.get(p) ?? []))
    if (!limit) continue
    breakEven.set(id, round(limit.inForce))
    if (round(limit.today) !== round(limit.inForce)) breakEvenToday.set(id, round(limit.today))
  }
  return { breakEven, ...(breakEvenToday.size ? { breakEvenToday } : {}) }
}

export interface LastWrite { actor: string | null; at: Date }
export interface PreviousDecision {
  action: string
  layer: string
  currentCents: number
  decidedCents: number
  createdAt: Date
  lastStep: { dataDay: string; fromCents: number; toCents: number; nowcast?: boolean } | null
  /** Pre-go-live — the data day it decided on, and what became of its write (`evidence.sent.sent`: queued, refused, …). */
  dataDay?: string
  sent?: string | null
  /** Bid-page fix 10-10 — its give-back's identity (decide.ts giveBackKey); null: it carries none. */
  giveBackKey?: string | null
  /** Owner decision A (10-10) — the brain's own bid this hour's plan ceiling held it below (`evidence.beforeHour`); null: none. */
  beforeHour?: number | null
  /** What really went, where it is not `decidedCents` (that is the brain's wish then): one step of a climb (live-writer.ts WriteOutcome `cents`). */
  went?: number
  /** Not the newest one: the bid stands here, because what came after it did not arrive (standsAt). */
  stands?: true
}

/** Each keyword's newest bid write in the last 30 days (who and when). */
export async function lastBidWrites(targetIds: readonly string[], now: Date): Promise<Map<string, LastWrite>> {
  if (!targetIds.length) return new Map()
  const rows = await prisma.$queryRaw<Array<{ entityId: string; userId: string | null; createdAt: Date }>>(Prisma.sql`
    SELECT DISTINCT ON (l."entityId") l."entityId", l."userId", l."createdAt" FROM "AdvertisingActionLog" l
     WHERE l."entityType" = 'AD_TARGET' AND l."actionType" = 'AD_BID_UPDATE' AND l."entityId" = ANY(${[...targetIds]}::text[])
       AND l."createdAt" >= ${new Date(now.getTime() - 30 * 86_400_000)}
     ORDER BY l."entityId", l."createdAt" DESC`)
  return new Map(rows.map((r) => [r.entityId, { actor: r.userId, at: r.createdAt }]))
}

interface PreviousRow { targetId: string; action: string; layer: string; currentCents: number; decidedCents: number; createdAt: Date; lastStep: unknown; dataDay: string; sent: string | null; giveBack: unknown; beforeHour: unknown; ownBefore: unknown; went: number | null }
/** The cents that a decision's write really sent, where the largest change of one step held them; null: the bid decided. */
const WENT = Prisma.raw(`CASE WHEN jsonb_typeof(d.evidence -> 'sent' -> 'cents') = 'number' THEN (d.evidence -> 'sent' ->> 'cents')::int END`)
/** The same from the write itself, for a row of the release before, which had only the wish: the bid `b.cents` is the one that this decision's write asked for. */
const SENT_AS = Prisma.raw(`(d.action = 'write' AND EXISTS (SELECT 1 FROM "AdMutation" m WHERE m."entityType" = 'AD_TARGET' AND m."entityId" = d."targetId" AND m.field = 'bid' AND m."outboundQueueId" = d.evidence -> 'sent' ->> 'outboundQueueId' AND m."intendedValue" = b.cents::text))`)
const PREVIOUS = Prisma.sql`d.action, d.layer, d."currentCents", d."decidedCents", d."createdAt", d.evidence -> 'lastStep' AS "lastStep",
           to_char(d."dataDay", 'YYYY-MM-DD') AS "dataDay", d.evidence -> 'sent' ->> 'sent' AS sent, d.evidence -> 'giveBack' AS "giveBack",
           d.evidence -> 'beforeHour' AS "beforeHour", d.evidence -> 'ownBefore' AS "ownBefore"`
function previousOf(r: PreviousRow): PreviousDecision {
  const num = (x: unknown) => (typeof x === 'number' && x > 0 ? x : null), went = num(r.went)
  const s = r.lastStep as { dataDay?: unknown; fromCents?: unknown; toCents?: unknown; nowcast?: unknown } | null
  // Batch 2 review fix — a step taken with the nowcast on keeps its mark (nowcast.ts nowcastLastSteps never re-keys it).
  const lastStep = s && typeof s.dataDay === 'string' && typeof s.fromCents === 'number' && typeof s.toCents === 'number'
    ? { dataDay: s.dataDay, fromCents: s.fromCents, toCents: s.toCents, ...(s.nowcast === true ? { nowcast: true } : {}) }
    : null
  return { action: r.action, layer: r.layer, currentCents: r.currentCents, decidedCents: r.decidedCents, createdAt: r.createdAt, lastStep, dataDay: r.dataDay, sent: r.sent, giveBackKey: giveBackKey(readGiveBack(r.giveBack)), beforeHour: num(r.beforeHour) ?? ownOfStep({ layer: r.layer, wish: r.decidedCents, went, before: num(r.ownBefore) }), ...(went != null ? { went } : {}) }
}
/** Each keyword's newest decision of the brain in the last 30 days. */
export async function previousDecisions(targetIds: readonly string[], now: Date): Promise<Map<string, PreviousDecision>> {
  if (!targetIds.length) return new Map()
  const rows = await prisma.$queryRaw<PreviousRow[]>(Prisma.sql`
    SELECT DISTINCT ON (d."targetId") d."targetId", ${PREVIOUS}, ${WENT} AS went
      FROM "BidBrainDecision" d
     WHERE d."targetId" = ANY(${[...targetIds]}::text[]) AND d."createdAt" >= ${new Date(now.getTime() - 30 * 86_400_000)}
     ORDER BY d."targetId", d."createdAt" DESC`)
  return new Map(rows.map((r) => [r.targetId, previousOf(r)]))
}

/**
 * The decision that each bid of an owned campaign stands at. Mostly the newest. But where the bid is another one by now, that one did not arrive, or a later
 * look had counted on one that then did not (the way back waits in the queue, the next look reads the bid as up, and Amazon refuses it): the bid sits at the
 * floor or at the hour's bid from before it, and nothing would ever bring it back. Then it is the newest one that left this very bid (also when Amazon never
 * took that one: what counts is where Nexus has the bid). Only where the brain was the last who wrote it, and has run the campaign since.
 */
export async function standsAt(previous: ReadonlyMap<string, PreviousDecision>, bids: ReadonlyMap<string, number>, lastWrites: ReadonlyMap<string, LastWrite>, now: Date): Promise<ReadonlyMap<string, PreviousDecision>> {
  // Left at the bid that the newest one found: a way back, and one that says the brain's own bid, tell it themselves.
  const says = (p: PreviousDecision, cents: number) => (p.went ?? p.decidedCents) === cents || (p.currentCents === cents && (p.beforeHour != null || (p.layer === 'restore' && p.action === 'write')))
  const other = [...previous].flatMap(([id, p]) => { const cents = bids.get(id); return cents == null || says(p, cents) || !lastWrites.get(id)?.actor?.startsWith(BRAIN_ACTOR) ? [] : [{ id, cents }] })
  if (!other.length) return previous
  const rows = await prisma.$queryRaw<PreviousRow[]>(Prisma.sql`
    SELECT DISTINCT ON (d."targetId") d."targetId", ${PREVIOUS}, NULLIF(b.cents, d."decidedCents") AS went
      FROM "BidBrainDecision" d
      JOIN unnest(${other.map((o) => o.id)}::text[], ${other.map((o) => o.cents)}::int[]) AS b(id, cents) ON b.id = d."targetId" AND (b.cents = COALESCE(${WENT}, d."decidedCents") OR ${SENT_AS})
     WHERE d.mode = 'LIVE' AND d."createdAt" >= ${new Date(now.getTime() - 30 * 86_400_000)}
       AND NOT (d.action = 'write' AND COALESCE(d.evidence -> 'sent' ->> 'sent', 'queued') NOT IN ('queued', 'unchanged'))
       AND NOT EXISTS (SELECT 1 FROM "BidBrainDecision" s WHERE s."targetId" = d."targetId" AND s."createdAt" > d."createdAt" AND s.mode <> 'LIVE')
     ORDER BY d."targetId", d."createdAt" DESC`)
  return rows.length ? new Map([...previous, ...rows.map((r) => [r.targetId, { ...previousOf(r), stands: true as const }] as const)]) : previous
}

/** The run's other facts for the allowlisted campaigns of one market. */
/**
 * BB-7 — `owned`: the campaigns the brain owns this run (their hourly plan's hour and today's Min-bid entries are read);
 * `clockNow`: the database clock the plan's hour is read on (rank-defend's), else `now`.
 */
export async function loadRun(m: LoadedMarket, now: Date, opts: { owned?: ReadonlySet<string>; clockNow?: Date } = {}): Promise<{ run: RunRows; lastWrites: Map<string, LastWrite>; previous: Map<string, PreviousDecision> }> {
  const campaignIds = [...m.campaigns.values()].filter((c) => c.allowlisted).map((c) => c.id)
  const campaignSet = new Set(campaignIds)
  const groupIds = [...m.adGroups.values()].filter((g) => campaignSet.has(g.campaignId)).map((g) => g.id)
  const groupSet = new Set(groupIds)
  const targetIds = m.targets.filter((t) => groupSet.has(t.adGroupId)).map((t) => t.id)
  const [brakes, strategy, owner, personHeld, holds, enrollments, lastWrites, previous, keywordOwn] = await Promise.all([
    marketBrakes(m.newestReportAt, now),
    loadStrategy(m.market, groupIds, now),
    readOwnerTargets([]),
    // KAPI-B — a person's Manual hold holds the keyword; a hand-back (Auto) since his bid makes it the brain's again.
    personBidTargetIds({ now }),
    prisma.bidHold.findMany({
      where: { campaignId: { in: campaignIds }, endedAt: null, OR: [{ until: null }, { until: { gt: now } }] },
      select: { campaignId: true, targetId: true, kind: true, by: true, until: true, reason: true, floorCents: true },
    }),
    // BB-8 — a HELD enrollment past its `heldUntil` no longer holds (read as LIVE).
    prisma.bidBrainEnrollment.findMany({ where: { campaignId: { in: campaignIds } }, select: { campaignId: true, mode: true, heldBy: true, heldUntil: true } })
      .then((rows) => rows.map((e) => (e.mode === 'HELD' && e.heldUntil && e.heldUntil <= now ? { ...e, mode: 'LIVE' } : e))),
    lastBidWrites(targetIds, now),
    previousDecisions(targetIds, now),
    // KAPI-B — each keyword's own goal and max and the Owner's lock of its bid (one query; a tick too).
    loadKeywordOwn(m.targets.filter((t) => groupSet.has(t.adGroupId)).map((t) => ({ id: t.id, adGroupId: t.adGroupId, campaignId: m.adGroups.get(t.adGroupId)!.campaignId, market: m.market })), {
      productsOf: async (ids) => campaignProducts(m, ids),
    }),
  ])
  const accountDefaultPct = typeof owner.accountDefaultPct === 'number' ? owner.accountDefaultPct : null
  // BB-5 — a TACoS target needs each family's total Amazon sales (read only when one is in force here).
  const tacosGroups = groupIds.filter((id) => strategy.get(id)?.target?.kind === 'TACOS')
  const tacosFamilies = [...new Set(tacosGroups.flatMap((id) => m.adGroups.get(id)?.families ?? []))]
  const familySales = tacosFamilies.length ? await loadFamilySales(m.market, tacosFamilies, new Date(`${m.dataDay}T00:00:00Z`)) : new Map<string, number>()
  const lastSteps = new Map([...previous].flatMap(([id, p]) => (p.lastStep ? [[id, p.lastStep] as const] : [])))
  // Profit rows carry the market's code ('IT'), as the roll-up writes them.
  const mine = new Map(!opts.owned?.size ? [] : m.targets.flatMap((t) => (groupSet.has(t.adGroupId) && opts.owned!.has(m.adGroups.get(t.adGroupId)!.campaignId) ? [[t.id, t.bidCents] as const] : [])))
  const stood = mine.size ? await standsAt(previous, mine, lastWrites, now) : previous
  const sources = await loadOverrideSources(m, { campaignIds, groupIds, strategy, previous: stood, marketplaces: [m.market] })
  const directives = await loadDirectives(campaignIds, now)
  // BB-18 — the bid that served each keyword's window clicks; BB-7 — the hourly plan's hour of each owned campaign.
  const ownedHere = campaignIds.filter((id) => opts.owned?.has(id))
  const { minBidEntriesToday } = ownedHere.length ? await import('../../../jobs/ad-rank-defend.job.js') : { minBidEntriesToday: null }
  // Batch 2 fix — the money brain's brake on each campaign whose product's budgets lever is the brain's (money-brake.ts).
  const { loadMoneyBrakes } = await import('./money-brake.js')
  const [servingBids, planHours, minBidEntries, spendGuard, moneyBrakes, intraday] = await Promise.all([
    // BB-15 — under the nowcast, the bid that served its window (to yesterday).
    m.light ? Promise.resolve(new Map<string, number>()) : loadServingBids(m.targets.filter((t) => groupSet.has(t.adGroupId)), m.window ?? settledBounds(MAX_WINDOW_DAYS, 'SPONSORED_PRODUCTS', { now })),
    loadPlanHours(ownedHere, opts.clockNow ?? now),
    minBidEntriesToday ? minBidEntriesToday(ownedHere, opts.clockNow ?? now, ['rank-defend', 'bid-brain']) : Promise.resolve(new Map<string, number>()),
    // BB-10 — the brain's own raise cap: this hour's spend against the same hour of the last 7 days.
    loadSpendGuard(ownedHere, opts.clockNow ?? now),
    loadMoneyBrakes(campaignIds, m.market, opts.clockNow ?? now),
    // BB-17 — the intraday brakes (spend, CPC spike, budget) of the campaigns it owns; NEXUS_BID_BRAIN_INTRADAY=off: none.
    loadIntraday(m, ownedHere, opts.clockNow ?? now),
  ])
  return {
    run: {
      ...sources,
      directives,
      marketBrakes: brakes,
      strategy,
      accountDefaultPct,
      personHeld,
      holds,
      enrollments: new Map(enrollments.map((e) => [e.campaignId, { mode: e.mode, heldBy: e.heldBy, heldUntil: e.heldUntil }])),
      lastSteps,
      familySales,
      servingBids,
      planHours,
      minBidEntries,
      spendGuard,
      ...(moneyBrakes.size ? { moneyBrakes } : {}),
      owned: new Set(ownedHere),
      ...(intraday ? { intraday } : {}),
      brainWroteLast: new Set([...mine.keys()].filter((id) => lastWrites.get(id)?.actor?.startsWith(BRAIN_ACTOR))),
      planHeld: planHeldOf(stood),
      ...(keywordOwn.size ? { keywordOwn } : {}),
    },
    lastWrites,
    previous,
  }
}

/** BB-9 — the rules' active inputs per campaign, each named by who asked (a rule by its name). */
export async function loadDirectives(campaignIds: readonly string[], now: Date = new Date()): Promise<Map<string, DirectiveRow[]>> {
  const out = new Map<string, DirectiveRow[]>()
  if (!campaignIds.length) return out
  const rows = await prisma.bidDirective.findMany({
    where: { campaignId: { in: [...campaignIds] }, OR: [{ until: null }, { until: { gt: now } }] },
    select: { campaignId: true, targetId: true, lane: true, kind: true, valueCents: true, valuePct: true, source: true },
    orderBy: { createdAt: 'asc' },
  })
  if (!rows.length) return out
  const ruleIds = [...new Set(rows.flatMap((r) => (r.source.startsWith('rule:') ? [r.source.slice(5)] : [])))]
  const names = new Map(ruleIds.length ? (await prisma.automationRule.findMany({ where: { id: { in: ruleIds } }, select: { id: true, name: true } })).map((r) => [r.id, r.name]) : [])
  for (const r of rows) {
    const rule = r.source.startsWith('rule:') ? r.source.slice(5) : null
    const label = rule ? `rule "${names.get(rule) ?? rule}"` : r.source
    out.set(r.campaignId, [...(out.get(r.campaignId) ?? []), { targetId: r.targetId, lane: r.lane, kind: r.kind, valueCents: r.valueCents, valuePct: r.valuePct, label }])
  }
  return out
}


// ── KAPI-B — each keyword's own goal, max and lock ──────────────────────────────────────────────────────────────────

const OVERRIDE_SELECT = { id: true, productId: true, marketplace: true, scope: true, campaignId: true, kind: true, key: true, ref: true, value: true, by: true, reason: true, createdAt: true, endedAt: true } as const
/** The keyword-only settings the brain reads per keyword (brain/levers.ts keywordOnly). */
const KEYWORD_OWN_KEYS = ['targetAcosPct', 'maxBidCents', 'tosTargetPct'] as const

/** One keyword as loadKeywordOwn reads it: its ad group, its campaign and its market's code. */
export interface KeywordRef { id: string; adGroupId: string; campaignId: string; market: string | null }

/** KAPI-B — what one keyword holds of its own, with each value's provenance (the Bid page shows who and when). */
export interface KeywordOwnRead extends KeywordOwnFacts {
  /** Each value's provenance (who set it, when, why), for a reader that shows them. */
  provenance: { acos: Provenance | null; max: Provenance | null; tos: Provenance | null; lock: (Provenance & { ref: string }) | null }
  /** The keyword's own top-of-search share target (the share layer reads it itself, share-load.ts: shown, not decided on here). */
  tos?: { pct: number; by: string } | null
}

/** "the Owner's keyword value (user:x, 2026-10-10)" — a keyword's own value in words, for the why. Pure. */
const ownWords = (p: Provenance): string => `${p.by ?? 'the Owner'}${p.at ? `, ${p.at.slice(0, 10)}` : ''}`

/**
 * KAPI-B — each keyword's own goal and max (brain/settings.ts targetAcosPct, maxBidCents — and, for a reader that shows
 * it, its own tosTargetPct, which the share layer reads itself: a VALUE override with ref
 * target:<AdTarget.id>, at its campaign's scope before its product's — the product being the one family its campaign
 * advertises, as share-load.ts reads a keyword's tosTargetPct; a shared campaign has none, D2) and the Owner's lock of its
 * bid (a LOCK of the bids lever whose ref names the keyword, target:<id>, or its ad group, adGroup:<id> — at its campaign's
 * scope or any product's in its market: a brake is obeyed wherever it was set). ONE query; `productsOf` only when a
 * product's keyword value is open. Stored rows that no longer validate are ignored (fail closed). A keyword with none of
 * them is left out: with nothing set anywhere the map is empty and every fact stays as it was.
 */
export async function loadKeywordOwn(targets: readonly KeywordRef[], opts: { productsOf?: (campaignIds: string[]) => Promise<ReadonlyMap<string, string | null>> } = {}): Promise<Map<string, KeywordOwnRead>> {
  const out = new Map<string, KeywordOwnRead>()
  if (!targets.length) return out
  const campaignIds = [...new Set(targets.map((t) => t.campaignId))]
  const markets = [...new Set(targets.map((t) => t.market).filter((x): x is string => !!x))]
  const refs = [...new Set([...targets.map((t) => `target:${t.id}`), ...targets.map((t) => `adGroup:${t.adGroupId}`)])]
  const rows = await prisma.adsBrainOverride.findMany({
    where: {
      endedAt: null, ref: { in: refs },
      OR: [{ kind: 'VALUE', key: { in: [...KEYWORD_OWN_KEYS] } }, { kind: 'LOCK', key: 'bids' }],
      AND: [{ OR: [{ scope: 'CAMPAIGN', campaignId: { in: campaignIds } }, ...(markets.length ? [{ scope: 'PRODUCT', marketplace: { in: markets } }] : [])] }],
    },
    select: OVERRIDE_SELECT,
  }) as OverrideRow[]
  if (!rows.length) return out
  const productOf = opts.productsOf && rows.some((r) => r.kind === 'VALUE' && r.scope === 'PRODUCT') ? await opts.productsOf(campaignIds) : new Map<string, string | null>()
  const byRef = new Map<string, OverrideRow[]>()
  for (const r of rows) byRef.set(r.ref, [...(byRef.get(r.ref) ?? []), r])
  const iso = (d: Date | string) => (d instanceof Date ? d.toISOString() : String(d))
  for (const t of targets) {
    const own = byRef.get(`target:${t.id}`) ?? []
    const values = own.filter((r) => r.kind === 'VALUE')
    const input = { productId: productOf.get(t.campaignId) ?? '', market: t.market ?? '', campaignId: t.campaignId, targetId: t.id, overrides: values }
    const acos = values.length ? resolveKeywordOwn(input, 'targetAcosPct') : null
    const max = values.length ? resolveKeywordOwn(input, 'maxBidCents') : null
    const tos = values.length ? resolveKeywordOwn(input, 'tosTargetPct') : null
    // The Owner's lock of the keyword's bid, else of its ad group's bids: open, valid, at its campaign or in its market.
    const locks = [...own, ...(byRef.get(`adGroup:${t.adGroupId}`) ?? [])]
      .filter((r) => r.kind === 'LOCK' && (r.scope === 'CAMPAIGN' ? r.campaignId === t.campaignId : r.scope === 'PRODUCT' && r.marketplace === t.market))
      .filter((r) => !('refusal' in validateOverride({ scope: r.scope as 'PRODUCT' | 'CAMPAIGN', campaignId: r.campaignId, kind: 'LOCK', key: r.key, ref: r.ref, value: r.value })))
      .sort((a, b) => (keywordRefTarget(b.ref) ? 1 : 0) - (keywordRefTarget(a.ref) ? 1 : 0) || iso(b.createdAt).localeCompare(iso(a.createdAt)))
    const lock = locks[0] ?? null
    const lockProv = lock ? { source: lock.scope === 'CAMPAIGN' ? 'campaign' as const : 'product' as const, overrideId: lock.id, by: lock.by, at: iso(lock.createdAt), reason: lock.reason, ref: lock.ref } : null
    const acosOk = acos && typeof acos.value === 'number' && Number.isFinite(acos.value) && acos.value > 0 ? acos : null
    const maxOk = max && typeof max.value === 'number' && Number.isFinite(max.value) && max.value > 0 ? max : null
    const tosOk = tos && typeof tos.value === 'number' && Number.isFinite(tos.value) && tos.value > 0 ? tos : null
    if (!acosOk && !maxOk && !tosOk && !lock) continue
    out.set(t.id, {
      ...(acosOk ? { acos: { pct: acosOk.value as number, by: ownWords(acosOk) } } : {}),
      ...(maxOk ? { max: { cents: maxOk.value as number, by: ownWords(maxOk) } } : {}),
      ...(lock ? { lock: { by: `${keywordRefTarget(lock.ref) ? 'this keyword\'s bid' : 'its ad group\'s bids'} locked by ${describeProvenance(lockProv!)}${lock.reason ? ` ("${lock.reason}")` : ''}` } } : {}),
      ...(tosOk ? { tos: { pct: tosOk.value as number, by: ownWords(tosOk) } } : {}),
      provenance: { acos: acosOk, max: maxOk, tos: tosOk, lock: lockProv },
    })
  }
  return out
}
