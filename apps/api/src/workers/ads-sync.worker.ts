/**
 * AD.2 — BullMQ consumer for the ads-sync queue.
 *
 * Reads an OutboundSyncQueue row by id (from job.data.queueId), parses
 * its payload, and dispatches to ads-api-client's update* methods. In
 * sandbox mode these short-circuit; in live mode (AD.4) they call
 * Amazon Ads API after passing through ads-write-gate.
 *
 * Grace-period semantics: the mutation service enqueues jobs with a
 * 5-min delay. The worker re-checks syncStatus on entry; if the row
 * was CANCELLED during the grace window, we skip without calling the
 * API.
 *
 * Idempotency: jobId is "ads-sync-<queueRowId>" so a duplicate enqueue
 * for the same row collapses to one job (BullMQ deduplicates on jobId).
 */

import { type Job } from 'bullmq'
import { marketLimitsOf } from '@nexus/shared/ads-market-limits'
import { WorkspaceWorker as Worker } from '../lib/workspace-jobs.js'
import prisma from '../db.js'
import { WAITING_ACTS, claimEntityWrite, dispatchPayloadFromMutations, isLetGoWrite, isPersonEdit, isSuppressionWrite, putBackRefusedWrite, settleAdMutations, supersedeOlderWrites } from '../services/advertising/ads-mutation.service.js'
import { finalNo, hasBidMemory, isLoneGiveBack, keepLostGiveBack, lowBidWriteOf, settleLowBidWrite } from '../services/advertising/low-bid-memory.js'
import { endsBrainFloor } from '../services/advertising/normal-bid.js'
import { gateRefuses, wishRefusedAtDispatch } from '../services/advertising/refused-wish.js'
import { pressNeverClosed, stopLeftPresses } from '../services/advertising/left-presses.js'
import { settleLeftCards } from '../services/advertising/yes-taken.js'
import { isRetryableSyncError } from '../services/advertising/ads-write-reconcile.service.js'
import { AD_SYNC_TYPES, ADS_STALE_INTENT_MS, classifyCrashedWrite } from '../services/ads-core/ad-mutation-state.js'
import { redis } from '../lib/queue.js'
import { logger } from '../utils/logger.js'
import { isEntityGoneError, orphanReasonFrom } from '../services/ads-core/amazon-entity-gone.js'
import {
  updateCampaign,
  updateAdGroup,
  updateTarget,
  updateProductAd,
  updatePortfolio,
  archiveSpEntity,
  listCampaignsV3,
  adsMode,
  sbCampaignUpdateRequest,
  sdCampaignUpdateRequest,
  sbKeywordUpdateRequest,
  sbTargetUpdateRequest,
  sdTargetUpdateRequest,
  sbSdNegativeArchiveRequest,
  sendSbSdUpdate,
  type CampaignPatch,
  type ClientContext,
  type SbSdPatch,
  type SbSdRequest,
  type SdCampaignPatch,
  type SpArchiveEntity,
  type AdsRegion,
} from '../services/advertising/ads-api-client.js'
import { sdAdGroupUpdateRequest, sdProductAdUpdateRequest } from '../services/advertising/sd/sd-manage.client.js'
import { SPONSORED_BRANDS, SPONSORED_DISPLAY, adProductLabel, adProductOf, type AdWrite } from '@nexus/shared/ads-ad-product'
import {
  checkAdsWriteGate,
  logGateDeny,
  recordSuccessfulWrite,
  recordCampaignLiveWrite,
} from '../services/advertising/ads-write-gate.js'
import { PORTFOLIO_CAP_FIELDS, queuedWriteLever } from '../services/advertising/ads-authority-pins.js'
import { isWayBack, takeBackEnded } from '../services/advertising/take-back-end.js'

interface AdsJobData {
  queueId: string
  syncType: string
}

export interface AdMutationPayload {
  entityType: 'CAMPAIGN' | 'AD_GROUP' | 'AD_TARGET' | 'PRODUCT_AD' | 'PORTFOLIO'
  entityId: string
  externalId: string | null
  marketplace: string | null
  fieldChanges: Array<{ field: string; oldValue: string | null; newValue: string | null }>
  actor: string
  reason: string | null
}

/**
 * The money fields a payload can carry. 1a (CM-3) — only these are a spend value: a portfolio id is a long number
 * (Amazon's ids are numeric), so counting every numeric value made each portfolio move "worth" billions of cents and the
 * value cap refused it.
 */
/** Where a notice about changes that did not land leads: the change log, with only what did not arrive. */
const FAILED_WRITES_HREF = '/marketing/ads/changelog?went=bad'
const VALUE_FIELDS = new Set(['bid', 'defaultBid', 'dailyBudget', 'budgetAmount'])

/**
 * Estimate the spend impact of a payload for the write-gate value cap.
 * Conservative — picks the largest numeric newValue across the money fields.
 * Bid changes are cents per click (small); budget changes are EUR units
 * (need ×100). The worker uses this to gate value-cap denials.
 */
function estimatePayloadValueCents(payload: AdMutationPayload, sentCap?: PortfolioCap | { error: string }): number {
  // W4-12b (review) — a portfolio write sends its whole cap (portfolioBudgetOf): a policy- or dates-only edit sends the
  // stored amount too, and that amount is what the value cap judges, in minor units.
  let maxCents = sentCap && !('error' in sentCap) && sentCap.amount != null && Number.isFinite(sentCap.amount) ? Math.round(sentCap.amount * 100) : 0
  for (const c of payload.fieldChanges) {
    if (c.newValue == null || !VALUE_FIELDS.has(c.field)) continue
    const n = Number(c.newValue)
    if (!Number.isFinite(n)) continue
    // W4-12b — a portfolio's cap is in major units too (AmazonAdsPortfolio.budgetAmount, Decimal(12,2); the Portfolios
    // page's own push counts it ×100, updatePortfolioById). It was counted as cents, so a €600 cap read as 600¢ and passed
    // a €500 value cap.
    if (c.field === 'dailyBudget' || c.field === 'budgetAmount') {
      // Stored as EUR (Campaign.dailyBudget is Decimal(10,2) EUR units)
      maxCents = Math.max(maxCents, Math.round(n * 100))
    } else {
      // Bids stored as cents already.
      maxCents = Math.max(maxCents, Math.round(n))
    }
  }
  return maxCents
}

/**
 * Apex A.2a — resolve the owning campaign id for a queued mutation so the
 * write-gate can enforce the per-campaign live-write allowlist. Returns null
 * when the entity (or its parent chain) can't be found — the gate treats null
 * as a deny in live mode, so an unattributable write is never allowed through.
 */
/**
 * The campaign a write belongs to, and (W1-5) the ad group a bid lands in — the ad group itself for its default bid —
 * from the same read, so the gate holds the bid to the ads strategy of that ad group's products.
 */
async function resolveWriteScope(payload: AdMutationPayload): Promise<{ campaignId: string | null; adGroupId: string | null; /** AB-5 — the target is a negative (its status is a negative's retire). */ negative?: boolean }> {
  const none = { campaignId: null, adGroupId: null }
  try {
    switch (payload.entityType) {
      case 'CAMPAIGN': {
        const c = await prisma.campaign.findUnique({ where: { id: payload.entityId }, select: { id: true } })
        return { campaignId: c?.id ?? null, adGroupId: null }
      }
      case 'AD_GROUP': {
        const g = await prisma.adGroup.findUnique({ where: { id: payload.entityId }, select: { campaignId: true } })
        return { campaignId: g?.campaignId ?? null, adGroupId: g ? payload.entityId : null }
      }
      case 'AD_TARGET': {
        const t = await prisma.adTarget.findUnique({
          where: { id: payload.entityId },
          select: { adGroupId: true, isNegative: true, adGroup: { select: { campaignId: true } } },
        })
        return { campaignId: t?.adGroup?.campaignId ?? null, adGroupId: t?.adGroupId ?? null, negative: t?.isNegative === true }
      }
      case 'PRODUCT_AD': {
        const a = await prisma.adProductAd.findUnique({
          where: { id: payload.entityId },
          select: { adGroupId: true, adGroup: { select: { campaignId: true } } },
        })
        return { campaignId: a?.adGroup?.campaignId ?? null, adGroupId: a?.adGroupId ?? null }
      }
      default:
        return none
    }
  } catch {
    return none
  }
}

/** True when a payload changes a bid — used to scope the daily-write counter. */
function isBidChange(payload: AdMutationPayload): boolean {
  return payload.fieldChanges.some((c) => c.field === 'bid')
}

function regionFor(marketplace: string | null): AdsRegion {
  // EU is overwhelmingly the right answer for Xavia. NA/FE only when
  // an AmazonAdsConnection explicitly carries that region.
  if (!marketplace) return 'EU'
  if (['US', 'CA', 'MX', 'BR'].includes(marketplace)) return 'NA'
  if (['JP', 'AU', 'SG', 'IN'].includes(marketplace)) return 'FE'
  return 'EU'
}

async function resolveProfileId(marketplace: string | null): Promise<string | null> {
  // In sandbox we use synthetic profile ids; in live we look up the
  // active AmazonAdsConnection for the marketplace.
  if (adsMode() === 'sandbox') {
    if (marketplace === 'DE') return 'SANDBOX-PROFILE-DE-002'
    return 'SANDBOX-PROFILE-IT-001'
  }
  if (!marketplace) return null
  const conn = await prisma.amazonAdsConnection.findFirst({
    where: { marketplace, isActive: true, mode: 'production' },
    select: { profileId: true },
  })
  return conn?.profileId ?? null
}

/** 1a (CM-1) — `Campaign.biddingStrategy` (the database enum) in the client's words; updateCampaign maps those to v3. */
const STRATEGY_FOR_CLIENT: Record<string, NonNullable<CampaignPatch['biddingStrategy']>> = {
  LEGACY_FOR_SALES: 'legacyForSales',
  AUTO_FOR_SALES: 'autoForSales',
  MANUAL: 'manual',
}

/** 1a (CM-2) — SP v3 takes a campaign end date as YYYY-MM-DD; Nexus queues the ISO instant of that day (UTC midnight). */
function amazonDate(value: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  const t = Date.parse(value)
  return Number.isNaN(t) ? undefined : new Date(t).toISOString().slice(0, 10)
}

function patchFromChanges(payload: AdMutationPayload): {
  state?: 'enabled' | 'paused' | 'archived'
  name?: string
  portfolioId?: string | null
  dailyBudget?: number
  defaultBid?: number
  bid?: number
  biddingStrategy?: CampaignPatch['biddingStrategy']
  endDate?: string | null
  startDate?: string
} {
  const out: Record<string, unknown> = {}
  for (const c of payload.fieldChanges) {
    // 1a (CM-2, CM-3) — a cleared end date ("never expire") and a cleared portfolio ("no portfolio") are changes too.
    // They were dropped here, so an empty PUT went out and was marked a success. Every other field needs a value.
    if (c.newValue == null || c.newValue === '') {
      if (c.field === 'endDate') out.endDate = null
      else if (c.field === 'portfolioId') out.portfolioId = null
      continue
    }
    if (c.field === 'status') {
      out.state = c.newValue.toLowerCase()
    } else if (c.field === 'name') {
      out.name = c.newValue
    } else if (c.field === 'portfolioId') {
      out.portfolioId = c.newValue
    } else if (c.field === 'dailyBudget') {
      out.dailyBudget = Number(c.newValue)
    } else if (c.field === 'defaultBid') {
      // Stored as cents in OutboundSyncQueue; Amazon expects EUR units.
      out.defaultBid = Number(c.newValue) / 100
    } else if (c.field === 'bid') {
      out.bid = Number(c.newValue) / 100
    } else if (c.field === 'biddingStrategy') {
      // 1a (CM-1) — never mapped, so a strategy change went out as an empty PUT, marked a success.
      const strategy = STRATEGY_FOR_CLIENT[String(c.newValue)]
      if (strategy) out.biddingStrategy = strategy
    } else if (c.field === 'endDate') {
      // 1a (CM-2) — never mapped either.
      const date = amazonDate(String(c.newValue))
      if (date) out.endDate = date
    } else if (c.field === 'startDate') {
      // P2b — a Sponsored Display campaign's start date (set-campaign-settings; the SD route sends it, sdCampaignUpdateRequest).
      const date = amazonDate(String(c.newValue))
      if (date) out.startDate = date
    }
  }
  return out
}

/**
 * 1a (CM-1) — the placement lanes Amazon holds for a campaign now, read through the gateway, or why they could not be.
 *
 * SP v3 keeps the bidding strategy and the placement percentages in ONE object, `dynamicBidding`, and the placement PUT
 * replaces the whole array. Whether a PUT carrying the strategy alone also resets the lanes is not written down, so the
 * strategy goes out with the lanes Amazon holds (as updatePlacementBidding reads them, G.4), never with Nexus's copy,
 * which can be up to 20 minutes old. No read, no write: the write fails (retried) and nothing changes on Amazon.
 */
async function currentPlacementLanes(
  ctx: ClientContext,
  externalCampaignId: string,
): Promise<Array<{ placement: string; percentage: number }> | { error: string }> {
  const notSent = 'bidding strategy not sent: Amazon\'s current placement percentages for this campaign could not be read, and sending the strategy without them could reset them'
  try {
    const current = (await listCampaignsV3(ctx, { campaignIds: [externalCampaignId] }))
      .find((x) => String(x.campaignId) === externalCampaignId)
    // SP v3 always reports `dynamicBidding` (it carries the strategy); `placementBidding` is left out when no lane is set.
    if (!current?.dynamicBidding) return { error: notSent }
    return (current.dynamicBidding.placementBidding ?? []).map((p) => ({ placement: p.placement, percentage: p.percentage }))
  } catch (err) {
    return { error: `${notSent} (${err instanceof Error ? err.message : String(err)})` }
  }
}

/** AA-W2-13 — which SP v3 delete operation archives this entity; null for a negative (updateTarget routes its own). */
async function archiveEntityOf(payload: AdMutationPayload): Promise<SpArchiveEntity | null> {
  if (payload.entityType === 'CAMPAIGN') return 'campaign'
  if (payload.entityType === 'AD_GROUP') return 'adGroup'
  if (payload.entityType === 'PRODUCT_AD') return 'productAd'
  if (payload.entityType !== 'AD_TARGET') return null
  const t = await prisma.adTarget.findUnique({ where: { id: payload.entityId }, select: { kind: true, isNegative: true } })
  if (!t || t.isNegative) return null
  // DL.1 — product and auto targets live under /sp/targets, keywords under /sp/keywords.
  return t.kind === 'PRODUCT' || t.kind === 'AUTO' ? 'target' : 'keyword'
}

// ── W4-11 — Sponsored Brands and Display ────────────────────────────────────────────────────────────────────────────

/** W4-11 — where an SB/SD write goes: the campaign's ad product and, for a target, its kind and Amazon's ids around it. */
export interface SbSdRoute {
  adProduct: 'SPONSORED_BRANDS' | 'SPONSORED_DISPLAY'
  kind: string | null
  isNegative: boolean
  negativeLevel: string | null
  externalAdGroupId: string | null
  externalCampaignId: string | null
}

/**
 * W4-11 — the route of a queue row the mutation layer marked as an SB/SD write (`sbSd` on its JSON). Null when the
 * row's campaign is not Sponsored Brands or Display (it then goes out as before) or cannot be read. P2b — an ad group's
 * and a product ad's too (a Sponsored Display one is sent to its own endpoint, sbSdRequestFor).
 */
export async function sbSdRouteOf(payload: Pick<AdMutationPayload, 'entityType' | 'entityId'>): Promise<SbSdRoute | null> {
  const product = (c: { adProduct: string | null; type: unknown } | null | undefined) => {
    const p = adProductOf(c ? { adProduct: c.adProduct, type: c.type == null ? null : String(c.type) } : null)
    return p === SPONSORED_BRANDS ? 'SPONSORED_BRANDS' as const : p === SPONSORED_DISPLAY ? 'SPONSORED_DISPLAY' as const : null
  }
  try {
    if (payload.entityType === 'CAMPAIGN') {
      const c = await prisma.campaign.findUnique({ where: { id: payload.entityId }, select: { adProduct: true, type: true, externalCampaignId: true } })
      const p = product(c)
      return p ? { adProduct: p, kind: null, isNegative: false, negativeLevel: null, externalAdGroupId: null, externalCampaignId: c?.externalCampaignId ?? null } : null
    }
    if (payload.entityType === 'AD_TARGET') {
      const t = await prisma.adTarget.findUnique({
        where: { id: payload.entityId },
        select: { kind: true, isNegative: true, negativeLevel: true, adGroup: { select: { externalAdGroupId: true, campaign: { select: { adProduct: true, type: true, externalCampaignId: true } } } } },
      })
      const p = product(t?.adGroup?.campaign)
      return p && t
        ? { adProduct: p, kind: t.kind == null ? null : String(t.kind), isNegative: t.isNegative === true, negativeLevel: t.negativeLevel ?? null, externalAdGroupId: t.adGroup?.externalAdGroupId ?? null, externalCampaignId: t.adGroup?.campaign?.externalCampaignId ?? null }
        : null
    }
    if (payload.entityType === 'AD_GROUP' || payload.entityType === 'PRODUCT_AD') {
      const campaignSelect = { select: { adProduct: true, type: true, externalCampaignId: true } } as const
      const campaign = payload.entityType === 'AD_GROUP'
        ? (await prisma.adGroup.findUnique({ where: { id: payload.entityId }, select: { campaign: campaignSelect } }))?.campaign
        : (await prisma.adProductAd.findUnique({ where: { id: payload.entityId }, select: { adGroup: { select: { campaign: campaignSelect } } } }))?.adGroup?.campaign
      const p = product(campaign)
      return p ? { adProduct: p, kind: null, isNegative: false, negativeLevel: null, externalAdGroupId: null, externalCampaignId: campaign?.externalCampaignId ?? null } : null
    }
    return null
  } catch {
    return null
  }
}

/** W4-11 — the write as the gate judges an SB/SD one (adWriteRefusal): what it is, the state it sets, the target's kind. */
export function sbSdWriteOf(payload: AdMutationPayload, route: SbSdRoute): AdWrite {
  return {
    entity: payload.entityType,
    fields: payload.fieldChanges.map((c) => c.field),
    toStatus: payload.fieldChanges.find((c) => c.field === 'status')?.newValue ?? null,
    kind: route.kind,
    isNegative: route.isNegative,
    negativeLevel: route.negativeLevel,
  }
}

// The cap fields a queued portfolio write can carry (updatePortfolioWithSync): PORTFOLIO_CAP_FIELDS, ads-authority-pins.ts
// (AB-5 — one list for this dispatch and the gate's portfolio lever).

/** A portfolio's budget cap as Amazon's v3 PUT /portfolios takes it (amount null only with NO_CAP). */
interface PortfolioCap { amount: number | null; currencyCode: string; policy: string; startDate?: string; endDate?: string }

/** The currency of an Amazon market: as configured (Marketplace), else Amazon's checked limits for it; null: unknown. */
async function marketCurrencyOf(market: string | null): Promise<string | null> {
  if (!market) return null
  try {
    const { marketCurrency } = await import('../services/pim/market-currency.js')
    return await marketCurrency('AMAZON', market)
  } catch {
    return marketLimitsOf(market)?.currency ?? null
  }
}

/**
 * W4-11 — the SB/SD request for this write (ads-api-client.ts, Amazon's documented shapes): a campaign's budget and
 * state (SB 4.0 PUT /sb/v4/campaigns, SD PUT /sd/campaigns), an SB keyword's or product target's bid and state (PUT
 * /sb/keywords, PUT /sb/targets), an SD target's (PUT /sd/targets), and the retire of an SB negative keyword or SD
 * negative product target (their DELETE). Throws for anything else, which the gate already refused.
 * P2b — a Sponsored Display campaign's name, start and end date and portfolio too, its archive (the update to archived),
 * and an SD ad group's name, default bid and state and a product ad's state (sd/sd-manage.client.ts).
 */
export function sbSdRequestFor(payload: AdMutationPayload, route: SbSdRoute): SbSdRequest {
  const p = patchFromChanges(payload)
  const patch: SbSdPatch = {
    ...(p.state ? { state: p.state } : {}),
    ...(p.dailyBudget != null ? { dailyBudget: p.dailyBudget } : {}),
    ...(p.bid != null ? { bid: p.bid } : {}),
  }
  const externalId = String(payload.externalId)
  const label = adProductLabel(route.adProduct)
  if (payload.entityType === 'CAMPAIGN') {
    if (route.adProduct === SPONSORED_BRANDS) return sbCampaignUpdateRequest(externalId, patch)
    const sd: SdCampaignPatch = {
      ...patch,
      ...(p.name != null ? { name: p.name } : {}),
      ...(p.startDate ? { startDate: p.startDate } : {}),
      ...(p.endDate !== undefined ? { endDate: p.endDate } : {}),
      ...(p.portfolioId !== undefined ? { portfolioId: p.portfolioId } : {}),
    }
    return sdCampaignUpdateRequest(externalId, sd)
  }
  if (route.adProduct === SPONSORED_DISPLAY && payload.entityType === 'AD_GROUP') {
    return sdAdGroupUpdateRequest(externalId, { ...(p.state ? { state: p.state } : {}), ...(p.name != null ? { name: p.name } : {}), ...(p.defaultBid != null ? { defaultBid: p.defaultBid } : {}) })
  }
  if (route.adProduct === SPONSORED_DISPLAY && payload.entityType === 'PRODUCT_AD') {
    if (!p.state) throw new Error(`a ${label} product ad changes only its state from Nexus`)
    return sdProductAdUpdateRequest(externalId, p.state)
  }
  if (payload.entityType === 'AD_TARGET') {
    if (route.isNegative) {
      if (patch.state !== 'archived' || patch.bid != null) throw new Error(`a ${label} negative is only retired (archived) from Nexus`)
      return sbSdNegativeArchiveRequest(route.adProduct, externalId)
    }
    if (route.adProduct === SPONSORED_DISPLAY) return sdTargetUpdateRequest(externalId, patch)
    if (!route.externalAdGroupId || !route.externalCampaignId) throw new Error(`Nexus holds no Amazon id for this ${label} keyword's ad group or campaign`)
    const ids = { externalTargetId: externalId, externalAdGroupId: route.externalAdGroupId, externalCampaignId: route.externalCampaignId }
    return String(route.kind ?? '').toUpperCase() === 'KEYWORD' ? sbKeywordUpdateRequest(ids, patch) : sbTargetUpdateRequest(ids, patch)
  }
  throw new Error(`Nexus sends no ${payload.entityType} change to a ${label} campaign`)
}

/**
 * W4-12b — the budget cap a queued portfolio write sends, whole.
 *
 * Amazon's v3 PUT /portfolios (Portfolios API 3.0, `application/vnd.spPortfolio.v3+json`) takes the cap as ONE object,
 * PortfolioBudget { amount, currencyCode, policy, startDate, endDate }: `policy` is DATE_RANGE ("a budget for a specific
 * period of time", from startDate to endDate), MONTHLY_RECURRING ("automatically renewed at the beginning of each
 * month") or NO_CAP ("to remove budget, set budget amount, startDate, endDate to null and set policy to NO_CAP"), and
 * `currencyCode` "cannot be null". A bulk-sheet row (bulksheet/apply.ts → updatePortfolioWithSync) queues only the
 * columns it changed, so an amount-only edit went out without its policy and currency. Now what the write does not
 * change comes from the portfolio's own row (updatePortfolioWithSync wrote the change there when it queued it) and the
 * currency, last, from its market; the policy goes out in Amazon's v3 spelling (capPolicyOf), whoever stored it. A
 * monthly cap carries dates only when this write changes them, as the Portfolios page sends none.
 *
 * Undefined: the write changes no cap field (a rename). An error: a cap Nexus cannot complete (no policy, no amount, a
 * date range without its dates, no currency) or an amount or dates for a portfolio with no cap (NO_CAP) — not sent, and
 * it says why (a permanent failure: the same answer every time). Read once per write, before the write gate, so the
 * value cap judges the amount that is sent (estimatePayloadValueCents). The Portfolios page's own push
 * (updatePortfolioById) builds its cap itself and does not come here.
 */
async function portfolioBudgetOf(payload: AdMutationPayload): Promise<PortfolioCap | { error: string } | undefined> {
  const changed = new Map(payload.fieldChanges.filter((c) => PORTFOLIO_CAP_FIELDS.includes(c.field)).map((c) => [c.field, c.newValue || null]))
  if (!changed.size) return undefined
  const row = await prisma.amazonAdsPortfolio.findUnique({
    where: { id: payload.entityId },
    select: { budgetAmount: true, budgetCurrencyCode: true, budgetPolicy: true, startDate: true, endDate: true },
  })
  const day = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null)
  const value = (field: string, stored: string | null | undefined): string | null => (changed.has(field) ? changed.get(field) ?? null : stored ?? null)
  const date = (field: string, stored: Date | null | undefined): string | undefined => {
    const v = value(field, day(stored))
    return v ? amazonDate(v) : undefined
  }
  const notSent = (why: string) => ({ error: `invalid portfolio budget, not sent to Amazon: ${why}` })

  const { capPolicyOf } = await import('../services/advertising/ads-portfolio.service.js')
  const policy = capPolicyOf(value('budgetPolicy', row?.budgetPolicy))
  const currencyCode = value('budgetCurrencyCode', row?.budgetCurrencyCode) ?? (await marketCurrencyOf(payload.marketplace))
  if (!currencyCode) return notSent('Nexus knows no currency for this portfolio or its market, and Amazon\'s cap needs one')
  if (policy === 'NO_CAP') {
    // W4-12b (review) — a portfolio with no cap takes no amount and no dates: Amazon accepts {amount: null, NO_CAP} and
    // the amount or dates this write carries would be dropped while the row reads SUCCESS. Refused instead.
    const amountGiven = changed.has('budgetAmount') && Number(changed.get('budgetAmount')) > 0
    const dateGiven = !!(changed.get('startDate') || changed.get('endDate'))
    if (amountGiven || dateGiven) return notSent(`this portfolio has no cap (NO_CAP), so the ${amountGiven ? 'amount' : 'dates'} given would be dropped: set a cap policy for this portfolio first (monthlyRecurring or dateRange, in the Budget policy column)`)
    return { amount: null, currencyCode, policy }
  }
  if (!policy) return notSent('Nexus holds no budget policy for this portfolio (monthlyRecurring or dateRange): give the Budget policy column too')
  if (policy !== 'MONTHLY_RECURRING' && policy !== 'DATE_RANGE') return notSent(`Nexus cannot read the budget policy "${policy}" (Amazon's are MONTHLY_RECURRING, DATE_RANGE and NO_CAP)`)
  const amountText = value('budgetAmount', row?.budgetAmount == null ? null : String(Number(row.budgetAmount)))
  const amount = amountText == null ? NaN : Number(amountText)
  if (!(Number.isFinite(amount) && amount > 0)) return notSent('the cap has no amount above 0: give the Budget amount column too')
  if (policy === 'MONTHLY_RECURRING') {
    const startDate = changed.has('startDate') ? date('startDate', null) : undefined
    const endDate = changed.has('endDate') ? date('endDate', null) : undefined
    return { amount, currencyCode, policy, ...(startDate ? { startDate } : {}), ...(endDate ? { endDate } : {}) }
  }
  const startDate = date('startDate', row?.startDate)
  const endDate = date('endDate', row?.endDate)
  if (!startDate || !endDate) return notSent('a date-range cap needs its start and end dates: give both Budget date columns')
  return { amount, currencyCode, policy, startDate, endDate }
}

async function dispatchToAmazon(
  payload: AdMutationPayload,
  ctx: ClientContext,
  /**
   * AA-W2-13 — the queue row is a deliberate stop (its JSON carries `letsGo`: pause-ads, archive-ads), or a person's own
   * edit (isPersonEdit off its JSON, as the gate is handed it).
   */
  opts: { letsGo?: boolean; manual?: boolean; portfolioCap?: PortfolioCap | { error: string }; /** W4-11 — the row's SB/SD route (sbSdRouteOf), when the mutation layer marked it. */ sbSd?: SbSdRoute | null; /** The pause at the month limit, or its way back (EnqueueArgs.oneTry): it has to be known if Amazon may have taken it. */ oneTry?: boolean } = {},
): Promise<{ ok: boolean; rawResponse: unknown; error: string | null }> {
  const patch = patchFromChanges(payload)
  if (!payload.externalId) {
    // Local-only entity (locally drafted, not yet pushed to Amazon).
    // For AD.2 we treat this as a no-op success — AD.4 wires the
    // create-campaign-from-draft flow.
    return { ok: true, rawResponse: { skipped: 'no_external_id' }, error: null }
  }
  // W4-11 — an SB/SD write goes to its ad product's own endpoints, never to the Sponsored Products ones below. A request
  // that cannot be built (an id Amazon's number type would change, a write Nexus does not send) is permanent: "forbidden
  // by Nexus" stops the retries (isRetryableSyncError), and nothing is sent.
  if (opts.sbSd) {
    let request: SbSdRequest
    try {
      request = sbSdRequestFor(payload, opts.sbSd)
    } catch (err) {
      return { ok: false, rawResponse: null, error: `forbidden by Nexus: ${err instanceof Error ? err.message : String(err)}` }
    }
    try {
      const res = await sendSbSdUpdate(ctx, request, `${adProductLabel(opts.sbSd.adProduct)} ${payload.entityType} update`, opts.oneTry ? { keepFault: true } : {})
      return { ok: res.ok, rawResponse: res.rawResponse, error: res.error ?? null }
    } catch (err) {
      return { ok: false, rawResponse: null, error: err instanceof Error ? err.message : String(err) }
    }
  }
  try {
    // AA-W2-13 — an archive is Amazon's delete operation: no PUT archives a campaign, an ad group, a keyword, a target or
    // a product ad (ads-api-client.ts SP_V3_ARCHIVE). Sent so for a deliberate archive (archive-ads) and a person's own
    // (the Archive actions on the campaign screens, which went out as a PUT Amazon does not accept). A negative keeps
    // updateTarget's own delete route (5f). Every other write, and an engine's archive, goes out as before.
    if ((opts.letsGo || opts.manual) && patch.state === 'archived') {
      const entity = await archiveEntityOf(payload)
      if (entity) {
        const res = await archiveSpEntity(ctx, entity, payload.externalId)
        return { ok: res.ok, rawResponse: res.rawResponse, error: res.error ?? null }
      }
    }
    if (payload.entityType === 'CAMPAIGN') {
      let campaignPatch: CampaignPatch = patch
      // 1a (CM-1) — see currentPlacementLanes. Sandbox has no Amazon to read and sends nothing.
      if (patch.biddingStrategy && adsMode() === 'live') {
        const lanes = await currentPlacementLanes(ctx, payload.externalId)
        if ('error' in lanes) return { ok: false, rawResponse: null, error: lanes.error }
        if (lanes.length) campaignPatch = { ...patch, placementBidding: lanes }
      }
      const res = await updateCampaign(ctx, payload.externalId, campaignPatch)
      return { ok: res.ok, rawResponse: res.rawResponse, error: res.error ?? null }
    }
    if (payload.entityType === 'AD_GROUP') {
      const res = await updateAdGroup(ctx, payload.externalId, patch)
      return { ok: res.ok, rawResponse: res.rawResponse, error: res.error ?? null }
    }
    if (payload.entityType === 'AD_TARGET') {
      // DL.1 — the kind decides the endpoint: keyword ids live under /sp/keywords, product and
      // auto target ids under /sp/targets. One indexed read, negligible beside the HTTP call it
      // precedes, and it is what stops product/auto bid writes being rejected forever.
      // NEG.3 — `kind` alone is not enough. A NEGATIVE keyword is also kind=KEYWORD and its id
      // lives under /sp/negativeKeywords, not /sp/keywords. Selecting the two extra columns is
      // free on a read this query already makes.
      const t = await prisma.adTarget.findUnique({
        where: { id: payload.entityId },
        select: { kind: true, isNegative: true, negativeLevel: true },
      })
      const res = await updateTarget(ctx, payload.externalId, patch, {
        kind: t?.kind ?? null, isNegative: t?.isNegative ?? false, negativeLevel: t?.negativeLevel ?? null,
      })
      return { ok: res.ok, rawResponse: res.rawResponse, error: res.error ?? null }
    }
    if (payload.entityType === 'PRODUCT_AD') {
      const res = await updateProductAd(ctx, payload.externalId, { state: patch.state })
      return { ok: res.ok, rawResponse: res.rawResponse, error: res.error ?? null }
    }
    if (payload.entityType === 'PORTFOLIO') {
      // AX-IE.2 — budget fields travel as one object on the v3 portfolio API,
      // so they are rebuilt here from the flat field changes rather than passed
      // through patchFromChanges (which only knows campaign-shaped keys).
      const get = (f: string): string | undefined =>
        payload.fieldChanges.find((c) => c.field === f)?.newValue ?? undefined
      // W4-12b — the whole cap, never only the fields this write changed (portfolioBudgetOf, read before the gate).
      const budget = 'portfolioCap' in opts ? opts.portfolioCap : await portfolioBudgetOf(payload)
      if (budget && 'error' in budget) return { ok: false, rawResponse: null, error: budget.error }
      const res = await updatePortfolio(ctx, {
        portfolioId: payload.externalId,
        name: get('name'),
        budget: budget as Parameters<typeof updatePortfolio>[1]['budget'],
      })
      // 1a (CM-23) — Amazon's own answer (portfolios.error[]), not "ok" for every write.
      return {
        ok: res.ok,
        rawResponse: res.rawResponse ?? null,
        error: res.ok ? null : (res.error ?? 'Amazon refused the portfolio change'),
      }
    }
    return { ok: false, rawResponse: null, error: `unknown_entity_type:${payload.entityType}` }
  } catch (err) {
    return {
      ok: false,
      rawResponse: null,
      // 5b — a negative refused at the wire (5a: re-enabling a protected term, or one Nexus holds no copy of) gets the
      // same answer on every retry; "forbidden" makes isRetryableSyncError treat it as permanent, not retry it 3 times.
      error: err instanceof Error ? ((err as { code?: unknown }).code === 'negative_refused' ? `forbidden by Nexus: ${err.message}` : err.message) : String(err),
    }
  }
}

// A2 — stamp the LOCAL entity with the outcome of its live push, so an operator can see per
// keyword / ad-group / campaign whether the last write actually reached Amazon. Previously the
// worker only updated the OutboundSyncQueue row + counter, never the entity, so lastSyncedAt
// reflected only inbound READS — delivery was invisible (the bug that made "did it restore?"
// unanswerable). Best-effort: a stamp failure must never break the worker.
async function stampEntitySync(
  payload: AdMutationPayload,
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED',
  error: string | null,
): Promise<void> {
  const data = { lastSyncedAt: new Date(), lastSyncStatus: status, lastSyncError: error }

  // AX2.0 — record "Amazon says this is gone" so we stop regenerating the same
  // dead write forever, and clear the mark the moment a write succeeds again
  // (a re-created keyword self-heals without operator action).
  // DL.3 — a target's kind decides which endpoint legitimately owns it, so a "not found" from the
  // other endpoint must not be read as deletion. Only AD_TARGET has a kind; everything else keeps
  // the previous behaviour.
  // NEG.3 — the orphan decision needs the same third axis the routing does: a positive-shaped
  // miss against a NEGATIVE row is our routing fault, not Amazon's inventory.
  const targetRow = payload.entityType === 'AD_TARGET'
    ? await prisma.adTarget.findUnique({ where: { id: payload.entityId }, select: { kind: true, isNegative: true } })
    : null
  const gone = status === 'FAILED' && isEntityGoneError(error, { kind: targetRow?.kind ?? null, isNegative: targetRow?.isNegative ?? false })
  const orphanPatch = gone
    ? { orphanedAt: new Date(), orphanReason: orphanReasonFrom(error) }
    : status === 'SUCCESS'
      ? { orphanedAt: null, orphanReason: null }
      : {}

  try {
    switch (payload.entityType) {
      case 'CAMPAIGN': await prisma.campaign.update({ where: { id: payload.entityId }, data }); break
      case 'AD_GROUP': await prisma.adGroup.update({ where: { id: payload.entityId }, data: { ...data, ...orphanPatch } }); break
      case 'AD_TARGET': await prisma.adTarget.update({ where: { id: payload.entityId }, data: { ...data, ...orphanPatch } }); break
      case 'PRODUCT_AD': await prisma.adProductAd.update({ where: { id: payload.entityId }, data: { lastSyncedAt: data.lastSyncedAt } }); break
    }
    if (gone) {
      logger.warn('[ads-sync.worker] entity ORPHANED — Amazon no longer has it; further writes suppressed', {
        entityType: payload.entityType, entityId: payload.entityId, externalId: payload.externalId,
      })
    }
  } catch (e) { logger.warn('[ads-sync.worker] entity sync-stamp failed', { entityType: payload.entityType, entityId: payload.entityId, error: (e as Error).message }) }
}

async function processAdsSyncJob(job: Job<AdsJobData>): Promise<{ status: string; queueId: string }> {
  const { queueId } = job.data
  logger.debug('[ads-sync.worker] processing', { jobId: job.id, queueId })

  const row = await prisma.outboundSyncQueue.findUnique({
    where: { id: queueId },
  })
  if (!row) {
    logger.warn('[ads-sync.worker] queue row not found', { queueId })
    return { status: 'NOT_FOUND', queueId }
  }
  // Grace-period skip.
  if ((row.syncStatus as string) === 'CANCELLED') {
    logger.info('[ads-sync.worker] skipping cancelled', { queueId })
    return { status: 'CANCELLED', queueId }
  }
  if (row.syncStatus !== 'PENDING') {
    return { status: 'SKIPPED', queueId }
  }
  // W4-12 — not due yet: a hold made longer since the job was queued, or a retry's backoff (2^n minutes). The job ids
  // were refused by BullMQ until W4-12, so only the drain sent writes, and it reads both; a job that fires early leaves
  // the row PENDING for the drain to send when it is due.
  const due = new Date()
  if ((row.holdUntil && row.holdUntil > due) || (row.nextRetryAt && row.nextRetryAt > due)) {
    logger.debug('[ads-sync.worker] not due yet — left to the drain', { queueId })
    return { status: 'NOT_DUE', queueId }
  }

  if (await pressNeverClosed(row)) {
    logger.warn('[ads-sync.worker] not sent — a line of a press that never closed (left-presses.ts stops it)', { queueId })
    return { status: 'NOT_DUE', queueId }
  }

  // AX-ZD.1e — serialise writes per entity. Amazon answers two concurrent writes
  // to one entity with HTTP 423 ConcurrentModificationException, and this worker
  // runs at concurrency 2. Defer rather than fail: the row stays PENDING with a
  // short hold and the drain picks it up, so nothing is lost and the operator's
  // change still lands. claimEntityWrite is a real atomic claim (transaction-
  // scoped advisory lock), not the check-then-act mitigation it replaced.
  const payloadForLock = row.payload as unknown as AdMutationPayload
  const claimed = !payloadForLock?.entityType || !payloadForLock?.entityId
    ? true // malformed payload: let the normal dispatch path reject it
    : await claimEntityWrite(payloadForLock.entityType, payloadForLock.entityId, queueId)
  if (!claimed) {
    await prisma.outboundSyncQueue.update({
      where: { id: queueId },
      data: { holdUntil: new Date(Date.now() + SERIALISE_DEFER_MS) },
    })
    logger.info('[ads-sync.worker] deferred — another write is in flight on this entity', {
      queueId, entityType: payloadForLock.entityType, entityId: payloadForLock.entityId,
    })
    return { status: 'DEFERRED', queueId }
  }

  // 1a (CM-5) — a field that a newer write to the same entity replaced is not sent (supersedeOlderWrites). When
  // nothing is left, the row ends here: never sent, and visibly so. Best-effort: if the check fails, the row goes out
  // as it did before.
  const superseded = await supersedeOlderWrites(queueId).catch((err) => {
    logger.warn('[ads-sync.worker] supersede check failed; dispatching as queued', {
      queueId, error: err instanceof Error ? err.message : String(err),
    })
    return null
  })
  if (superseded?.typed && superseded.remaining === 0 && superseded.superseded.length) {
    const reason = `superseded: a newer write to ${superseded.superseded.join(', ')} replaced it before it was sent`
    await prisma.outboundSyncQueue.update({
      where: { id: queueId },
      data: { syncStatus: 'CANCELLED', errorCode: 'ADS_SUPERSEDED', errorMessage: reason },
    })
    await prisma.advertisingActionLog
      .updateMany({ where: { outboundQueueId: queueId, amazonResponseStatus: 'PENDING' }, data: { amazonResponseStatus: 'SUPERSEDED' } })
      .catch(() => { /* audit-update failure must not break the worker */ })
    logger.info('[ads-sync.worker] superseded — not sent', { queueId, fields: superseded.superseded })
    return { status: 'SUPERSEDED', queueId }
  }

  // The claim above already moved the typed rows to IN_FLIGHT — that IS the
  // exclusion token, so settling again here would be a redundant write.
  // W3-2 — the row itself is taken with a compare-and-set: a cancel (the staged tray, cancel-queued-ad-write) that
  // landed after the read above moved it to CANCELLED and put Nexus's copy back; an unconditional update here sent it
  // anyway. cancelPendingMutation cancels with the same compare-and-set, so exactly one of the two wins.
  const taken = await prisma.outboundSyncQueue.updateMany({
    where: { id: queueId, syncStatus: 'PENDING' },
    data: { syncStatus: 'IN_PROGRESS' },
  })
  if (taken.count === 0) {
    const now = await prisma.outboundSyncQueue.findUnique({ where: { id: queueId }, select: { syncStatus: true } })
    logger.info('[ads-sync.worker] not sent — the row changed before it was taken', { queueId, status: now?.syncStatus ?? null })
    return { status: now?.syncStatus === 'CANCELLED' ? 'CANCELLED' : 'SKIPPED', queueId }
  }

  // What waits as a whole is done now, by its own path: percents of places, and the yes to a question (waiting-acts.ts).
  if (WAITING_ACTS.has(row.syncType)) {
    const { doWaitingAct } = await import('../services/advertising/waiting-acts.js')
    const end = await doWaitingAct(row)
    if (end.status === 'WAITS') {
      await prisma.outboundSyncQueue.update({ where: { id: queueId }, data: { syncStatus: 'PENDING', holdUntil: new Date(Date.now() + ACT_WAITS_MS), errorMessage: end.why } })
      await settleAdMutations(queueId, 'PENDING')
      return { status: 'DEFERRED', queueId }
    }
    const why = end.status === 'SUCCESS' ? null : end.why
    const status = end.status === 'SUPERSEDED' ? 'CANCELLED' as const : end.status
    // Not over an act that wrote its end itself, with what it did (waiting-acts.ts followThePrice).
    await prisma.outboundSyncQueue.updateMany({
      where: { id: queueId, syncStatus: 'IN_PROGRESS' },
      data: {
        syncStatus: status, syncedAt: new Date(), errorMessage: why,
        errorCode: end.status === 'SUPERSEDED' ? 'ADS_SUPERSEDED' : end.status === 'SKIPPED' ? 'WRITE_GATE_DENIED' : end.status === 'FAILED' ? 'ADS_ACT_FAILED' : null,
        // Never sent a second time by itself: a yes could make the same thing twice, and undelivered percents have their own sweep.
        ...(end.status === 'FAILED' ? { isDead: true, diedAt: new Date(), retryCount: { increment: 1 } } : {}),
      },
    })
    await settleAdMutations(queueId, status, { isDead: end.status === 'FAILED', error: why })
    return { status, queueId }
  }

  // AX-ZD.1f — dispatch from the typed rows, which are now authoritative. The
  // JSON blob remains the fallback for rows enqueued before ZD.1, which have no
  // typed rows; dispatching nothing for those would silently drop a change.
  const typed = await dispatchPayloadFromMutations(queueId).catch(() => null)
  const payload = (typed ?? row.payload) as unknown as AdMutationPayload
  if (!typed) {
    logger.info('[ads-sync.worker] dispatching from the legacy JSON payload (pre-ZD.1 row)', { queueId })
  }
  const marketplace = payload?.marketplace ?? null

  // AD.4 — Two-key live-write gate. In sandbox mode the gate passes
  // through; in live mode it enforces env flag + per-connection
  // writesEnabledAt + value-cap.
  // W4-12b — a portfolio write's whole cap, read once: the value cap judges it and the dispatch sends it. A failed read
  // is a retryable failure of the dispatch (no "invalid" in it).
  const portfolioCap = payload?.entityType === 'PORTFOLIO'
    ? await portfolioBudgetOf(payload).catch((err) => ({ error: `portfolio budget could not be read: ${err instanceof Error ? err.message : String(err)}` }))
    : undefined
  const payloadValueCents = estimatePayloadValueCents(payload, portfolioCap)
  const { campaignId, adGroupId, negative } = await resolveWriteScope(payload)
  // W4-11 — a row the mutation layer marked as an SB/SD write it let through: its route, and the write described to the
  // gate (adWriteRefusal). An unmarked row is not described, so an SB/SD one any other path queued is refused (6a).
  const sbSdRoute = (row.payload as { sbSd?: unknown } | null)?.sbSd === true ? await sbSdRouteOf(payload) : null
  // ADX A1 — hand the gate the field and intended value so Campaign.minBidCents /
  // maxBidCents can bind this write. A payload carries one field in the common case;
  // when it carries several we surface the bid field, which is the bounded one.
  const bidChange = payload.fieldChanges.find((c) => c.field === 'bid' || c.field === 'defaultBid')
  const intendedBidCents = bidChange?.newValue != null ? Number(bidChange.newValue) : null
  // AUTO.A7 — a budget change carries its intended value too, so the per-scope spend ceilings
  // can bind it. `dailyBudget` fieldChanges are EUR (Campaign.dailyBudget is Decimal EUR) — the
  // one ads money field that is not cents; the gate wants cents.
  const budgetChange = !bidChange ? payload.fieldChanges.find((c) => c.field === 'dailyBudget') : undefined
  const intendedBudgetCents = budgetChange?.newValue != null && Number.isFinite(Number(budgetChange.newValue))
    ? Math.round(Number(budgetChange.newValue) * 100)
    : null
  // 6.1 — and the budget it replaces: Nexus already wrote its own copy (N1), so the campaign row holds the new value.
  const previousBudgetCents = budgetChange?.oldValue != null && Number.isFinite(Number(budgetChange.oldValue))
    ? Math.round(Number(budgetChange.oldValue) * 100)
    : null
  const gate = await checkAdsWriteGate({
    marketplace,
    payloadValueCents,
    // 1a (CM-23) — a portfolio is not a campaign: resolveWriteScope answers null for it, and the gate refuses null as
    // "unattributable", so every queued portfolio write was refused in live mode. Left out (undefined), the portfolio
    // write is gated like the Portfolios screen's own push (updatePortfolioById): mode, connection and value cap.
    campaignId: payload.entityType === 'PORTFOLIO' ? undefined : campaignId,
    // W1-5 — the ads strategy's bid band is the one of this ad group's products.
    adGroupId,
    field: bidChange?.field ?? budgetChange?.field ?? payload.fieldChanges[0]?.field ?? null,
    // ACR.1.2b — the authority pins need EVERY field, not the one representative field the
    // A1 bounds want. A payload carrying both a bid and a budget change would otherwise be
    // judged against whichever one `field` happened to surface, so a budget pin would hold
    // on single-field payloads and silently miss the combined one.
    fields: payload.fieldChanges.map((c) => c.field),
    // ONE BRAIN AB-5 — the lever a field does not name (queuedWriteLever, the same as the mutation layer's pre-ask): a
    // negative's status is the negatives lever (its retire), and a portfolio's own write names its portfolio and, for its
    // cap or dates, the portfolio lever — judged on the portfolio's campaigns.
    ...queuedWriteLever({ entityType: payload.entityType, entityId: payload.entityId, fields: payload.fieldChanges.map((c) => c.field), negative }),
    intendedValueCents: Number.isFinite(intendedBidCents ?? NaN) ? intendedBidCents : intendedBudgetCents,
    // ADX G1 — suppression drives bids to ~2¢ under the no-pause rule; a halt, a min bound
    // or a bids pin must not block it. 2.2 — `force` is read off the queue row's JSON, its
    // only record (the typed `payload` above has no such field, so this was always false),
    // and counts only when every value in the write goes down: restores and base-bid deltas
    // are forced too, and those can raise bids.
    // AA-W2-12 — and a deliberate pause lets go of spend the same way: the halt never holds it (isLetGoWrite). Read off
    // the same JSON; an enable, or a pause without the mark (a rule's, an engine's), is judged as before.
    isSuppression: isSuppressionWrite((row.payload as { force?: unknown } | null)?.force === true, payload.fieldChanges)
      || isLetGoWrite((row.payload as { letsGo?: unknown } | null)?.letsGo === true, payload.fieldChanges),
    // 1e (CM-10) — a person's own edit passes the account halt and autonomy OFF (nothing else). Read off the queue
    // row's JSON like `force` (its only record), and only with a `user:` actor.
    manual: isPersonEdit((row.payload as { manual?: unknown } | null)?.manual, payload.actor),
    // 3A — the person's "Send anyway" past his own limits, from the same JSON; the gate honours it only with `manual`.
    confirmOwnLimits: (row.payload as { confirmOwnLimits?: unknown } | null)?.confirmOwnLimits === true,
    // 6.1 — a budget schedule's give-back is recognised from the action log: who writes, the value it
    // replaces, and which queue row is this write's own (its log row is not part of its history).
    actor: payload.actor ?? null,
    previousValueCents: previousBudgetCents,
    queueId,
    ...(endsBrainFloor(row.payload, intendedBidCents) ? { endsFloor: true } : {}),
    ...(sbSdRoute ? { write: sbSdWriteOf(payload, sbSdRoute) } : {}),
    // A pause at the month limit, or its way back: how old it is decides too (limit-pause.ts askedTooLongAgo).
    ...((row.payload as { oneTry?: unknown } | null)?.oneTry === true ? { askedAt: row.createdAt } : {}),
  })
  if (gate.allowed === false) {
    logGateDeny(
      { queueId, marketplace, payloadValueCents, campaignId, entityType: payload.entityType ?? null, entityId: payload.entityId ?? null },
      gate.reason,
      gate.deniedAt,
    )
    await prisma.outboundSyncQueue.update({
      where: { id: queueId },
      data: {
        syncStatus: 'SKIPPED',
        errorMessage: `[ADS-WRITE-GATE-DENY] ${gate.deniedAt}: ${gate.reason}`,
        errorCode: 'WRITE_GATE_DENIED',
        syncedAt: new Date(),
      },
    })
    // W4-12 — its action log says it was refused, as a superseded write's does: left PENDING, the change feed read it as
    // APPLIED (and undoable) although nothing reached Amazon.
    await prisma.advertisingActionLog
      .updateMany({ where: { outboundQueueId: queueId, amazonResponseStatus: 'PENDING' }, data: { amazonResponseStatus: 'SKIPPED' } })
      .catch(() => { /* audit-update failure must not break the worker */ })
    // 4k — a refused write leaves no local change. Nexus wrote its own copy when the write was queued, so each refused
    // field still holding the refused value goes back to the value it replaced (putBackRefusedWrite); a newer change
    // stays. Inside the entity claim, before settling. Never fails the worker.
    await putBackRefusedWrite(payload, { queueId, refused: gateRefuses(row.payload, payload.actor, gate.deniedAt) }).then(
      (r) => {
        if (r.restored.length || r.kept.length) {
          logger.info('[ads-sync.worker] refused write put back in Nexus', {
            queueId, entityType: payload.entityType, entityId: payload.entityId, restored: r.restored, kept: r.kept,
          })
        }
      },
      (err) => logger.warn('[ads-sync.worker] could not put back a refused write', {
        queueId, entityType: payload.entityType, entityId: payload.entityId, error: err instanceof Error ? err.message : String(err),
      }),
    )
    await keepLostGiveBack(payload, row.payload)
    await settleAdMutations(queueId, 'SKIPPED', { error: `${gate.deniedAt}: ${gate.reason}` })
    await wishRefusedAtDispatch(payload, row.payload, { gate: gate.deniedAt }, gate.reason)
    await stampEntitySync(payload, 'SKIPPED', `${gate.deniedAt}: ${gate.reason}`)
    await takeBackEnded(queueId, gate.reason)
    return { status: 'SKIPPED', queueId }
  }

  const profileId =
    gate.mode === 'live'
      ? gate.profileId
      : await resolveProfileId(marketplace)
  if (!profileId) {
    await prisma.outboundSyncQueue.update({
      where: { id: queueId },
      data: {
        syncStatus: 'FAILED',
        errorMessage: 'no_active_ads_connection_for_marketplace',
        errorCode: 'NO_CONNECTION',
        retryCount: { increment: 1 },
      },
    })
    await settleAdMutations(queueId, 'FAILED', { isDead: true, error: 'no_active_ads_connection_for_marketplace' })
    // W4-12 — and its action log says it was not sent, as a gate refusal's does.
    await prisma.advertisingActionLog
      .updateMany({ where: { outboundQueueId: queueId, amazonResponseStatus: 'PENDING' }, data: { amazonResponseStatus: 'SKIPPED' } })
      .catch(() => { /* audit-update failure must not break the worker */ })
    // CM-17 — nothing reached Amazon: the value it replaced comes back, as below.
    await putBackRefusedWrite(payload, { queueId }).catch(() => { /* best-effort, as every put-back */ })
    await keepLostGiveBack(payload, row.payload)
    await takeBackEnded(queueId, 'there is no account of Amazon Ads for this market')
    return { status: 'FAILED', queueId }
  }

  const ctx: ClientContext = { profileId, region: regionFor(marketplace) }
  const result = await dispatchToAmazon(payload, ctx, {
    ...(payload.entityType === 'PORTFOLIO' ? { portfolioCap } : {}),
    letsGo: (row.payload as { letsGo?: unknown } | null)?.letsGo === true,
    manual: isPersonEdit((row.payload as { manual?: unknown } | null)?.manual, payload.actor),
    sbSd: sbSdRoute,
    oneTry: (row.payload as { oneTry?: unknown } | null)?.oneTry === true,
  })
  if (result.ok) {
    const localOnly = (result.rawResponse as { skipped?: string } | null)?.skipped // e.g. 'no_external_id' — NOTHING reached Amazon
    await prisma.outboundSyncQueue.update({
      where: { id: queueId },
      data: {
        syncStatus: 'SUCCESS',
        syncedAt: new Date(),
        errorMessage: null,
      },
    })
    // AX-ZD.1 — settle the typed rows. A local-only result pushed NOTHING to
    // Amazon, so the intent was abandoned, not applied; SKIPPED maps to
    // CANCELLED and keeps "APPLIED" meaning "Amazon accepted this".
    await settleAdMutations(queueId, localOnly ? 'SKIPPED' : 'SUCCESS', {
      error: localOnly ? `local-only: ${localOnly}` : null,
    })
    // AD.4 — mark the linked AdvertisingActionLog row as SUCCESS.
    await prisma.advertisingActionLog
      .updateMany({
        where: { outboundQueueId: queueId, amazonResponseStatus: 'PENDING' },
        data: {
          amazonResponseStatus: 'SUCCESS',
          amazonResponseId:
            typeof (result.rawResponse as { documentId?: unknown })?.documentId === 'string'
              ? ((result.rawResponse as { documentId: string }).documentId)
              : null,
        },
      })
      .catch(() => {
        /* audit-update failure must not break the worker */
      })
    // A2/A3 — stamp the entity with the real outcome. A no_external_id result pushed NOTHING to
    // Amazon, so mark it SKIPPED and do NOT count it as a live write (the counter must mean
    // "reached Amazon", not merely "processed").
    await stampEntitySync(payload, localOnly ? 'SKIPPED' : 'SUCCESS', localOnly ? `local-only: ${localOnly}` : null)
    // Only now is a stop's remembered bid forgotten: Amazon holds the bid again (low-bid-memory.ts).
    await settleLowBidWrite(payload, lowBidWriteOf(row.payload))
    if (gate.mode === 'live' && !localOnly) {
      await recordSuccessfulWrite(marketplace)
      // Apex A.2a — count this against the campaign's daily live-write cap.
      if (isBidChange(payload)) await recordCampaignLiveWrite(campaignId)
    }
    return { status: localOnly ? 'SKIPPED' : 'SUCCESS', queueId }
  }
  // Failure path: bump retryCount; if at max, mark dead.
  const nextRetry = row.retryCount + 1
  /**
   * DL.2 — a write Amazon will never accept is dead on the FIRST failure.
   *
   * Retrying is only meaningful for transient conditions (429, 5xx, timeout). A 4xx logic
   * error — entity gone, malformed, unauthorised — returns the same answer every time, so
   * re-sending it just burns the remaining attempts and buries the real signal.
   *
   * This is what turned one routing bug into 198 failures in a week: every product/auto bid
   * write was rejected with entityNotFoundError, and each one still spent 3 attempts, every
   * 15 minutes, for six days. `isRetryableSyncError` already encoded the right rule — the
   * reconcile SWEEP used it to decide what to re-push, while the primary dispatch path that
   * creates the failures did not.
   *
   * The classifier gives unknown/empty errors the benefit of the doubt, so an unrecognised
   * failure keeps today's retry behaviour and this cannot make a transient fault terminal.
   */
  const permanent = !isRetryableSyncError(result.error)
  // A stop's low bid and its give-back keep asking for as long as the row is worth sending (a day): Amazon busy for ten
  // minutes left a campaign serving at full bids, or at 2¢, until somebody noticed. The same row, so nothing piles up.
  // (The bid brain's own give-back is asked again by its next run, from its log: no longer tries for it here.)
  const kind = lowBidWriteOf(row.payload)
  const lowBid = kind === 'brain-back' ? null : kind
  const terminal = permanent || (!lowBid && nextRetry >= row.maxRetries)
  if (permanent) {
    logger.warn('[ads-sync] permanent write rejection — not retrying', {
      queueId, entityType: payload.entityType, entityId: payload.entityId, attempt: nextRetry, error: result.error?.slice(0, 200),
    })
  }
  await prisma.outboundSyncQueue.update({
    where: { id: queueId },
    data: {
      syncStatus: terminal ? 'FAILED' : 'PENDING',
      isDead: terminal,
      diedAt: terminal ? new Date() : null,
      errorMessage: result.error,
      // A permanent rejection is a different diagnosis from a transient API error, and the
      // console filters on this code — keep them distinguishable.
      errorCode: permanent ? 'AMAZON_PERMANENT_REJECTION' : 'AMAZON_API_ERROR',
      retryCount: nextRetry,
      nextRetryAt: terminal ? null : new Date(Date.now() + Math.min(Math.pow(2, nextRetry), LOW_BID_RETRY_MAX_MINUTES) * 60 * 1000),
    },
  })
  // AX-ZD.1 — a retryable transient is still in flight, so the typed rows stay
  // PENDING and keep suppressing drift on their fields; only a dead row is
  // terminal. Same split as the audit log below, for the same reason.
  await settleAdMutations(queueId, terminal ? 'FAILED' : 'PENDING', {
    isDead: terminal, error: result.error,
  })
  // AD.4 — mark the linked AdvertisingActionLog as FAILED only on
  // terminal failure (so retryable transients don't pollute the audit).
  if (terminal) {
    await prisma.advertisingActionLog
      .updateMany({
        where: { outboundQueueId: queueId, amazonResponseStatus: 'PENDING' },
        data: { amazonResponseStatus: 'FAILED' },
      })
      .catch(() => {
        /* swallow */
      })
    await stampEntitySync(payload, 'FAILED', result.error) // A2 — surface the failure on the entity itself
    // CM-17 — Amazon rejected it for good, so Nexus shows the value it replaced again (as for a gate refusal above): field
    // by field, only where Nexus still holds the rejected value. An ad group's default bid has no sync to correct it. A
    // transient failure that ran out of retries keeps the value: the failed-write reconcile sweep sends it again — but not a
    // bid a stop's memory stands behind: that one shows what Amazon holds, and is asked again.
    // A way back of what that sweep does not send (a budget, a state, a name) ends here: Nexus shows what Amazon has, and it can be pressed again.
    const ends = !permanent && !payload.fieldChanges.every((c) => c.field === 'bid' || c.field === 'defaultBid') && (await isWayBack(queueId))
    if (permanent || ends || (await hasBidMemory(payload, lowBid)) || isLoneGiveBack(payload, row.payload)) {
      await putBackRefusedWrite(payload, { queueId, refused: permanent && finalNo(result.error) }).catch((err) => logger.warn('[ads-sync.worker] could not put back a rejected write', {
        queueId, entityType: payload.entityType, entityId: payload.entityId, error: err instanceof Error ? err.message : String(err),
      }))
      await keepLostGiveBack(payload, row.payload)
      await wishRefusedAtDispatch(payload, row.payload, { amazon: result.error }, `Amazon says ${result.error ?? 'no'}`)
    }
    if (permanent || ends) await takeBackEnded(queueId, ends ? 'Amazon did not answer, or was too busy' : `Amazon says ${result.error ?? 'no'}`)
    /**
     * BID.S9 — a write that terminally failed must not wait to be discovered on page-load: the
     * 2026-07 phantom cuts sat undetected for 32 days because nothing said "Amazon refused this".
     * `warn`, so the 6h body-keyed dedupe applies — the body carries entityType+field+error but
     * NOT the entity id, so a routing bug rejecting 200 writes with one error is one notice, while
     * distinct errors still notify separately. Best-effort, never fails the settle.
     */
    const fields = [...new Set((payload.fieldChanges ?? []).map((c) => c.field))].join(', ') || 'unknown field'
    void import('../services/advertising/ads-automation-notify.service.js')
      .then(({ notifyAutomation }) => notifyAutomation({
        type: 'ads_write_failed',
        severity: 'warn',
        title: 'An Amazon write failed — the change did not land',
        body: `${payload.entityType} · ${fields} · ${(result.error ?? 'no error text').slice(0, 140)}`,
        href: FAILED_WRITES_HREF,
        meta: { queueId, entityType: payload.entityType, entityId: payload.entityId },
      }))
      .catch(() => { /* a notification failure never breaks settlement */ })
  }
  // A stop's bid that is still being asked says so once, when an ordinary write would have given up.
  if (!terminal && lowBid && nextRetry === row.maxRetries) {
    void import('../services/advertising/ads-automation-notify.service.js')
      .then(({ notifyAutomation }) => notifyAutomation({
        type: 'ads_low_bids_waiting',
        severity: 'warn',
        title: lowBid === 'stop' ? 'Amazon is busy: low bids are not in force yet' : 'Amazon is busy: bids have not come back yet',
        body: `Nexus asks again every ${LOW_BID_RETRY_MAX_MINUTES} minutes until Amazon takes them · ${(result.error ?? 'no error text').slice(0, 140)}`,
        href: '/marketing/ads/changelog',
        meta: { queueId, entityType: payload.entityType, entityId: payload.entityId },
      }))
      .catch(() => { /* a notification failure never breaks settlement */ })
  }
  return { status: 'FAILED', queueId }
}

/** The longest wait between two tries of one write: 2, 4, 8 and then every 15 minutes (only a stop's bids go past the third). */
const LOW_BID_RETRY_MAX_MINUTES = 15

/** How long a deferred row waits before the drain retries it. Short: the
 *  blocking write is a single Amazon call, normally done in seconds. */
/** What a waiting act waits for is not there yet (a person's change still on its way): looked at again after this. */
const ACT_WAITS_MS = 60_000
const SERIALISE_DEFER_MS = Number(process.env.NEXUS_ADS_SERIALISE_DEFER_MS ?? 20_000)

let worker: Worker | null = null

export function initializeAdsSyncWorker(): Worker {
  if (worker) {
    logger.warn('[ads-sync.worker] already initialized')
    return worker
  }
  logger.info('[ads-sync.worker] initializing')
  worker = new Worker('ads-sync', processAdsSyncJob, {
    connection: redis.connection,
    // Lower than outbound-sync's 5 — Amazon Ads API has stricter
    // per-account rate limits than SP-API.
    concurrency: 2,
  })
  worker.on('failed', (job, err) => {
    logger.warn('[ads-sync.worker] job failed', {
      jobId: job?.id,
      queueId: job?.data?.queueId,
      error: err.message,
    })
  })
  worker.on('error', (err) => {
    logger.error('[ads-sync.worker] worker error', {
      error: err instanceof Error ? err.message : String(err),
    })
  })
  return worker
}

export function stopAdsSyncWorker(): void {
  if (worker) {
    void worker.close()
    worker = null
  }
}

// Exposed for tests + the manual /api/advertising/cron/drain-ads-sync
// endpoint (mounts under cron triggers).
// AX-IE.2 — every ads row type dispatches on these rails: Redis is down on prod, so the drain IS the dispatch path.
// 1a (CM-4) — the shared list (ad-mutation-state.ts); this copy lacked rename and portfolio moves, so those were
// never sent, retried after a failure, picked up after a defer or reclaimed after a crash.
const AD_SYNC_TYPE_LIST: string[] = [...AD_SYNC_TYPES]

/**
 * AX-ZD.1 — reclaim ad writes orphaned by a crashed dispatch.
 *
 * The OutboundSyncQueue janitor sweeps exactly this class of row but skips
 * AD_* types, on the stated grounds that ads rows are "owned by the dedicated
 * ads-sync drain and have their own lifecycle". They were not: this drain only
 * ever selected `syncStatus: 'PENDING'`, so an ad row that died in IN_PROGRESS
 * had no owner at all. Measured on prod 2026-07-28: two stuck rows, the oldest
 * IN_PROGRESS for 26 days with no error and no retry — an operator's bid change
 * that silently never landed and surfaced nowhere, because isDead=false keeps it
 * out of the Dead Letters tab too. This makes the janitor's assumption true.
 *
 * A stale intent is DEAD-LETTERED, not retried. That is the deliberate
 * difference from the janitor's generic reclaim: re-dispatching a 26-day-old bid
 * would push a number the operator chose last month onto a live campaign
 * spending money today. The janitor applies the same reasoning to stale PENDING
 * rows ("intent has long been superseded"), and it matters more here, not less.
 * Dead-lettering makes it visible instead of silently applying or silently
 * dropping it.
 */
export async function reclaimCrashedAdWrites(
  now: Date = new Date(),
): Promise<{ reclaimed: number; deadLettered: number }> {
  // RECLAIM window is shared with the janitor — "has this dispatch crashed" is
  // the same question everywhere. STALENESS is not: see ADS_STALE_INTENT_MS.
  const { RECLAIM_IN_PROGRESS_AFTER_MS } = await import('../jobs/outbound-queue-janitor.job.js')

  // The stuck set is inherently tiny, so classify per row rather than encoding
  // the decision in query filters where it cannot be tested.
  const stuck = await prisma.outboundSyncQueue.findMany({
    where: { syncType: { in: AD_SYNC_TYPE_LIST }, syncStatus: 'IN_PROGRESS' },
    select: { id: true, createdAt: true, updatedAt: true, syncType: true, payload: true },
    take: 500,
  })
  const thresholds = {
    reclaimAfterMs: RECLAIM_IN_PROGRESS_AFTER_MS,
    staleAfterMs: ADS_STALE_INTENT_MS,
  }
  // The yes that makes something new: nobody knows how far it came, and a second run could make it twice. Never sent again by
  // itself (waiting-acts.ts lookWhatWasMade).
  const yeses = stuck.filter((r) => r.syncType === 'AD_SUGGESTION_APPLY' && classifyCrashedWrite(r, thresholds, now) != null && classifyCrashedWrite(r, thresholds, now) !== 'LEAVE')
  for (const r of yeses) {
    const taken = await prisma.outboundSyncQueue.updateMany({ where: { id: r.id, syncStatus: 'IN_PROGRESS' }, data: { syncStatus: 'FAILED', isDead: true, diedAt: now, errorCode: 'ADS_ACT_CRASHED', errorMessage: 'the worker ended in the middle of this yes: never run a second time by itself' } })
    if (!taken.count) continue
    const { lookWhatWasMade } = await import('../services/advertising/waiting-acts.js')
    const words = await lookWhatWasMade(r, 'the worker ended')
    await settleAdMutations(r.id, 'FAILED', { isDead: true, error: words })
  }
  const stale = stuck.filter((r) => r.syncType !== 'AD_SUGGESTION_APPLY' && classifyCrashedWrite(r, thresholds, now) === 'DEAD_LETTER')
  const fresh = stuck.filter((r) => r.syncType !== 'AD_SUGGESTION_APPLY' && classifyCrashedWrite(r, thresholds, now) === 'RECLAIM')

  if (stale.length) {
    const reason = 'ads-drain: crashed mid-dispatch and the intent is now stale — not re-applied'
    await prisma.outboundSyncQueue.updateMany({
      where: { id: { in: stale.map((r) => r.id) } },
      data: {
        syncStatus: 'FAILED', isDead: true, diedAt: now,
        errorCode: 'ADS_STALE_IN_PROGRESS', errorMessage: reason,
      },
    })
    for (const r of stale) await settleAdMutations(r.id, 'FAILED', { isDead: true, error: reason })
    await putBackUnsentBids(stale.map((r) => r.id), 'it broke off on its way, and Nexus does not know if Amazon got it')
    logger.warn('[ads-sync.worker] dead-lettered stale IN_PROGRESS ad writes', { count: stale.length })
    // BID.S9 — one summarised notice per sweep, not one per row: the count is the story here.
    void import('../services/advertising/ads-automation-notify.service.js')
      .then(({ notifyAutomation }) => notifyAutomation({
        type: 'ads_write_failed',
        severity: 'warn',
        title: 'Staged ad writes expired unsent',
        body: `${stale.length} write${stale.length === 1 ? '' : 's'} crashed mid-dispatch and went stale — dead-lettered, not re-applied.`,
        href: FAILED_WRITES_HREF,
        meta: { count: stale.length },
      }))
      .catch(() => { /* best-effort */ })
  }

  if (fresh.length) {
    await prisma.outboundSyncQueue.updateMany({
      where: { id: { in: fresh.map((r) => r.id) } },
      data: {
        syncStatus: 'PENDING',
        errorCode: 'ADS_RECLAIMED',
        errorMessage: 'ads-drain: reclaimed stale IN_PROGRESS (dispatch crashed or timed out)',
      },
    })
    // Back to PENDING means back in flight, so the typed rows must follow or
    // the drift check would treat a live write as finished.
    for (const r of fresh) await settleAdMutations(r.id, 'PENDING')
    logger.info('[ads-sync.worker] reclaimed crashed ad writes', { count: fresh.length })
  }
  return { reclaimed: fresh.length, deadLettered: stale.length }
}

/**
 * Writes that expired unsent: a bid a stop's memory stands behind (its low bid or its give-back, one of an older release
 * too) goes back to the bid it was to replace, so Nexus does not read as given back while Amazon holds 2¢, and the next
 * give-back asks again. A way back that never left ends: Nexus has the newer value again, as Amazon. Every other field keeps its value, as before.
 */
async function putBackUnsentBids(queueIds: readonly string[], brokeOff?: string): Promise<void> {
  for (const queueId of queueIds) {
    const back = await isWayBack(queueId)
    if (back) await takeBackEnded(queueId, brokeOff ?? 'it waited more than a day and was never sent')
    try {
      const payload = await dispatchPayloadFromMutations(queueId)
      if (!payload) continue
      if (back && !brokeOff) { await putBackRefusedWrite(payload, { queueId }); continue }
      const stored = (await prisma.outboundSyncQueue.findUnique({ where: { id: queueId }, select: { payload: true } }))?.payload
      if (await hasBidMemory(payload, lowBidWriteOf(stored))) await putBackRefusedWrite(payload, { queueId })
      else if (isLoneGiveBack(payload, stored)) { await putBackRefusedWrite(payload, { queueId }); await keepLostGiveBack(payload, stored) }
    } catch (err) {
      logger.warn('[ads-sync.worker] could not put back an expired bid write', { queueId, error: err instanceof Error ? err.message : String(err) })
    }
  }
}

/**
 * 1a (CM-4) — a PENDING ad write older than ADS_STALE_INTENT_MS is dead-lettered, never sent.
 *
 * The rule reclaimCrashedAdWrites applies to a crashed write, for the same reason: a write pushes the value decided
 * when it was queued, and a day later that is not a decision anybody is making. A healthy write is sent within
 * minutes (5-minute grace, retries after 2 and 4 minutes), so only a stuck row is this old. It matters now because
 * rename and portfolio-move rows join the drain: nothing sent them before, so any still PENDING would otherwise apply
 * an old rename or portfolio move today, over whatever was changed since. Dead-lettered rows stay visible.
 */
export async function expireStalePendingAdWrites(now: Date = new Date()): Promise<number> {
  const stale = await prisma.outboundSyncQueue.findMany({
    where: {
      syncType: { in: AD_SYNC_TYPE_LIST },
      syncStatus: 'PENDING',
      createdAt: { lt: new Date(now.getTime() - ADS_STALE_INTENT_MS) },
    },
    select: { id: true, syncType: true, payload: true },
    take: 500,
  })
  if (!stale.length) return 0
  const ids = stale.map((r) => r.id)
  const reason = 'ads-drain: queued more than a day ago and never sent — the intent is stale, not applied'
  await prisma.outboundSyncQueue.updateMany({
    where: { id: { in: ids }, syncStatus: 'PENDING' },
    data: { syncStatus: 'FAILED', isDead: true, diedAt: now, errorCode: 'ADS_STALE_PENDING', errorMessage: reason },
  })
  for (const id of ids) await settleAdMutations(id, 'FAILED', { isDead: true, error: reason })
  await putBackUnsentBids(ids)
  // A yes that waited as a whole did nothing: its question waits again, it does not read as answered.
  for (const r of stale.filter((x) => WAITING_ACTS.has(x.syncType))) await (await import('../services/advertising/waiting-acts.js')).askAgain(r, 'It was not done within a day, so nothing was changed. Say yes again if it still holds.')
  await prisma.advertisingActionLog
    .updateMany({ where: { outboundQueueId: { in: ids }, amazonResponseStatus: 'PENDING' }, data: { amazonResponseStatus: 'FAILED' } })
    .catch(() => { /* audit-update failure must not stop the drain */ })
  logger.warn('[ads-sync.worker] dead-lettered stale PENDING ad writes', { count: ids.length })
  void import('../services/advertising/ads-automation-notify.service.js')
    .then(({ notifyAutomation }) => notifyAutomation({
      type: 'ads_write_failed',
      severity: 'warn',
      title: 'Queued ad writes expired unsent',
      body: `${ids.length} write${ids.length === 1 ? '' : 's'} waited more than a day without being sent — dead-lettered, not applied.`,
      href: FAILED_WRITES_HREF,
      meta: { count: ids.length },
    }))
    .catch(() => { /* best-effort */ })
  return ids.length
}

export async function drainAdsSyncOnce(limit = 50): Promise<{
  processed: number
  reclaimed: number
  deadLettered: number
  results: Array<{ status: string; queueId: string }>
}> {
  const swept = await reclaimCrashedAdWrites().catch((err) => {
    // Reclaim is maintenance; a failure here must not stop the drain from
    // dispatching the writes that are ready.
    logger.warn('[ads-sync.worker] reclaim failed; draining anyway', {
      error: err instanceof Error ? err.message : String(err),
    })
    return { reclaimed: 0, deadLettered: 0 }
  })
  const expired = await expireStalePendingAdWrites().catch((err) => {
    logger.warn('[ads-sync.worker] stale-pending sweep failed; draining anyway', {
      error: err instanceof Error ? err.message : String(err),
    })
    return 0
  })
  // Before anything is sent: a press whose process ended is not sent half (pressNeverClosed holds its lines when this fails).
  await stopLeftPresses().catch((err) => logger.warn('[ads-sync.worker] presses that were left open could not be stopped; the next minute looks again', { error: err instanceof Error ? err.message : String(err) }))
  // A question a yes had taken when its process ended waits again (yes-taken.ts). After the presses: a stop of one asks its questions again itself.
  await settleLeftCards().catch((err) => logger.warn('[ads-sync.worker] questions a yes left behind could not be settled; the next minute looks again', { error: err instanceof Error ? err.message : String(err) }))
  const now = new Date()
  const candidates = await prisma.outboundSyncQueue.findMany({
    where: {
      syncType: { in: AD_SYNC_TYPE_LIST },
      syncStatus: 'PENDING',
      AND: [
        { OR: [{ holdUntil: null }, { holdUntil: { lte: now } }] },
        // 1a (CM-5) — a write that failed with a retryable error waits for its backoff (2^n minutes). The drain read
        // only holdUntil, so it was resent the next minute, and could land after a newer write to the same field.
        { OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }] },
      ],
    },
    take: limit,
    orderBy: { createdAt: 'asc' },
    select: { id: true, syncType: true },
  })
  const results: Array<{ status: string; queueId: string }> = []
  for (const c of candidates) {
    const fakeJob = { id: `manual-${c.id}`, data: { queueId: c.id, syncType: c.syncType } } as unknown as Job<AdsJobData>
    results.push(await processAdsSyncJob(fakeJob))
  }
  return { processed: results.length, reclaimed: swept.reclaimed, deadLettered: swept.deadLettered + expired, results }
}
