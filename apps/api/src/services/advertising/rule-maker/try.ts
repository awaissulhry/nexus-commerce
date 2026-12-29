/**
 * The test of a rule that is not saved (POST /advertising/rule-maker/try): what it would change now, and why the others
 * stay. It is not a second engine: the contexts, the scope, the translation, the first part that fits and the handler in
 * its dry run are the engine's own (ads-rule-preview.service.ts runDraftPreview; try-terms.ts for the two kinds that read
 * searches). This file only turns their answers into one shape for the page, for all seven kinds. Nothing is written.
 *
 * It runs while a person types, so the numbers are kept for a minute (remember.ts) and the handler works out the lines with
 * the most spend first, up to MOST_WORKED_OUT; `fits` still counts every one of them.
 */
import { RULE_KINDS, type RuleKind, type RulePlaceKey, type RuleStay, type RuleTryAnswer, type RuleTryInput, type RuleTryRefused, type RuleTryRow } from '@nexus/shared/ads-rule-maker'
import prisma from '../../../db.js'
import { brainOwnedCampaignIds } from '../bid-brain/live.js'
import { labelFor } from '../bid-grid.service.js'
import { changesBids } from '../bid-rules/pure.js'
import { maybeTranslateAdsRule, isBudgetRuleOfAnyShape } from '../ads-rule-adapter.service.js'
import { PLACEMENT_PRODUCT, PLACEMENT_REST, PLACEMENT_TOP } from '../ads-placement-math.js'
import { runDraftPreview } from '../ads-rule-preview.service.js'
import { campaignsReachedBy, type ReachRule } from '../ads-rule-reach.service.js'
import { fieldValue, missesOf, readChecks, readsOf } from './reads.js'
import { remember } from './remember.js'
import { tryTerms } from './try-terms.js'

export const MOST_WORKED_OUT = 300
export const MOST_ROWS = 200
const AT_ONCE = 12

interface Ctx {
  marketplace: string | null
  campaign: { id: string; name: string; [k: string]: unknown }
  adTarget?: { id: string; [k: string]: unknown }
}
type Spec = { slug: RuleKind; handler: string; days: number | null; defaultDays: number; contexts: (days: number) => Promise<unknown[]>; target: boolean; also: Array<{ key: string; field: string }> }

const evaluator = () => import('../../../jobs/advertising-rule-evaluator.job.js')
/** A share or search context names its campaign by id only; the pipeline and the page want the name too. */
async function withNames(contexts: ReadonlyArray<{ campaign?: { id?: string } }>): Promise<unknown[]> {
  const ids = [...new Set(contexts.flatMap((c) => (c.campaign?.id ? [c.campaign.id] : [])))]
  const names = new Map((await prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]))
  return contexts.flatMap((c) => (c.campaign?.id ? [{ ...c, campaign: { ...c.campaign, name: names.get(c.campaign.id) ?? '' } }] : []))
}
const SPECS: Readonly<Partial<Record<RuleKind, Spec>>> = {
  bid: { slug: 'bid', handler: 'bid_apply', days: 14, defaultDays: 14, target: true, contexts: async (d) => (await evaluator()).buildTargetPerformanceContexts(d), also: [{ key: 'ACOS', field: 'adTarget.acos' }, { key: 'Clicks', field: 'adTarget.clicks' }] },
  sov: { slug: 'sov', handler: 'bid_apply', days: null, defaultDays: 30, target: true, contexts: async () => withNames(await (await evaluator()).buildSovBidContexts() as never), also: [{ key: 'Share of Voice', field: 'adTarget.sovPct' }] },
  'keyword-tracker': { slug: 'keyword-tracker', handler: 'bid_apply', days: null, defaultDays: 30, target: true, contexts: async () => withNames(await (await evaluator()).buildKeywordRankBidContexts() as never), also: [{ key: 'Search Volume', field: 'adTarget.searchVolume' }] },
  budget: { slug: 'budget', handler: 'budget_apply', days: 7, defaultDays: 7, target: false, contexts: async (d) => (await evaluator()).buildCampaignBudgetContexts(d), also: [{ key: 'Budget Utilization', field: 'campaign.budgetUtilization' }] },
  placement: { slug: 'placement', handler: 'placement_apply', days: 7, defaultDays: 7, target: false, contexts: async (d) => (await evaluator()).buildCampaignBudgetContexts(d), also: [] },
}

/** The keywords as a rule about share or about searches sees them, each campaign with its name (bid-rules/preview.ts tests a saved one with them). */
export const rankContexts = (slug: 'sov' | 'keyword-tracker'): Promise<unknown[]> => SPECS[slug]!.contexts(30)

const PLACE: Readonly<Record<string, RulePlaceKey>> = { [PLACEMENT_TOP]: 'tos', [PLACEMENT_REST]: 'ros', [PLACEMENT_PRODUCT]: 'pdp' }
const PAIR = /^€?([\d.]+)[¢%]?\s*→\s*€?([\d.]+)[¢%]?$/
/** The engine's names for "this one is low on purpose". */
const LOW = new Set(['suppressed_flag', 'suppressed_by_bid', 'campaign_suppressed', 'held-low'])

export const kindOfDraft = (actions: unknown): RuleKind | null => {
  const type = Array.isArray(actions) ? (actions[0] as { type?: unknown } | undefined)?.type : null
  return RULE_KINDS.find((k) => k === type) ?? null
}
const listOf = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v : [])
export const marketOf = (scope: string | null | undefined): string | null => (scope && scope !== 'all' ? scope : null)

export async function tryRule(input: RuleTryInput): Promise<RuleTryAnswer | RuleTryRefused> {
  const kind = kindOfDraft(input.actions)
  if (!kind) return { ok: false, error: 'Not a rule of one of the seven kinds.' }
  if (kind === 'keyword-harvesting' || kind === 'negative-targeting') return tryTerms(kind, input)
  const spec = SPECS[kind]!
  const a0 = input.actions[0] as Record<string, unknown>
  const picked = listOf(a0.campaigns).map((c) => String(c.id ?? '')).filter(Boolean)
  const market = marketOf(input.scopeMarketplace)
  const nothing = { ...emptyAnswer(kind, spec.days), rows: [] }
  if (!picked.length) return nothing

  const translated = maybeTranslateAdsRule({ id: 'try', actions: input.actions, conditions: input.conditions })
  if (!translated) return { ok: false, error: 'This rule cannot be tested.' }
  if (translated.untranslatable?.length) return { ok: false, error: 'A check has no number behind it.', metrics: translated.untranslatable }
  const parts = readChecks(input.conditions, translated.blocks ?? [])

  let readAt = Date.now()
  const spendOf = (c: Ctx) => Number(fieldValue(c, spec.target ? 'adTarget.spendCents' : 'campaign.spendCents') ?? 0)
  const run = await runDraftPreview<Ctx>({ actions: input.actions, conditions: input.conditions, scopeMarketplace: input.scopeMarketplace }, {
    slug: spec.slug, handler: spec.handler, defaultWindowDays: spec.defaultDays,
    // Pause and Start have handlers of their own, as in the engine.
    ...(spec.handler === 'bid_apply' ? { handlerOf: (a: Record<string, unknown>) => String(a.type ?? 'bid_apply') } : {}),
    buildContexts: async (days) => {
      const got = await remember(`${kind === 'placement' ? 'budget' : kind}|${days}`, () => spec.contexts(days))
      readAt = got.at
      return got.value
    },
    ...(spec.target ? { entityId: (c: Ctx) => ({ key: 'adTargetId', value: c.adTarget!.id }) } : {}),
    work: { most: MOST_WORKED_OUT, atOnce: AT_ONCE, first: (a, b) => spendOf(b) - spendOf(a) },
  })
  if (!run.ok) return { ok: false, error: 'This rule cannot be tested.', ...(run.untranslatable ? { metrics: run.untranslatable } : {}) }

  const fits = run.matched ?? []
  const [counts, facts, plans, others, schedules, weeks, noSource] = await Promise.all([
    countsOf(kind, picked),
    rowFacts(run.settled.map((s) => s.ctx), spec),
    kind === 'placement' ? governed(run.settled.map((s) => s.ctx.campaign.id)) : new Set<string>(),
    otherRules(kind, picked, market, input.ruleId ?? null),
    kind === 'budget' ? schedulesOn(picked) : 0,
    kind === 'sov' ? shareWeeks() : [],
    kind === 'keyword-tracker' ? sourceless(parts.flat().map((c) => c.metric!)) : null,
  ])
  const limits = limitsOf(a0, kind)
  const rows: RuleTryRow[] = run.settled.map((s) => rowOf(s, { kind, spec, parts, facts, plans, limits, conditions: input.conditions }))
  const change = rows.filter((r) => !r.stays), stay = rows.filter((r) => r.stays)
  const size = (r: RuleTryRow) => (r.pauses ? Infinity : Math.abs((r.nextCents ?? r.nextPct ?? 0) - (r.nowCents ?? r.nowPct ?? 0)))
  change.sort((a, b) => size(b) - size(a) || a.name.localeCompare(b.name))
  const listed = [...change.slice(0, MOST_ROWS), ...stay.slice(0, Math.max(0, MOST_ROWS - change.length))]
  const sum = (field: string) => fits.reduce((n, c) => n + Number(fieldValue(c, field) ?? 0), 0)
  const at = spec.target ? 'adTarget' : onePlace(parts) ? `placement.${onePlace(parts)}` : 'campaign'
  return {
    ...nothing,
    readAt: new Date(readAt).toISOString(), days: spec.days == null ? null : run.census.windowDays,
    total: counts.total, low: counts.low, seen: run.census.measurable, inMarket: run.census.inScope, fits: run.census.matched, workedOut: rows.length,
    changes: change.length, stays: stay.length, noAnswer: stay.filter((r) => r.stays === 'noAnswer').length, asks: change.filter((r) => r.pauses).length,
    spendCents: sum(`${at}.spendCents`), salesCents: sum(`${at}.salesCents`),
    misses: missesOf(run.unmatched ?? [], parts), rows: listed, more: run.census.matched - listed.length, others, schedules, weeks, noSource,
  }
}

export function emptyAnswer(kind: RuleKind, days: number | null): RuleTryAnswer {
  return {
    ok: true, kind, readAt: new Date().toISOString(), days, total: 0, seen: 0, inMarket: 0, fits: 0, workedOut: 0, changes: 0, stays: 0, noAnswer: 0, asks: 0, low: 0,
    spendCents: 0, salesCents: 0, misses: [], rows: [], more: 0, others: [], schedules: 0, weeks: [], noSource: null,
  }
}

/** Every check reads the same one place: then the money of these lines is that place's money. */
const onePlace = (parts: ReturnType<typeof readChecks>): string | null => {
  const scopes = new Set(parts.flat().map((c) => c.scope ?? 'campaign'))
  return scopes.size === 1 && !scopes.has('campaign') ? [...scopes][0]! : null
}

interface Limits { min: number | null; max: number | null }
const number = (v: unknown): number | null => { const n = typeof v === 'number' ? v : v == null || String(v).trim() === '' ? NaN : Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null }
function limitsOf(a0: Record<string, unknown>, kind: RuleKind): Limits {
  const [lo, hi] = kind === 'budget' ? ['budgetFloor', 'budgetCeiling'] : kind === 'placement' ? ['placeFloor', 'placeCeiling'] : ['bidFloor', 'bidCeiling']
  return { min: number(a0[lo!]), max: number(a0[hi!]) }
}

interface Facts { targets: Map<string, { name: string; campaign: string }>; brain: ReadonlySet<string>; locked: ReadonlySet<string> }
/** The words of a keyword, and what else decides about its campaign. */
async function rowFacts(ctxs: readonly Ctx[], spec: Spec): Promise<Facts> {
  const campaigns = [...new Set(ctxs.map((c) => c.campaign.id))], targets = spec.target ? ctxs.map((c) => c.adTarget!.id) : []
  if (!campaigns.length) return { targets: new Map(), brain: new Set(), locked: new Set() }
  const pinned = spec.target ? { pinBids: true } : spec.slug === 'budget' ? { pinBudget: true } : { pinPlacement: true }
  const [found, brain, closed] = await Promise.all([
    targets.length ? prisma.adTarget.findMany({ where: { id: { in: targets } }, select: { id: true, kind: true, expressionType: true, expressionValue: true, adGroup: { select: { campaign: { select: { name: true } } } } } }) : [],
    spec.target ? brainOwnedCampaignIds(campaigns) : new Set<string>(),
    prisma.campaign.findMany({ where: { id: { in: campaigns }, OR: [{ liveBidWritesEnabled: false }, pinned] }, select: { id: true } }),
  ])
  return {
    targets: new Map(found.map((t): [string, { name: string; campaign: string }] => [t.id, { name: labelFor(t.expressionValue, t.kind || 'UNKNOWN', t.expressionType || 'UNKNOWN').label, campaign: t.adGroup?.campaign?.name ?? '' }])),
    brain, locked: new Set(closed.map((c) => c.id)),
  }
}

type Settled = Awaited<ReturnType<typeof runDraftPreview<Ctx>>>['settled'][number]
function rowOf(s: Settled, k: { kind: RuleKind; spec: Spec; parts: ReturnType<typeof readChecks>; facts: Facts; plans: ReadonlySet<string>; limits: Limits; conditions: unknown }): RuleTryRow {
  const { ctx, action, res } = s, out = res?.output ?? {}
  const t = ctx.adTarget ? k.facts.targets.get(ctx.adTarget.id) : undefined
  const place = k.kind === 'placement' ? PLACE[String(out.placement ?? action.placement ?? '')] : undefined
  const base: RuleTryRow = {
    id: place ? `${ctx.campaign.id}:${place}` : ctx.adTarget?.id ?? ctx.campaign.id, name: t?.name ?? ctx.campaign.name, campaign: t ? t.campaign : null, market: ctx.marketplace, part: s.block ?? 0,
    ...(place ? { place } : {}), reads: readsOf(ctx, k.parts, k.spec.also),
  }
  const pct = k.kind === 'placement', cents = k.kind === 'budget' ? 100 : 1
  const pair = PAIR.exec(String(out.wouldChange ?? ''))
  const now = pair ? Number(pair[1]) : typeof out.bidCents === 'number' ? out.bidCents : typeof ctx.adTarget?.bidCents === 'number' ? (ctx.adTarget.bidCents as number) : null
  const next = pair ? Number(pair[2]) : null
  const amounts = (n: number | null): Partial<RuleTryRow> => (pct ? { nowPct: now, nextPct: n } : { nowCents: now == null ? null : Math.round(now * cents), nextCents: n == null ? null : Math.round(n * cents) })
  const held = (stays: RuleStay, words?: string): RuleTryRow => ({ ...base, ...amounts(null), stays, ...(words ? { words } : {}) })

  if (!res) return held('closed', 'The engine could not work it out.')
  if (res.ok === false) return /no attributed sales|no measured clicks|no revenue per click/i.test(res.error ?? '') ? held('noAnswer') : held('closed', res.error)
  const skipped = typeof out.skipped === 'string' ? out.skipped : null
  if (skipped) return LOW.has(skipped) ? held('low') : skipped === 'waits_for_evidence' ? held('waits', String(out.why ?? '')) : held('closed', String(out.reason ?? out.why ?? skipped))
  if (k.facts.locked.has(ctx.campaign.id)) return held('locked')
  const lever: Partial<RuleTryRow> = k.facts.brain.has(ctx.campaign.id) ? { tag: 'brain' } : {}
  if (out.wouldSet === 'PAUSED') return { ...base, ...amounts(null), pauses: true, tag: 'asks', ...lever }
  if (out.wouldSet) return { ...base, ...amounts(null), ...lever }
  if (out.noChange || next == null) return held(sameAsAsked(action, now, cents) ? 'same' : 'limit')
  const unit = pct ? 1 : 100, atLimit = [k.limits.min, k.limits.max].some((l) => l != null && Math.round(l * unit) === Math.round(next * cents)) && !(action.op === 'set' && Number(action.value) * unit === next * cents)
  const plan = pct && k.plans.has(ctx.campaign.id)
  return { ...base, ...amounts(next), ...(plan ? { tag: 'plan' } : lever.tag ? lever : out.heldTo ? { tag: 'strategy', words: String(out.heldTo) } : atLimit ? { tag: 'limit' } : {}) }
}
/** "Set to €0.40" on a bid of €0.40: it has this number, no limit holds it. */
const sameAsAsked = (action: Record<string, unknown>, now: number | null, cents: number) =>
  now != null && (action.op !== 'set' ? Number(action.value) === 0 : Math.abs(Number(action.value) * (cents === 100 ? 1 : action.type === 'placement_apply' ? 1 : 100) - now) < 0.005)

async function countsOf(kind: RuleKind, picked: string[]): Promise<{ total: number; low: number }> {
  if (kind === 'budget' || kind === 'placement') return { total: picked.length, low: 0 }
  const words = kind === 'bid' ? {} : { kind: 'KEYWORD' }
  const where = { ...words, isNegative: false, status: { not: 'ARCHIVED' }, adGroup: { campaignId: { in: picked } } }
  const [total, low] = await Promise.all([
    prisma.adTarget.count({ where: where as never }),
    prisma.adTarget.count({ where: { ...where, status: 'ENABLED', OR: [{ suppressedFromBidCents: { not: null } }, { bidCents: { lte: 3 } }, { adGroup: { campaign: { bidsSuppressedAt: { not: null } } } }] } as never }),
  ])
  return { total, low }
}

const governed = async (ids: string[]): Promise<Set<string>> =>
  new Set(ids.length ? (await prisma.adSchedule.findMany({ where: { enabled: true, campaignId: { in: [...new Set(ids)] } }, select: { campaignId: true } })).map((s) => s.campaignId) : [])

async function schedulesOn(picked: string[]): Promise<number> {
  const mine = new Set(picked), on = await prisma.budgetSchedule.findMany({ where: { enabled: true }, select: { campaigns: true } })
  return new Set(on.flatMap((s) => listOf(s.campaigns).map((c) => String(c.id ?? '')).filter((id) => mine.has(id)))).size
}

const isPlacementRule = (actions: unknown) => listOf(actions).some((a) => ['placement', 'placement_apply', 'set_placement_multiplier', 'defend_top_of_search'].includes(String(a.type ?? '')))
/** Rules that are on and change the same thing in the same campaigns: the order in the list decides between them. */
async function otherRules(kind: RuleKind, picked: string[], market: string | null, own: string | null): Promise<RuleTryAnswer['others']> {
  const same = kind === 'budget' ? isBudgetRuleOfAnyShape : kind === 'placement' ? isPlacementRule : changesBids
  const { value: rules } = await remember('rules', () => prisma.automationRule.findMany({
    where: { domain: 'advertising', enabled: true, autonomyLevel: { not: 'OFF' } }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, name: true, actions: true, scopeMarketplace: true, scopePortfolioId: true, scopeCampaignId: true, scopeProductId: true },
  }))
  const mine = rules.filter((r) => r.id !== own && same(r.actions))
  if (!mine.length) return []
  const { byRule } = (await remember(`reach|${mine.map((r) => r.id).join()}`, () => campaignsReachedBy(mine as unknown as ReachRule[]))).value
  const here = new Set(picked)
  return mine.map((r) => ({ id: r.id, name: r.name, campaigns: (byRule.get(r.id) ?? []).filter((c) => here.has(c.id) && (!market || c.marketplace === market)).length })).filter((r) => r.campaigns > 0)
}

async function shareWeeks(): Promise<RuleTryAnswer['weeks']> {
  const { keywordMarketShares } = await import('../ads-sov-keyword-share.service.js')
  const { value } = await remember('shares', async () => (await keywordMarketShares()).periods)
  const day = (d: Date, plus = 0) => new Date(d.getTime() + plus * 86_400_000).toISOString().slice(0, 10)
  return value.map((p) => ({ market: p.marketplace, from: p.start ? day(p.start) : null, to: p.start ? day(p.start, 6) : null, used: !p.refused, why: !p.refused ? 'ok' : p.reason === 'too-old' ? 'tooOld' : 'notFull' }))
}

/** The first check on a number that nothing fills: Amazon gives no place in the results, so only a loaded file does. */
async function sourceless(metrics: string[]): Promise<string | null> {
  const { keywordRankFieldCensus } = await import('../keyword-rank-feed.service.js')
  const { value: have } = await remember('rank-census', () => keywordRankFieldCensus())
  const count: Record<string, number> = { 'Organic Rank': have.organicRank, 'Rank Change': have.organicRank, 'Sponsored Rank': have.sponsoredRank, 'Search Volume': have.searchVolume }
  return metrics.find((m) => count[m] === 0) ?? null
}
