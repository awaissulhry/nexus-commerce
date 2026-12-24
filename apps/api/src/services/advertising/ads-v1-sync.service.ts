import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * H.2 — Amazon Ads API v1 unified sync service.
 *
 * Replaces the per-product list endpoints (Phase B's /sp/campaigns/list,
 * /sb/v4/campaigns/list, /sd/campaigns) with the v1 unified export flow:
 *   1. createExportJob() → POST /{resource}/export → externalExportId
 *   2. pollPendingExports() → GET /exports/{id} → status / url
 *   3. ingestCompletedExport() → fetch signed S3 URL → gunzip → JSON
 *      → upsert into Campaign / AdGroup / AdTarget / AdProductAd
 *
 * Phase H.1 confirmed:
 *   - All 4 resources accept multi-adProduct filter [SP, SB, SD]
 *   - Response format is GZIP_JSON (magic bytes 1f 8b)
 *   - Signed URL TTL is 1 hour from generation
 *   - GET /exports/{id} needs the SAME per-resource MIME as the create
 *
 * v1 record schemas captured in H.1 — see field-level mapping below.
 * Idempotent: re-running an export for the same (profileId, resource)
 * returns a new exportId; we keep all job rows for forensics.
 */

import { gunzipSync } from 'zlib'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { listingAccounts, productForChannelSkuOnAccounts } from '../listings/listing-sku-holders.js'
import { liveCall, type AdsRegion } from './ads-api-client.js'
import { syncHoldBack, type SyncHoldBack } from './ads-sync-hold-back.js'
import { SYNC_BID_SELECT, keepStopMemory } from './low-bid-memory.js'
import { HOLD_SELECT, keptPausedTurnedOn } from './waste/hold.js'

// ── Resource configuration ────────────────────────────────────────────

export type V1Resource = 'campaigns' | 'adGroups' | 'targets' | 'ads'

export type V1AdProduct = 'SPONSORED_PRODUCTS' | 'SPONSORED_BRANDS' | 'SPONSORED_DISPLAY'

const ALL_RESOURCES: V1Resource[] = ['campaigns', 'adGroups', 'targets', 'ads']
const ALL_AD_PRODUCTS: V1AdProduct[] = ['SPONSORED_PRODUCTS', 'SPONSORED_BRANDS', 'SPONSORED_DISPLAY']

const RESOURCE_PATH: Record<V1Resource, string> = {
  campaigns: '/campaigns/export',
  adGroups:  '/adGroups/export',
  targets:   '/targets/export',
  ads:       '/ads/export',
}

const RESOURCE_MIME: Record<V1Resource, string> = {
  campaigns: 'application/vnd.campaignsexport.v1+json',
  adGroups:  'application/vnd.adgroupsexport.v1+json',
  targets:   'application/vnd.targetsexport.v1+json',
  ads:       'application/vnd.adsexport.v1+json',
}

// ── Type assertions for the v1 records (from H.1 captures) ────────────

interface V1Campaign {
  campaignId: string
  adProduct: V1AdProduct
  name: string
  state: 'ENABLED' | 'PAUSED' | 'ARCHIVED'
  startDate: string // YYYY-MM-DD
  endDate?: string
  brandEntityId?: string
  optimization?: { bidStrategy?: string }
  budgetCaps?: { budgetValue?: { monetaryBudget?: { amount?: number; currencyCode?: string } } }
  costType?: string
  deliveryStatus?: string
  deliveryReasons?: string[]
}

interface V1AdGroup {
  adGroupId: string
  campaignId: string
  adProduct: V1AdProduct
  name: string
  state: 'ENABLED' | 'PAUSED' | 'ARCHIVED'
  deliveryStatus?: string
  deliveryReasons?: string[]
}

interface V1Target {
  targetId: string
  campaignId: string
  adGroupId?: string
  adProduct: V1AdProduct
  state: 'ENABLED' | 'PAUSED' | 'ARCHIVED'
  negative: boolean
  targetType: 'KEYWORD' | 'PRODUCT' | 'CATEGORY' | 'AUDIENCE'
  targetLevel: 'CAMPAIGN' | 'AD_GROUP'
  targetDetails?: { matchType?: string; keyword?: string; asin?: string; categoryId?: string }
  bid?: number
  deliveryStatus?: string
  deliveryReasons?: string[]
}

interface V1Ad {
  adId: string
  adGroupId: string
  campaignId: string
  adProduct: V1AdProduct
  state: 'ENABLED' | 'PAUSED' | 'ARCHIVED'
  adType: string
  creative?: { products?: Array<{ productIdType: 'ASIN' | 'SKU'; productId: string }> }
  deliveryStatus?: string
  deliveryReasons?: string[]
}

// ── Normalization helpers (v1 → DTO conventions) ──────────────────────

function normalizeStateV1(s: string | undefined): string {
  return (s ?? 'ENABLED').toLowerCase()
}

function stripDateDashes(iso: string | undefined): string {
  return (iso ?? '').replace(/-/g, '')
}

// v1 returns SALES, ACOS_LIFT, etc. Map to our existing DTO enum where
// possible; otherwise leave for storage in bidStrategyJson.
const V1_BID_STRATEGY_MAP: Record<string, 'legacyForSales' | 'autoForSales' | 'manual'> = {
  SALES: 'autoForSales',
  ACOS_LIFT: 'autoForSales',
  LEGACY_FOR_SALES: 'legacyForSales',
  MANUAL: 'manual',
}

function mapBiddingStrategy(v1: string | undefined): 'legacyForSales' | 'autoForSales' | 'manual' {
  if (!v1) return 'legacyForSales'
  return V1_BID_STRATEGY_MAP[v1] ?? 'manual'
}

// Convert v1 adProduct discriminator → legacy two-letter type enum
const ADPRODUCT_TO_TYPE: Record<V1AdProduct, 'SP' | 'SB' | 'SD'> = {
  SPONSORED_PRODUCTS: 'SP',
  SPONSORED_BRANDS:   'SB',
  SPONSORED_DISPLAY:  'SD',
}

// Legacy STATE_TO_PRISMA mapping (shared with ads-sync.service.ts).
const STATE_TO_PRISMA: Record<string, 'ENABLED' | 'PAUSED' | 'ARCHIVED' | 'DRAFT'> = {
  enabled: 'ENABLED', paused: 'PAUSED', archived: 'ARCHIVED', draft: 'DRAFT',
}

// ── 1. Create export job ──────────────────────────────────────────────

export interface CreateExportArgs {
  profileId: string
  resource: V1Resource
  adProducts?: V1AdProduct[]
}

export interface CreateExportResult {
  jobId: string
  externalExportId: string
}

export async function createExportJob(args: CreateExportArgs): Promise<CreateExportResult> {
  const adProducts = args.adProducts ?? ALL_AD_PRODUCTS
  const conn = await prisma.amazonAdsConnection.findUnique({
    where: { workspace_profileId: workspaceKey({ profileId: args.profileId }) },
    select: { region: true },
  })
  const region: AdsRegion = (conn?.region === 'NA' || conn?.region === 'FE')
    ? (conn.region as AdsRegion) : 'EU'

  const mime = RESOURCE_MIME[args.resource]
  const path = RESOURCE_PATH[args.resource]
  const body = { adProductFilter: adProducts }

  const response = await liveCall<{ exportId: string }>({
    profileId: args.profileId,
    region,
    method: 'POST',
    path,
    body,
    contentType: mime,
    acceptHeader: mime,
  })

  const job = await prisma.amazonAdsExportJob.create({
    data: {
      profileId: args.profileId,
      resource: args.resource,
      adProducts,
      externalExportId: response.exportId,
      configuration: body as object,
      status: 'PENDING',
    },
  })
  return { jobId: job.id, externalExportId: response.exportId }
}

// ── 2. Poll pending exports ───────────────────────────────────────────

export interface PollSummary {
  polled: number
  completed: number
  failed: number
  stillPending: number
  errors: string[]
}

export async function pollPendingExports(limit = 20): Promise<PollSummary> {
  const summary: PollSummary = {
    polled: 0, completed: 0, failed: 0, stillPending: 0, errors: [],
  }
  const jobs = await prisma.amazonAdsExportJob.findMany({
    where: { status: { in: ['PENDING', 'IN_PROGRESS'] } },
    orderBy: [{ lastPolledAt: 'asc' }, { createdAt: 'asc' }],
    take: limit,
  })

  for (const job of jobs) {
    summary.polled += 1
    try {
      const conn = await prisma.amazonAdsConnection.findUnique({
        where: { workspace_profileId: workspaceKey({ profileId: job.profileId }) },
        select: { region: true },
      })
      const region: AdsRegion = (conn?.region === 'NA' || conn?.region === 'FE')
        ? (conn.region as AdsRegion) : 'EU'

      const mime = RESOURCE_MIME[job.resource as V1Resource]
      const status = await liveCall<{
        status: string
        url?: string
        urlExpiresAt?: string
        fileSize?: number
        failureReason?: string
      }>({
        profileId: job.profileId,
        region,
        method: 'GET',
        path: `/exports/${job.externalExportId}`,
        acceptHeader: mime,
      })

      const upper = (status.status ?? 'PENDING').toUpperCase()
      if (upper === 'COMPLETED' && status.url) {
        await prisma.amazonAdsExportJob.update({
          where: { id: job.id },
          data: {
            status: 'COMPLETED',
            url: status.url,
            urlExpiresAt: status.urlExpiresAt ? new Date(status.urlExpiresAt) : null,
            fileSize: status.fileSize ?? null,
            lastPolledAt: new Date(),
            completedAt: new Date(),
            attempts: job.attempts + 1,
          },
        })
        summary.completed += 1
      } else if (upper === 'FAILED' || upper === 'FAILURE') {
        await prisma.amazonAdsExportJob.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            errorMessage: status.failureReason ?? 'Amazon returned FAILURE status',
            lastPolledAt: new Date(),
            attempts: job.attempts + 1,
          },
        })
        summary.failed += 1
      } else {
        // COMPLETED-without-url race → keep in IN_PROGRESS for re-poll
        const writeStatus = upper === 'COMPLETED' ? 'IN_PROGRESS' : upper
        await prisma.amazonAdsExportJob.update({
          where: { id: job.id },
          data: {
            status: writeStatus,
            lastPolledAt: new Date(),
            attempts: job.attempts + 1,
          },
        })
        summary.stillPending += 1
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      summary.errors.push(`job ${job.id}: ${msg.slice(0, 800)}`)
      logger.warn('[ads-v1-sync] poll failed', { jobId: job.id, error: msg })
      await prisma.amazonAdsExportJob.update({
        where: { id: job.id },
        data: { lastPolledAt: new Date(), attempts: job.attempts + 1 },
      }).catch(() => undefined)
    }
  }
  return summary
}

// ── 2b. Refresh expired-URL completed exports (AF.1) ───────────────────
// COMPLETED jobs with rowsIngested=0 whose presigned URL lapsed were never
// re-polled (poll only handles PENDING/IN_PROGRESS) → their rows (incl. positive
// keywords) were lost forever. Re-GET Amazon to mint a fresh URL so they ingest.
export async function refreshExpiredCompletedExports(limit = 40): Promise<{ refreshed: number; checked: number; errors: string[] }> {
  const now = new Date()
  const jobs = await prisma.amazonAdsExportJob.findMany({
    where: { status: 'COMPLETED', rowsIngested: 0, OR: [{ url: null }, { urlExpiresAt: { lt: now } }] },
    orderBy: { completedAt: 'desc' },
    take: limit,
  })
  let refreshed = 0
  const errors: string[] = []
  for (const job of jobs) {
    try {
      const conn = await prisma.amazonAdsConnection.findUnique({ where: { workspace_profileId: workspaceKey({ profileId: job.profileId }) }, select: { region: true } })
      const region: AdsRegion = (conn?.region === 'NA' || conn?.region === 'FE') ? (conn.region as AdsRegion) : 'EU'
      const mime = RESOURCE_MIME[job.resource as V1Resource]
      const status = await liveCall<{ status: string; url?: string; urlExpiresAt?: string }>({
        profileId: job.profileId, region, method: 'GET', path: `/exports/${job.externalExportId}`, acceptHeader: mime,
      })
      if ((status.status ?? '').toUpperCase() === 'COMPLETED' && status.url) {
        await prisma.amazonAdsExportJob.update({
          where: { id: job.id },
          data: { url: status.url, urlExpiresAt: status.urlExpiresAt ? new Date(status.urlExpiresAt) : null, lastPolledAt: new Date() },
        })
        refreshed += 1
      }
    } catch (err) { errors.push(`${job.id}: ${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`) }
  }
  return { refreshed, checked: jobs.length, errors }
}

// ── 3. Ingest completed export ────────────────────────────────────────

export interface IngestResult {
  jobId: string
  resource: V1Resource
  rowsIngested: number
  error?: string
  breakdown?: Record<string, number> // AF.1 — targets ingest diagnostics
}

/**
 * Re-mint a job's presigned download URL from Amazon and persist it.
 * Returns the fresh URL, or null when Amazon no longer offers one.
 */
async function remintExportUrl(job: { id: string; profileId: string; resource: string; externalExportId: string }): Promise<string | null> {
  const conn = await prisma.amazonAdsConnection.findUnique({ where: { workspace_profileId: workspaceKey({ profileId: job.profileId }) }, select: { region: true } })
  const region: AdsRegion = (conn?.region === 'NA' || conn?.region === 'FE') ? (conn.region as AdsRegion) : 'EU'
  const status = await liveCall<{ status: string; url?: string; urlExpiresAt?: string }>({
    profileId: job.profileId, region, method: 'GET',
    path: `/exports/${job.externalExportId}`,
    acceptHeader: RESOURCE_MIME[job.resource as V1Resource],
  })
  if ((status.status ?? '').toUpperCase() !== 'COMPLETED' || !status.url) return null
  await prisma.amazonAdsExportJob.update({
    where: { id: job.id },
    data: {
      url: status.url,
      urlExpiresAt: status.urlExpiresAt ? new Date(status.urlExpiresAt) : null,
      lastPolledAt: new Date(),
    },
  })
  return status.url
}

/** Re-mint if the URL is missing or within a minute of lapsing. */
const URL_SAFETY_MARGIN_MS = 60_000

export async function ingestCompletedExport(jobId: string): Promise<IngestResult> {
  const job = await prisma.amazonAdsExportJob.findUnique({ where: { id: jobId } })
  if (!job) return { jobId, resource: 'campaigns', rowsIngested: 0, error: 'job_not_found' }
  if (job.status !== 'COMPLETED') {
    return { jobId, resource: job.resource as V1Resource, rowsIngested: 0, error: `not_ingestable: status=${job.status}` }
  }

  // RPT.9 — mint-then-download in ONE pass.
  //
  // This used to `fetch(job.url)` with whatever URL the POLL stage had written,
  // possibly minutes earlier. Amazon's presigned link is short-lived, so a link
  // written by one cron tick was routinely dead by the time a later tick
  // downloaded it: 727 `s3_download_400` failures and still climbing ~11/day.
  // refreshExpiredCompletedExports existed but ran as its own stage, which is a
  // race, not a fix. Checking expiry immediately before the GET — and re-minting
  // inline — is the same lesson the Brand Metrics and Data Kiosk contracts
  // record: poll and download must happen in the same pass.
  let url = job.url
  const expiringSoon = !job.urlExpiresAt || job.urlExpiresAt.getTime() - Date.now() < URL_SAFETY_MARGIN_MS
  if (!url || expiringSoon) {
    url = await remintExportUrl(job).catch(() => null)
    if (!url) {
      return { jobId, resource: job.resource as V1Resource, rowsIngested: 0, error: 'url_unavailable' }
    }
  }

  // Download + decompress + parse
  let records: unknown[]
  try {
    // gateway-exempt: pre-signed export file on Amazon's storage, not the API
    let res = await fetch(url)
    // A link can still lapse between the check and the request, and Amazon
    // answers a dead link with 400/403. Re-mint once and retry rather than
    // banking the failure — the data is still there, only the link is stale.
    if ((res.status === 400 || res.status === 403)) {
      const fresh = await remintExportUrl(job).catch(() => null)
      // gateway-exempt: pre-signed export file on Amazon's storage (re-minted URL), not the API
      if (fresh) res = await fetch(fresh)
    }
    if (!res.ok) throw new Error(`s3_download_${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    const isGzip = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b
    const decoded = isGzip ? gunzipSync(buf) : buf
    const text = decoded.toString('utf-8')
    const parsed = JSON.parse(text)
    records = Array.isArray(parsed) ? parsed : []
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await prisma.amazonAdsExportJob.update({
      where: { id: jobId },
      data: { errorMessage: `download/parse: ${msg.slice(0, 500)}` },
    }).catch(() => undefined)
    return { jobId, resource: job.resource as V1Resource, rowsIngested: 0, error: msg.slice(0, 200) }
  }

  // Dispatch per resource
  let rowsIngested = 0
  let breakdown: Record<string, number> | undefined
  const resource = job.resource as V1Resource
  try {
    if (resource === 'campaigns') {
      rowsIngested = await ingestCampaigns(job.profileId, records as V1Campaign[])
    } else if (resource === 'adGroups') {
      rowsIngested = await ingestAdGroups(job.profileId, records as V1AdGroup[])
    } else if (resource === 'targets') {
      const tr = await ingestTargets(records as V1Target[])
      rowsIngested = tr.upserted
      breakdown = tr.breakdown
    } else if (resource === 'ads') {
      rowsIngested = await ingestAds(job.profileId, records as V1Ad[])
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await prisma.amazonAdsExportJob.update({
      where: { id: jobId },
      data: { errorMessage: `ingest: ${msg.slice(0, 500)}` },
    }).catch(() => undefined)
    return { jobId, resource, rowsIngested, error: msg.slice(0, 200) }
  }

  await prisma.amazonAdsExportJob.update({
    where: { id: jobId },
    // Clear any stale errorMessage left by a prior failed retry — this
    // run succeeded, so the record is now clean.
    data: { rowsIngested, errorMessage: null },
  })
  return { jobId, resource, rowsIngested, breakdown }
}

// ── Resource-level ingest functions ───────────────────────────────────

/**
 * CM-16 — this ingest overwrote local rows with Amazon's export every 2 hours, over writes still on their way to
 * Amazon: an operator's rename, budget, strategy, end date, state or bid reverted on screen after a successful save,
 * and the engines read Amazon's old value until the next sync. Each update now leaves out the columns with an
 * undelivered write and lands only if the row has not moved since it was read (ads-sync-hold-back.ts).
 */
const logHoldBack = (resource: string, hb: SyncHoldBack): void => {
  if (hb.held || hb.raced) logger.info('[ads-v1-sync] left pending edits alone', { resource, heldRows: hb.held, racedRows: hb.raced })
}

// The four ingest functions are exported for their tests (CM-16 hold-back); production calls them from ingestCompletedExport.
export async function ingestCampaigns(profileId: string, records: V1Campaign[]): Promise<number> {
  const conn = await prisma.amazonAdsConnection.findUnique({
    where: { workspace_profileId: workspaceKey({ profileId: profileId }) },
    select: { marketplace: true },
  })
  const marketplace = conn?.marketplace ?? ''
  const hb = await syncHoldBack('CAMPAIGN') // CM-16
  let upserted = 0
  for (const r of records) {
    if (!r.campaignId) continue
    const stateLower = normalizeStateV1(r.state)
    // RD.13 — NON-DESTRUCTIVE sync. A campaigns-export record can omit budgetCaps /
    // optimization / state (partial page, SP-vs-SB/SD shape, throttled pull). The old
    // mapper fell back to 0 / LEGACY_FOR_SALES / ENABLED and wrote them on UPDATE —
    // clobbering a previously-correct budget, strategy or status with a default. That
    // is the "reload shows budget 0 / strategy reset" bug. Now a settings field is
    // written only when the record actually carried it; defaults apply to CREATE only.
    const budgetAmount = r.budgetCaps?.budgetValue?.monetaryBudget?.amount
    const stratRaw = r.optimization?.bidStrategy
    const stratMapped = stratRaw
      ? ((V1_BID_STRATEGY_MAP[stratRaw] === 'autoForSales' ? 'AUTO_FOR_SALES'
         : V1_BID_STRATEGY_MAP[stratRaw] === 'legacyForSales' ? 'LEGACY_FOR_SALES'
         : 'MANUAL') as 'AUTO_FOR_SALES' | 'LEGACY_FOR_SALES' | 'MANUAL')
      : null
    const statusMapped = STATE_TO_PRISMA[stateLower] ?? null
    const base = {
      name: r.name,
      type: ADPRODUCT_TO_TYPE[r.adProduct] ?? 'SP' as const,
      adProduct: r.adProduct,
      startDate: r.startDate ? new Date(r.startDate) : new Date(),
      endDate: r.endDate ? new Date(r.endDate) : null,
      marketplace,
      externalCampaignId: r.campaignId,
      brandEntityId: r.brandEntityId ?? null,
      budgetJson: r.budgetCaps ? (r.budgetCaps as object) : undefined,
      bidStrategyJson: r.optimization ? (r.optimization as object) : undefined,
      deliveryStatus: r.deliveryStatus ?? null,
      deliveryReasons: r.deliveryReasons ?? [],
      lastSyncedAt: new Date(),
      lastSyncStatus: 'SUCCESS' as const,
      lastSyncError: null,
    }
    // Settings carried by THIS record — skipped on update when absent so a partial
    // pull can't zero a good value.
    const settings: Record<string, unknown> = {}
    if (budgetAmount != null) settings.dailyBudget = budgetAmount
    if (stratMapped) settings.biddingStrategy = stratMapped
    if (statusMapped) settings.status = statusMapped
    // SD-AUD — a record without costType no longer blanks the one the SD sync read from Amazon (sd-entity-sync.service.ts).
    if (r.costType) settings.costType = r.costType
    try {
      // AF.1d — find by externalCampaignId ALONE. It is globally unique per
      // Amazon account; matching on marketplace too created a 2nd row whenever
      // another path had already stored the campaign under its Amazon
      // marketplace id (A1PA…) vs our short code (DE) → split-data duplicates.
      const existing = await prisma.campaign.findFirst({
        where: { externalCampaignId: r.campaignId },
        select: { id: true, updatedAt: true },
      })
      if (existing) {
        const w = await prisma.campaign.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt }, data: await hb.without(existing.id, existing.updatedAt, { ...base, ...settings }) })
        if (!w.count) { hb.raced++; continue }
      } else {
        await prisma.campaign.create({ data: { ...base, dailyBudget: budgetAmount ?? 0, biddingStrategy: stratMapped ?? 'LEGACY_FOR_SALES', status: statusMapped ?? 'ENABLED', costType: r.costType ?? null } })
      }
      upserted += 1
    } catch (err) {
      logger.warn('[ads-v1-sync] campaign upsert failed', {
        campaignId: r.campaignId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  logHoldBack('campaigns', hb)
  return upserted
}

export async function ingestAdGroups(profileId: string, records: V1AdGroup[]): Promise<number> {
  // Build externalCampaignId → local Campaign.id map for FK resolution
  const extIds = [...new Set(records.map((r) => r.campaignId))]
  const campaigns = await prisma.campaign.findMany({
    where: { externalCampaignId: { in: extIds } },
    select: { id: true, externalCampaignId: true },
  })
  const campMap = new Map(campaigns.map((c) => [c.externalCampaignId ?? '', c.id]))
  const hb = await syncHoldBack('AD_GROUP') // CM-16

  let upserted = 0
  const newIn = new Set<string>()
  for (const r of records) {
    if (!r.adGroupId) continue
    const localCampaignId = campMap.get(r.campaignId)
    if (!localCampaignId) continue
    const stateLower = normalizeStateV1(r.state)
    const data = {
      campaignId: localCampaignId,
      externalAdGroupId: r.adGroupId,
      name: r.name,
      status: STATE_TO_PRISMA[stateLower] ?? 'ENABLED',
      // v1 doesn't expose defaultBid on ad groups (bids are per-target): an existing value is preserved, and a new row holds
      // 0 (not known) until it is read from Amazon, below. A guess here was sent to Amazon by the first give-back.
      defaultBidCents: 0,
      deliveryStatus: r.deliveryStatus ?? null,
      deliveryReasons: r.deliveryReasons ?? [],
      lastSyncedAt: new Date(),
      lastSyncStatus: 'SUCCESS' as const,
      lastSyncError: null,
    }
    try {
      const existing = await prisma.adGroup.findFirst({
        where: { externalAdGroupId: r.adGroupId, campaignId: localCampaignId },
        select: { id: true, defaultBidCents: true, updatedAt: true },
      })
      if (existing) {
        // Keep the existing defaultBidCents — v1 doesn't carry it
        const w = await prisma.adGroup.updateMany({
          where: { id: existing.id, updatedAt: existing.updatedAt },
          data: await hb.without(existing.id, existing.updatedAt, { ...data, defaultBidCents: existing.defaultBidCents }),
        })
        if (!w.count) { hb.raced++; continue }
      } else {
        await prisma.adGroup.create({ data })
        newIn.add(r.campaignId)
      }
      upserted += 1
    } catch (err) {
      logger.warn('[ads-v1-sync] adGroup upsert failed', {
        adGroupId: r.adGroupId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  logHoldBack('adGroups', hb)
  if (newIn.size) {
    const conn = await prisma.amazonAdsConnection.findFirst({ where: { profileId, isActive: true }, select: { region: true } })
    const { syncAdGroupDefaultBids } = await import('./ads-ad-group-bid-sync.service.js')
    await syncAdGroupDefaultBids({ profileId, region: conn?.region === 'NA' || conn?.region === 'FE' ? conn.region : 'EU', externalCampaignIds: [...newIn] })
  }
  return upserted
}

export async function ingestTargets(records: V1Target[]): Promise<{ upserted: number; breakdown: Record<string, number> }> {
  // Build adGroupId → local AdGroup.id map. Some targets are CAMPAIGN-level
  // negatives (no adGroupId); we skip those for the AdTarget table since
  // it requires an adGroupId FK. Campaign-level negatives could go in a
  // separate column on Campaign in a follow-up — out of H.2 scope.
  const extAdGroupIds = [...new Set(records.map((r) => r.adGroupId).filter((x): x is string => !!x))]
  const adGroups = await prisma.adGroup.findMany({
    where: { externalAdGroupId: { in: extAdGroupIds } },
    select: { id: true, externalAdGroupId: true },
  })
  const agMap = new Map(adGroups.map((g) => [g.externalAdGroupId ?? '', g.id]))

  // AF.1 — instrument where rows go (positives were missing fleet-wide).
  const bd = { seen: records.length, noTargetId: 0, noAdGroupId: 0, noLocalAdGroup: 0, positives: 0, negatives: 0, kwPositives: 0 }
  // AF.1 — batch the upserts. The old per-row findFirst+write was so slow that
  // large targets exports timed out before finishing (URLs then expired → rows
  // lost). Build rows, bulk-fetch existing, createMany new + parallel-update.
  type Row = { key: string; adGroupId: string; externalTargetId: string; data: Record<string, unknown> }
  const rows: Row[] = []
  for (const r of records) {
    if (!r.targetId) { bd.noTargetId++; continue }
    if (!r.adGroupId) { bd.noAdGroupId++; continue } // campaign-level negatives
    const localAdGroupId = agMap.get(r.adGroupId)
    if (!localAdGroupId) { bd.noLocalAdGroup++; continue }
    if (r.negative === true) bd.negatives++; else { bd.positives++; if ((r.targetType ?? 'KEYWORD') === 'KEYWORD') bd.kwPositives++ }
    const stateLower = normalizeStateV1(r.state)
    const kind = (r.targetType ?? 'KEYWORD') as 'KEYWORD' | 'PRODUCT' | 'CATEGORY' | 'AUDIENCE'
    const expressionType = r.targetDetails?.matchType?.toUpperCase()
      ?? (kind === 'KEYWORD' ? 'BROAD' : kind === 'PRODUCT' ? 'ASIN' : 'UNKNOWN')
    const expressionValue = r.targetDetails?.keyword ?? r.targetDetails?.asin ?? r.targetDetails?.categoryId ?? ''
    // AF.1 ROOT FIX — the v1 export's `bid` can be a nested object/string, so the
    // old `r.bid * 100` produced NaN → Prisma Int rejected it → EVERY positive
    // keyword (which has a bid) failed to create, while negatives (no bid → 0)
    // saved fine. That's why all positives were missing fleet-wide. Coerce safely.
    const bidRaw: unknown = r.bid
    const bidNum = typeof bidRaw === 'object' && bidRaw !== null
      ? Number((bidRaw as { value?: number; amount?: number }).value ?? (bidRaw as { amount?: number }).amount)
      : Number(bidRaw)
    const bidCents = Number.isFinite(bidNum) && bidNum > 0 ? Math.round(bidNum * 100) : 0
    rows.push({
      key: `${localAdGroupId}|${r.targetId}`, adGroupId: localAdGroupId, externalTargetId: r.targetId,
      data: {
        adGroupId: localAdGroupId, externalTargetId: r.targetId, kind, expressionType, expressionValue,
        bidCents,
        status: STATE_TO_PRISMA[stateLower] ?? 'ENABLED',
        isNegative: r.negative === true,
        negativeLevel: r.negative === true ? (r.targetLevel ?? null) : null,
        deliveryStatus: r.deliveryStatus ?? null,
        deliveryReasons: r.deliveryReasons ?? [],
        lastSyncedAt: new Date(), lastSyncStatus: 'SUCCESS' as const, lastSyncError: null,
      },
    })
  }
  const existing = rows.length
    ? await prisma.adTarget.findMany({
        where: { adGroupId: { in: [...new Set(rows.map((x) => x.adGroupId))] }, externalTargetId: { in: rows.map((x) => x.externalTargetId) } },
        // Negative Targeting (review M3) — with the kept-paused hold: a held target seen ENABLED is alerted here too.
        select: { id: true, externalTargetId: true, adGroupId: true, updatedAt: true, status: true, isNegative: true, expressionValue: true, ...SYNC_BID_SELECT, ...HOLD_SELECT, adGroup: { select: { bidsSuppressedFloorCents: true, campaign: { select: { marketplace: true, bidsSuppressedFloorCents: true } } } } },
      })
    : []
  const existKey = new Map(existing.map((e) => [`${e.adGroupId}|${e.externalTargetId}`, e]))
  const hb = await syncHoldBack('AD_TARGET') // CM-16
  const toCreate: Array<Record<string, unknown>> = []
  const toUpdate: Array<{ id: string; updatedAt: Date; data: Record<string, unknown> }> = []
  for (const x of rows) {
    const found = existKey.get(x.key)
    if (found) {
      // Negative Targeting (review M3) — a kept-paused target Amazon reports ENABLED: shown and alerted, never silent.
      await keptPausedTurnedOn(found, String(x.data.status), found.adGroup?.campaign?.marketplace ?? null)
      // PERF/accuracy — the v1 export's bid is unreliable (nested → often 0),
      // and re-zeroing good bids every 5-min ingest was what forced a heavy
      // hourly resync. On UPDATE, never clobber an existing bid with 0; the v3
      // list sync owns real bids. Only write bidCents when the export has a
      // genuine positive value.
      const data = { ...x.data }
      if (!data.bidCents || (data.bidCents as number) <= 0) delete data.bidCents
      const write = await hb.without(found.id, found.updatedAt, data)
      if (!found.isNegative) await keepStopMemory('AD_TARGET', found, (data.bidCents as number | undefined) ?? null, [found.adGroup?.bidsSuppressedFloorCents, found.adGroup?.campaign?.bidsSuppressedFloorCents], write)
      toUpdate.push({ id: found.id, updatedAt: found.updatedAt, data: write })
    } else { toCreate.push(x.data) }
  }
  ;(bd as Record<string, unknown>).toCreate = toCreate.length
  ;(bd as Record<string, unknown>).toUpdate = toUpdate.length
  let upserted = 0
  let createdCount = 0
  if (toCreate.length) {
    try {
      const c = await prisma.adTarget.createMany({ data: toCreate as never, skipDuplicates: true })
      createdCount = c.count
      upserted += c.count
    } catch (err) {
      ;(bd as Record<string, unknown>).createManyErr = String(err).replace(/\s+/g, ' ').slice(0, 600)
      for (const d of toCreate) {
        try { await prisma.adTarget.create({ data: d as never }); createdCount++; upserted++ } catch (e2) { if (!(bd as Record<string, unknown>).firstRowErr) (bd as Record<string, unknown>).firstRowErr = String(e2).replace(/\s+/g, ' ').slice(0, 600) }
      }
    }
  }
  ;(bd as Record<string, unknown>).created = createdCount
  for (let i = 0; i < toUpdate.length; i += 25) {
    const chunk = toUpdate.slice(i, i + 25)
    await Promise.all(chunk.map((u) => prisma.adTarget.updateMany({ where: { id: u.id, updatedAt: u.updatedAt }, data: u.data }).then((w) => { if (w.count) upserted++; else hb.raced++ }).catch((err) => logger.warn('[ads-v1-sync] target update failed', { id: u.id, error: String(err).slice(0, 120) }))))
  }
  logHoldBack('targets', hb)
  logger.info('[ads-v1-sync] targets ingest breakdown', { ...bd, upserted })
  return { upserted, breakdown: { ...bd, upserted } }
}

export async function ingestAds(profileId: string, records: V1Ad[]): Promise<number> {
  // adGroupId → local AdGroup.id
  const extAdGroupIds = [...new Set(records.map((r) => r.adGroupId))]
  const adGroups = await prisma.adGroup.findMany({
    where: { externalAdGroupId: { in: extAdGroupIds } },
    select: { id: true, externalAdGroupId: true },
  })
  const agMap = new Map(adGroups.map((g) => [g.externalAdGroupId ?? '', g.id]))

  // Pre-resolve ASIN + SKU → Product.id in batch (single query)
  const asins = new Set<string>()
  const skus = new Set<string>()
  for (const r of records) {
    for (const p of r.creative?.products ?? []) {
      if (p.productIdType === 'ASIN' && p.productId) asins.add(p.productId)
      if (p.productIdType === 'SKU' && p.productId) skus.add(p.productId)
    }
  }
  const products = (asins.size > 0 || skus.size > 0)
    ? await prisma.product.findMany({
        where: {
          OR: [
            ...(asins.size > 0 ? [{ amazonAsin: { in: [...asins] } }] : []),
            ...(skus.size > 0  ? [{ sku:        { in: [...skus]  } }] : []),
          ],
        },
        select: { id: true, amazonAsin: true, sku: true },
      })
    : []
  const asinToId = new Map(products.filter((p) => p.amazonAsin).map((p) => [p.amazonAsin!, p.id]))
  const skuToId  = new Map(products.map((p) => [p.sku, p.id]))
  // S8 — an ad names the seller SKU Amazon holds, which may be a listing's own channel SKU (per market), not the
  // product's: match it back through the resolver on this business's Amazon accounts in the profile's market first.
  // A failed lookup costs only the own-SKU match: the product-SKU match below still runs, as before.
  const channelSkuToId = await productsForAdSkus(profileId, [...skus]).catch((err) => {
    logger.warn('[ads-v1-sync] channel-SKU match unavailable; matching ads by product SKU only', { profileId, error: err instanceof Error ? err.message : String(err) })
    return new Map<string, string | null>()
  })

  const hb = await syncHoldBack('PRODUCT_AD') // CM-16
  let upserted = 0
  for (const r of records) {
    if (!r.adId) continue
    const localAdGroupId = agMap.get(r.adGroupId)
    if (!localAdGroupId) continue
    const stateLower = normalizeStateV1(r.state)
    // Pick the first product as the "primary" for the flat asin/sku columns
    const firstProduct = r.creative?.products?.[0]
    const primaryAsin = firstProduct?.productIdType === 'ASIN' ? firstProduct.productId : undefined
    const primarySku  = firstProduct?.productIdType === 'SKU'  ? firstProduct.productId : undefined
    const bySku = primarySku ? channelSkuToId.get(primarySku) : undefined
    const productId = (primaryAsin && asinToId.get(primaryAsin))
      // S8 — the resolver's answer first; null = two products answer to it (never guessed); none = the product SKU, as before.
      ?? (bySku !== undefined ? bySku : (primarySku && skuToId.get(primarySku)))
      ?? null
    const data = {
      adGroupId: localAdGroupId,
      externalAdId: r.adId,
      asin: primaryAsin ?? null,
      sku: primarySku ?? null,
      productId,
      status: STATE_TO_PRISMA[stateLower] ?? 'ENABLED',
      adType: r.adType ?? null,
      creativeJson: r.creative ? (r.creative as object) : undefined,
      deliveryStatus: r.deliveryStatus ?? null,
      deliveryReasons: r.deliveryReasons ?? [],
      lastSyncedAt: new Date(),
    }
    try {
      // The natural unique key in our schema is (adGroupId, asin); use findFirst by externalAdId for stability
      const existing = await prisma.adProductAd.findFirst({
        where: { externalAdId: r.adId, adGroupId: localAdGroupId },
        select: { id: true, updatedAt: true },
      })
      if (existing) {
        const w = await prisma.adProductAd.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt }, data: await hb.without(existing.id, existing.updatedAt, data) })
        if (!w.count) { hb.raced++; continue }
      } else {
        await prisma.adProductAd.create({ data })
      }
      upserted += 1
    } catch (err) {
      logger.warn('[ads-v1-sync] ad upsert failed', {
        adId: r.adId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  logHoldBack('ads', hb)
  return upserted
}

/**
 * S8 — ad SKUs matched back to products through the channel-SKU resolver (`productForChannelSku`: confirmed SKU → own
 * SKU → old stores → product SKU) on each Amazon account this business lists on in the profile's market. A SKU two
 * products answer to maps to null (counted, never guessed); a SKU no account answers to is left out (the caller falls
 * back to the product SKU). Nothing when the profile names no market. Exported for its test.
 */
export async function productsForAdSkus(profileId: string, skus: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  if (!skus.length) return out
  const conn = await prisma.amazonAdsConnection.findUnique({
    where: { workspace_profileId: workspaceKey({ profileId }) },
    select: { marketplace: true },
  })
  const market = conn?.marketplace ? normalizeMarketplaceCode(conn.marketplace, '') : ''
  if (!market) return out
  const connectionIds = await listingAccounts(prisma, { channel: 'AMAZON', marketplace: market })
  if (!connectionIds.length) return out
  let ambiguous = 0
  for (const sku of skus) {
    const match = await productForChannelSkuOnAccounts(prisma, { channel: 'AMAZON', sku, marketplace: market, connectionIds })
    if (!match) continue
    if ('productIds' in match) { ambiguous++; out.set(sku, null); continue }
    out.set(sku, match.productId)
  }
  if (ambiguous) logger.warn('[ads-v1-sync] ad SKUs that name more than one product were left unlinked', { profileId, market, ambiguous })
  return out
}

// ── 4. Orchestrate the full cycle ─────────────────────────────────────

export interface CycleResult {
  jobsCreated: number
  jobsSkipped: number
  errors: string[]
}

export async function runV1ExportCycle(args: {
  profileIds?: string[]
  resources?: V1Resource[]
  adProducts?: V1AdProduct[]
} = {}): Promise<CycleResult> {
  const result: CycleResult = { jobsCreated: 0, jobsSkipped: 0, errors: [] }
  const resources = args.resources ?? ALL_RESOURCES
  const adProducts = args.adProducts ?? ALL_AD_PRODUCTS

  // Default: every active connection we can actually authenticate as.
  //
  // CX.3b — "has credentials" is no longer a property of the ROW. One grant covers
  // every profile and the credential lives once on the connection, so a per-row
  // `credentialsEncrypted != null` test would return NOTHING the moment the duplicate
  // blobs are archived — and this cycle would stop creating export jobs in silence,
  // which is the quietest way an ingestion pipeline can die.
  const profiles = args.profileIds
    ? await prisma.amazonAdsConnection.findMany({
        where: { profileId: { in: args.profileIds }, isActive: true },
        select: { profileId: true },
      })
    : await (async () => {
        const rows = await prisma.amazonAdsConnection.findMany({
          where: { isActive: true },
          select: { profileId: true, credentialsEncrypted: true },
        })
        const { adsAccountHasCredential } = await import('./ads-profile-resolver.js')
        const accountHas = await adsAccountHasCredential()
        return rows
          .filter((r) => accountHas || r.credentialsEncrypted != null)
          .map((r) => ({ profileId: r.profileId }))
      })()

  for (const profile of profiles) {
    for (const resource of resources) {
      try {
        await createExportJob({ profileId: profile.profileId, resource, adProducts })
        result.jobsCreated += 1
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        result.errors.push(`${profile.profileId} ${resource}: ${msg.slice(0, 800)}`)
      }
    }
  }
  return result
}

export function summarizeCycle(r: CycleResult): string {
  return [
    `created=${r.jobsCreated}`,
    `skipped=${r.jobsSkipped}`,
    r.errors.length > 0 ? `errors=${r.errors.length}` : null,
  ].filter(Boolean).join(' · ')
}
