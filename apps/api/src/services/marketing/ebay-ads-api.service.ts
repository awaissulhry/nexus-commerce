import { WorkspaceCache } from '../../lib/workspace-cache.js'
/**
 * E2 (eBay Ads) — typed Sell Marketing API client: entity reads, the async
 * report-task calls, and (since E4) the thin write wrappers. Callers must
 * route writes through ebay-ads-write.service.ts, which owns the write gate,
 * the guardrails and the CampaignAction audit.
 *
 * Every outbound request is budgeted through the ads-core QuotaLedger against
 * the verified quotas: report methods 200/hr/seller (we reserve under 180),
 * Marketing "Ads" API 10k/day/app shared by reads AND writes.
 *
 * Fail modes: reads fail OPEN on a store outage (a lost read costs one wasted
 * call); writes and report-task creation fail CLOSED (an unmetered write can
 * breach the account quota and mutate the live account). One unit is reserved
 * per outbound HTTP request, including each retry.
 *
 * 429 handling reuses channel-batch/rate-limit.ts (Retry-After ladder).
 */

import { ebaySend } from '../gateway/ebay.js'
import { logger } from '../../utils/logger.js'
import { EbayAuthService } from '../ebay-auth.service.js'
import prisma from '../../db.js'
import { QuotaLedger, MemoryQuotaStore, RedisQuotaStore, type QuotaStore } from '../ads-core/quota-ledger.js'
import { defaultRateLimitBackoffMs } from '../channel-batch/rate-limit.js'
import { EbayApiError, parseEbayErrors } from '../ads-core/ebay-error.js'
import { tryResolveConnection, resolveConnection, listActiveConnections } from '../connection-resolver.service.js'

export { EbayApiError } from '../ads-core/ebay-error.js'

/** Build a classified error from a failed Response, preserving eBay's words. */
async function ebayError(what: string, r: Response): Promise<EbayApiError> {
  const body = await r.text().catch(() => '')
  return new EbayApiError(what, r.status, parseEbayErrors(body), body)
}

const API_BASE = process.env.EBAY_API_BASE ?? 'https://api.ebay.com'

// ── Quota ledgers (lazy Redis; memory fallback keeps dev/tests working) ────
// Three ledgers, two budgets. Reads and writes share the SAME daily budget key
// (they are the same eBay "Ads" 10k/day pool) but differ in fail mode: a read
// that slips through on a Redis outage costs a wasted call, whereas an
// unmetered WRITE can breach the account's quota and mutate the live account.
// So writes fail CLOSED, exactly like report-task creation. (E8.0-1)
let _ledgers: { reads: QuotaLedger; writes: QuotaLedger; reports: QuotaLedger } | null = null
async function ledgers(): Promise<{ reads: QuotaLedger; writes: QuotaLedger; reports: QuotaLedger }> {
  if (_ledgers) return _ledgers
  let store: QuotaStore
  try {
    const { redis } = await import('../../lib/queue.js')
    store = new RedisQuotaStore(() => redis.connection)
  } catch {
    store = new MemoryQuotaStore()
  }
  _ledgers = {
    reads: new QuotaLedger(store, { failMode: 'open' }),
    writes: new QuotaLedger(store, { failMode: 'closed' }),
    reports: new QuotaLedger(store, { failMode: 'closed' }),
  }
  return _ledgers
}

/** The eBay Marketing "Ads" 10k/day/app pool — reads AND writes draw on it. */
const ADS_DAILY_BUDGET = { key: 'ebay:mkt:ads-daily', limit: Number(process.env.NEXUS_EBAY_ADS_DAILY_CALL_BUDGET ?? 9000), windowSec: 86_400 }
const REPORTS_BUDGET = { key: 'ebay:mkt:reports-hourly', limit: Number(process.env.NEXUS_EBAY_REPORTS_HOURLY_BUDGET ?? 180), windowSec: 3600 }

export class EbayAdsQuotaError extends Error {
  constructor(public readonly retryAfterSec: number, degraded = false) {
    super(
      degraded
        ? 'eBay ads quota store unavailable (fail-closed for report calls) — check Redis or set NEXUS_EBAY_ADS_QUOTA_MODE=off for a supervised manual run'
        : `eBay ads quota budget exhausted — retry in ${retryAfterSec}s`,
    )
  }
}

/** Ops escape hatch for supervised manual backfills (documented in E2 doc). */
const quotaBypassed = () => process.env.NEXUS_EBAY_ADS_QUOTA_MODE === 'off'

// ── Token per named connection ──────────────────────────────────────────────
export interface EbayAdsAuth { connectionId: string; token: string }

/**
 * P4.5a — the token of ONE NAMED eBay account.
 *
 * `EbayCampaign.channelConnectionId` is a required column with a relation, so every
 * campaign already knows which account it belongs to. Before this, every ads write
 * threw that away and asked for the PRIMARY account's token instead
 * (`getActiveEbayAdsAuth`, 24 call sites) — the misroute P0.7 refused for listing
 * writes and deferred here by name ("eBay Promoted Listings writes (ads, not
 * listings; P4.5)").
 *
 * Resolving by id also refuses an account that is no longer active, which asking for
 * "the primary" cannot do: the primary is by definition active, so a write aimed at a
 * disconnected account silently became a write to a different, live one.
 */
export async function getEbayAdsAuthFor(connectionId: string): Promise<EbayAdsAuth> {
  const conn = await resolveConnection({ accountId: connectionId })
  if (conn.channelType !== 'EBAY') {
    throw new Error(`[E2][ebay-ads] connection ${connectionId} is ${conn.channelType}, not EBAY — nothing was sent`)
  }
  const token = await new EbayAuthService().getValidToken(conn.id)
  return { connectionId: conn.id, token }
}

/**
 * Every active eBay account, most-primary first.
 *
 * P4.5a — the entity sync used to visit the primary alone and report
 * `connections: 1`, so a second account's campaigns could never enter our database.
 * That is also what kept the write misroute above LATENT: no campaign row named the
 * second account, so "the primary" happened to be right every time. The producer and
 * the consumer therefore land together — fixing the sweep without the write would
 * have pointed every second-account campaign's writes at the first account.
 */
export async function listEbayAdsAccounts(): Promise<EbayAdsAuth[]> {
  const rows = await listActiveConnections('EBAY')
  const out: EbayAdsAuth[] = []
  for (const row of rows) {
    try {
      out.push({ connectionId: row.id, token: await new EbayAuthService().getValidToken(row.id) })
    } catch (e) {
      // One account without a usable token must not hide the others. The caller
      // reports the count it reached, so a shortfall is visible rather than assumed.
      logger.warn(`[E2][ebay-ads] no usable token for eBay account ${row.id}: ${(e as Error).message}`)
    }
  }
  return out
}

/**
 * The PRIMARY eBay account's token.
 *
 * Only for a call that genuinely has no account of its own — an account-level
 * eligibility read, or an operator's suggestion request made before any campaign
 * exists. Anything that holds a campaign, an ad group or a keyword must use
 * `getEbayAdsAuthFor` with that row's `channelConnectionId`; a census test holds the
 * write service at zero uses of this function.
 */
export async function getActiveEbayAdsAuth(): Promise<EbayAdsAuth | null> {
  const conn = await tryResolveConnection({ channel: 'EBAY', primary: true })
  if (!conn) return null
  const token = await new EbayAuthService().getValidToken(conn.id)
  return { connectionId: conn.id, token }
}

// ── HTTP core ────────────────────────────────────────────────────────────────
export type MarketingCallKind = 'read' | 'write' | 'report'

/**
 * Reserve exactly one unit for one outbound HTTP request. Called per retry
 * attempt, not per logical call: the 429/5xx ladder issues up to 4 requests
 * and eBay counts every one of them. (E8.0-3)
 */
async function reserveOne(kind: MarketingCallKind): Promise<void> {
  if (quotaBypassed()) return
  const l = await ledgers()
  const res =
    kind === 'report' ? await l.reports.reserve(REPORTS_BUDGET)
    : kind === 'write' ? await l.writes.reserve(ADS_DAILY_BUDGET)
    : await l.reads.reserve(ADS_DAILY_BUDGET)
  if (!res.ok) throw new EbayAdsQuotaError(res.retryAfterSec, res.degraded)
  if (res.degraded) logger.warn(`[E2][ebay-ads] quota ledger degraded (store unavailable) — ${kind} allowed fail-open`)
}

async function marketingFetch(
  path: string,
  token: string,
  opts: { method?: 'GET' | 'POST'; body?: unknown; kind?: MarketingCallKind; headers?: Record<string, string> } = {},
): Promise<Response> {
  const kind = opts.kind ?? 'read'

  let last: Response | null = null
  for (let attempt = 0; attempt < 4; attempt++) {
    // A quota that ends between two tries: eBay may have done the first one, so its answer is given on, never "nothing was sent".
    try { await reserveOne(kind) } catch (e) { if (last) return last; throw e }
    // P1.2 — through the channel gateway; the account is the one the token was handed out for.
    const r = await ebaySend(null, `${API_BASE}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    })
    if (r.status !== 429 && r.status < 500) return r
    if (attempt === 3) return r
    last = r
    const ra = r.headers.get('retry-after')
    const waitMs = ra && Number.isFinite(Number(ra)) ? Number(ra) * 1000 : defaultRateLimitBackoffMs(attempt)
    logger.warn(`[E2][ebay-ads] HTTP ${r.status} on ${path} — backoff ${waitMs}ms (attempt ${attempt + 1})`)
    await new Promise((res2) => setTimeout(res2, waitMs))
  }
  throw new Error('unreachable')
}

/** `seen`: filled in with whether the answer was whole: a list on every page, as many items as eBay's own `total` says, and no page left. */
async function pagedGet<T>(pathBase: string, token: string, itemsKey: string, limit = 200, hardCap = 50, seen?: { whole: boolean }): Promise<T[]> {
  const out: T[] = []
  let listed = true, total: number | null = null, next = false
  let offset = 0
  let complete = false
  for (let page = 0; page < hardCap; page++) {
    const sep = pathBase.includes('?') ? '&' : '?'
    const r = await marketingFetch(`${pathBase}${sep}limit=${limit}&offset=${offset}`, token)
    if (!r.ok) throw await ebayError(`GET ${pathBase}`, r)
    const body = (await r.json()) as Record<string, unknown>
    const items = (body[itemsKey] as T[] | undefined) ?? []
    // An empty campaign may come without the list: `total` 0 on the first page, and no error beside it.
    if (seen) { listed &&= Array.isArray(body[itemsKey]) || (page === 0 && body.total === 0 && !body.errors); if (typeof body.total === 'number') total = body.total; next = !!body.next && items.length < limit }
    out.push(...items)
    if (items.length < limit) { complete = true; break }
    offset += limit
  }
  // E8.0-6 — a silent cap reads downstream as "that is all there is", which is
  // how a partial entity sync turns into spurious STALE marking.
  if (!complete) {
    logger.error(`[E2][ebay-ads] TRUNCATED: ${pathBase} hit the ${hardCap}-page cap at ${out.length} rows — result is PARTIAL`)
  }
  if (seen) seen.whole = complete && listed && !next && total !== null && out.length >= total
  return out
}

// ── Account-level advertising eligibility ───────────────────────────────────
/**
 * The purpose-built pre-flight eBay gives us. Cheap (HTTP 200 even when the
 * answer is "no") and, unlike every ads endpoint, it explains WHY.
 *
 * Verified live 2026-07-28 — an account below Above Standard answers:
 *   {"advertisingEligibility":[{"programType":"PROMOTED_LISTINGS_STANDARD",
 *     "status":"INELIGIBLE","reason":"NOT_IN_GOOD_STANDING"}, …]}
 *
 * This is the Sell **Account** API, a different quota pool from Marketing
 * "Ads". We still meter it as a read so the client keeps ONE chokepoint;
 * over-counting by one call is the safe direction.
 */
export interface EbayEligibilityEntry { programType: string; status: string; reason?: string }

export async function fetchAdvertisingEligibility(token: string, marketplaceId = 'EBAY_IT'): Promise<EbayEligibilityEntry[]> {
  const r = await marketingFetch('/sell/account/v1/advertising_eligibility', token, {
    headers: { 'X-EBAY-C-MARKETPLACE-ID': marketplaceId },
  })
  if (!r.ok) throw await ebayError('getAdvertisingEligibility', r)
  const body = (await r.json()) as { advertisingEligibility?: EbayEligibilityEntry[] }
  return body.advertisingEligibility ?? []
}

// ── Entity DTOs (defensive — only fields we read) ───────────────────────────
export interface EbayCampaignDTO {
  campaignId: string
  campaignName?: string
  campaignStatus?: string
  campaignTargetingType?: string
  channels?: string[]
  marketplaceId?: string
  startDate?: string
  endDate?: string
  fundingStrategy?: {
    fundingModel?: string
    bidPercentage?: string
    adRateStrategy?: string
    dynamicAdRatePreferences?: Record<string, unknown>
    biddingStrategy?: string
    bidPreferences?: unknown[]
  }
  budget?: { daily?: { amount?: { value?: string; currency?: string } } }
  campaignCriterion?: { autoSelectFutureInventory?: boolean; criterionType?: string; selectionRules?: unknown[] }
}
export interface EbayAdDTO {
  adId?: string
  listingId?: string
  inventoryReference?: { inventoryReferenceId?: string; inventoryReferenceType?: string }
  inventoryReferenceId?: string
  inventoryReferenceType?: string
  bidPercentage?: string
  adStatus?: string
  adGroupId?: string
}
export interface EbayAdGroupDTO { adGroupId: string; name?: string; adGroupStatus?: string; defaultBid?: { value?: string; currency?: string } }
export interface EbayKeywordDTO { keywordId: string; adGroupId?: string; keywordText?: string; matchType?: string; bid?: { value?: string }; keywordStatus?: string }
export interface EbayNegativeKeywordDTO { negativeKeywordId: string; adGroupId?: string; campaignId?: string; negativeKeywordText?: string; negativeKeywordMatchType?: string; negativeKeywordStatus?: string }

// ── Entity reads ─────────────────────────────────────────────────────────────
export const fetchCampaigns = (token: string) =>
  pagedGet<EbayCampaignDTO>('/sell/marketing/v1/ad_campaign', token, 'campaigns', 100)

export const fetchAds = (token: string, campaignId: string) =>
  pagedGet<EbayAdDTO>(`/sell/marketing/v1/ad_campaign/${campaignId}/ad`, token, 'ads', 500)

/** The ads of a campaign, only when eBay gave all of them: null for a 200 without a list, with fewer than its `total`, or cut off. For a reader that takes "not in the list" for "not there". */
export async function fetchAllAds(token: string, campaignId: string): Promise<EbayAdDTO[] | null> {
  const seen = { whole: false }, ads = await pagedGet<EbayAdDTO>(`/sell/marketing/v1/ad_campaign/${campaignId}/ad`, token, 'ads', 500, 50, seen)
  return seen.whole ? ads : null
}

export const fetchAdGroups = (token: string, campaignId: string) =>
  pagedGet<EbayAdGroupDTO>(`/sell/marketing/v1/ad_campaign/${campaignId}/ad_group`, token, 'adGroups', 200)

export const fetchKeywords = (token: string, campaignId: string) =>
  pagedGet<EbayKeywordDTO>(`/sell/marketing/v1/ad_campaign/${campaignId}/keyword`, token, 'keywords', 200)

// eBay requires the ad-group scope on this endpoint (error 36329 without it).
export const fetchNegativeKeywords = (token: string, campaignId: string, adGroupId: string) =>
  pagedGet<EbayNegativeKeywordDTO>(`/sell/marketing/v1/negative_keyword?campaign_ids=${campaignId}&ad_group_ids=${adGroupId}`, token, 'negativeKeywords', 200)

// ── Report tasks ─────────────────────────────────────────────────────────────
export interface CreateReportTaskSpec {
  reportType: string
  fundingModel: string
  dateFrom: string // YYYY-MM-DD
  dateTo: string
  /** ONE marketplace: eBay makes a report for a single one. More markets = more tasks. */
  marketplaceId: string
  campaignIds: string[]
  dimensions: { dimensionKey: string; annotationKeys?: string[] }[]
  metricKeys: string[]
}

/** POST /ad_report_task → returns the eBay task id (Location header). */
/** eBay read the question and said no (a day it no longer has, a campaign it does not know). To ask the same again gives the same. */
export class EbayReportRefusedError extends Error {}
/** These say something about the call or the account, not about the report. */
const NOT_THE_REPORT = [401, 403, 408, 429]

export async function createReportTask(token: string, spec: CreateReportTaskSpec): Promise<string> {
  const body = {
    reportType: spec.reportType,
    reportFormat: 'TSV_GZIP', // required (error 35118); only supported value
    fundingModels: [spec.fundingModel],
    dateFrom: `${spec.dateFrom}T00:00:00.000Z`,
    dateTo: `${spec.dateTo}T23:59:59.999Z`,
    marketplaceId: spec.marketplaceId,
    campaignIds: spec.campaignIds,
    dimensions: spec.dimensions,
    metricKeys: spec.metricKeys,
  }
  const r = await marketingFetch('/sell/marketing/v1/ad_report_task', token, { method: 'POST', body, kind: 'report' })
  if (r.status !== 201 && r.status !== 202) {
    const said = `createReportTask → HTTP ${r.status}: ${(await r.text()).slice(0, 500)}`
    throw r.status >= 400 && r.status < 500 && !NOT_THE_REPORT.includes(r.status) ? new EbayReportRefusedError(said) : new Error(said)
  }
  const loc = r.headers.get('location') ?? ''
  const id = loc.split('/').filter(Boolean).pop()
  if (!id) throw new Error(`createReportTask: no task id in Location header (${loc})`)
  return id
}

export interface EbayReportTaskDTO { reportTaskId: string; reportTaskStatus?: string; reportHref?: string; reportTaskStatusMessage?: string }

export async function getReportTask(token: string, taskId: string): Promise<EbayReportTaskDTO> {
  const r = await marketingFetch(`/sell/marketing/v1/ad_report_task/${taskId}`, token, { kind: 'report' })
  if (!r.ok) throw await ebayError(`getReportTask ${taskId}`, r)
  return (await r.json()) as EbayReportTaskDTO
}

/** Download the finished report (.tsv.gz) — returns the raw bytes. */
export async function downloadReport(token: string, reportHref: string): Promise<Buffer> {
  // eBay hands the href back as http:// — Node fetch drops Authorization on
  // the 301 to https ("Missing access token"). Normalize the scheme first.
  const url = (reportHref.startsWith('http') ? reportHref : `${API_BASE}${reportHref}`).replace(/^http:\/\//, 'https://')
  await reserveOne('report')
  const r = await ebaySend(null, url, { headers: { Authorization: `Bearer ${token}` } })
  if (!r.ok) throw await ebayError('downloadReport', r)
  return Buffer.from(await r.arrayBuffer())
}

// ═══════════════════════════════════════════════════════════════════════════
// E4 — WRITE endpoints. Callers MUST route through ebay-ads-write.service.ts
// (gate + guardrails + CampaignAction audit); these are thin typed wrappers.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * POST helper. Defaults to kind:'write' — the fail-CLOSED ledger — so that a
 * newly added mutating endpoint is metered safely even if the author forgets
 * to say so. The four read-only suggest_* POSTs opt back down to 'read'.
 */
async function marketingPost(path: string, token: string, body?: unknown, kind: MarketingCallKind = 'write'): Promise<Response> {
  return marketingFetch(path, token, { method: 'POST', body, kind })
}

function idFromLocation(r: Response, what: string): string {
  const loc = r.headers.get('location') ?? ''
  const id = loc.split('/').filter(Boolean).pop()
  if (!id) throw new Error(`${what}: no id in Location header`)
  return id
}

async function expectOk(r: Response, what: string): Promise<Response> {
  if (r.status >= 200 && r.status < 300) return r
  // Classified, not flattened: a 409/35077 must reach the operator as "eBay is
  // blocking this account", never as "Internal Server Error". (EA-500 fix)
  throw await ebayError(what, r)
}

export interface CreateCampaignPayload {
  campaignName: string
  marketplaceId: string
  fundingStrategy: {
    fundingModel: 'COST_PER_SALE' | 'COST_PER_CLICK'
    adRateStrategy?: 'FIXED' | 'DYNAMIC'
    bidPercentage?: string
    dynamicAdRatePreferences?: { adRateAdjustmentPercent?: string; adRateCapPercent?: string }[]
    biddingStrategy?: 'FIXED' | 'DYNAMIC'
    bidPreferences?: unknown[]
  }
  campaignTargetingType?: 'MANUAL' | 'SMART'
  channels?: string[]
  budget?: { daily: { amount: { currency: string; value: string } } }
  campaignCriterion?: { criterionType?: string; autoSelectFutureInventory?: boolean; selectionRules: unknown[] }
  startDate: string
  endDate?: string
}

export const createCampaignApi = async (token: string, payload: CreateCampaignPayload): Promise<string> =>
  idFromLocation(await expectOk(await marketingPost('/sell/marketing/v1/ad_campaign', token, payload), 'createCampaign'), 'createCampaign')

export const campaignLifecycleApi = async (token: string, campaignId: string, action: 'pause' | 'resume' | 'end'): Promise<void> => {
  await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/${action}`, token), `campaign ${action}`)
}

export const cloneCampaignApi = async (token: string, campaignId: string, body: { campaignName: string; startDate: string; endDate?: string }): Promise<string> =>
  idFromLocation(await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/clone`, token, body), 'cloneCampaign'), 'cloneCampaign')

export const updateAdRateStrategyApi = async (token: string, campaignId: string, body: { adRateStrategy: 'FIXED' | 'DYNAMIC'; bidPercentage?: string; dynamicAdRatePreferences?: unknown[] }): Promise<void> => {
  await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/update_ad_rate_strategy`, token, body), 'updateAdRateStrategy')
}

export const updateCampaignBudgetApi = async (token: string, campaignId: string, body: { budget: { daily: { amount: { currency: string; value: string } } } }): Promise<void> => {
  await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/update_campaign_budget`, token, body), 'updateCampaignBudget')
}

// ER1 — rename + schedule edits (eBay: updateCampaignIdentification changes
// name and start/end date on an existing campaign).
export const updateCampaignIdentificationApi = async (token: string, campaignId: string, body: { campaignName?: string; startDate?: string; endDate?: string | null }): Promise<void> => {
  await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/update_campaign_identification`, token, body), 'updateCampaignIdentification')
}

/** Bulk per-item results normalized to { key, ok, id?, error? }. */
export interface BulkItemResult { key: string; ok: boolean; id?: string | null; error?: string | null; statusCode?: number }

/**
 * Normalize eBay's 207 Multi-Status `responses[]`.
 *
 * Fails CLOSED on an unreadable item (E8.0-4). Previously a missing
 * `statusCode` was coerced to 200, so a malformed or empty multi-status body
 * was reported as all-OK — the write would be mirrored locally as successful
 * while nothing had happened on eBay, which is precisely the drift the
 * reconciliation job then has to discover. eBay does sometimes omit
 * `statusCode` on success, so absence alone is not treated as failure: an item
 * with no status, no errors and a resolvable id is still a success. An item
 * with none of the three is ambiguous, and ambiguous means failed.
 */
export function parseBulkResponses(items: Array<Record<string, unknown>> | undefined, keyField: string, idField: string): BulkItemResult[] {
  if (items === undefined) {
    logger.warn('[E2][ebay-ads] bulk response had no `responses[]` array — treating as zero successes')
    return []
  }
  return items.map((it) => {
    const hasStatus = it.statusCode !== undefined && it.statusCode !== null
    const status = hasStatus ? Number(it.statusCode) : undefined
    const errors = it.errors as Array<{ errorId?: number; message?: string; longMessage?: string }> | undefined
    const href = typeof it.href === 'string' ? it.href : undefined
    const id = (it[idField] as string | undefined) ?? (href ? href.split('/').filter(Boolean).pop() ?? null : null)

    const ok = hasStatus
      ? Number.isFinite(status) && status! >= 200 && status! < 300
      : !errors?.length && !!id

    const error = errors?.length
      ? errors.map((e) => e.message ?? e.longMessage ?? `error ${e.errorId ?? '?'}`).join('; ').slice(0, 400)
      : ok ? null
      : hasStatus ? `HTTP ${status}`
      : 'eBay returned no statusCode, no id and no errors for this item — treated as failed'

    return { key: String(it[keyField] ?? ''), ok, id, error, statusCode: status }
  })
}

// ER4 E4 — adGroupId per ad: required by eBay for MANUAL Priority (CPC)
// campaigns, absent for CPS and Smart Priority.
export const bulkCreateAdsByListingIdApi = async (token: string, campaignId: string, ads: Array<{ listingId: string; bidPercentage?: string; adGroupId?: string }>): Promise<BulkItemResult[]> => {
  const r = await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/bulk_create_ads_by_listing_id`, token, { requests: ads }), 'bulkCreateAds')
  const j = (await r.json().catch(() => ({}))) as { responses?: Array<Record<string, unknown>> }
  return parseBulkResponses(j.responses, 'listingId', 'adId')
}

export const bulkUpdateAdsBidApi = async (token: string, campaignId: string, updates: Array<{ listingId: string; bidPercentage: string }>): Promise<BulkItemResult[]> => {
  const r = await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/bulk_update_ads_bid_by_listing_id`, token, { requests: updates }), 'bulkUpdateAdsBid')
  const j = (await r.json().catch(() => ({}))) as { responses?: Array<Record<string, unknown>> }
  return parseBulkResponses(j.responses, 'listingId', 'adId')
}

export const bulkDeleteAdsApi = async (token: string, campaignId: string, listingIds: string[]): Promise<BulkItemResult[]> => {
  const r = await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/bulk_delete_ads_by_listing_id`, token, { requests: listingIds.map((listingId) => ({ listingId })) }), 'bulkDeleteAds')
  const j = (await r.json().catch(() => ({}))) as { responses?: Array<Record<string, unknown>> }
  return parseBulkResponses(j.responses, 'listingId', 'adId')
}

export const createAdGroupApi = async (token: string, campaignId: string, body: { name: string; defaultBid?: { currency: string; value: string } }): Promise<string> =>
  idFromLocation(await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/ad_group`, token, body), 'createAdGroup'), 'createAdGroup')

export const bulkCreateKeywordApi = async (token: string, campaignId: string, keywords: Array<{ adGroupId: string; keywordText: string; matchType: string; bid?: { currency: string; value: string } }>): Promise<BulkItemResult[]> => {
  const r = await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/bulk_create_keyword`, token, { requests: keywords }), 'bulkCreateKeyword')
  const j = (await r.json().catch(() => ({}))) as { responses?: Array<Record<string, unknown>> }
  return parseBulkResponses(j.responses, 'keywordText', 'keywordId')
}

export const bulkUpdateKeywordApi = async (token: string, campaignId: string, updates: Array<{ keywordId: string; bid?: { currency: string; value: string }; keywordStatus?: string }>): Promise<BulkItemResult[]> => {
  const r = await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/bulk_update_keyword`, token, { requests: updates }), 'bulkUpdateKeyword')
  const j = (await r.json().catch(() => ({}))) as { responses?: Array<Record<string, unknown>> }
  return parseBulkResponses(j.responses, 'keywordId', 'keywordId')
}

export const bulkCreateNegativeKeywordApi = async (token: string, negatives: Array<{ campaignId: string; adGroupId: string; negativeKeywordText: string; negativeKeywordMatchType: string }>): Promise<BulkItemResult[]> => {
  const r = await expectOk(await marketingPost('/sell/marketing/v1/bulk_create_negative_keyword', token, { requests: negatives }), 'bulkCreateNegativeKeyword')
  const j = (await r.json().catch(() => ({}))) as { responses?: Array<Record<string, unknown>> }
  return parseBulkResponses(j.responses, 'negativeKeywordText', 'negativeKeywordId')
}

// ER2 — campaign budget suggestion (verified to exist in the method index;
// response shape handled defensively at the caller: best-effort passthrough).
export const suggestBudgetApi = async (token: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const r = await expectOk(await marketingPost('/sell/marketing/v1/ad_campaign/suggest_budget', token, body, 'read'), 'suggestBudget')
  return (await r.json().catch(() => ({}))) as Record<string, unknown>
}

// Suggestion endpoints (read-side; require full sell.marketing — verified)
export const suggestMaxCpcApi = async (token: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const r = await expectOk(await marketingPost('/sell/marketing/v1/ad_campaign/suggest_max_cpc', token, body, 'read'), 'suggestMaxCpc')
  return (await r.json()) as Record<string, unknown>
}
export const suggestKeywordsApi = async (token: string, campaignId: string, adGroupId: string, listingIds: string[]): Promise<Record<string, unknown>> => {
  const r = await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/ad_group/${adGroupId}/suggest_keywords`, token, { listingIds }, 'read'), 'suggestKeywords')
  return (await r.json()) as Record<string, unknown>
}
export const suggestBidsApi = async (token: string, campaignId: string, adGroupId: string, keywords: Array<{ keywordText: string; matchType: string }>): Promise<Record<string, unknown>> => {
  const r = await expectOk(await marketingPost(`/sell/marketing/v1/ad_campaign/${campaignId}/ad_group/${adGroupId}/suggest_bids`, token, { keywords }, 'read'), 'suggestBids')
  return (await r.json()) as Record<string, unknown>
}

/** GET /ad_report_metadata/{reportType} — valid dimensions/metrics. Cached 6h. */
const _metaCache = new WorkspaceCache<string, { at: number; meta: Record<string, unknown> }>()
export async function getReportMetadata(token: string, reportType: string): Promise<Record<string, unknown>> {
  const hit = _metaCache.get(reportType)
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.meta
  const r = await marketingFetch(`/sell/marketing/v1/ad_report_metadata/${reportType}`, token, { kind: 'report' })
  if (!r.ok) throw new Error(`getReportMetadata ${reportType} → HTTP ${r.status}`)
  const meta = (await r.json()) as Record<string, unknown>
  _metaCache.set(reportType, { at: Date.now(), meta })
  return meta
}
