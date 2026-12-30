/**
 * ADS AUTONOMY AA-W2-12 (agent-results/5 §3b, §9; Owner 2026-10-06) — a real pause of Amazon Sponsored Products ads, and
 * switching back on what a Claude request paused. The old "never pause an ad" was the Owner's tactic for a TEMPORARY
 * stop, and it stays one: a temporary stop is low bids (suppress-campaign), because an ad serves again about a minute
 * after its bids go back, but only about an hour after a pause is lifted. These tools are for a real pause, where the
 * business allows that kind. Both follow ads-change-kit.ts — previewed first, refused and not queued when Amazon's write
 * gate would refuse it, run only as an approved request (as the approver, changeSetId = the approval), re-checked in
 * `execute` — and both are strategy-bound (ads-autonomy-kit.ts): one may run by the business's rule only inside its own
 * limits and the ads strategy, and by default every request waits for a person (maxItems 0).
 *
 *   pause-ads    campaigns, ad groups, keywords and product targets, product ads: ENABLED → PAUSED. A pause lets go of
 *                spend, so a halt does not hold it (the write carries `letsGo`, ads-mutation.service.ts isLetGoWrite).
 *                Undo: enable-ads.
 *   enable-ads   PAUSED → ENABLED. By default only for an ad whose last status change Nexus recorded is a pause a Claude
 *                request made (pause-ads) and that Amazon has not reported changed since (the SYNC.1 lesson,
 *                ads-mutation.service.ts). W4-2 (Owner 2026-10-07) — asked with `includePeoplesPauses`, also one a person
 *                paused, in Nexus or at Amazon (Seller Central, or before Nexus kept a record), or a writer Nexus did not
 *                record, or a Nexus rule that is off or deleted now (lead decision 2026-10-07): the preview says who paused
 *                it and when, marks it `needsCode` and carries `stepUp` where the code table's line is on (a big door of
 *                the Owner's code rule, ads-code-rule.ts; off since 2026-10-12), so only a person's approval lifts it —
 *                never the business's rule, whatever its level and limits (that holds whatever the code table says). A pause of a rule
 *                still on stays refused (it would pause the ad again): the refusal names the rule to switch off first; an
 *                engine's that is no rule too. undo-ad-change sends such a pause here (ads-change.tools.ts). An archived ad
 *                cannot be enabled (Amazon's rule). Spend resumes, so a halt stops it. Undo: pause-ads.
 *   archive-ads  AA-W2-13 — ENABLED or PAUSED → ARCHIVED, for good: Amazon cannot switch an archived ad on again (its
 *                API calls this delete: ads-api-client.ts SP_V3_ARCHIVE; the write carries `letsGo`, so the worker sends
 *                it as that delete, and a halt does not hold it — it lets go). The one irreversible tool the contract
 *                lets above ask (IRREVERSIBLE_AUTO): by default it runs nothing alone, raising its level and its limits
 *                takes two separate codes (claude-trust.service.ts), and the advice is to keep it at ask. No undo.
 *
 * P2b (2026-10-20) — Sponsored Display at every level: an SD campaign, ad group, target or product ad is paused, switched
 * back on and archived like a Sponsored Products one, through SD's own endpoints (ads-sync.worker.ts sbSdRequestFor:
 * PUT /sd/campaigns, /sd/adGroups, /sd/targets, /sd/productAds with state enabled|paused|archived — Amazon: archived "is
 * permanent and can't be undone"). Sponsored Brands keeps W4-11's campaigns, keywords and targets on and off. An SD
 * negative product target is retired by retire-negatives (its own record and undo), never here.
 *
 * Negative Targeting (2026-10-11, PLAN D2) — "kept paused" (advertising/waste/hold.ts):
 *   pause-ads    keepPaused: true (and keepUntil: a date, or null/absent = always) also KEEPS each keyword and product
 *                target paused: from then on no rule, engine, the ads brain or Claude by rule may switch it back on (the lock
 *                in updateAdTargetWithSync); one already paused gets the hold alone (Nexus only). keepPaused: false on one
 *                that is kept paused ends its hold and leaves it paused — a person's decision, never by rule. Undo: enable-ads
 *                with releaseKeepPaused (what it paused), or the hold ended (what it only kept).
 *   enable-ads   a kept-paused keyword is refused by name unless asked with releaseKeepPaused: true — then the preview
 *                says who keeps it and since when, it lifts the hold and lets it spend again, and only a person approves it
 *                (never by rule). With releaseKeepPaused, one Amazon already serves (switched on outside Nexus) has its hold
 *                ended alone: it runs as it is.
 *
 * One request names at most 100 ads. An ad already where it is asked to go is left as it is (counted); an ad Nexus cannot
 * change (not found, not Sponsored Products, archived, a draft, not at Amazon, gone at Amazon, a negative, or — for an
 * enable — not paused by a Claude request, unless asked with includePeoplesPauses; paused by a rule still on, always)
 * refuses the whole request, naming it.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { orNotSent, updateAdGroupWithSync, updateAdTargetWithSync, updateCampaignWithSync, updateProductAdWithSync, type MutationOutcome } from '../../advertising/ads-mutation.service.js'
import { amountLabel, campaignCurrency, checkLiveReach, type LiveReach } from './ads-tool-guards.js'
import { approvedRun, canonical, notRun, queuedNote, reachNote, reachRefusal, recheck, ruleFactsFor, ruleRefusal, spOnlyRefusal, adWriteRefusalOf, type RuleWrite, type StoredReach } from './ads-change-kit.js'
import type { AdWrite } from '@nexus/shared/ads-ad-product'
import { adKitLimits, limitFactsOf, type KitItem } from './ads-autonomy-kit.js'
import { STEP_UP_NEEDS, stepUpOf } from '../step-up-approval.js'
import { codeGate, needsCode as doorNeedsCode } from './ads-code-rule.js'
import { strategyWords } from '../../advertising/ads-strategy/source-words.js'
import { resolveAutonomy } from '../../advertising/ads-autonomy.js'
import { STATUS_CAMPAIGN_SELECT, adGroupStatuses, adGroupsForStatus, externalStatusChanges, highestServingBids, servingUnder } from '../../advertising/ads-status-lookup.service.js'
import type { AgentTool, ToolChange, ToolContext, ToolResult, ToolUndo } from '../tool-types.js'
import { LIMIT_PAUSE_ACTOR } from '../../advertising/limit-pause.js'
import { BRAIN_STATE_ACTOR } from '../../advertising/ads-write-gate.js'
import { HOLD_SELECT, holdOf, holdWords, keepUntilOf, type HoldColumns, type KeptPaused } from '../../advertising/waste/hold.js'

/** The most ads one request names. */
const MAX_ADS = 100
/** At most this many lines are listed in a preview; the rest are counted. */
const LINES_SHOWN = 20
/** The pause, enable and archive tools, by the kind of change. */
const TOOL = { pause: 'pause-ads', enable: 'enable-ads', archive: 'archive-ads' } as const
type Kind = keyof typeof TOOL
/** The statuses each kind changes from, and the one it writes. */
const MOVE: Record<Kind, { from: readonly string[]; to: 'PAUSED' | 'ENABLED' | 'ARCHIVED' }> = {
  pause: { from: ['ENABLED'], to: 'PAUSED' },
  enable: { from: ['PAUSED'], to: 'ENABLED' },
  archive: { from: ['ENABLED', 'PAUSED'], to: 'ARCHIVED' },
}
/** What every archive preview says: it is for good. */
const PERMANENT = 'PERMANENT: Amazon cannot switch an archived ad on again. Amazon\'s API calls this delete. Its reports keep its history. To advertise it again, a new one is created.'

const LEVELS = ['campaign', 'adGroup', 'target', 'productAd'] as const
type Level = (typeof LEVELS)[number]
const LEVEL_WORDS: Record<Level, [string, string]> = {
  campaign: ['campaign', 'campaigns'],
  adGroup: ['ad group', 'ad groups'],
  target: ['keyword or target', 'keywords and targets'],
  productAd: ['product ad', 'product ads'],
}
/** How Amazon's statuses read on a card. */
const STATUS_WORDS: Record<string, string> = { ENABLED: 'Enabled', PAUSED: 'Paused', ARCHIVED: 'Archived', DRAFT: 'Draft' }
/** The AdvertisingActionLog / AdDrift entity type of each level. */
const ENTITY_TYPE: Record<Level, 'CAMPAIGN' | 'AD_GROUP' | 'AD_TARGET' | 'PRODUCT_AD'> = { campaign: 'CAMPAIGN', adGroup: 'AD_GROUP', target: 'AD_TARGET', productAd: 'PRODUCT_AD' }

const plural = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`
const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`

// ── What a request names ──────────────────────────────────────────────────────────────────────────

interface StatusArgs {
  campaignIds?: string[]
  adGroupIds?: string[]
  targetIds?: string[]
  productAds?: Array<{ adGroupId: string; product: string }>
  /** archive-ads, PB-5a — every campaign a playbook build made (the undo of apply-ads-playbook op build); B-1 — or a Replicate run (the undo of replicate-ad-structure); B-3 — or a one-off SP Super Wizard set (build-sp-wizard-campaigns). */
  buildRunId?: string
  /** enable-ads, W4-2 — also a pause no Claude request made (liftOf): approved only with the approver's code. */
  includePeoplesPauses?: boolean
  /** pause-ads, Negative Targeting — keep each keyword and target paused (true), or end the hold of one kept paused (false). */
  keepPaused?: boolean
  /** pause-ads, Negative Targeting — the hold's end (an ISO date); null or absent: always. */
  keepUntil?: string | null
  /** enable-ads, Negative Targeting — a person's explicit release of a kept-paused keyword (it spends again). */
  releaseKeepPaused?: boolean
}


/** One ad a request names, as Nexus holds it now. */
interface Ad {
  level: Level
  id: string
  label: string
  status: string
  campaign: { id: string; name: string; marketplace: string | null; currency: string; status: string; dailyBudgetCents: number; type: string | null; adProduct: string | null }
  /** A product ad's ad group and the SKU or ASIN it was named by (its undo names it the same way). */
  adGroupId: string | null
  product?: string
  /** Why Nexus cannot change it at all (not by the kind of change), or null. */
  cannot: string | null
  /** W4-11 — the status write as the gate judges it for a Sponsored Brands / Display campaign (P2b: every level). */
  write?: AdWrite | null
  /** Negative Targeting — a keyword's or target's kept-paused hold as it holds now (waste/hold.ts); null: none. */
  hold?: KeptPaused | null
}

/** An ad as a change record stores it: enough to name it again in an undo. */
interface StatusItem {
  level: Level
  id: string
  status: string
  adGroupId?: string
  product?: string
  /** Negative Targeting — this request set the kept-paused hold on it (pause-ads keepPaused). */
  kept?: true
  /** Negative Targeting — only its hold changed (it was paused already, or Amazon serves it already): no status write. */
  holdOnly?: true
  /** Negative Targeting — this request ended its hold (enable-ads releaseKeepPaused, pause-ads keepPaused: false). */
  released?: true
  /** Polish M3 — only the end of a hold that already held changed: the end it had before (ISO; null = Always). */
  endOnly?: true
  keptUntilBefore?: string | null
}

const CAMPAIGN_SELECT = STATUS_CAMPAIGN_SELECT
type CampaignRow = { id: string; name: string; type: unknown; adProduct: string | null; marketplace: string | null; status: unknown; dailyBudget: unknown; dailyBudgetCurrency: string | null }

const campaignOf = (c: CampaignRow): Ad['campaign'] => ({
  id: c.id, name: c.name, marketplace: c.marketplace, currency: campaignCurrency(c), status: String(c.status),
  dailyBudgetCents: Math.round(Number(c.dailyBudget) * 100), type: c.type == null ? null : String(c.type), adProduct: c.adProduct,
})

/**
 * Why an ad cannot be paused or enabled at all, whatever the kind; null when it may be. W4-11 — `write`: a campaign's or
 * a keyword's / target's on/off state, which Nexus also sends for a Sponsored Brands or Display campaign (their own
 * endpoints). P2b — every level's state of a Sponsored Display campaign too, archive included (adWriteRefusalOf).
 */
function cannotChange(c: CampaignRow, status: string, externalId: string | null, orphaned: boolean, write: AdWrite | null = null): string | null {
  const notSp = write ? adWriteRefusalOf(c, write) : spOnlyRefusal({ type: c.type == null ? null : String(c.type), adProduct: c.adProduct, name: c.name })
  if (notSp) return notSp
  if (status === 'DRAFT') return 'it is a draft in Nexus and was never sent to Amazon'
  if (!externalId) return 'Nexus holds no Amazon id for it: it is not at Amazon'
  if (orphaned) return 'Amazon no longer has it (Nexus marked it gone)'
  return null
}

const unique = (ids: readonly string[] | undefined) => [...new Set((ids ?? []).map((id) => id.trim()).filter(Boolean))]

/** Every ad the request names, in its order (campaigns, ad groups, targets, product ads), and what was not found. */
async function loadAds(a: StatusArgs, kind: Kind): Promise<{ ads: Ad[]; missing: string[] }> {
  // W4-11 — the state each change sets, for the SB/SD writes (a campaign's and a keyword's / target's on/off state).
  const toStatus = MOVE[kind].to
  const campaignIds = unique(a.campaignIds), groupIds = unique(a.adGroupIds), targetIds = unique(a.targetIds)
  const productAds = [...new Map((a.productAds ?? []).map((p) => [`${p.adGroupId.trim()}|${p.product.trim()}`, { adGroupId: p.adGroupId.trim(), product: p.product.trim() }])).values()]
  const [campaigns, groups, targets, ads] = await Promise.all([
    campaignIds.length ? prisma.campaign.findMany({ where: { id: { in: campaignIds } }, select: { ...CAMPAIGN_SELECT, externalCampaignId: true } }) : [],
    adGroupsForStatus(groupIds),
    targetIds.length
      ? prisma.adTarget.findMany({
        where: { id: { in: targetIds } },
        select: { id: true, kind: true, expressionValue: true, status: true, isNegative: true, externalTargetId: true, orphanedAt: true, adGroupId: true, ...HOLD_SELECT, adGroup: { select: { campaign: { select: CAMPAIGN_SELECT } } } },
      })
      : [],
    productAds.length
      ? prisma.adProductAd.findMany({
        where: {
          adGroupId: { in: [...new Set(productAds.map((p) => p.adGroupId))] },
          OR: [{ sku: { in: productAds.map((p) => p.product) } }, { asin: { in: productAds.map((p) => p.product) } }],
        },
        select: { id: true, sku: true, asin: true, status: true, externalAdId: true, adGroupId: true, adGroup: { select: { campaign: { select: CAMPAIGN_SELECT } } } },
        orderBy: { id: 'asc' },
      })
      : [],
  ])
  const out: Ad[] = []
  const missing: string[] = []
  const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]))
  const campaignRows = byId(campaigns), groupRows = byId(groups), targetRows = byId(targets)
  for (const id of campaignIds) {
    const c = campaignRows.get(id)
    if (!c) { missing.push(`campaign ${id}`); continue }
    const write: AdWrite = { entity: 'CAMPAIGN', fields: ['status'], toStatus }
    out.push({ level: 'campaign', id, label: `campaign "${c.name}"`, status: String(c.status), campaign: campaignOf(c), adGroupId: null, cannot: cannotChange(c, String(c.status), c.externalCampaignId, false, write), write })
  }
  for (const id of groupIds) {
    const g = groupRows.get(id)
    if (!g) { missing.push(`ad group ${id}`); continue }
    const write: AdWrite = { entity: 'AD_GROUP', fields: ['status'], toStatus }
    out.push({ level: 'adGroup', id, label: `ad group "${g.name}" (campaign "${g.campaign.name}")`, status: String(g.status), campaign: campaignOf(g.campaign), adGroupId: g.id, cannot: cannotChange(g.campaign, String(g.status), g.externalAdGroupId, !!g.orphanedAt, write), write })
  }
  for (const id of targetIds) {
    const t = targetRows.get(id)
    if (!t) { missing.push(`target ${id}`); continue }
    const label = `${t.kind === 'KEYWORD' ? 'keyword' : 'target'} "${t.expressionValue}" (campaign "${t.adGroup.campaign.name}")`
    const write: AdWrite = { entity: 'AD_TARGET', fields: ['status'], toStatus, kind: t.kind == null ? null : String(t.kind), isNegative: false }
    const cannot = t.isNegative
      ? t.kind === 'KEYWORD'
        ? 'it is a negative keyword: it blocks a search term and serves no ad (undo-ad-change retires one Claude created)'
        // P2b — an SD negative product target too: retire-negatives retires it (and its undo adds it again).
        : 'it is a negative product target: it keeps the ads off that product and serves no ad (retire-negatives retires it)'
      : cannotChange(t.adGroup.campaign, String(t.status), t.externalTargetId, !!t.orphanedAt, write)
    out.push({ level: 'target', id, label, status: String(t.status), campaign: campaignOf(t.adGroup.campaign), adGroupId: t.adGroupId, cannot, write, hold: t.isNegative ? null : holdOf(t as HoldColumns) })
  }
  for (const p of productAds) {
    // The SKU first, then the ASIN: a seller's ad is named by its SKU. The same ad named twice is one ad.
    const row = ads.find((ad) => ad.adGroupId === p.adGroupId && ad.sku === p.product) ?? ads.find((ad) => ad.adGroupId === p.adGroupId && ad.asin === p.product)
    if (!row) { missing.push(`the ad of ${p.product} in ad group ${p.adGroupId}`); continue }
    if (out.some((ad) => ad.level === 'productAd' && ad.id === row.id)) continue
    const write: AdWrite = { entity: 'PRODUCT_AD', fields: ['status'], toStatus }
    out.push({
      level: 'productAd', id: row.id, label: `the ad of ${row.sku ?? row.asin ?? p.product} (campaign "${row.adGroup.campaign.name}")`, status: String(row.status),
      campaign: campaignOf(row.adGroup.campaign), adGroupId: row.adGroupId, product: p.product, cannot: cannotChange(row.adGroup.campaign, String(row.status), row.externalAdId, false, write), write,
    })
  }
  return { ads: out, missing }
}

const itemOf = (ad: Ad, flags: Pick<StatusItem, 'kept' | 'holdOnly' | 'released' | 'endOnly' | 'keptUntilBefore'> = {}): StatusItem => ({ level: ad.level, id: ad.id, status: ad.status, ...(ad.level === 'productAd' ? { adGroupId: ad.adGroupId ?? '', product: ad.product ?? '' } : {}), ...flags })

/** "a, b and 3 more". */
function named(list: string[], shown = 3): string {
  const head = list.slice(0, shown)
  return list.length > shown ? `${head.join(', ')} and ${list.length - shown} more` : head.join(', ')
}

// ── What a paused campaign or ad group holds, and what a restart serves again ─────────────────────

interface Holds { adGroups: number; targets: number; productAds: number }

/** The enabled ad groups, keywords and targets, and product ads that stop serving with each campaign and ad group paused. */
const holdsOf = (ads: Ad[], kind: Kind): Promise<Holds> =>
  servingUnder(ads.filter((a) => a.level === 'campaign').map((a) => a.id), ads.filter((a) => a.level === 'adGroup').map((a) => a.id), { paused: kind === 'archive' })

/** The highest bid that serves again with each ad switched back on (advertising/ads-status-lookup.service.ts). */
const highestBids = (ads: Ad[]): Promise<Map<string, number | null>> => highestServingBids(ads.map((a) => ({ level: a.level, id: a.id, adGroupId: a.adGroupId })))

// ── Who paused it (enable-ads) ────────────────────────────────────────────────────────────────────

/**
 * W4-2 — the Nexus rule an `automation:<rule id>` actor names, as it is NOW: `automation` is its number in list-automations
 * (A1: ads rules); `state` on (any level but OFF), off, or deleted (no row, but the actor names a rule id).
 */
interface PausingRule { id: string; name: string | null; automation: string | null; state: 'on' | 'off' | 'deleted' }

type PausedBy =
  | { by: 'claude'; approvalId: string; at: Date }
  | { by: 'person' | 'unrecorded'; actor: string | null; at: Date }
  /** `rule` null: an engine that is no rule (rank-defend, dayparting, …): Nexus cannot tell whether it would pause it again. */
  | { by: 'rule'; actor: string | null; at: Date; rule: PausingRule | null; /** The month limit paused it: `asks`, it waits for a person's choice; `left`, somebody keeps it off. Not there: the limit holds it. */ limit?: 'asks' | 'left' }
  | { by: 'amazon'; approvalId: string; at: Date; seenAt: Date }
  | { by: 'none'; lastRecorded: string | null; /** Amazon gave no answer when Nexus switched it on again after the month limit: it waits for a person's choice. */ asks?: true }
  /**
   * Batch 2 fix — the ads brain's own pause (its state lever at AUTO, BRAIN_STATE_ACTOR). `own`: this request is Nexus's
   * own (the system door: the brain asking for its resume at PROPOSE, or auto-undo putting its pause back) — a person's
   * normal approval lifts it. Anyone else (Claude, a screen) lifts someone else's pause: code rule A's big door.
   */
  | { by: 'brain'; actor: string; at: Date; own: boolean }
type RulePause = Extract<PausedBy, { by: 'rule' }>

/** A bare rule id after `automation:` (the shape ad-budget-schedule.job.ts classifyOverride reads): an engine's actor is not one. */
const RULE_ID = /^c[a-z0-9]{20,}$/

/**
 * W4-2 — how enable-ads may lift a pause: `free` — a Claude request's own (as before); `code` — only with
 * includePeoplesPauses and a person approving it (with their authenticator code where the code table asks it), never by
 * rule: a person's in Nexus, one at
 * Amazon with no Nexus record (Seller Central, or before Nexus kept one), one a writer Nexus did not record, a Claude pause
 * Amazon reported changed since, and (lead decision 2026-10-07) a Nexus rule's whose rule is off or deleted now;
 * `refused` — a rule's that is still on (it would pause the ad again), or an engine's that is no rule.
 */
function liftOf(p: PausedBy): 'free' | 'code' | 'refused' {
  if (p.by === 'claude') return 'free'
  if (p.by === 'brain') return p.own ? 'free' : 'code'
  if (p.by === 'rule') return p.rule && p.rule.state !== 'on' ? 'code' : 'refused'
  return 'code'
}

const statusOf = (payload: unknown): string | null => {
  const s = (payload as { status?: unknown } | null)?.status
  return typeof s === 'string' ? s : null
}

/**
 * For each paused ad, who paused it: the last status change Nexus recorded for it (AdvertisingActionLog) must be a pause a
 * Claude request made (its change set names a pause-ads change that names this ad), and Amazon must not have reported its
 * status changed outside Nexus since (an AdDrift EXTERNAL_CHANGE). Anything else is a person's (in Nexus, or at Amazon
 * — Seller Central — when no pause is on record) or an automation's: enable-ads switches it back on only as liftOf says
 * (W4-2). An automation that is a Nexus rule (`automation:<rule id>`) is named, with whether it is on, off or deleted NOW.
 * A `user:` actor counts as a person: the actor string is free text (ads-mutation.service.ts isPersonEdit), so a machine
 * writing as `user:…` reads as a person too — its actor is shown as written, and lifting it is a person's either way.
 */
async function pausesOnRecord(ads: ReadonlyArray<Pick<Ad, 'level' | 'id'>>): Promise<Map<string, PausedBy>> {
  const out = new Map<string, PausedBy>()
  if (!ads.length) return out
  const byType = new Map<string, string[]>()
  for (const ad of ads) byType.set(ENTITY_TYPE[ad.level], [...(byType.get(ENTITY_TYPE[ad.level]) ?? []), ad.id])
  const logs = await prisma.advertisingActionLog.findMany({
    where: { OR: [...byType].map(([entityType, ids]) => ({ entityType, entityId: { in: ids } })) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { entityType: true, entityId: true, executionId: true, userId: true, payloadBefore: true, payloadAfter: true, rolledBackAt: true, createdAt: true },
    take: 5000,
  })
  const last = new Map<string, (typeof logs)[number]>()
  for (const log of logs) {
    const key = `${log.entityType}:${log.entityId}`
    if (last.has(key)) continue
    const from = statusOf(log.payloadBefore), to = statusOf(log.payloadAfter)
    if (to && from !== to) last.set(key, log)
  }
  const sets = [...new Set([...last.values()].map((l) => l.executionId).filter((id): id is string => !!id))]
  const changes = sets.length
    ? await prisma.agentChange.findMany({ where: { approvalId: { in: sets }, toolName: TOOL.pause }, select: { approvalId: true, after: true } })
    : []
  const drift = await externalStatusChanges([...byType].map(([entityType, ids]) => ({ entityType, ids })))
  const ruleIds = [...new Set([...last.values()].map((l) => l.userId ?? '').filter((u) => u.startsWith('automation:')).map((u) => u.slice('automation:'.length)))]
  const rules = new Map<string, PausingRule>()
  const rows = ruleIds.length
    ? await prisma.automationRule.findMany({ where: { id: { in: ruleIds } }, select: { id: true, name: true, domain: true, enabled: true, dryRun: true, autonomyLevel: true } })
    : []
  for (const r of rows) rules.set(r.id, { id: r.id, name: r.name, automation: r.domain === 'advertising' ? 'A1' : null, state: resolveAutonomy(r) === 'OFF' ? 'off' : 'on' })
  for (const id of ruleIds) if (!rules.has(id) && RULE_ID.test(id)) rules.set(id, { id, name: null, automation: null, state: 'deleted' })
  // What the month limit still holds, and what waits for a person (limit-pause.service.ts). A campaign it paused that is not here is let go of: somebody keeps it off.
  const campaignIds = ads.filter((ad) => ad.level === 'campaign').map((ad) => ad.id)
  const atLimit = new Map(campaignIds.length ? (await (await import('../../advertising/limit-pause.service.js')).limitPausesNow(new Date(), campaignIds)).map((h) => [h.campaignId, h]) : [])
  for (const ad of ads) {
    const key = `${ENTITY_TYPE[ad.level]}:${ad.id}`, held = ad.level === 'campaign' ? atLimit.get(ad.id) : undefined
    const log = last.get(key)
    if (!log || statusOf(log.payloadAfter) !== 'PAUSED' || log.rolledBackAt) {
      out.set(`${ad.level}:${ad.id}`, { by: 'none', lastRecorded: log ? statusOf(log.payloadAfter) : null, ...(held?.asks ? { asks: true as const } : {}) })
      continue
    }
    const claude = log.executionId && changes.some((c) => c.approvalId === log.executionId
      && (((c.after as { items?: StatusItem[] } | null)?.items) ?? []).some((i) => i.level === ad.level && i.id === ad.id))
    if (claude) {
      const seen = drift.find((d) => `${d.entityType}:${d.entityId}` === key && d.lastDetectedAt >= log.createdAt)
      out.set(`${ad.level}:${ad.id}`, seen ? { by: 'amazon', approvalId: log.executionId!, at: log.createdAt, seenAt: seen.lastDetectedAt } : { by: 'claude', approvalId: log.executionId!, at: log.createdAt })
      continue
    }
    const actor = log.userId ?? null
    // Batch 2 fix — the ads brain's own pause: lifted freely by its own resume (decide sets `own`), else a big door.
    if (actor === BRAIN_STATE_ACTOR) {
      out.set(`${ad.level}:${ad.id}`, { by: 'brain', actor, at: log.createdAt, own: false })
      continue
    }
    if (actor?.startsWith('automation:')) {
      out.set(`${ad.level}:${ad.id}`, { by: 'rule', actor, at: log.createdAt, rule: rules.get(actor.slice('automation:'.length)) ?? null, ...(actor !== LIMIT_PAUSE_ACTOR || (held && !held.asks) ? {} : { limit: held ? 'asks' as const : 'left' as const }) })
      continue
    }
    out.set(`${ad.level}:${ad.id}`, { by: actor?.startsWith('user:') ? 'person' : 'unrecorded', actor, at: log.createdAt })
  }
  return out
}

/** One that the month limit paused, or may have paused: the buttons are those of the Budget Manager. */
const WAITS = 'it waits for a person\'s choice in the Budget Manager, "Switch it on" or "Leave it off"'
function pausedByWords(p: PausedBy): string {
  switch (p.by) {
    case 'claude': return `Claude request ${p.approvalId} paused it (${when(p.at)})`
    case 'amazon': return `Claude request ${p.approvalId} paused it (${when(p.at)}), but Amazon reported its status changed outside Nexus since (${when(p.seenAt)}): a person may have paused it at Amazon`
    case 'person': return `a person paused it in Nexus (${p.actor}, ${when(p.at)})`
    case 'rule': return p.limit === 'left'
      ? `Nexus paused it at the month limit of its market (${when(p.at)}), and somebody keeps it off since`
      : p.limit === 'asks'
      ? `it is off since the month limit of its market (${when(p.at)}), and Nexus does not know who switched it off`
      : p.actor === LIMIT_PAUSE_ACTOR
      ? `Nexus paused it at the month limit of its market (${when(p.at)}), and switches it on again on the 1st, or when the limit goes up`
      : !p.rule
      ? `a Nexus engine paused it (${p.actor}, ${when(p.at)})`
      : p.rule.state === 'deleted'
      ? `a Nexus rule paused it (${p.actor}, ${when(p.at)}); that rule no longer exists`
      : `the Nexus rule "${p.rule.name}" paused it (${p.actor}, ${when(p.at)}); the rule is ${p.rule.state} now`
    case 'unrecorded': return `it was paused by a writer Nexus did not record (${when(p.at)})`
    case 'brain': return p.own
      ? `the ads brain paused it (its state lever, ${when(p.at)}); this is Nexus's own request to lift it — a person's approval switches it back on`
      : `the ads brain paused it alone (its state lever, ${when(p.at)}): lifting the brain's pause is someone else's pause lifted`
    case 'none': return p.asks
      ? `Nexus does not know who switched it off after the month limit: ${WAITS}`
      : p.lastRecorded
      ? `the last status Nexus recorded for it is ${STATUS_WORDS[p.lastRecorded] ?? p.lastRecorded}: it was paused at Amazon (Seller Central) since`
      : 'Nexus has no record of who paused it: it was paused at Amazon (Seller Central), or before Nexus kept a record'
  }
}

/**
 * W4-2 — why enable-ads refuses a rule's or an engine's pause, and what to do. A rule still on would pause the ad again:
 * switch it off first, then ask again with includePeoplesPauses (a person approves it). An engine that is no rule: Nexus
 * cannot tell whether it would, so it stays a person's click in Nexus.
 */
function ruleStopWords(p: RulePause): string {
  if (p.limit === 'left') return 'Nexus does not switch it on again: switch it on at Amazon'
  if (p.limit === 'asks') return WAITS
  if (p.actor === LIMIT_PAUSE_ACTOR) return 'the month limit holds it off: a person brings it back for the rest of the month with "Bring back" in the Budget Manager'
  const askAgain = 'then ask again with includePeoplesPauses: true (a person approves it)'
  if (p.rule?.automation) return `the rule is on and would pause it again: switch it off first (turn-down-automation, automation ${p.rule.automation}, rowId ${p.rule.id}, level OFF), ${askAgain}`
  if (p.rule) return `the rule is on and would pause it again: switch it off first (automation-detail names it), ${askAgain}`
  return 'Nexus cannot tell whether that engine would pause it again, so enable-ads does not switch it back on: a person does that in Nexus (the campaign manager\'s Enable)'
}

/**
 * W4-2 — who paused an ad, frozen in the preview and compared again in `execute`: a status change Nexus records after the
 * approval (a person's pause and enable, a rule's, a Claude request's, or Amazon reporting one) moves it. When Amazon
 * reported its change (`seenAt`) is left out: that time moves with every reconcile while the difference stands.
 */
function pausedFacts(p: PausedBy): Record<string, string | null> {
  switch (p.by) {
    case 'claude':
    case 'amazon': return { by: p.by, approvalId: p.approvalId, at: p.at.toISOString() }
    case 'none': return { by: p.by, lastRecorded: p.lastRecorded }
    case 'brain': return { by: p.by, actor: p.actor, at: p.at.toISOString(), own: String(p.own) }
    // The rule as it is now (on, off, deleted; `engine` when it is no rule): switching it on or off after the approval moves it.
    case 'rule': return { by: p.by, actor: p.actor, at: p.at.toISOString(), rule: p.rule?.state ?? 'engine' }
    default: return { by: p.by, actor: p.actor, at: p.at.toISOString() }
  }
}

/** W4-2 — how a request that lifts a pause no Claude request made is approved, in one sentence (its stepUp). */
const PEOPLES_HOW = 'A person with settings.security.manage approves it in Nexus with their authenticator code, or the person who asked '
  + 'confirms it in Claude with theirs when the business set enable-ads to confirm in Claude. Never by rule: lifting a pause no Claude '
  + 'request made is a person\'s decision.'

/** W4-2 — the few words every refusal and card uses for those ads (one wording: "no Claude request paused"). */
const notClaudes = (n: number) => `${plural(n, ['ad', 'ads'])} no Claude request paused`

/**
 * W4-2 — undo-ad-change: of the ads an undo would switch back on (each paused now), those no Claude request paused, each
 * with who did, in words. One rule for both doors: such a pause is lifted only by enable-ads with includePeoplesPauses (who
 * paused it shown, the approver's code, never by rule, never while the rule that paused it is on), so the undo refuses it
 * and says so. A Claude request's own pause undoes as before.
 */
export async function pausesNoClaudeMade(entities: ReadonlyArray<{ entityType: string; entityId: string }>): Promise<string[]> {
  const levelOf = (entityType: string) => LEVELS.find((level) => ENTITY_TYPE[level] === entityType)
  const items = [...new Map(entities.flatMap((e) => {
    const level = levelOf(e.entityType)
    return level ? [[`${level}:${e.entityId}`, { level, id: e.entityId, status: '' }] as const] : []
  })).values()]
  if (!items.length) return []
  const paused = (await statusesNow({ before: null, after: { items } })).items.filter((i) => i.status === 'PAUSED')
  const by = await pausesOnRecord(paused)
  return paused.flatMap((i) => {
    const p = by.get(`${i.level}:${i.id}`) ?? { by: 'none' as const, lastRecorded: null }
    return liftOf(p) === 'free' ? [] : [`${LEVEL_WORDS[i.level][0]} ${i.id}: ${pausedByWords(p)}`]
  })
}

// ── The decision both tools make, in the dry run and again in `execute` ───────────────────────────

/** Where the writes land: every campaign they touch must answer the same, or the request is refused. */
async function reachOf(ads: Ad[], kind: Kind): Promise<{ reach: StoredReach } | { refused: Extract<LiveReach, { reach: 'refused' }> }> {
  const campaigns = new Map<string, { marketplace: string | null; write: AdWrite | null }>()
  // W4-11 — one write per campaign as the gate judges it (every ad was checked one by one already, adWriteRefusalOf).
  for (const ad of ads) if (!campaigns.has(ad.campaign.id)) campaigns.set(ad.campaign.id, { marketplace: ad.campaign.marketplace, write: ad.write ?? null })
  const profiles = new Set<string>()
  for (const [campaignId, { marketplace, write }] of [...campaigns].sort(([a], [b]) => (a < b ? -1 : 1))) {
    // A pause or an archive lets go of spend: like a suppression, the halt does not hold it. An enable starts spend: the
    // halt binds.
    const reach = await checkLiveReach({ campaignId, marketplace, changes: [{ field: 'status', valueCents: null }], isSuppression: kind !== 'enable', ...(write ? { write } : {}) })
    if (reach.reach === 'refused') return { refused: reach }
    if (reach.reach === 'live') profiles.add(reach.profileId)
  }
  // Some of it live, some in sandbox: it is live (that is what reaches Amazon), on every profile named.
  return { reach: profiles.size ? { reach: 'live', profileId: [...profiles].sort().join(',') } : { reach: 'sandbox' } }
}

/**
 * A request decided: its preview, every ad whose status it changes (all of them, not only the lines shown), and —
 * Negative Targeting — every keyword or target whose kept-paused hold alone it changes (`holdOnly`: kept paused from now
 * while already paused, or its hold ended while it stays as it is). `keepUntil`: the hold's end a pause asks for.
 */
async function decide(kind: Kind, args: Record<string, unknown>, ctx: Pick<ToolContext, 'approvalId'> & Partial<Pick<ToolContext, 'via'>>): Promise<{ result: ToolResult; changing: Ad[]; holdOnly: Ad[]; keepUntil: Date | null }> {
  const refuse = (error: string) => ({ result: { ok: false, error } as ToolResult, changing: [] as Ad[], holdOnly: [] as Ad[], keepUntil: null })
  let a = args as StatusArgs
  if (kind === 'archive' && a.buildRunId) {
    // PB-5a — the campaigns a playbook build made that are not archived yet (refused while the build runs). B-1 — or a
    // Replicate run's (replicate-ad-structure), likewise.
    const { buildRunCampaigns } = await import('../../advertising/ads-playbook/build.js')
    const { replicateRunCampaigns } = await import('../../advertising/ads-blueprint-apply.service.js')
    const replicate = await replicateRunCampaigns(a.buildRunId)
    const run = replicate ?? (await buildRunCampaigns(a.buildRunId))
    // Neither a Replicate run nor a playbook build of this business: say so for both.
    if ('refusal' in run) {
      return refuse(!replicate && /not found/.test(run.refusal)
        ? `Build run ${a.buildRunId} not found in this business (buildRunId: the applicationId apply-ads-playbook, build-sp-wizard-campaigns or replicate-ad-structure answered).`
        : run.refusal)
    }
    if (!run.campaignIds.length && !unique(a.campaignIds).length) return refuse('Nothing would change: every campaign that build made is archived already (or it made none).')
    a = { ...a, campaignIds: unique([...(a.campaignIds ?? []), ...run.campaignIds]) }
  }
  const asked = unique(a.campaignIds).length + unique(a.adGroupIds).length + unique(a.targetIds).length + (a.productAds?.length ?? 0)
  if (!asked) return refuse('Name the ads: campaignIds, adGroupIds, targetIds (keywords and product targets) or productAds (each by its ad group and SKU or ASIN).')
  if (asked > MAX_ADS) return refuse(`${asked} ads named: at most ${MAX_ADS} change in one request. Split them.`)
  const { ads, missing } = await loadAds(a, kind)
  if (missing.length) return refuse(`Not queued: ${named(missing)} ${missing.length === 1 ? 'was' : 'were'} not found in this business.`)
  const cannot = ads.filter((ad) => ad.cannot)
  if (cannot.length) return refuse(`Not queued: ${named(cannot.map((ad) => `${ad.label}: ${ad.cannot}`))}.`)
  const { from, to } = MOVE[kind]
  const archived = kind === 'archive' ? [] : ads.filter((ad) => ad.status === 'ARCHIVED')
  if (archived.length) {
    return refuse(`Not queued: ${named(archived.map((ad) => ad.label))} ${archived.length === 1 ? 'is' : 'are'} archived${kind === 'enable' ? ': Amazon cannot switch an archived ad on again; to advertise it again, a new one is created' : ' already: an archived ad serves no more'}.`)
  }
  const changing = ads.filter((ad) => from.includes(ad.status))
  const already = ads.filter((ad) => ad.status === to)

  // Negative Targeting (PLAN D2) — the kept-paused hold (advertising/waste/hold.ts).
  const keepAsk = kind === 'pause' && typeof a.keepPaused === 'boolean' ? a.keepPaused : undefined
  let keepUntil: Date | null = null
  if (keepAsk === true) {
    const until = keepUntilOf(a.keepUntil)
    if ('refusal' in until) return refuse(`Not queued: ${until.refusal}.`)
    keepUntil = until.until
  } else if (kind === 'pause' && a.keepUntil != null) return refuse('Not queued: keepUntil is when a hold ends: ask with keepPaused: true.')
  const isTarget = (ad: Ad) => ad.level === 'target'
  const sameEnd = (h: KeptPaused | null | undefined) => (h?.until?.getTime() ?? null) === (keepUntil?.getTime() ?? null)
  // pause-ads keepPaused — a keyword or target already paused gets the hold alone (a fresh one, or the new end).
  const keepOnly = keepAsk === true ? already.filter((ad) => isTarget(ad) && !(ad.hold && sameEnd(ad.hold))) : []
  // pause-ads keepPaused: false — one already paused and kept paused: its hold ends, it stays paused (a person decides).
  const unkeep = keepAsk === false ? already.filter((ad) => isTarget(ad) && ad.hold) : []
  // enable-ads — a kept-paused keyword is refused by name, unless a person releases it (releaseKeepPaused).
  const release = kind === 'enable' && a.releaseKeepPaused === true
  const heldOn = kind === 'enable' ? changing.filter((ad) => ad.hold) : []
  if (heldOn.length && !release) {
    return refuse(`Not queued: ${named(heldOn.map((ad) => `${ad.label} is ${holdWords(ad.hold!)}`))}. enable-ads switches a kept-paused keyword back on only when asked with `
      + 'releaseKeepPaused: true: a person approves it (it spends again), never a rule.')
  }
  // enable-ads releaseKeepPaused — one Amazon serves already (switched on outside Nexus): its hold ends alone, it runs as it is.
  const accept = release ? already.filter((ad) => isTarget(ad) && ad.hold) : []
  const holdOnly = [...keepOnly, ...unkeep, ...accept]
  // What the month limit holds off comes back by itself: "already paused" alone would read as "off for good".
  const byLimit = kind === 'pause' && already.some((ad) => ad.level === 'campaign') ? (await (await import('../../advertising/limit-pause.service.js')).limitPausesNow(new Date(), already.filter((ad) => ad.level === 'campaign').map((ad) => ad.id))).filter((h) => !h.backAt) : [], asks = byLimit.filter((h) => h.asks), comes = byLimit.filter((h) => !h.asks)
  const byLimitWords = (asks.length ? ` ${named(asks.map((h) => h.name))}: off at the month limit, and Nexus does not know who did it. ${asks.length === 1 ? 'It waits' : 'They wait'} for a person's choice in the Budget Manager: "Switch it on" or "Leave it off".` : '') + (comes.length ? ` ${named(comes.map((h) => h.name))}: off only until ${comes[0]!.backOn}. Nexus paused ${comes.length === 1 ? 'it' : 'them'} at the month limit and switches ${comes.length === 1 ? 'it' : 'them'} on again; the button "Keep it off…" in the Budget Manager keeps ${comes.length === 1 ? 'it' : 'them'} off, until somebody switches ${comes.length === 1 ? 'it' : 'them'} on at Amazon.` : '')
  const releases = heldOn.length + unkeep.length + accept.length
  if (!changing.length && !holdOnly.length) return refuse(`Nothing would change: ${named(already.map((ad) => ad.label))} ${already.length === 1 ? 'is' : 'are'} already ${STATUS_WORDS[to].toLowerCase()}${keepAsk === true ? ' and kept paused' : ''}.${byLimitWords}`)

  // enable-ads — what a Claude request paused. W4-2 — asked with includePeoplesPauses, also a pause no Claude request made
  // (liftOf): approved only by a person. Never a pause of a rule that is still on, or of an engine.
  const pausedBy = kind === 'enable' ? await pausesOnRecord(changing) : new Map<string, PausedBy>()
  // Batch 2 fix — the brain's own pause, lifted by Nexus's own request (the system door: the brain's resume a person approves
  // at PROPOSE, auto-undo's put-back) with a normal approval; by anyone else, only as someone else's pause.
  if (ctx.via === 'system') for (const [key, p] of pausedBy) if (p.by === 'brain') pausedBy.set(key, { ...p, own: true })
  const whoPaused = (ad: Ad): PausedBy => pausedBy.get(`${ad.level}:${ad.id}`) ?? { by: 'none', lastRecorded: null }
  /**
   * Negative Targeting (review S5) — a KEPT-PAUSED keyword a person releases (releaseKeepPaused): asked through a page (the
   * app door), the person's review IS the decision — free, whoever paused it, a rule still on included (the preview warns
   * that the rule may pause it again). Asked by Claude, the code rule stands: someone else's pause, and now a rule's still
   * on too, needs the approver's code (never by rule).
   */
  const lift = (ad: Ad): 'free' | 'code' | 'refused' => {
    const base = liftOf(whoPaused(ad))
    if (kind !== 'enable' || !release || !ad.hold) return base
    if (ctx.via === 'app') return 'free'
    return base === 'refused' ? 'code' : base
  }
  const notClaude = kind === 'enable' ? changing.filter((ad) => lift(ad) !== 'free') : []
  const blocked = notClaude.filter((ad) => lift(ad) === 'refused')
  // The ads only the approver's authenticator code switches back on (needsCode).
  const coded = notClaude.filter((ad) => lift(ad) === 'code')
  // Review S5 — a released keyword a rule that is still on paused: its next run may pause it again (and keep it paused).
  const rulePausesAgain = kind === 'enable' && release
    ? changing.filter((ad) => { const p = whoPaused(ad); return ad.hold && p.by === 'rule' && p.rule?.state === 'on' })
    : []
  const include = kind === 'enable' && a.includePeoplesPauses === true
  if (notClaude.length && (!include || blocked.length)) {
    const said = (list: Ad[]) => named(list.map((ad) => `${ad.label}: ${pausedByWords(whoPaused(ad))}`))
    const blockedWords = blocked.length ? ` Not switched back on, even with includePeoplesPauses — ${named(blocked.map((ad) => `${ad.label}: ${ruleStopWords(whoPaused(ad) as RulePause)}`))}.` : ''
    if (include) return refuse(`Not queued: ${said(blocked)}.${blockedWords}`)
    return refuse(`Not queued: enable-ads switches back on only what a Claude request paused (pause-ads)${coded.length ? ', unless asked with includePeoplesPauses: true' : ''}. ${said(notClaude)}.`
      + (coded.length ? ` To switch back on a pause no Claude request made, ask again with includePeoplesPauses: true: a person then approves it in Nexus${doorNeedsCode('enable-ads: includePeoplesPauses') ? ' with their authenticator code' : ''}, and it never runs by rule.` : '')
      + blockedWords)
  }
  const needsCode = (ad: Ad) => kind === 'enable' && lift(ad) === 'code'

  const reach = await reachOf(changing, kind)
  if ('refused' in reach) return refuse(reachRefusal(reach.refused))
  const stored = reach.reach
  const [holds, bids] = await Promise.all([
    kind !== 'enable' ? holdsOf(changing, kind) : Promise.resolve(null),
    kind === 'enable' ? highestBids(changing) : Promise.resolve(new Map<string, number | null>()),
  ])

  // The facts the business's rule is judged on (strategy-bound): a campaign's status starts or stops its daily budget.
  const items: KitItem[] = [
    ...changing.map((ad) => ({
      entity: { kind: ad.level, id: ad.id },
      change: { field: 'status', from: ad.status, to, ...(ad.level === 'campaign' ? { dailyBudgetCents: ad.campaign.dailyBudgetCents } : {}) },
    }) as KitItem),
    // Negative Targeting — a hold changed alone is Nexus only.
    ...holdOnly.map((ad) => ({ entity: { kind: ad.level, id: ad.id }, change: { field: 'automation' }, nexusOnly: true }) as KitItem),
  ]
  // AA-W2-6's kit: the limit facts, the note, and the write gate's answer as a run by rule (one write per campaign).
  // W4-11 — with each campaign's write as the gate judges it for an SB/SD campaign (its first ad's, as reachOf asks).
  const writes: RuleWrite[] = [...new Map(changing.map((ad) => [ad.campaign.id, ad])).values()].map(({ campaign: c, write }) => ({
    campaignId: c.id, marketplace: c.marketplace, changes: [{ field: 'status', valueCents: null }], isSuppression: kind !== 'enable', label: `campaign "${c.name}"`,
    ...(write ? { write } : {}),
  }))
  const ruleFacts = await ruleFactsFor({ tool: TOOL[kind], limits: STATUS_LIMITS, items, writes, approvalId: ctx.approvalId ?? null, projectMonth: kind === 'enable' })

  const budgets: Record<string, number> = {}
  // The daily budgets that stop (a campaign that serves now) or start again.
  for (const ad of changing.filter((x) => x.level === 'campaign' && (kind === 'enable' || x.status === 'ENABLED'))) budgets[ad.campaign.currency] = (budgets[ad.campaign.currency] ?? 0) + ad.campaign.dailyBudgetCents
  const budgetWords = Object.entries(budgets).map(([cur, cents]) => amountLabel(cents, cur)).join(' and ')
  const highest = kind === 'enable'
    ? changing.reduce<{ cents: number; currency: string } | null>((best, ad) => {
      const cents = bids.get(`${ad.level}:${ad.id}`)
      return cents != null && (!best || cents > best.cents) ? { cents, currency: ad.campaign.currency } : best
    }, null)
    : null
  const counts = LEVELS.map((level) => [level, changing.filter((ad) => ad.level === level).length] as const).filter(([, n]) => n)
  const countWords = counts.map(([level, n]) => plural(n, LEVEL_WORDS[level])).join(', ')
  const one = new Set(changing.map((ad) => ad.campaign.id)).size === 1 ? changing[0].campaign : null

  const holdsWords = holds && (holds.adGroups || holds.targets || holds.productAds)
    ? [holds.adGroups ? plural(holds.adGroups, LEVEL_WORDS.adGroup) : '', holds.targets ? plural(holds.targets, LEVEL_WORDS.target) : '', holds.productAds ? plural(holds.productAds, LEVEL_WORDS.productAd) : ''].filter(Boolean).join(', ')
    : ''
  // Negative Targeting — a request that only changes holds says only that (holdEffect below).
  const effect = !changing.length ? '' : kind === 'archive'
    ? `Archives ${plural(changing.length, ['ad', 'ads'])} at Amazon, for good (${countWords}): ${named(changing.map((ad) => ad.label))}. ${PERMANENT}`
      + (holdsWords ? ` With them, everything they hold stops for good: ${holdsWords}.` : '')
      + (budgetWords ? ` ${budgetWords} of daily budget stops spending.` : '')
      + (already.length ? ` ${plural(already.length, ['ad', 'ads'])} already archived ${already.length === 1 ? 'is' : 'are'} left as ${already.length === 1 ? 'it is' : 'they are'}.` : '')
    : kind === 'pause'
    ? `Pauses ${plural(changing.length, ['ad', 'ads'])} at Amazon (${countWords}): ${named(changing.map((ad) => ad.label))}.`
      + (holdsWords ? ` With them stop ${holdsWords} they hold (their own status stays).` : '')
      + (budgetWords ? ` ${budgetWords} of daily budget stops spending.` : '')
      + ' enable-ads switches them back on; they serve again about an hour after that.'
      + (already.length ? ` ${plural(already.length, ['ad', 'ads'])} already paused ${already.length === 1 ? 'is' : 'are'} left as ${already.length === 1 ? 'it is' : 'they are'}.` : '') + byLimitWords
    : `Switches ${plural(changing.length, ['ad', 'ads'])} back on at Amazon${coded.length ? '' : ' that a Claude request paused'} (${countWords}): ${named(changing.map((ad) => ad.label))}.`
      // W4-2 — who paused the ones no Claude request paused, and what approving them takes.
      + (coded.length ? ` Not paused by a Claude request (${coded.length} of ${changing.length}): ${named(coded.map((ad) => `${ad.label}: ${pausedByWords(whoPaused(ad))}`))}. ${doorNeedsCode('enable-ads: includePeoplesPauses') ? 'Approving it needs the approver\'s authenticator code; it' : 'A person approves it; it'} never runs by rule.` : '')
      + ' Spend resumes'
      + (budgetWords ? `: ${budgetWords} of daily budget` : '')
      + (highest ? `${budgetWords ? ',' : ':'} the highest bid serving again ${amountLabel(highest.cents, highest.currency)}` : '')
      + '. They serve again about an hour after Amazon takes the change.'
      + (already.length ? ` ${plural(already.length, ['ad', 'ads'])} already enabled ${already.length === 1 ? 'is' : 'are'} left as ${already.length === 1 ? 'it is' : 'they are'}.` : '')

  // Negative Targeting — the hold, in words, after the status change it rides on.
  const keptWords = keepUntil ? `until ${keepUntil.toISOString().slice(0, 10)}` : 'always'
  const keeps = keepAsk === true ? changing.filter(isTarget).length + keepOnly.length : 0
  const holdEffect = [
    keeps ? ` Keeps ${plural(keeps, LEVEL_WORDS.target)} paused (${keptWords}): no rule, engine, the ads brain or Claude by rule switches ${keeps === 1 ? 'it' : 'them'} back on; only a person releases ${keeps === 1 ? 'it' : 'them'}, in a review that says ${keeps === 1 ? 'it spends' : 'they spend'} again.` : '',
    keepOnly.length ? ` ${plural(keepOnly.length, LEVEL_WORDS.target)} already paused ${keepOnly.length === 1 ? 'is' : 'are'} kept paused from now (Nexus only: nothing is sent to Amazon).` : '',
    keepAsk === true && changing.some((ad) => !isTarget(ad)) ? ' A campaign, an ad group or a product ad is paused without a hold: the hold is for keywords and product targets.' : '',
    unkeep.length ? ` Ends the hold of ${plural(unkeep.length, LEVEL_WORDS.target)} kept paused (${named(unkeep.map((ad) => `${ad.label}: ${holdWords(ad.hold!)}`))}): ${unkeep.length === 1 ? 'it stays' : 'they stay'} paused, but rules, the ads brain and Claude may switch ${unkeep.length === 1 ? 'it' : 'them'} on again. A person decides it, never a rule.` : '',
    heldOn.length ? ` Releases ${plural(heldOn.length, LEVEL_WORDS.target)} kept paused (${named(heldOn.map((ad) => `${ad.label}: ${holdWords(ad.hold!)}`))}): ${heldOn.length === 1 ? 'it spends' : 'they spend'} again. A person decides it, never a rule.` : '',
    rulePausesAgain.length ? ` Warning: ${named(rulePausesAgain.map((ad) => `${ad.label}: the rule "${(whoPaused(ad) as RulePause).rule?.name ?? '?'}" that paused it is still on, and its next run may pause it again (and keep it paused)`))}; switch the rule off (or narrow it) to keep ${rulePausesAgain.length === 1 ? 'it' : 'them'} running.` : '',
    accept.length ? ` Ends the hold of ${plural(accept.length, LEVEL_WORDS.target)} Amazon already serves (switched on outside Nexus: ${named(accept.map((ad) => ad.label))}): ${accept.length === 1 ? 'it runs' : 'they run'} as ${accept.length === 1 ? 'it is' : 'they are'} (Nexus only). A person decides it, never a rule.` : '',
  ].join('')
  const holdLine = (ad: Ad) => ({
    label: ad.label,
    marketplace: ad.campaign.marketplace,
    fromLabel: ad.hold ? `${STATUS_WORDS[ad.status] ?? ad.status}, kept paused` : STATUS_WORDS[ad.status] ?? ad.status,
    toLabel: keepAsk === true ? `${STATUS_WORDS[ad.status] ?? ad.status}, kept paused (${keptWords})` : `${STATUS_WORDS[ad.status] ?? ad.status} (hold ended)`,
    ...(ad.hold ? { keptPaused: holdWords(ad.hold) } : {}),
    holdOnly: true,
    ...(keepAsk === true ? {} : { releasesHold: true }),
  })
  const lines = changing.map((ad) => ({
    label: ad.label,
    marketplace: ad.campaign.marketplace,
    fromLabel: STATUS_WORDS[ad.status] ?? ad.status,
    toLabel: STATUS_WORDS[to],
    ...(kind === 'pause' && keepAsk === true && isTarget(ad) ? { keepPaused: { until: keepUntil?.toISOString() ?? null } } : {}),
    ...(kind === 'enable' && ad.hold ? { keptPaused: holdWords(ad.hold), releasesHold: true } : {}),
    ...(rulePausesAgain.includes(ad) ? { warning: `the rule "${(whoPaused(ad) as RulePause).rule?.name ?? '?'}" that paused it is still on: its next run may pause it again (and keep it paused)` } : {}),
    ...(kind === 'enable' ? { pausedBy: pausedByWords(whoPaused(ad)) } : {}),
    // W4-2 — a pause no Claude request made: only the approver's code switches it back on.
    ...(needsCode(ad) ? { needsCode: true } : {}),
    ...(kind === 'enable' && bids.get(`${ad.level}:${ad.id}`) != null ? { highestBidCents: bids.get(`${ad.level}:${ad.id}`), currency: ad.campaign.currency } : {}),
  })).concat(holdOnly.map(holdLine) as never[])
  // Every ad named, its status, and (for an enable) the pause it lifts and the spend it restarts: a move on any of them
  // after approval is caught, not only on the lines shown. A Claude pause by its request (as before W4-2), any other by
  // who paused it and when.
  const pauseOf = (ad: Ad) => {
    const p = whoPaused(ad)
    return p.by === 'claude' ? p.approvalId : JSON.stringify(pausedFacts(p))
  }
  const basis = createHash('sha256').update(ads.map((ad) => [
    ad.level, ad.id, ad.status,
    ...(kind === 'enable' && from.includes(ad.status) ? [pauseOf(ad), ad.level === 'campaign' ? ad.campaign.dailyBudgetCents : '', bids.get(`${ad.level}:${ad.id}`) ?? ''] : []),
    // Negative Targeting — a hold set, moved or ended after approval moves the basis (absent: byte-identical as before).
    ...(ad.hold ? [`hold=${ad.hold.at.toISOString()}|${ad.hold.until?.toISOString() ?? ''}`] : []),
  ].join(':')).join('|') + (keepAsk === undefined ? '' : `|keep=${keepAsk}:${keepUntil?.toISOString() ?? ''}`)).digest('base64url').slice(0, 32)

  return {
    changing,
    holdOnly,
    keepUntil,
    result: {
      ok: true,
      preview: {
        action: TOOL[kind],
        summary: (effect + holdEffect).trim(),
        ...(one ? { campaign: { id: one.id, name: one.name, marketplace: one.marketplace } } : {}),
        totals: { changing: changing.length, [kind === 'pause' ? 'alreadyPaused' : kind === 'enable' ? 'alreadyEnabled' : 'alreadyArchived']: already.length, ...(holdOnly.length ? { holdOnly: holdOnly.length } : {}) },
        // Negative Targeting — how many it keeps paused, and how many kept-paused holds it ends (a person's decision, never a rule).
        ...(keeps ? { keepsPaused: keeps, keepUntil: keepUntil?.toISOString() ?? null } : {}),
        ...(releases ? { releasesKeptPaused: releases } : {}),
        ...(rulePausesAgain.length ? { rulePausesAgain: rulePausesAgain.map((ad) => ({ label: ad.label, rule: (whoPaused(ad) as RulePause).rule?.name ?? null, ruleId: (whoPaused(ad) as RulePause).rule?.id ?? null })) } : {}),
        changes: lines.slice(0, LINES_SHOWN),
        ...(lines.length > LINES_SHOWN ? { moreChanges: lines.length - LINES_SHOWN } : {}),
        ...(holds ? { holds } : {}),
        ...(budgetWords ? { [kind === 'enable' ? 'budgetsResume' : 'budgetsStop']: budgets } : {}),
        ...(kind === 'archive' ? { permanent: PERMANENT } : {}),
        // enable-ads — every ad's highest bid serving again, in its campaign's currency (not only the lines shown).
        ...(kind === 'enable' ? { restartBids: Object.fromEntries(changing.map((ad) => [`${ad.level}:${ad.id}`, { cents: bids.get(`${ad.level}:${ad.id}`) ?? null, currency: ad.campaign.currency }])) } : {}),
        // W4-2 — every ad switched back on starts spending again (a raise, as the limit facts count it); who paused each one,
        // frozen for `execute`; how many only the approver's code switches back on, and then the code itself (stepUp).
        // A Claude request's own pause is as before: a raise the business may let run by its rule, with no code.
        ...(kind === 'enable'
          ? {
            raises: changing.map((ad) => ad.label),
            whoPaused: Object.fromEntries(changing.map((ad) => [`${ad.level}:${ad.id}`, pausedFacts(whoPaused(ad))])),
            needsCode: coded.length,
            // The Owner's code rule (ads-code-rule.ts): lifting someone else's pause is a big door. `needsCode` (the
            // count) keeps it from ever running by rule, whatever the table says.
            ...(coded.length && doorNeedsCode('enable-ads: includePeoplesPauses') ? { stepUp: { what: `switches back on ${notClaudes(coded.length)}`, raises: ['Spend'], needs: STEP_UP_NEEDS, how: PEOPLES_HOW } } : {}),
          }
          : {}),
        basis,
        reach: stored,
        reachNote: changing.length ? reachNote(stored) : 'Nexus only: only a kept-paused hold changes, so nothing is sent to Amazon.',
        warning: kind === 'archive'
          ? `${PERMANENT} To stop an ad for a while, lower its bids (suppress-campaign) or pause it (pause-ads) instead.`
          : kind === 'pause'
          ? 'A real pause: a paused ad serves again only about an hour after enable-ads switches it on. To stop it for a while, lower its bids instead (suppress-campaign): it serves again about a minute after they go back.'
          : 'Spend resumes: these ads compete in auctions again with the bids and budgets shown.'
            + (coded.length ? ` ${coded.length === changing.length ? (coded.length === 1 ? 'No Claude request paused it' : 'No Claude request paused them') : `${coded.length} of them no Claude request paused`} (each line says who did): ${doorNeedsCode('enable-ads: includePeoplesPauses') ? 'approving needs the approver\'s authenticator code' : 'a person approves it, never a rule'}.` : ''),
        ...ruleFacts,
        effect: (effect + holdEffect).trim(),
      },
    },
  }
}

// ── Limits: what may run by the business's rule ───────────────────────────────────────────────────

/**
 * The Claude limits of both tools: the kit's (maxItems 0 — every request waits for a person until he types a number;
 * one change of an ad by rule a day; never an ad an engine also moves) and the kinds of ad it may change by rule.
 */
const STATUS_LIMITS = adKitLimits({ maxItems: 0 }, {
  levels: z.array(z.enum(LEVELS)).max(LEVELS.length).default([...LEVELS])
    .describe('the kinds of ad it may change by rule: campaign, adGroup, target (keywords and product targets), productAd; fewer is tighter'),
})

/** The kinds of ad the business's limits let change by rule: an ad of another kind waits for a person. */
function levelsRefusal(preview: unknown, limits: Record<string, unknown>): string | null {
  const facts = limitFactsOf(preview)
  if (!facts) return null
  const allowed = new Set(Array.isArray(limits.levels) ? (limits.levels as string[]) : LEVELS)
  const kinds = [...new Set(facts.this.entities.map((key) => key.slice(0, key.indexOf(':'))))].filter((level) => !allowed.has(level))
  return kinds.length
    ? `it changes ${kinds.map((level) => LEVEL_WORDS[level as Level]?.[1] ?? level).join(' and ')}, which this tool's limits do not let change by rule (levels); a person decides`
    : null
}

/**
 * archive-ads — C3 for every ad it archives, a paused one too (whose archive stops no spend today, so the kit does not
 * count it as a cut): never a protected product's ads, by rule.
 */
function archiveProtectedRefusal(preview: unknown): string | null {
  const facts = limitFactsOf(preview)
  if (!facts) return null
  for (const scope of Object.values(facts.scopes)) {
    if (scope.limits.protect !== true || !scope.sources.protect) continue
    return `${scope.label}: the ads strategy protects a product it advertises (${strategyWords(scope.sources.protect)}), so archiving its ads waits for a person`
  }
  return null
}

/**
 * enable-ads, W4-2 — an ad no Claude request paused is switched back on only by a person's approval: never by the
 * business's rule, whatever its level and limits — the precedent of
 * build-sp-wizard-campaigns' accepted same-product keyword. That is why no limit lets it: none would ever be read. A
 * preview stored before W4-2 carries no `needsCode` (it could only lift Claude's own pauses then) and is judged as before
 * (claude-rule-simulate re-judges stored previews); one carrying a `stepUp` never runs by rule either way.
 */
function peoplesPauseRefusal(preview: unknown): string | null {
  const n = (preview as { needsCode?: unknown } | null)?.needsCode
  if (typeof n === 'number' && n > 0) return `it switches back on ${notClaudes(n)}: only a person's approval lifts that, never a rule; a person decides`
  return stepUpOf(preview) ? 'approving it needs the approver\'s authenticator code, never a rule; a person decides' : null
}

/**
 * Negative Targeting (PLAN D2) — a request that ends a kept-paused hold (enable-ads releaseKeepPaused, pause-ads
 * keepPaused: false) is a person's decision: never by the business's rule, whatever its level and limits.
 */
function holdReleaseRefusal(preview: unknown): string | null {
  const n = (preview as { releasesKeptPaused?: unknown } | null)?.releasesKeptPaused
  return typeof n === 'number' && n > 0
    ? `it ends the kept-paused hold of ${plural(n, LEVEL_WORDS.target)}: only a person releases a kept-paused keyword, never a rule; a person decides`
    : null
}

/**
 * enable-ads — a restart never brings back a bid above the ads strategy's highest bid where it lands: each ad's highest
 * bid serving again against the band of its scope (an ad group or a campaign takes the safer value across its products).
 */
function restartBidRefusal(preview: unknown): string | null {
  const facts = limitFactsOf(preview)
  if (!facts) return null
  const bids = (preview as { restartBids?: Record<string, { cents?: unknown; currency?: unknown }> } | null)?.restartBids
  if (!bids) return 'the preview does not say which bids serve again; a person decides'
  for (const key of facts.this.entities) {
    const bid = bids[key]
    if (!bid) return `the preview does not say which bid serves again for ${facts.labels[key] ?? key}; a person decides`
    const scope = facts.scopes[facts.entityScopes[key] ?? '']
    const max = scope?.limits.maxBidCents
    if (typeof bid.cents !== 'number' || max == null || bid.cents <= max || !scope.sources.maxBid) continue
    const currency = typeof bid.currency === 'string' ? bid.currency : 'EUR'
    return `${facts.labels[key] ?? key} would serve again with a bid of ${amountLabel(bid.cents, currency)}, above the highest bid ${amountLabel(max, currency)} (${strategyWords(scope.sources.maxBid)}); a person decides`
  }
  return null
}

// ── Running an approved request ───────────────────────────────────────────────────────────────────

/** What is stored NOW for each ad of a change record, in its own shape (the undo guard compares it with `after`). */
async function statusesNow(change: ToolChange): Promise<{ items: StatusItem[] }> {
  const items = ((change.after as { items?: StatusItem[] } | null)?.items) ?? []
  const ids = (level: Level) => items.filter((i) => i.level === level).map((i) => i.id)
  const [campaigns, groups, targets, ads] = await Promise.all([
    ids('campaign').length ? prisma.campaign.findMany({ where: { id: { in: ids('campaign') } }, select: { id: true, status: true } }) : [],
    adGroupStatuses(ids('adGroup')),
    ids('target').length ? prisma.adTarget.findMany({ where: { id: { in: ids('target') } }, select: { id: true, status: true } }) : [],
    ids('productAd').length ? prisma.adProductAd.findMany({ where: { id: { in: ids('productAd') } }, select: { id: true, status: true } }) : [],
  ])
  const now = new Map<string, string>()
  for (const [level, rows] of [['campaign', campaigns], ['adGroup', groups], ['target', targets], ['productAd', ads]] as const) {
    for (const r of rows as Array<{ id: string; status: unknown }>) now.set(`${level}:${r.id}`, String(r.status))
  }
  return { items: items.map((i) => ({ ...i, status: now.get(`${i.level}:${i.id}`) ?? 'NOT_FOUND' })) }
}

/** The arguments that name these ads again (an undo asks the other tool for exactly them). */
function argsOf(items: StatusItem[]): Record<string, unknown> {
  const of = (level: Level) => items.filter((i) => i.level === level).map((i) => i.id)
  const productAds = items.filter((i) => i.level === 'productAd').map((i) => ({ adGroupId: i.adGroupId ?? '', product: i.product ?? '' }))
  return {
    ...(of('campaign').length ? { campaignIds: of('campaign') } : {}),
    ...(of('adGroup').length ? { adGroupIds: of('adGroup') } : {}),
    ...(of('target').length ? { targetIds: of('target') } : {}),
    ...(productAds.length ? { productAds } : {}),
  }
}

/**
 * C2 + Negative Targeting — undo of a pause: enable-ads for what it paused (with releaseKeepPaused when it kept them
 * paused: the release of its own hold); a request that only KEPT paused ones paused is undone by ending those holds
 * (pause-ads keepPaused: false), and one that only ended holds by keeping them paused again.
 */
const PAUSE_UNDO: ToolUndo = {
  current: statusesNow,
  request(change) {
    const items = ((change.before as { items?: StatusItem[] } | null)?.items) ?? []
    const paused = items.filter((i) => i.status === 'ENABLED' && !i.holdOnly)
    if (paused.length) return { tool: TOOL.enable, args: { ...argsOf(paused), ...(paused.some((i) => i.kept) ? { releaseKeepPaused: true } : {}), why: 'undo of a pause' } }
    // Polish M3 — only the end of a hold changed: the old end back (one end per undo: the page's rows are one step each).
    const ends = items.filter((i) => i.holdOnly && i.kept && i.endOnly)
    if (ends.length) {
      const before = ends[0].keptUntilBefore ?? null
      const same = ends.filter((i) => (i.keptUntilBefore ?? null) === before)
      return { tool: TOOL.pause, args: { ...argsOf(same), keepPaused: true, ...(before ? { keepUntil: before } : {}), why: `undo: kept paused ${before ? `until ${before.slice(0, 10)}` : 'always'} again` } }
    }
    const kept = items.filter((i) => i.holdOnly && i.kept)
    if (kept.length) return { tool: TOOL.pause, args: { ...argsOf(kept), keepPaused: false, why: 'undo of a hold: they stay paused, no longer kept paused' } }
    const ended = items.filter((i) => i.holdOnly && i.released)
    if (ended.length) return { tool: TOOL.pause, args: { ...argsOf(ended), keepPaused: true, why: 'undo of a hold ended: kept paused again' } }
    return { refusal: 'This change does not record the ads it changed.' }
  },
}

/**
 * C2 + Negative Targeting — undo of an enable: pause-ads for what it switched on (kept paused again when every one of
 * them was released from a hold). A request that only ended the hold of ads Amazon already served has nothing to put
 * back: they run as they did.
 */
const ENABLE_UNDO: ToolUndo = {
  current: statusesNow,
  request(change) {
    const items = ((change.before as { items?: StatusItem[] } | null)?.items) ?? []
    const enabled = items.filter((i) => i.status === 'PAUSED' && !i.holdOnly)
    if (enabled.length) return { tool: TOOL.pause, args: { ...argsOf(enabled), ...(enabled.every((i) => i.released) ? { keepPaused: true } : {}), why: 'undo of an enable' } }
    if (items.some((i) => i.holdOnly)) return { refusal: 'This change only ended the kept-paused hold of ads Amazon already served: there is nothing to put back. To keep one paused again, ask pause-ads with keepPaused: true.' }
    return { refusal: 'This change does not record the ads it changed.' }
  },
}

/** W4-2 — frozen who-paused facts in words, for a refusal: "a person in Nexus (user:…, 2026-10-07 09:00 UTC)". */
function factsWords(f: Record<string, unknown> | undefined): string {
  if (!f) return 'no one the approver saw'
  const at = typeof f.at === 'string' ? when(new Date(f.at)) : null
  switch (f.by) {
    case 'claude': return `Claude request ${String(f.approvalId)}${at ? ` (${at})` : ''}`
    case 'amazon': return `Claude request ${String(f.approvalId)}, then changed at Amazon`
    case 'person': return `a person in Nexus (${String(f.actor)}${at ? `, ${at}` : ''})`
    case 'rule': return `${f.rule === 'engine' ? 'a Nexus engine' : 'a Nexus rule'} (${String(f.actor)}${at ? `, ${at}` : ''}${f.rule === 'engine' ? '' : `; the rule ${f.rule === 'deleted' ? 'deleted' : String(f.rule)}`})`
    case 'unrecorded': return `a writer Nexus did not record${at ? ` (${at})` : ''}`
    default: return 'someone at Amazon (Seller Central), with no Nexus record'
  }
}

/**
 * W4-2 — `execute` of an enable: was each ad still paused by whom the approver saw? A status change Nexus recorded since
 * (anyone's) refuses the request, naming the ad, who paused it then and who now. An approval stored before W4-2 carries
 * no `whoPaused`: its basis holds the Claude pause it lifts, as before.
 */
function whoPausedMoved(approvedPreview: unknown, fresh: ToolResult, changing: Ad[]): string | null {
  const then = (approvedPreview as { whoPaused?: Record<string, Record<string, unknown>> } | null)?.whoPaused
  const now = fresh.ok ? (fresh.preview as { whoPaused?: Record<string, Record<string, unknown>> } | undefined)?.whoPaused : undefined
  if (!then || !now) return null
  for (const ad of changing) {
    const key = `${ad.level}:${ad.id}`
    if (!(key in then) || canonical(then[key]) === canonical(now[key])) continue
    return `Not run: the status of ${ad.label} changed after it was approved: it was paused by ${factsWords(then[key])}, and now by ${factsWords(now[key])}. Ask for it again with the ads as they are now.`
  }
  return null
}

async function runApproved(kind: Kind, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  // PB-5a — a playbook build that stopped is marked FAILED (with what it made) before its campaigns are archived: the
  // dry run only names them.
  if (kind === 'archive' && typeof args.buildRunId === 'string' && args.buildRunId) {
    const { settleStoppedBuild } = await import('../../advertising/ads-playbook/build.js')
    await settleStoppedBuild(args.buildRunId)
    // B-1 — and so is a Replicate run Claude asked for that stopped.
    const { settleStoppedReplicates } = await import('../../advertising/ads-blueprint-apply.service.js')
    await settleStoppedReplicates({ applicationId: args.buildRunId })
  }
  const { result: fresh, changing, holdOnly, keepUntil } = await decide(kind, args, ctx)
  // W4-2 — who paused each ad, as the approver saw it: a status change recorded since refuses it, in words.
  const moved = kind === 'enable' ? whoPausedMoved(ctx.approvedPreview, fresh, changing) : null
  if (moved) return notRun(moved)
  const refusal = recheck(ctx, fresh, kind === 'enable' ? ['totals', 'basis', 'whoPaused'] : ['totals', 'basis'])
  if (refusal) return notRun(refusal)
  const p = fresh.preview as { reach: StoredReach; effect: string; needsCode?: number; releasesKeptPaused?: number }
  const coded = kind === 'enable' ? p.needsCode ?? 0 : 0
  // Negative Targeting — ending a kept-paused hold is a person's decision: never by rule (withinLimits refuses it; this is
  // the last door), and the mutation layer's lock honours the release only for a person (run.manual).
  if ((p.releasesKeptPaused ?? 0) > 0 && ctx.decidedVia === 'auto') {
    return notRun(`Not run: it ends the kept-paused hold of ${plural(p.releasesKeptPaused!, LEVEL_WORDS.target)}, which a person decides, never a rule. Ask for it again; a person approves it.`)
  }
  // AA-W2-6 — a run the business's rule decided says so in the ads audit (approvedRun).
  const said = String(args.why ?? '').trim()
    || (kind === 'pause' ? 'a real pause' : kind === 'archive' ? 'archived for good' : coded ? `switching back on what no Claude request paused, approved by a person${doorNeedsCode('enable-ads: includePeoplesPauses') ? ' with their authenticator code' : ''}` : 'switching back on what Claude paused')
  const run = approvedRun(ctx, said)
  if ('refusal' in run) return notRun(`Not run: ${run.refusal}.`)
  // W4-2 — a pause no Claude request made is lifted only by a person: never by rule (withinLimits refuses it, so the rule
  // cannot schedule it; this is the last door), and with their code where the fresh dry run's stepUp asks it (the
  // Owner's code rule: a big door; its line is off since 2026-10-12).
  if (coded) {
    const ads = notClaudes(coded)
    if (ctx.decidedVia === 'auto') return notRun(`Not run: it switches back on ${ads}, which ${doorNeedsCode('enable-ads: includePeoplesPauses') ? 'needs a person\'s authenticator code' : 'a person decides'}, never a rule. Ask for it again; a person approves it.`)
    const gate = await codeGate(ctx, fresh.preview)
    if ('refusal' in gate) return notRun(gate.refusal)
  }
  const { to } = MOVE[kind]
  // A pause or an archive carries `letsGo`: it lets go of spend, so a halt does not hold it at Amazon's door either
  // (isLetGoWrite), and the worker sends an archive as Amazon's delete operation.
  const common = { actor: run.actor, reason: run.reason, changeSetId: run.changeSetId, manual: run.manual, ...(kind !== 'enable' ? { letsGo: true } : {}) }
  // Negative Targeting — the hold a pause asks for (keepPaused), and the release an enable asks for (releaseKeepPaused).
  const keep = kind === 'pause' && args.keepPaused === true ? { until: keepUntil, reason: said } : null
  const failed: string[] = []
  const done = new Set<string>()
  for (const ad of changing) {
    // W4-11 — a Sponsored Brands / Display campaign's or keyword's / target's on/off state goes to its own endpoint. P2b —
    // and a Sponsored Display ad group's and product ad's, archive included.
    // One that could not be saved is a refused one: the loop goes on, and the record keeps what did change (this is an Undo's loop too).
    const write = (): Promise<MutationOutcome> => {
      if (ad.level === 'campaign') return updateCampaignWithSync({ campaignId: ad.id, patch: { status: to }, ...common, confirmOwnLimits: run.confirmOwnLimits, allowSbSd: true })
      if (ad.level === 'adGroup') return updateAdGroupWithSync({ adGroupId: ad.id, patch: { status: to }, ...common, confirmOwnLimits: run.confirmOwnLimits, allowSbSd: true })
      if (ad.level === 'target') {
        return updateAdTargetWithSync({
          adTargetId: ad.id, patch: { status: to }, ...common, confirmOwnLimits: run.confirmOwnLimits, allowSbSd: true,
          // A pause that keeps it paused asks the gate first: a refused pause leaves no hold behind (nothing written).
          ...(keep ? { keepPaused: keep, askGate: true } : {}),
          ...(kind === 'enable' && ad.hold ? { releaseKeptPaused: true } : {}),
        })
      }
      return updateProductAdWithSync({ productAdId: ad.id, status: to, ...common, allowSbSd: true })
    }
    const out = await orNotSent(write())
    if (!out.ok) failed.push(`${ad.label} (${out.error ?? 'refused'})`)
    else done.add(ad.id)
  }
  // Negative Targeting — a hold changed alone (Nexus only): kept paused from now, or its hold ended.
  for (const ad of holdOnly) {
    const out = await orNotSent(updateAdTargetWithSync({
      adTargetId: ad.id, patch: keep ? { status: 'PAUSED' } : {}, actor: run.actor, reason: run.reason, changeSetId: run.changeSetId, manual: run.manual,
      ...(keep ? { keepPaused: keep } : { releaseKeptPaused: true }),
    }))
    // A release no person made changes nothing: the lock's rule (a person releases a hold), said, not counted as done.
    if (!out.ok || out.error === 'no_changes') failed.push(`${ad.label} (${out.ok ? 'only a person releases a kept-paused hold' : out.error ?? 'refused'})`)
    else done.add(ad.id)
  }
  const items = [
    ...changing.map((ad) => itemOf(ad, kind === 'pause' && keep && ad.level === 'target' ? { kept: true } : kind === 'enable' && ad.hold ? { released: true } : {})),
    ...holdOnly.map((ad) => itemOf(ad, keep
      // Polish M3 — a hold that already held changed only its end: its Undo puts the old end back.
      ? { holdOnly: true, kept: true, ...(ad.hold ? { endOnly: true as const, keptUntilBefore: ad.hold.until?.toISOString() ?? null } : {}) }
      : { holdOnly: true, released: true })),
  ].filter((i) => done.has(i.id) || !failed.length)
  const change = { before: { changeSetId: run.changeSetId, items }, after: await statusesNow({ before: null, after: { items } }) }
  const ran = changing.filter((ad) => done.has(ad.id)).length
  const data = {
    [kind === 'pause' ? 'paused' : kind === 'enable' ? 'enabled' : 'archived']: ran,
    ...(keep ? { keptPaused: changing.filter((ad) => ad.level === 'target' && done.has(ad.id)).length + holdOnly.filter((ad) => done.has(ad.id)).length } : {}),
    ...(holdOnly.length && !keep ? { holdsEnded: holdOnly.filter((ad) => done.has(ad.id)).length } : {}),
    failed: failed.length,
    reach: p.reach,
    changeSetId: run.changeSetId,
    note: queuedNote(run, 'each change'),
  }
  if (failed.length) {
    const what = kind === 'pause' ? 'paused' : kind === 'enable' ? 'switched on' : 'archived'
    if (!done.size) return { ok: false, data, error: `Not run: ${plural(failed.length, ['change', 'changes'])} refused by the write — ${named(failed)}. Everything stays as it was.` }
    return { ok: false, data, change, error: `Partly run: ${ran} ${what}, ${failed.length} refused by the write — ${named(failed)}. The rest stays as it was${kind === 'archive' ? '' : '; undo-change puts back what ran'}.` }
  }
  return { ok: true, data, change }
}

// ── The tools ─────────────────────────────────────────────────────────────────────────────────────

const idList = (what: string) => z.array(z.string().trim().min(1).max(64)).max(MAX_ADS).optional().describe(what)

const STATUS_INPUT = z.object({
  campaignIds: idList('campaigns: Nexus campaign ids (campaignId in ad-campaigns)'),
  adGroupIds: idList('ad groups: Nexus ad group ids (adGroupId in ad-targets)'),
  targetIds: idList('keywords and product targets: Nexus target ids (targetId in ad-targets)'),
  productAds: z.array(z.object({
    adGroupId: z.string().trim().min(1).max(64).describe('the ad group the ad is in (adGroupId in ad-targets)'),
    product: z.string().trim().min(1).max(64).describe('the SKU or ASIN the ad advertises'),
  })).max(MAX_ADS).optional().describe('product ads, each named by its ad group and the SKU or ASIN it advertises'),
  why: z.string().trim().max(300).optional().describe('why, in a sentence: shown to the person who approves it and kept in the ads audit'),
})
/** pause-ads, Negative Targeting — keep each keyword and product target paused (or end the hold of one kept paused). */
const PAUSE_INPUT = STATUS_INPUT.extend({
  keepPaused: z.boolean().optional()
    .describe('true: also KEEP each keyword and product target paused — no rule, engine, the ads brain or Claude by rule may switch it '
      + 'back on; only a person releases it (enable-ads releaseKeepPaused). One already paused gets the hold alone (Nexus only). false: '
      + 'end the hold of one kept paused (it stays paused) — a person decides, never a rule. Absent: a plain pause'),
  keepUntil: z.string().trim().max(40).nullable().optional()
    .describe('with keepPaused: true — until when it is kept paused (an ISO date, e.g. 2026-12-31); null or absent: always'),
})
/** enable-ads, W4-2 — may also lift a pause no Claude request made, asked for in so many words. pause-ads takes no such option. */
const ENABLE_INPUT = STATUS_INPUT.extend({
  releaseKeepPaused: z.boolean().optional()
    .describe('true: also switch on a keyword or product target that is KEPT paused (pause-ads keepPaused): the preview says who keeps '
      + 'it and since when, the hold ends and it spends again; a person approves it, never a rule. One Amazon already serves (switched on '
      + 'outside Nexus) has its hold ended alone. Default false: a kept-paused one is refused by name'),
  includePeoplesPauses: z.boolean().optional()
    .describe('true: also switch back on an ad no Claude request paused: a person, in Nexus or at Amazon (Seller Central), a writer Nexus '
      + "did not record, or a Nexus rule that is off or deleted now; the preview says who paused each and when, and a person approves it "
      + '(never by rule). A pause of a rule still on is refused (switch the rule off first); one of an engine that is no '
      + 'rule too. Default false: only what a Claude request paused'),
})
/** archive-ads also names a playbook build's campaigns at once (PB-5a: the undo of apply-ads-playbook op build). */
const ARCHIVE_INPUT = STATUS_INPUT.extend({
  buildRunId: z.string().trim().min(1).max(64).optional()
    .describe('a build (the applicationId apply-ads-playbook, build-sp-wizard-campaigns or replicate-ad-structure answered): every campaign it made that is not archived yet; refused while it runs'),
})

const pauseAds: AgentTool = {
  name: TOOL.pause,
  title: 'Pause Amazon ads',
  input: PAUSE_INPUT,
  requires: [F.adsCampaignsManage, FIELDS.financialsAdspendView],
  category: 'advertising',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  strategyBound: 'amazon-ads',
  requiresApprovalDefault: true,
  openWorld: true,
  reversibility: 'full',
  maxClaudeTrust: 'auto',
  limits: STATUS_LIMITS,
  withinLimits: (preview, limits) => holdReleaseRefusal(preview) ?? ruleRefusal(preview, limits) ?? levelsRefusal(preview, limits),
  undo: PAUSE_UNDO,
  description:
    `Pause Amazon Sponsored Products and Sponsored Display ads for real: campaigns, ad groups, keywords and product targets (Display: its targets), or product ads, and Sponsored Brands campaigns, keywords and targets (up to ${MAX_ADS} `
    + 'in one request). Only when a real pause is meant: a paused ad serves again about an hour after it is switched back '
    + 'on. To stop an ad for a while, lower its bids instead (suppress-campaign, or a lower bid): it serves again about a '
    + 'minute after they go back. A person approves it in Nexus, unless the business lets it run by its rule inside its '
    + 'limits and the ads strategy. The preview lists each ad from Enabled to Paused, what a paused campaign or ad group '
    + 'holds, the daily budget that stops, where it lands (live at Amazon or sandbox) and each limit with where it comes '
    + 'from. Refused, and not queued, when an ad is not found, archived, a draft, a negative (retire-negatives) or of a kind Nexus does not change (a Sponsored Brands ad group or product ad, Amazon DSP), or when '
    + 'Amazon\'s write gate would refuse it (a halt does not block a pause: it only lets go). enable-ads (or undo-change) '
    + 'switches them back on. keepPaused: true KEEPS each keyword and product target paused (keepUntil: a date, or always): no rule, '
    + 'engine, the ads brain or Claude by rule switches it back on, only a person releases it (enable-ads with releaseKeepPaused); '
    + 'one already paused gets the hold alone, in Nexus only. keepPaused: false on one kept paused ends its hold and leaves it paused '
    + '(a person decides, never a rule).',
  async handler(args, ctx) {
    return (await decide('pause', args, ctx)).result
  },
  async execute(args, ctx) {
    return runApproved('pause', args, ctx)
  },
}

const enableAds: AgentTool = {
  name: TOOL.enable,
  title: 'Switch paused Amazon ads on',
  input: ENABLE_INPUT,
  requires: [F.adsCampaignsManage, FIELDS.financialsAdspendView],
  category: 'advertising',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  strategyBound: 'amazon-ads',
  requiresApprovalDefault: true,
  openWorld: true,
  reversibility: 'full',
  maxClaudeTrust: 'auto',
  limits: STATUS_LIMITS,
  withinLimits: (preview, limits) => peoplesPauseRefusal(preview) ?? holdReleaseRefusal(preview) ?? ruleRefusal(preview, limits) ?? levelsRefusal(preview, limits) ?? restartBidRefusal(preview),
  undo: ENABLE_UNDO,
  description:
    `Switch paused Amazon Sponsored Products and Sponsored Display ads back on: campaigns, ad groups, keywords and product targets (Display: its targets), or product ads, and Sponsored Brands campaigns, keywords and targets `
    + `(up to ${MAX_ADS}). By default only what a Claude request paused (pause-ads). With includePeoplesPauses: true, also an `
    + 'ad no Claude request paused — a person, in Nexus or at Amazon (Seller Central), a writer Nexus did not record, or a '
    + 'Nexus rule that is off or deleted now: the preview says who paused it and when, and a person approves it (or the '
    + 'person who asked confirms it in Claude when the business set it so); it never runs by rule. Never while the Nexus rule that paused it is still on (it would pause it again: the '
    + 'refusal names the rule to switch off first), nor an engine\'s pause. An archived ad cannot be switched on at all '
    + '(Amazon\'s rule). Spend resumes: the preview lists each ad from Paused to Enabled, who paused it, the daily budget and '
    + 'the highest bid that serve again, this month\'s forecast where a monthly cap is set, and where it lands. A person '
    + 'approves it in Nexus, unless the business lets it run by its rule inside its limits and the ads strategy (only what a '
    + 'Claude request paused). Refused, and not queued, when Amazon\'s write gate would refuse it (a halt stops an enable). '
    + 'pause-ads (or undo-change) pauses them again. A keyword or product target KEPT paused (pause-ads keepPaused, the Negative '
    + 'Targeting page) is refused by name unless asked with releaseKeepPaused: true: the preview says who keeps it and since when, '
    + 'the hold ends and it spends again, and a person approves it, never a rule.',
  async handler(args, ctx) {
    return (await decide('enable', args, ctx)).result
  },
  async execute(args, ctx) {
    return runApproved('enable', args, ctx)
  },
}

const archiveAds: AgentTool = {
  name: TOOL.archive,
  title: 'Archive Amazon ads for good',
  input: ARCHIVE_INPUT,
  requires: [F.adsCampaignsManage, FIELDS.financialsAdspendView],
  category: 'advertising',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  strategyBound: 'amazon-ads',
  requiresApprovalDefault: true,
  openWorld: true,
  // Amazon cannot switch an archived ad on again: nothing puts it back.
  reversibility: 'none',
  maxClaudeTrust: 'auto',
  limits: STATUS_LIMITS,
  withinLimits: (preview, limits) => ruleRefusal(preview, limits) ?? levelsRefusal(preview, limits) ?? archiveProtectedRefusal(preview),
  description:
    `Archive Amazon Sponsored Products and Sponsored Display ads for good: campaigns, ad groups, keywords and product targets (Display: its targets), or product ads (up `
    + `to ${MAX_ADS}), enabled or paused. PERMANENT: Amazon cannot switch an archived ad on again (its API calls this `
    + 'delete); reports keep its history, and to advertise it again a new one is created. Only when it is meant for good: '
    + 'to stop an ad for a while lower its bids (suppress-campaign), for a real pause use pause-ads. A person approves it in '
    + 'Nexus, unless the business lets it run by its rule inside its limits and the ads strategy (by default nothing is '
    + 'archived by rule, and the advice is to keep it that way). The preview lists each ad, what a campaign or ad group '
    + 'holds that stops with it, the daily budget that stops, and where it lands. Refused, and not queued, when an ad is '
    + 'not found, a draft, a negative (retire-negatives retires one) or not Sponsored Products or Display, or when Amazon\'s write gate would refuse it (a halt does not block an '
    + 'archive: it only lets go). buildRunId names every campaign a build (apply-ads-playbook, build-sp-wizard-campaigns) or a Replicate run (replicate-ad-structure) made. It cannot be undone.',
  async handler(args, ctx) {
    return (await decide('archive', args, ctx)).result
  },
  async execute(args, ctx) {
    return runApproved('archive', args, ctx)
  },
}

export const ADS_STATUS_TOOLS: AgentTool[] = [pauseAds, enableAds, archiveAds]
