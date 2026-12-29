import { workspaceKey } from '@nexus/database/workspace-context'
import { ebayLimitStoppedWords, ebayMarketStoppedWords, ebayStoppedWords } from '@nexus/shared/ads-ebay-stop'
import { heldByLimit } from './ebay-month-limit.js'
/**
 * E4 (eBay Ads) — THE audited write layer. Every mutation flows through
 * executeOp(): validate → guardrails → gate (checkMarketingWriteGate) →
 * live eBay call OR sandbox → local mirror → CampaignAction audit.
 *
 * Gate semantics (P9/marketing-write-gate): with NEXUS_MARKETING_WRITES_EBAY
 * unset, mode='sandbox' — the DB mirror + audit happen, NO external call
 * fires. Flip the env after E4 acceptance and the same code drives eBay.
 * Sandbox-created campaigns get externalCampaignId 'sandbox-…' and are
 * SKIPPED by the entity sync (they don't exist on eBay); sandbox-created
 * ads carry status 'SANDBOX' and are exempt from the stale pass.
 *
 * Margin guardrail (§4.2): a rate above the listing's break-even is BLOCKED
 * unless the operator passes an explicit named override (audited). Listings
 * with no economics (MISSING_COGS) are allowed for MANUAL ops with a warning
 * — the manual-only restriction binds automations (E5), not operators.
 *
 * Deviation from the Amazon queue+grace pattern, on purpose: volumes here
 * are tiny (11 campaigns) and the console wants immediate per-item results,
 * so writes are synchronous. E5 automation applies through this same
 * service; queueing can layer later without changing callers.
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { checkMarketingWriteGate } from './marketing-write-gate.js'
import { marketCurrency } from '../pim/market-currency.js'
import { normalizeCampaignStatus, canTransitionCampaignStatus, EBAY_CAMPAIGN_STATUS_MAP, type NormalizedCampaignStatus } from '../ads-core/campaign-status.js'
import { EBAY_MARKETPLACE_SHORT } from '../ads-core/ebay-marketplace.js'
import { resolveConnection, tryResolveConnection } from '../connection-resolver.service.js'
import {
  getEbayAdsAuthFor, type EbayAdsAuth, EbayAdsQuotaError, EbayApiError, fetchAllAds, fetchCampaigns, type EbayCampaignDTO,
  createCampaignApi, campaignLifecycleApi, cloneCampaignApi,
  updateAdRateStrategyApi, updateCampaignBudgetApi, updateCampaignIdentificationApi,
  bulkCreateAdsByListingIdApi, bulkUpdateAdsBidApi, bulkDeleteAdsApi,
  createAdGroupApi, bulkCreateKeywordApi, bulkUpdateKeywordApi, bulkCreateNegativeKeywordApi,
  type BulkItemResult, type CreateCampaignPayload,
} from './ebay-ads-api.service.js'

export type WriteMode = 'sandbox' | 'live'
export interface OpContext {
  actorUserId: string | null
  /**
   * MCP full control A14 — an approved request's id: every CampaignAction the op writes carries it as `executionId`,
   * so approval-status finds exactly its writes. Absent for the console's own writes (unchanged).
   */
  changeSetId?: string | null
  /** A14 — why, as the audit keeps it (`_reason` in the payload, beside `_mode`). Absent: no reason recorded. */
  reason?: string | null
}
export interface ItemOutcome { key: string; ok: boolean; mode: WriteMode; id?: string | null; error?: string | null; warning?: string | null; blocked?: string | null }

const CHUNK = 500 // verified bulk cap

export class GuardrailBlockedError extends Error {
  constructor(msg: string, public readonly items: ItemOutcome[] = []) { super(msg) }
}

// ── shared helpers ───────────────────────────────────────────────────────────
function chunk<T>(arr: T[], n = CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

/** EV3 — scheduled start: YYYY-MM-DD ≥ today (UTC midnight), floored to
 *  "not earlier than the call" (eBay rejects a startDate in the past —
 *  picking today clamps to now). Blank/undefined ⇒ launch now. */
export function resolveStartDate(startDate?: string, now = new Date()): { start: Date; scheduled: boolean } {
  let start = now
  if (startDate != null && startDate !== '') {
    const d = new Date(`${startDate}T00:00:00Z`)
    if (Number.isNaN(d.getTime())) throw new Error('startDate must be an ISO date (YYYY-MM-DD)')
    const todayUtc = new Date(now); todayUtc.setUTCHours(0, 0, 0, 0)
    if (d.getTime() < todayUtc.getTime()) throw new Error('startDate cannot be in the past')
    start = new Date(Math.max(d.getTime(), now.getTime()))
  }
  return { start, scheduled: start.getTime() > now.getTime() + 60_000 }
}

export function validateRatePct(rate: number): string | null {
  if (!Number.isFinite(rate)) return 'rate is not a number'
  if (rate < 2 || rate > 100) return 'ad rate must be between 2% and 100% (eBay bounds)'
  return null
}

/** Margin guardrail decision for one listing (pure; unit-tested). */
export function rateGuardrail(
  ratePct: number,
  breakEvenPct: number | null,
  economicsStatus: string | null,
  override?: { reason: string },
  /** The rate the ad has now, when a rate that stands is changed. */
  nowPct?: number | null,
): { blocked: string | null; warning: string | null } {
  if (breakEvenPct != null && ratePct > breakEvenPct) {
    if (override?.reason?.trim()) {
      return { blocked: null, warning: `rate ${ratePct}% exceeds break-even ${breakEvenPct}% — override: ${override.reason.trim()}` }
    }
    // On its way down, not there yet: refusing it would keep the dearer rate that stands.
    if (nowPct != null && ratePct < nowPct) {
      return { blocked: null, warning: `rate ${ratePct}% is still over break-even ${breakEvenPct}%, but lower than the ${nowPct}% it has now` }
    }
    return { blocked: `rate ${ratePct}% exceeds break-even ${breakEvenPct}% (pass an explicit override with a reason to force)`, warning: null }
  }
  if (breakEvenPct == null) {
    const why = economicsStatus === 'MISSING_COGS' ? 'no product cost on file' : economicsStatus === 'MISSING_PRICE' ? 'no price on file' : 'no economics'
    return { blocked: null, warning: `break-even unknown (${why}) — margin not verified` }
  }
  if (economicsStatus === 'MISSING_RATE') return { blocked: null, warning: 'break-even not sure (no exchange rate for the money of this listing) — margin not verified' }
  return { blocked: null, warning: null }
}

/** One listing on its way into a General campaign: its rate, and why it may not go in. */
export interface Judged { ratePct: number | null; /** Nexus holds it back: over what a sale earns. */ blocked: string | null; /** eBay would refuse the number. */ error: string | null; warning: string | null }
/** Judged before anything is sent, and by the same rule when it is sent. `dynamicCapPct`: eBay moves the rate every day, up to this (null: no cap is known). Pure. */
export function judgeListing(item: { ratePct?: number }, by: { dynamic: boolean; dynamicCapPct: number | null; defaultRatePct: number; eco: { be: number | null; status: string | null } | undefined; override?: { reason: string } }): Judged {
  const guard = (rate: number) => rateGuardrail(rate, by.eco?.be ?? null, by.eco?.status ?? null, by.override)
  if (by.dynamic) {
    const g = guard(by.dynamicCapPct ?? 0), say = (s: string | null) => (s && by.dynamicCapPct != null ? `dynamic cap: ${s}` : s)
    return { ratePct: null, blocked: by.dynamicCapPct != null ? say(g.blocked) : null, error: null, warning: say(g.warning) }
  }
  const ratePct = item.ratePct ?? by.defaultRatePct, error = validateRatePct(ratePct)
  if (error) return { ratePct, blocked: null, error, warning: null }
  const g = guard(ratePct)
  return { ratePct, blocked: g.blocked, error: null, warning: g.warning }
}

export async function loadBreakEvens(marketplaceShort: string, listingIds: string[]): Promise<Map<string, { be: number | null; status: string | null }>> {
  if (!listingIds.length) return new Map()
  const rows = await prisma.ebayListingEconomics.findMany({
    where: { marketplace: marketplaceShort, itemId: { in: listingIds } },
    select: { itemId: true, breakEvenAdRatePct: true, dataStatus: true },
  })
  return new Map(rows.map((r) => [r.itemId, { be: r.breakEvenAdRatePct != null ? Number(r.breakEvenAdRatePct.toString()) : null, status: r.dataStatus }]))
}

/** eBay ads are stopped: no fault of Nexus. The route answers 409 with `says`; the message stays the one of the log and of Claude's tools. */
export class EbayAdsStoppedError extends Error {
  constructor(message: string, readonly says: string) { super(message); this.name = 'EbayAdsStoppedError' }
}
/** Why every eBay ad write in this market is halted right now (its own switch, the stop of all eBay, or its month limit); null when not. */
export const ebayWritesHalted = async (marketplace: string): Promise<string | null> => (await haltOf(marketplace))?.message ?? null
async function haltOf(marketplace: string): Promise<{ message: string; says: string } | null> {
  const ceiling = await prisma.marketingSpendCeiling.findFirst({ where: { channel: 'EBAY', marketplace, killSwitch: true } })
  if (ceiling) return { message: `kill switch is ON for EBAY/${marketplace} — all ad writes are halted`, says: ebayMarketStoppedWords(marketplace) }
  const state = await prisma.marketingAutomationState.findUnique({ where: { workspace_channel: workspaceKey({ channel: 'EBAY' }) } })
  if (state?.halted) return { message: `eBay ads automation state is HALTED (${state.haltReason ?? 'no reason recorded'}) — writes blocked`, says: ebayStoppedWords(state.haltReason) }
  const limit = await heldByLimit(marketplace)
  if (limit) return { message: `month limit is used up for EBAY/${marketplace} — ad writes in this market are halted until the 1st or a higher limit`, says: ebayLimitStoppedWords(marketplace, limit.rose) }
  return null
}

async function killSwitchCheck(marketplace: string): Promise<void> {
  const halted = await haltOf(marketplace)
  if (halted) throw new EbayAdsStoppedError(halted.message, halted.says)
}

async function audit(params: {
  ctx: OpContext; actionType: string; entityType: string; entityId: string
  before: unknown; after: unknown; mode: WriteMode; status: 'SUCCESS' | 'FAILED' | 'PARTIAL'
  responseId?: string | null
}): Promise<void> {
  await prisma.campaignAction.create({
    data: {
      userId: params.ctx.actorUserId,
      channel: 'EBAY',
      actionType: params.actionType,
      entityType: params.entityType,
      entityId: params.entityId,
      payloadBefore: (params.before ?? {}) as object,
      payloadAfter: ({ ...(params.after as object ?? {}), _mode: params.mode, ...(params.ctx.reason ? { _reason: params.ctx.reason } : {}) }) as object,
      channelResponseId: params.responseId ?? null,
      channelResponseStatus: params.status,
      ...(params.ctx.changeSetId ? { executionId: params.ctx.changeSetId } : {}),
    },
  }).catch((e) => logger.error(`[E4][ebay-ads] audit write failed: ${(e as Error).message}`))
}

/**
 * P4.5a — the eBay account a campaign's writes go to: its OWN, never "the primary".
 *
 * `EbayCampaign.channelConnectionId` is required and related, so the answer is on the
 * row every one of these functions already loaded. The old code asked for the primary
 * account's token instead, which is right only while every campaign happens to belong
 * to the primary — the exact shape P0.7 refused for listing writes and deferred to
 * P4.5 by name. Naming the account also refuses a campaign whose account has since
 * been disconnected, instead of quietly sending its change to a live one.
 */
async function authForCampaign(c: { id: string; channelConnectionId: string }): Promise<EbayAdsAuth> {
  return getEbayAdsAuthFor(c.channelConnectionId)
}

const SHORT = EBAY_MARKETPLACE_SHORT // D3 — one shared map
/** The market of a campaign as the limits of its listings are stored: the one that `setAdRates` checks a rate against. */
export const shortMarket = (marketplace: string): string => SHORT[marketplace] ?? 'IT'

/**
 * The currency a campaign's money (its daily budget, its bids) is sent to eBay in: its marketplace's own
 * (`Marketplace.currency` — a British campaign's money is pounds). Bids, ad group defaults and Priority budgets used to be
 * sent as euros on every market. A market with no currency configured falls back to the campaign's stored currency;
 * with neither known it refuses, rather than guess a currency eBay would charge in.
 */
export async function ebayMoneyCurrency(marketplace: string, stored?: string | null): Promise<string> {
  try {
    return await marketCurrency('EBAY', marketplace)
  } catch (e) {
    const known = stored?.trim().toUpperCase()
    if (known && /^[A-Z]{3}$/.test(known)) return known
    throw e
  }
}
const money = (currency: string, cents: number) => ({ currency, value: (cents / 100).toFixed(2) })
/**
 * The write gate, for a write worth `valueCents` (a budget, or the highest bid it sets): the mode it runs in — or, when
 * the gate refuses it (its value cap), a throw before anything is written, in EVERY mode. The layer used to read only
 * the mode, so a refused write still ran its sandbox branch (Nexus rows and audit, as if allowed); and a bid was handed
 * over as worth nothing, so the cap never bound a bid.
 */
function gate(marketplace: string, valueCents = 0): { mode: WriteMode } {
  const decision = checkMarketingWriteGate({ channel: 'EBAY', marketplace, payloadValueCents: valueCents })
  if (decision.allowed === false) throw new Error(`write gate blocked: ${decision.reason}`)
  return { mode: decision.mode }
}
/** The highest of these bids, in cents (0 when none sets a bid): what the gate's value cap judges. */
const highestBid = (items: Array<{ bidCents?: number | null }>) => Math.max(0, ...items.map((i) => i.bidCents ?? 0))

// ═════════════════════════════════════════════════════════════════════════════
// Campaign lifecycle
// ═════════════════════════════════════════════════════════════════════════════
export async function campaignLifecycle(ctx: OpContext, campaignId: string, action: 'pause' | 'resume' | 'end') {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  const from = normalizeCampaignStatus(EBAY_CAMPAIGN_STATUS_MAP, c.status) as NormalizedCampaignStatus
  const to: NormalizedCampaignStatus = action === 'pause' ? 'PAUSED' : action === 'resume' ? 'ACTIVE' : 'ENDED'
  if (!canTransitionCampaignStatus(from, to)) {
    throw new Error(`cannot ${action} a ${c.status} campaign (${from} → ${to} is not a legal transition)`)
  }
  const decision = gate(c.marketplace)
  const isSandboxCampaign = c.externalCampaignId.startsWith('sandbox-')
  if (decision.mode === 'live' && !isSandboxCampaign) {
    const auth = await authForCampaign(c)
    await campaignLifecycleApi(auth.token, c.externalCampaignId, action)
  }
  const newStatus = action === 'pause' ? 'PAUSED' : action === 'resume' ? 'RUNNING' : 'ENDED'
  await prisma.ebayCampaign.update({ where: { id: c.id }, data: { status: newStatus, ...(action === 'end' ? { endDate: new Date() } : {}) } })
  await audit({ ctx, actionType: `${action}_campaign`, entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: { status: c.status }, after: { status: newStatus }, mode: decision.mode, status: 'SUCCESS' })
  return { ok: true, mode: decision.mode, status: newStatus }
}

export async function cloneCampaign(ctx: OpContext, campaignId: string, name: string) {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  const decision = gate(c.marketplace)
  let newExternalId = `sandbox-clone-${Date.now()}`
  if (decision.mode === 'live' && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    newExternalId = await cloneCampaignApi(auth.token, c.externalCampaignId, { campaignName: name, startDate: new Date().toISOString() })
  }
  const row = await prisma.ebayCampaign.create({
    data: {
      channelConnectionId: c.channelConnectionId,
      externalCampaignId: newExternalId,
      marketplace: c.marketplace,
      name,
      fundingStrategy: c.fundingStrategy,
      fundingModel: c.fundingModel,
      campaignTargetingType: c.campaignTargetingType,
      channels: c.channels,
      adRateStrategy: c.adRateStrategy,
      dynamicAdRatePrefs: c.dynamicAdRatePrefs ?? undefined,
      campaignCriterion: c.campaignCriterion ?? undefined,
      isRulesBased: c.isRulesBased,
      nexusManaged: true,
      bidPercentage: c.bidPercentage,
      dailyBudget: c.dailyBudget,
      budgetCurrency: c.budgetCurrency,
      status: decision.mode === 'live' ? 'RUNNING' : 'DRAFT',
      startDate: new Date(),
    },
  })
  // E7 #16 — clone-by-rematerialization (eBay's cloneCampaign only serves
  // ENDED rules-based CPS). Structure always copies; MEMBERS copy when legal:
  // CPS ads only if the source is ENDED (a live source still owns its
  // listings — one-listing-one-General); CPC groups/keywords/negatives can
  // always duplicate across campaigns.
  const counts = { ads: 0, adGroups: 0, keywords: 0, negatives: 0, rules: 0, skippedAds: 0 }
  const isCps = (c.fundingModel ?? 'COST_PER_SALE') === 'COST_PER_SALE'
  const sourceEnded = normalizeCampaignStatus(EBAY_CAMPAIGN_STATUS_MAP, c.status) === 'ENDED'
  if (isCps && !c.isRulesBased) {
    const ads = await prisma.ebayAd.findMany({ where: { campaignId: c.id, listingId: { not: null } } })
    if (sourceEnded && ads.length) {
      const r = await promoteListings(ctx, {
        campaignId: row.id,
        items: ads.map((a) => ({ listingId: a.listingId!, ratePct: a.bidPercentage != null ? Number(a.bidPercentage.toString()) : undefined })),
        override: { reason: `clone of ended campaign ${c.externalCampaignId}` },
      })
      counts.ads = r.results.filter((x) => x.ok).length
    } else {
      counts.skippedAds = ads.length // live source keeps its listings; move via the builder
    }
  } else if (!isCps) {
    const groups = await prisma.ebayAdGroup.findMany({ where: { campaignId: c.id }, include: { keywords: true } })
    const negs = await prisma.ebayNegativeKeyword.findMany({ where: { campaignId: c.id } })
    for (const g of groups) {
      const ng = await createAdGroup(ctx, row.id, g.name, g.defaultBidCents ?? undefined)
      counts.adGroups++
      if (g.keywords.length) {
        const kr = await addKeywords(ctx, row.id, ng.adGroupId, g.keywords.map((k) => ({ text: k.text, matchType: k.matchType, bidCents: k.bidCents ?? undefined })))
        counts.keywords += kr.results.filter((x) => x.ok).length
      }
      const groupNegs = negs.filter((n) => n.adGroupId === g.id)
      if (groupNegs.length) {
        const nr = await addNegatives(ctx, row.id, ng.adGroupId, groupNegs.map((n) => ({ text: n.text, matchType: n.matchType as 'EXACT' | 'PHRASE' })))
        counts.negatives += nr.results.filter((x) => x.ok).length
      }
    }
  }
  // scoped rule bindings referencing the source clone over to the new campaign
  const scopedRules = await prisma.ebayAdsRule.findMany({ where: { scope: { path: ['campaignIds'], array_contains: c.id } } }).catch(() => [] as Array<{ name: string; mode: string; marketplace: string | null; trigger: unknown; action: unknown; guardrails: unknown; cooldownHours: number }>)
  for (const sr of scopedRules) {
    await prisma.ebayAdsRule.create({
      data: { name: sr.name.replace(c.name, name), enabled: true, mode: sr.mode, marketplace: sr.marketplace, scope: { campaignIds: [row.id] } as object, trigger: sr.trigger as object, action: sr.action as object, guardrails: (sr.guardrails ?? {}) as object, cooldownHours: sr.cooldownHours },
    })
    counts.rules++
  }

  await audit({ ctx, actionType: 'clone_campaign', entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: { source: c.externalCampaignId }, after: { newExternalId, name, counts }, mode: decision.mode, status: 'SUCCESS', responseId: newExternalId })
  return { ok: true, mode: decision.mode, campaignId: row.id, externalCampaignId: newExternalId, counts }
}

// ═════════════════════════════════════════════════════════════════════════════
// Campaign create (builder) — CPS fixed/dynamic/rules + CPC manual/smart
// ═════════════════════════════════════════════════════════════════════════════
export interface CreateCampaignInput {
  name: string
  marketplace: string
  fundingModel: 'COST_PER_SALE' | 'COST_PER_CLICK'
  targetingType?: 'MANUAL' | 'SMART'
  channels?: string[]
  ratePct?: number
  adRateStrategy?: 'FIXED' | 'DYNAMIC'
  dynamicCapPct?: number
  dynamicAdjustmentPct?: number
  dailyBudgetCents?: number
  maxCpcCents?: number
  selectionRules?: unknown[]
  autoSelectFutureInventory?: boolean
  /** EV3 — scheduled start (YYYY-MM-DD, ≥ today). Omit = launch now.
   *  A future date creates the campaign as SCHEDULED on eBay. */
  startDate?: string
}

/**
 * MCP full control A15 — the eBay account a new campaign is created on: createCampaign's own choice (the primary),
 * for a preview to name before anything is created. Null when no account is the primary.
 */
export async function newCampaignAccount() {
  return tryResolveConnection({ channel: 'EBAY', primary: true })
}

/** eBay gave no answer to a write, or said that it broke: nobody knows whether it was done. Only a look at eBay says it. */
export class EbayNoAnswerError extends Error {
  constructor(what: string, cause: unknown) {
    super(`${what}: eBay gave no answer that says whether it was done (${cause instanceof Error ? cause.message : String(cause)})`)
    this.name = 'EbayNoAnswerError'
  }
}
const nobodyKnows = (e: unknown): boolean => !(e instanceof EbayAdsQuotaError) && !(e instanceof EbayApiError && e.ebayStatus < 500 && e.ebayStatus !== 408)

const nameOf = (s?: string) => (s ?? '').trim().toLowerCase()
/** The campaign of this name, or with this id, as eBay has it now; null: there is none. Throws when eBay cannot be read. In test mode there is nothing to ask. */
export async function campaignNamed(name: string, marketplace: string, externalId?: string): Promise<EbayCampaignDTO | null> {
  if (gate(marketplace).mode !== 'live') return null
  const auth = await getEbayAdsAuthFor((await resolveConnection({ channel: 'EBAY', primary: true })).id)
  return (await fetchCampaigns(auth.token)).find((c) => (externalId ? c.campaignId === externalId : nameOf(c.campaignName) === nameOf(name))) ?? null
}
/** What stands at eBay goes over what was asked for: its state and its money are eBay's. */
const standing = (c: EbayCampaignDTO) => { const m = c.budget?.daily?.amount; return { ...(c.campaignStatus ? { status: c.campaignStatus } : {}), ...(m?.value ? { dailyBudget: m.value, ...(m.currency ? { budgetCurrency: m.currency } : {}) } : {}), ...(c.fundingStrategy?.bidPercentage ? { bidPercentage: c.fundingStrategy.bidPercentage } : {}), ...(c.endDate ? { endDate: new Date(c.endDate) } : {}) } }
/** Its state at eBay is written down, so that no page says that it runs when it does not. */
export async function keepStanding(campaignId: string, c: EbayCampaignDTO): Promise<void> { await prisma.ebayCampaign.update({ where: { id: campaignId }, data: standing(c) }) }

/** `stands`: eBay has it already (its answer was lost): nothing is created there, Nexus only writes down that it is ours, with the money and the state that eBay says. */
export async function createCampaign(ctx: OpContext, input: CreateCampaignInput, stands?: EbayCampaignDTO) {
  await killSwitchCheck(input.marketplace)
  if (input.marketplace === 'EBAY_ES' && input.fundingModel === 'COST_PER_CLICK') {
    throw new Error('Priority campaigns are not available on eBay Spain (verified marketplace limitation)')
  }
  const isCps = input.fundingModel === 'COST_PER_SALE'
  if (isCps && input.adRateStrategy !== 'DYNAMIC') {
    const err = input.ratePct == null ? 'ratePct is required for a fixed-rate General campaign' : validateRatePct(input.ratePct)
    if (err) throw new Error(err)
  }
  if (isCps && input.adRateStrategy === 'DYNAMIC' && (input.dynamicCapPct == null || input.dynamicCapPct < 2)) {
    throw new Error('a dynamic-rate campaign requires a hard cap (adRateCapPercent ≥ 2%) — the margin guardrail depends on it')
  }
  if (!isCps && (input.dailyBudgetCents == null || input.dailyBudgetCents < 100)) {
    throw new Error('a Priority campaign requires a daily budget (≥ €1.00)')
  }
  if (!isCps && input.targetingType === 'SMART' && (input.maxCpcCents == null || input.maxCpcCents < 2)) {
    throw new Error('a Smart Priority campaign requires maxCpc (≥ €0.02)')
  }
  const { start, scheduled } = resolveStartDate(input.startDate)

  const decision = gate(input.marketplace, input.dailyBudgetCents ?? 0)
  // MAP.3 — DECLARED, and it still throws when there is none, as findFirstOrThrow did.
  const conn = await resolveConnection({ channel: 'EBAY', primary: true })

  // A General campaign sends no money: an unknown market currency keeps the old label rather than refusing it.
  const currency = isCps ? await ebayMoneyCurrency(input.marketplace).catch(() => null) : await ebayMoneyCurrency(input.marketplace)

  let externalCampaignId = `sandbox-${Date.now()}`
  if (stands) externalCampaignId = stands.campaignId
  else if (decision.mode === 'live') {
    const auth = await getEbayAdsAuthFor(conn.id)
    const payload: CreateCampaignPayload = {
      campaignName: input.name,
      marketplaceId: input.marketplace,
      startDate: start.toISOString(),
      channels: input.channels?.length ? input.channels : ['ON_SITE'],
      fundingStrategy: isCps
        ? {
            fundingModel: 'COST_PER_SALE',
            adRateStrategy: input.adRateStrategy ?? 'FIXED',
            ...(input.adRateStrategy === 'DYNAMIC'
              ? { dynamicAdRatePreferences: [{ adRateAdjustmentPercent: String(input.dynamicAdjustmentPct ?? 0), adRateCapPercent: String(input.dynamicCapPct) }] }
              : { bidPercentage: String(input.ratePct) }),
          }
        : {
            fundingModel: 'COST_PER_CLICK',
            ...(input.targetingType === 'SMART'
              ? { bidPreferences: [{ maxCpc: { amount: money(currency!, input.maxCpcCents!) } }] }
              : { biddingStrategy: 'FIXED' }),
          },
      ...(isCps ? {} : { campaignTargetingType: input.targetingType ?? 'MANUAL' }),
      ...(!isCps ? { budget: { daily: { amount: money(currency!, input.dailyBudgetCents!) } } } : {}),
      ...(input.selectionRules?.length
        ? { campaignCriterion: { autoSelectFutureInventory: input.autoSelectFutureInventory ?? false, selectionRules: input.selectionRules } }
        : {}),
    }
    try { externalCampaignId = await createCampaignApi(auth.token, payload) } catch (e) { throw nobodyKnows(e) ? new EbayNoAnswerError('createCampaign', e) : e }
  }
  // The hourly read of eBay may have found it before we did.
  const known = stands ? await prisma.ebayCampaign.findFirst({ where: { channelConnectionId: conn.id, externalCampaignId }, select: { id: true } }) : null
  if (known) {
    await prisma.ebayCampaign.update({ where: { id: known.id }, data: { nexusManaged: true, ...standing(stands!) } })
    return { ok: true, mode: decision.mode, campaignId: known.id, externalCampaignId }
  }

  const row = await prisma.ebayCampaign.create({
    data: {
      channelConnectionId: conn.id,
      externalCampaignId,
      marketplace: input.marketplace,
      name: input.name,
      fundingStrategy: isCps ? 'STANDARD' : 'ADVANCED',
      fundingModel: input.fundingModel,
      campaignTargetingType: isCps ? null : input.targetingType ?? 'MANUAL',
      channels: input.channels?.length ? input.channels : ['ON_SITE'],
      adRateStrategy: isCps ? input.adRateStrategy ?? 'FIXED' : null,
      dynamicAdRatePrefs: input.adRateStrategy === 'DYNAMIC' ? [{ adRateAdjustmentPercent: String(input.dynamicAdjustmentPct ?? 0), adRateCapPercent: String(input.dynamicCapPct) }] : undefined,
      campaignCriterion: input.selectionRules?.length ? ({ autoSelectFutureInventory: input.autoSelectFutureInventory ?? false, selectionRules: input.selectionRules } as object) : undefined,
      isRulesBased: !!input.selectionRules?.length,
      nexusManaged: true,
      bidPercentage: isCps && input.adRateStrategy !== 'DYNAMIC' ? String(input.ratePct) : null,
      dailyBudget: !isCps ? (input.dailyBudgetCents! / 100).toFixed(2) : null,
      budgetCurrency: currency ?? 'EUR',
      status: decision.mode === 'live' ? (scheduled ? 'SCHEDULED' : 'RUNNING') : 'DRAFT',
      startDate: start,
      ...(stands ? standing(stands) : {}),
    },
  })
  await audit({ ctx, actionType: 'create_campaign', entityType: 'CAMPAIGN', entityId: externalCampaignId, before: {}, after: input as unknown as object, mode: decision.mode, status: 'SUCCESS', responseId: externalCampaignId })
  return { ok: true, mode: decision.mode, campaignId: row.id, externalCampaignId }
}

// ═════════════════════════════════════════════════════════════════════════════
// Promote (bulk create ads) / set rates / remove ads
// ═════════════════════════════════════════════════════════════════════════════
export interface PromoteInput {
  campaignId: string
  items: Array<{ listingId: string; ratePct?: number }>
  defaultRatePct?: number
  override?: { reason: string }
  /** ER4 E4 — MANUAL Priority (CPC) campaigns attach listings inside an ad
   *  group; pass the INTERNAL EbayAdGroup id. CPS and Smart Priority omit it. */
  adGroupId?: string
}

export async function promoteListings(ctx: OpContext, input: PromoteInput): Promise<{ mode: WriteMode; results: ItemOutcome[] }> {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: input.campaignId } })
  await killSwitchCheck(c.marketplace)
  const isCps = (c.fundingModel ?? 'COST_PER_SALE') === 'COST_PER_SALE'
  if (isCps && c.isRulesBased) throw new Error('this campaign is rules-based — eBay selects its listings automatically (adjust the rules, or use a key-based campaign)')
  if (isCps && input.adGroupId) throw new Error('adGroupId applies to Priority campaigns — CPS ads live at campaign level')
  // ER4 E4 — Priority attach: MANUAL campaigns need the target ad group;
  // Smart Priority has no ad groups (targeting is automated). Rates/BE
  // guardrails are CPS semantics — CPC economics ride keyword bids instead.
  let group: { id: string; externalAdGroupId: string } | null = null
  if (!isCps) {
    const smart = c.campaignTargetingType === 'SMART'
    if (smart && input.adGroupId) throw new Error('Smart Priority campaigns have no ad groups — omit adGroupId')
    if (!smart) {
      if (!input.adGroupId) throw new Error('Manual Priority campaigns attach listings inside an ad group — pass adGroupId')
      const g = await prisma.ebayAdGroup.findUniqueOrThrow({ where: { id: input.adGroupId } })
      if (g.campaignId !== c.id) throw new Error('ad group belongs to a different campaign')
      group = { id: g.id, externalAdGroupId: g.externalAdGroupId }
    }
  }

  const existing = new Set((await prisma.ebayAd.findMany({ where: { campaignId: c.id, listingId: { not: null } }, select: { listingId: true } })).map((a) => a.listingId!))
  const short = SHORT[c.marketplace] ?? 'IT'
  const be = isCps ? await loadBreakEvens(short, input.items.map((i) => i.listingId)) : new Map<string, { be: number | null; status: string | null }>()
  const decision = gate(c.marketplace)
  const results: ItemOutcome[] = []
  const toCreate: Array<{ listingId: string; ratePct?: number }> = []
  const warnings = new Map<string, string>()

  // EV3 — DYNAMIC key-based CPS: eBay manages the rate daily under the
  // campaign cap, so ads attach WITHOUT bidPercentage. The margin guardrail
  // still runs — against the cap (the worst rate eBay may apply).
  const dynamicCps = isCps && c.adRateStrategy === 'DYNAMIC'
  const dynPrefs = c.dynamicAdRatePrefs as Array<{ adRateCapPercent?: string }> | null
  const dynCapPct = dynamicCps && Array.isArray(dynPrefs) && Number.isFinite(Number(dynPrefs[0]?.adRateCapPercent)) ? Number(dynPrefs[0]!.adRateCapPercent) : null

  for (const item of input.items) {
    if (existing.has(item.listingId)) { results.push({ key: item.listingId, ok: true, mode: decision.mode, warning: 'already in this campaign — skipped' }); continue }
    if (!isCps) { toCreate.push({ listingId: item.listingId }); continue }
    const j = judgeListing(item, { dynamic: dynamicCps, dynamicCapPct: dynCapPct, defaultRatePct: input.defaultRatePct ?? (c.bidPercentage != null ? Number(c.bidPercentage.toString()) : NaN), eco: be.get(item.listingId), override: input.override })
    if (j.error) { results.push({ key: item.listingId, ok: false, mode: decision.mode, error: j.error }); continue }
    if (j.blocked) { results.push({ key: item.listingId, ok: false, mode: decision.mode, blocked: j.blocked }); continue }
    toCreate.push({ listingId: item.listingId, ...(j.ratePct != null ? { ratePct: j.ratePct } : {}) })
    if (j.warning) warnings.set(item.listingId, j.warning)
  }

  let live: BulkItemResult[] = []
  if (decision.mode === 'live' && toCreate.length && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    for (const batch of chunk(toCreate)) {
      live.push(...await bulkCreateAdsByListingIdApi(auth.token, c.externalCampaignId, batch.map((b) => (
        isCps
          ? { listingId: b.listingId, ...(b.ratePct != null ? { bidPercentage: b.ratePct.toFixed(1) } : {}) } // EV3 — dynamic ads carry no fixed rate
          : { listingId: b.listingId, ...(group ? { adGroupId: group.externalAdGroupId } : {}) } // ER4 E4
      ))))
    }
  }
  const liveByKey = new Map(live.map((l) => [l.key, l]))

  for (const item of toCreate) {
    const lr = liveByKey.get(item.listingId)
    const ok = decision.mode === 'sandbox' ? true : lr?.ok ?? false
    if (!ok && decision.mode === 'live') {
      logger.warn(`[E4][ebay-ads] bulkCreate item failed listing=${item.listingId}: ${lr?.error ?? 'no per-item response matched'}`)
    }
    if (ok) {
      await prisma.ebayAd.upsert({
        where: { campaignId_listingId: workspaceKey({ campaignId: c.id, listingId: item.listingId }) },
        create: {
          campaignId: c.id, marketplace: c.marketplace, listingId: item.listingId,
          externalAdId: lr?.id ?? null, bidPercentage: isCps && item.ratePct != null ? item.ratePct.toFixed(1) : null,
          adGroupId: group?.id ?? null, // ER4 E4 — MANUAL Priority ads live in their group
          status: decision.mode === 'live' ? 'ACTIVE' : 'SANDBOX', createdVia: 'CONSOLE',
        },
        update: { ...(isCps ? { bidPercentage: item.ratePct != null ? item.ratePct.toFixed(1) : null } : { adGroupId: group?.id ?? null }), externalAdId: lr?.id ?? undefined },
      })
    }
    results.push({ key: item.listingId, ok, mode: decision.mode, id: lr?.id ?? null, error: lr?.error ?? null, warning: warnings.get(item.listingId) ?? null })
  }

  const okCount = results.filter((r) => r.ok).length
  await audit({
    ctx, actionType: 'bulk_create_ads', entityType: 'CAMPAIGN', entityId: c.externalCampaignId,
    before: { existingAds: existing.size },
    // rates map = the reconciliation baseline (E7 #25 drift detection)
    after: { requested: input.items.length, created: toCreate.length, rates: isCps ? Object.fromEntries(toCreate.map((i) => [i.listingId, i.ratePct])) : {}, adGroupId: group?.id ?? null, results: results.slice(0, 100) },
    mode: decision.mode, status: okCount === results.length ? 'SUCCESS' : okCount > 0 ? 'PARTIAL' : 'FAILED',
  })
  return { mode: decision.mode, results }
}

/** What eBay really has in a campaign, for these listings: written down in Nexus, and given back. Null: eBay could not be read. In test mode, what Nexus has. */
export async function adsThere(campaignId: string, listingIds: readonly string[]): Promise<Set<string> | null> {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  if (gate(c.marketplace).mode !== 'live' || c.externalCampaignId.startsWith('sandbox-')) {
    return new Set((await prisma.ebayAd.findMany({ where: { campaignId, listingId: { in: [...listingIds] } }, select: { listingId: true } })).flatMap((a) => a.listingId ?? []))
  }
  try {
    const want = new Set(listingIds), all = await fetchAllAds((await authForCampaign(c)).token, c.externalCampaignId)
    if (!all) throw new Error('eBay did not give the whole list')
    const ads = all.filter((a) => a.listingId && want.has(a.listingId))
    for (const a of ads) {
      await prisma.ebayAd.upsert({
        where: { campaignId_listingId: workspaceKey({ campaignId: c.id, listingId: a.listingId! }) },
        create: { campaignId: c.id, marketplace: c.marketplace, listingId: a.listingId!, externalAdId: a.adId ?? null, bidPercentage: a.bidPercentage ?? null, status: a.adStatus ?? 'ACTIVE', createdVia: 'CONSOLE' },
        update: { externalAdId: a.adId ?? undefined, ...(a.bidPercentage ? { bidPercentage: a.bidPercentage } : {}) },
      })
    }
    // One that eBay does not have there any more: with its old row Nexus would say "it is in already", and never ask eBay to take it back.
    const has = new Set(ads.map((a) => a.listingId!)), gone = [...want].filter((x) => !has.has(x))
    // An ad that does not say its listing can be any of them.
    if (gone.length && all.some((a) => !a.listingId)) throw new Error('eBay has ads there that do not say their listing')
    if (gone.length) await prisma.ebayAd.deleteMany({ where: { campaignId: c.id, listingId: { in: gone } } })
    return has
  } catch (e) {
    logger.warn('[E4][ebay-ads] the ads of a campaign could not be read', { campaign: c.externalCampaignId, error: (e as Error).message })
    return null
  }
}

export async function setAdRates(ctx: OpContext, campaignId: string, items: Array<{ listingId: string; ratePct: number }>, override?: { reason: string }): Promise<{ mode: WriteMode; results: ItemOutcome[] }> {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  const short = SHORT[c.marketplace] ?? 'IT'
  const be = await loadBreakEvens(short, items.map((i) => i.listingId))
  const decision = gate(c.marketplace)
  const ads = await prisma.ebayAd.findMany({ where: { campaignId: c.id, listingId: { in: items.map((i) => i.listingId) } } })
  const adByListing = new Map(ads.map((a) => [a.listingId!, a]))
  const results: ItemOutcome[] = []
  const toPush: Array<{ listingId: string; ratePct: number }> = []

  for (const item of items) {
    const invalid = validateRatePct(item.ratePct)
    if (invalid) { results.push({ key: item.listingId, ok: false, mode: decision.mode, error: invalid }); continue }
    if (!adByListing.has(item.listingId)) { results.push({ key: item.listingId, ok: false, mode: decision.mode, error: 'no ad for this listing in this campaign' }); continue }
    const eco = be.get(item.listingId)
    const now = adByListing.get(item.listingId)!.bidPercentage ?? c.bidPercentage
    const guard = rateGuardrail(item.ratePct, eco?.be ?? null, eco?.status ?? null, override, now == null ? null : Number(now.toString()))
    if (guard.blocked) { results.push({ key: item.listingId, ok: false, mode: decision.mode, blocked: guard.blocked }); continue }
    toPush.push(item)
    results.push({ key: item.listingId, ok: true, mode: decision.mode, warning: guard.warning ?? null })
  }

  let live: BulkItemResult[] = []
  if (decision.mode === 'live' && toPush.length && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    for (const batch of chunk(toPush)) {
      live.push(...await bulkUpdateAdsBidApi(auth.token, c.externalCampaignId, batch.map((b) => ({ listingId: b.listingId, bidPercentage: b.ratePct.toFixed(1) }))))
    }
    for (const l of live.filter((x) => !x.ok)) {
      const r = results.find((x) => x.key === l.key)
      if (r) { r.ok = false; r.error = l.error }
    }
  }
  for (const item of toPush) {
    const r = results.find((x) => x.key === item.listingId)
    if (!r?.ok) continue
    const ad = adByListing.get(item.listingId)!
    await prisma.ebayAd.update({ where: { id: ad.id }, data: { bidPercentage: item.ratePct.toFixed(1) } })
  }

  await audit({
    ctx, actionType: 'bulk_update_ad_rates', entityType: 'CAMPAIGN', entityId: c.externalCampaignId,
    before: { rates: Object.fromEntries(ads.map((a) => [a.listingId, a.bidPercentage?.toString() ?? null])) },
    after: { rates: Object.fromEntries(items.map((i) => [i.listingId, i.ratePct])), results: results.slice(0, 100) },
    mode: decision.mode, status: results.every((r) => r.ok) ? 'SUCCESS' : results.some((r) => r.ok) ? 'PARTIAL' : 'FAILED',
  })
  return { mode: decision.mode, results }
}

export async function removeAds(ctx: OpContext, campaignId: string, listingIds: string[]): Promise<{ mode: WriteMode; results: ItemOutcome[] }> {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  const decision = gate(c.marketplace)
  let live: BulkItemResult[] = []
  if (decision.mode === 'live' && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    for (const batch of chunk(listingIds)) live.push(...await bulkDeleteAdsApi(auth.token, c.externalCampaignId, batch))
  }
  const liveByKey = new Map(live.map((l) => [l.key, l]))
  const results: ItemOutcome[] = []
  for (const listingId of listingIds) {
    const lr = liveByKey.get(listingId)
    const ok = decision.mode === 'sandbox' ? true : lr?.ok ?? false
    if (ok) await prisma.ebayAd.deleteMany({ where: { campaignId: c.id, listingId } })
    results.push({ key: listingId, ok, mode: decision.mode, error: lr?.error ?? null })
  }
  await audit({ ctx, actionType: 'bulk_delete_ads', entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: { listingIds }, after: { results: results.slice(0, 100) }, mode: decision.mode, status: results.every((r) => r.ok) ? 'SUCCESS' : 'PARTIAL' })
  return { mode: decision.mode, results }
}

// ═════════════════════════════════════════════════════════════════════════════
// Rate strategy / budget (quota-guarded)
// ═════════════════════════════════════════════════════════════════════════════
export async function updateRateStrategy(ctx: OpContext, campaignId: string, input: { adRateStrategy: 'FIXED' | 'DYNAMIC'; ratePct?: number; capPct?: number; adjustmentPct?: number }) {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  if ((c.fundingModel ?? 'COST_PER_SALE') !== 'COST_PER_SALE') throw new Error('rate strategy applies to General (CPS) campaigns')
  if (input.adRateStrategy === 'DYNAMIC' && (input.capPct == null || input.capPct < 2)) throw new Error('DYNAMIC requires a hard cap (≥2%) — the margin guardrail depends on it')
  if (input.adRateStrategy === 'FIXED') {
    const err = input.ratePct == null ? 'ratePct required for FIXED' : validateRatePct(input.ratePct)
    if (err) throw new Error(err)
  }
  const decision = gate(c.marketplace)
  const prefs = input.adRateStrategy === 'DYNAMIC' ? [{ adRateAdjustmentPercent: String(input.adjustmentPct ?? 0), adRateCapPercent: String(input.capPct) }] : undefined
  if (decision.mode === 'live' && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    await updateAdRateStrategyApi(auth.token, c.externalCampaignId, {
      adRateStrategy: input.adRateStrategy,
      ...(input.adRateStrategy === 'FIXED' ? { bidPercentage: String(input.ratePct) } : { dynamicAdRatePreferences: prefs }),
    })
  }
  await prisma.ebayCampaign.update({
    where: { id: c.id },
    data: {
      adRateStrategy: input.adRateStrategy,
      bidPercentage: input.adRateStrategy === 'FIXED' ? String(input.ratePct) : null,
      dynamicAdRatePrefs: prefs ?? undefined,
    },
  })
  await audit({ ctx, actionType: 'update_ad_rate_strategy', entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: { adRateStrategy: c.adRateStrategy, bidPercentage: c.bidPercentage?.toString() ?? null, dynamicAdRatePrefs: c.dynamicAdRatePrefs }, after: input as unknown as object, mode: decision.mode, status: 'SUCCESS' })
  return { ok: true, mode: decision.mode }
}

export async function updateBudget(ctx: OpContext, campaignId: string, dailyBudgetCents: number) {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  if ((c.fundingModel ?? '') !== 'COST_PER_CLICK') throw new Error('daily budget applies to Priority/Offsite (CPC) campaigns')
  if (dailyBudgetCents < 100) throw new Error('daily budget must be ≥ €1.00')

  // 15/day/campaign hard quota (verified) — enforced OUR side before eBay's.
  const today = new Date(); today.setUTCHours(0, 0, 0, 0)
  const sameDay = c.budgetUpdatesDay != null && c.budgetUpdatesDay.getTime() === today.getTime()
  const used = sameDay ? c.budgetUpdatesToday : 0
  if (used >= 15) throw new Error(`budget-update quota exhausted for today (15/15 used) — eBay enforces 15 updates per campaign per day`)

  const decision = gate(c.marketplace, dailyBudgetCents)
  if (decision.mode === 'live' && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    await updateCampaignBudgetApi(auth.token, c.externalCampaignId, { budget: { daily: { amount: money(await ebayMoneyCurrency(c.marketplace, c.budgetCurrency), dailyBudgetCents) } } })
  }
  await prisma.ebayCampaign.update({
    where: { id: c.id },
    data: { dailyBudget: (dailyBudgetCents / 100).toFixed(2), budgetUpdatesToday: used + 1, budgetUpdatesDay: today },
  })
  await audit({ ctx, actionType: 'set_campaign_budget', entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: { dailyBudget: c.dailyBudget?.toString() ?? null, budgetUpdatesToday: used }, after: { dailyBudgetCents, budgetUpdatesToday: used + 1 }, mode: decision.mode, status: 'SUCCESS' })
  return { ok: true, mode: decision.mode, budgetUpdatesToday: used + 1 }
}

// ER1 — rename + end-date edits via eBay updateCampaignIdentification
// (Details tab v2). Start date is immutable once a campaign has launched.
export async function updateCampaignIdentification(ctx: OpContext, campaignId: string, input: { name?: string; endDate?: string | null }) {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  const name = input.name?.trim()
  if (name != null && (name.length === 0 || name.length > 80)) throw new Error('campaign name must be 1–80 characters')
  if (name == null && input.endDate === undefined) throw new Error('nothing to update')
  if (input.endDate != null && Number.isNaN(Date.parse(input.endDate))) throw new Error('invalid end date')
  const status = normalizeCampaignStatus(EBAY_CAMPAIGN_STATUS_MAP, c.status)
  if (status === 'ENDED') throw new Error('campaign has ended — clone to relaunch')

  const decision = gate(c.marketplace)
  if (decision.mode === 'live' && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    await updateCampaignIdentificationApi(auth.token, c.externalCampaignId, {
      campaignName: name ?? c.name,
      ...(input.endDate !== undefined ? { endDate: input.endDate === null ? null : new Date(input.endDate).toISOString() } : {}),
    })
  }
  await prisma.ebayCampaign.update({
    where: { id: c.id },
    data: {
      ...(name != null ? { name } : {}),
      ...(input.endDate !== undefined ? { endDate: input.endDate === null ? null : new Date(input.endDate) } : {}),
    },
  })
  await audit({
    ctx, actionType: 'update_campaign_identification', entityType: 'CAMPAIGN', entityId: c.externalCampaignId,
    before: { name: c.name, endDate: c.endDate?.toISOString() ?? null },
    after: { ...(name != null ? { name } : {}), ...(input.endDate !== undefined ? { endDate: input.endDate } : {}) },
    mode: decision.mode, status: 'SUCCESS',
  })
  return { ok: true, mode: decision.mode }
}

// ═════════════════════════════════════════════════════════════════════════════
// CPC structure: ad groups / keywords / negatives
// ═════════════════════════════════════════════════════════════════════════════
export async function createAdGroup(ctx: OpContext, campaignId: string, name: string, defaultBidCents?: number) {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  if ((c.fundingModel ?? '') !== 'COST_PER_CLICK' || c.campaignTargetingType === 'SMART') throw new Error('ad groups exist on MANUAL Priority campaigns only')
  const decision = gate(c.marketplace, defaultBidCents ?? 0)
  let externalAdGroupId = `sandbox-ag-${Date.now()}`
  if (decision.mode === 'live' && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    externalAdGroupId = await createAdGroupApi(auth.token, c.externalCampaignId, { name, ...(defaultBidCents != null ? { defaultBid: money(await ebayMoneyCurrency(c.marketplace, c.budgetCurrency), defaultBidCents) } : {}) })
  }
  const row = await prisma.ebayAdGroup.create({ data: { campaignId: c.id, externalAdGroupId, name, status: 'ACTIVE', defaultBidCents: defaultBidCents ?? null } })
  await audit({ ctx, actionType: 'create_ad_group', entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: {}, after: { name, defaultBidCents }, mode: decision.mode, status: 'SUCCESS', responseId: externalAdGroupId })
  return { ok: true, mode: decision.mode, adGroupId: row.id, externalAdGroupId }
}

export async function addKeywords(ctx: OpContext, campaignId: string, adGroupId: string, keywords: Array<{ text: string; matchType: string; bidCents?: number }>): Promise<{ mode: WriteMode; results: ItemOutcome[] }> {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  const g = await prisma.ebayAdGroup.findUniqueOrThrow({ where: { id: adGroupId } })
  await killSwitchCheck(c.marketplace)
  const dynamicBidding = false // manual campaigns default FIXED; DYNAMIC lock enforced by eBay — surfaced in UI
  const decision = gate(c.marketplace, highestBid(keywords))
  const valid = keywords.filter((k) => k.text.trim().length > 0 && k.text.length <= 100 && k.text.trim().split(/\s+/).length <= 10)
  const invalid = keywords.filter((k) => !valid.includes(k))

  let live: BulkItemResult[] = []
  if (decision.mode === 'live' && valid.length && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    const currency = valid.some((k) => k.bidCents != null) ? await ebayMoneyCurrency(c.marketplace, c.budgetCurrency) : null
    for (const batch of chunk(valid)) {
      live.push(...await bulkCreateKeywordApi(auth.token, c.externalCampaignId, batch.map((k) => ({
        adGroupId: g.externalAdGroupId,
        keywordText: k.text.trim(),
        matchType: k.matchType,
        ...(!dynamicBidding && k.bidCents != null ? { bid: money(currency!, k.bidCents) } : {}),
      }))))
    }
  }
  const liveByKey = new Map(live.map((l) => [l.key, l]))
  const results: ItemOutcome[] = invalid.map((k) => ({ key: k.text, ok: false, mode: decision.mode, error: 'invalid keyword (1–100 chars, ≤10 words)' }))
  for (const k of valid) {
    const lr = liveByKey.get(k.text.trim())
    const ok = decision.mode === 'sandbox' ? true : lr?.ok ?? false
    if (ok) {
      await prisma.ebayKeyword.upsert({
        where: { adGroupId_externalKeywordId: workspaceKey({ adGroupId: g.id, externalKeywordId: lr?.id ?? `sandbox-kw-${k.text.trim().toLowerCase().replace(/\s+/g, '-')}` }) },
        create: { campaignId: c.id, adGroupId: g.id, externalKeywordId: lr?.id ?? `sandbox-kw-${k.text.trim().toLowerCase().replace(/\s+/g, '-')}`, text: k.text.trim(), matchType: k.matchType, bidCents: k.bidCents ?? null, status: decision.mode === 'live' ? 'ACTIVE' : 'SANDBOX' },
        update: { bidCents: k.bidCents ?? null },
      })
    }
    results.push({ key: k.text, ok, mode: decision.mode, id: lr?.id ?? null, error: lr?.error ?? null })
  }
  await audit({ ctx, actionType: 'bulk_create_keywords', entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: { adGroup: g.externalAdGroupId }, after: { keywords: keywords.slice(0, 100), results: results.slice(0, 100) }, mode: decision.mode, status: results.every((r) => r.ok) ? 'SUCCESS' : results.some((r) => r.ok) ? 'PARTIAL' : 'FAILED' })
  return { mode: decision.mode, results }
}

export async function updateKeywords(ctx: OpContext, campaignId: string, updates: Array<{ keywordId: string; bidCents?: number; status?: 'ACTIVE' | 'PAUSED' }>): Promise<{ mode: WriteMode; results: ItemOutcome[] }> {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  await killSwitchCheck(c.marketplace)
  const rows = await prisma.ebayKeyword.findMany({ where: { id: { in: updates.map((u) => u.keywordId) }, campaignId: c.id } })
  const byId = new Map(rows.map((r) => [r.id, r]))
  const decision = gate(c.marketplace, highestBid(updates))
  let live: BulkItemResult[] = []
  const pushable = updates.filter((u) => byId.has(u.keywordId) && !byId.get(u.keywordId)!.externalKeywordId.startsWith('sandbox-'))
  if (decision.mode === 'live' && pushable.length && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    const currency = pushable.some((u) => u.bidCents != null) ? await ebayMoneyCurrency(c.marketplace, c.budgetCurrency) : null
    for (const batch of chunk(pushable)) {
      live.push(...await bulkUpdateKeywordApi(auth.token, c.externalCampaignId, batch.map((u) => ({
        keywordId: byId.get(u.keywordId)!.externalKeywordId,
        ...(u.bidCents != null ? { bid: money(currency!, u.bidCents) } : {}),
        ...(u.status ? { keywordStatus: u.status } : {}),
      }))))
    }
  }
  const liveByExt = new Map(live.map((l) => [l.key, l]))
  const results: ItemOutcome[] = []
  for (const u of updates) {
    const row = byId.get(u.keywordId)
    if (!row) { results.push({ key: u.keywordId, ok: false, mode: decision.mode, error: 'keyword not found in this campaign' }); continue }
    const lr = liveByExt.get(row.externalKeywordId)
    const ok = decision.mode === 'sandbox' ? true : lr?.ok ?? true
    if (ok) await prisma.ebayKeyword.update({ where: { id: row.id }, data: { ...(u.bidCents != null ? { bidCents: u.bidCents } : {}), ...(u.status ? { status: u.status } : {}) } })
    results.push({ key: row.text, ok, mode: decision.mode, error: lr?.error ?? null })
  }
  await audit({ ctx, actionType: 'bulk_update_keywords', entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: { keywords: rows.map((r) => ({ id: r.externalKeywordId, bidCents: r.bidCents, status: r.status })) }, after: { updates, results: results.slice(0, 100) }, mode: decision.mode, status: results.every((r) => r.ok) ? 'SUCCESS' : 'PARTIAL' })
  return { mode: decision.mode, results }
}

export async function addNegatives(ctx: OpContext, campaignId: string, adGroupId: string, negatives: Array<{ text: string; matchType: 'EXACT' | 'PHRASE' }>): Promise<{ mode: WriteMode; results: ItemOutcome[] }> {
  const c = await prisma.ebayCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  const g = await prisma.ebayAdGroup.findUniqueOrThrow({ where: { id: adGroupId } })
  await killSwitchCheck(c.marketplace)
  const decision = gate(c.marketplace)
  let live: BulkItemResult[] = []
  if (decision.mode === 'live' && negatives.length && !c.externalCampaignId.startsWith('sandbox-')) {
    const auth = await authForCampaign(c)
    live = await bulkCreateNegativeKeywordApi(auth.token, negatives.map((n) => ({
      campaignId: c.externalCampaignId, adGroupId: g.externalAdGroupId,
      negativeKeywordText: n.text.trim(), negativeKeywordMatchType: n.matchType,
    })))
  }
  const liveByKey = new Map(live.map((l) => [l.key, l]))
  const results: ItemOutcome[] = []
  for (const n of negatives) {
    const lr = liveByKey.get(n.text.trim())
    const ok = decision.mode === 'sandbox' ? true : lr?.ok ?? false
    if (ok) {
      await prisma.ebayNegativeKeyword.upsert({
        where: { campaignId_externalId: workspaceKey({ campaignId: c.id, externalId: lr?.id ?? `sandbox-neg-${n.text.trim().toLowerCase().replace(/\s+/g, '-')}` }) },
        create: { campaignId: c.id, adGroupId: g.id, externalId: lr?.id ?? `sandbox-neg-${n.text.trim().toLowerCase().replace(/\s+/g, '-')}`, text: n.text.trim(), matchType: n.matchType, status: decision.mode === 'live' ? 'ACTIVE' : 'SANDBOX' },
        update: {},
      })
    }
    results.push({ key: n.text, ok, mode: decision.mode, id: lr?.id ?? null, error: lr?.error ?? null })
  }
  await audit({ ctx, actionType: 'bulk_create_negative_keywords', entityType: 'CAMPAIGN', entityId: c.externalCampaignId, before: { adGroup: g.externalAdGroupId }, after: { negatives, results: results.slice(0, 100) }, mode: decision.mode, status: results.every((r) => r.ok) ? 'SUCCESS' : 'PARTIAL' })
  return { mode: decision.mode, results }
}

/** What mode would a write run in right now? (Powers the UI banner.) */
export function currentWriteMode(marketplace = 'EBAY_IT'): WriteMode {
  return gate(marketplace).mode
}
