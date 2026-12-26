/**
 * GET /advertising/ai-goals/page — the page AI Advertising: every goal with its numbers in the days asked for, and every plan of Nexus that
 * belongs to no goal (the Super Wizard and Claude make them too: what can work alone has to be seen somewhere). Reads only.
 *
 * The numbers are those of the Ad Manager: Amazon's own report of the campaign, sales 7 days after a click, without the stream's copy of
 * the same days. Money stands in the currency of the market and is never added over two.
 */
import type { AdsGoalGone, AdsGoalLine, AdsGoalMode, AdsGoalNumbers, AdsGoalPlan, AdsGoalRule, AdsGoalsAnswer } from '@nexus/shared/ads-goals'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { excludeAmsDailySql } from '../../ads-core/ams-daily.js'
import { GATE_NUMBERS } from '../../automation/automation-levels.js'
import { resolveAutonomy } from '../ads-autonomy.js'
import { AI_TARGET_GOAL } from '../ai-goal-materialize.service.js'
import type { GoalProduct } from '../ai-product-goal.service.js'
import { GOAL_PRESETS, limitsInForce } from '../autopilot/presets.js'
import { readEnginePosture } from '../ads-engine-guard.js'
import { adsMarketLists } from '../ads-markets.service.js'
import { blendLimits, taxPair, type LimitForAds } from '../../ads-core/left-for-ads.js'
import { breakevenByProduct, type ProductBreakeven } from '../ads-target-acos.service.js'
import { read } from '../manager/run.js'

const DAY = 86_400_000, WEEK = 7
export interface GoalsQuery { from: string; to: string; /** None: all of them. */ markets?: string[] | null }

// ── pure ─────────────────────────────────────────────────────────────────────

export const modeOf = (p: { enabled: boolean; autonomy: string } | null | undefined): AdsGoalMode => (!p || !p.enabled || p.autonomy === 'OFF' ? 'OFF' : p.autonomy === 'AUTO' ? 'AUTO' : 'ASK')
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
export interface DayRow { id: string; day: string; spend: number; sales: number; orders: number; clicks: number; views: number }
interface Sums { spend: number; sales: number; orders: number; clicks: number; views: number }
const none = (): Sums => ({ spend: 0, sales: 0, orders: 0, clicks: 0, views: 0 }), KEYS = ['spend', 'sales', 'orders', 'clicks', 'views'] as const
const add = (a: Sums, b: Sums): Sums => { for (const k of KEYS) a[k] += b[k]; return a }
export const numbersOf = (s: Sums): Required<AdsGoalNumbers> => ({ spendCents: Math.round(s.spend), salesCents: Math.round(s.sales), acosPct: s.sales > 0 ? Math.round((s.spend / s.sales) * 1000) / 10 : null, orders: s.orders, clicks: s.clicks, views: s.views })
/** Per campaign, and the last day any campaign of a list has numbers of. */
const sumOf = (rows: readonly DayRow[]): Sums => rows.reduce((a, r) => add(a, r), none())
export function daysBefore(q: Pick<GoalsQuery, 'from' | 'to'>): { from: string; to: string; days: number } {
  const from = Date.parse(`${q.from}T00:00:00Z`), days = Math.round((Date.parse(`${q.to}T00:00:00Z`) - from) / DAY) + 1, iso = (t: number) => new Date(t).toISOString().slice(0, 10)
  return { from: iso(from - days * DAY), to: iso(from - DAY), days }
}
/** The part of a sale that is left before ads, of all products of a goal: the one that sells more counts more. Null: not known for one that sells nothing else. */
export function earnsOf(ids: readonly string[], of: ReadonlyMap<string, Pick<ProductBreakeven, 'limit' | 'grossRevenueCents'>>): LimitForAds | null {
  return blendLimits(ids.flatMap((id) => { const x = of.get(id); return x ? [{ limit: x.limit, weight: Math.max(0, x.grossRevenueCents) }] : [] }))
}
/** What the ads left: their sales times the part that is left of a sale, minus what they cost. */
export const earnedOf = (n: Pick<Required<AdsGoalNumbers>, 'spendCents' | 'salesCents'>, earns: number | null): number | null => (earns === null ? null : Math.round(n.salesCents * earns) - n.spendCents)
/** A goal's budget as it was written: one number for all, or the sum of its products. */
export const writtenBudget = (g: { budgetMode: string; totalBudgetCents: number | null; products: unknown }): number => (g.budgetMode === 'SHARED' ? g.totalBudgetCents ?? 0 : list<GoalProduct>(g.products).reduce((n, p) => n + (Number(p.budgetCents) || 0), 0))

export interface GoalRow { id: string; name: string; aiTarget: string; budgetMode: string; totalBudgetCents: number | null; products: unknown; status: string; marketplace: string | null; campaignIds: unknown; planId: string | null; materializedAt: Date | null; targetAcosPct: number | null; bidMinCents: number | null; bidMaxCents: number | null; createdAt: Date; updatedAt: Date }
export interface PlanRow { id: string; name: string; marketplace: string; autonomy: string; enabled: boolean; campaignIds: unknown; linkedRuleIds: unknown; guardrails: unknown; lastEvaluatedAt: Date | null; createdAt: Date }
export interface CampaignRow { id: string; name: string; status: string; budgetCents: number; currency: string; there: boolean }
export interface RuleRow { id: string; name: string; enabled: boolean; dryRun: boolean; autonomyLevel: string }
/** A rule that was made for a plan (autopilot/coordination.ts) or by the start of a goal. */
export interface MadeRow extends RuleRow { trigger: string; actions: unknown; scopeMarketplace: string | null }
export interface GoalFacts {
  /** The rules of goals and plans that are on, named by one or not. */
  made?: readonly MadeRow[]
  goals: readonly GoalRow[]; plans: readonly PlanRow[]; campaigns: ReadonlyMap<string, CampaignRow>; rules: ReadonlyMap<string, RuleRow>; now: readonly DayRow[]; before: readonly DayRow[]
  /** By plan: decisions with an outcome, and those that were done. Ever (the test), and in the last week. */
  answers: ReadonlyMap<string, { looks: number; done: number; week: number }>
  /** Changes of the last week that a goal's rules made, by rule. */
  byRule: ReadonlyMap<string, number>
  earns: ReadonlyMap<string, Pick<ProductBreakeven, 'limit' | 'grossRevenueCents'>>
  /** By market. */
  currencies: ReadonlyMap<string, string>
}
const linksOf = (p: Pick<PlanRow, 'linkedRuleIds'>) => list<{ module?: string; ruleId?: string }>(p.linkedRuleIds).filter((l): l is { module: string; ruleId: string } => !!l?.ruleId)
const STATE: Record<string, 'on' | 'paused' | 'archived'> = { ENABLED: 'on', ARCHIVED: 'archived' }

export function goalLine(g: GoalRow, f: GoalFacts, at: Date): { line: AdsGoalLine; days: DayRow[]; before: Sums } {
  const plan = g.planId ? f.plans.find((p) => p.id === g.planId) ?? null : null, refs = list<{ id?: string; role?: string }>(g.campaignIds).filter((r) => r?.id), mine = new Set(refs.map((r) => String(r.id)))
  const days = f.now.filter((d) => mine.has(d.id)), products = list<GoalProduct>(g.products), there = refs.flatMap((r) => { const c = f.campaigns.get(String(r.id)); return c ? [{ c, role: String(r.role ?? '') }] : [] }), numbers = numbersOf(sumOf(days))
  const lastDay = days.reduce((m, d) => (d.day > m ? d.day : m), ''), running = there.filter((x) => x.c.status === 'ENABLED').reduce((n, x) => n + x.c.budgetCents, 0), written = writtenBudget(g), spentLast = days.filter((d) => d.day === lastDay).reduce((n, d) => n + d.spend, 0)
  const rules = plan ? linksOf(plan).flatMap((l): AdsGoalRule[] => { const r = f.rules.get(l.ruleId); return r ? [{ id: r.id, does: l.module === 'negate' ? 'negate' : 'harvest', name: r.name, on: r.enabled, alone: resolveAutonomy(r) === 'AUTO' }] : [] }) : []
  const said = plan ? f.answers.get(plan.id) ?? { looks: 0, done: 0, week: 0 } : null, leaves = earnsOf(products.flatMap((p) => p.productId ?? []), f.earns), earns = leaves?.inForce ?? null, earnsTax = taxPair(leaves, (x) => x), preset = GOAL_PRESETS[AI_TARGET_GOAL[g.aiTarget] ?? 'BALANCED'], started = g.materializedAt ?? null, first = products[0]
  const limits = limitsInForce(g, plan?.guardrails)
  const state: AdsGoalLine['state'] = g.status === 'ARCHIVED' ? 'archived' : plan ? (there.some((x) => !x.c.there) ? 'part' : 'runs') : refs.length ? 'part' : 'draft'
  return {
    days, before: sumOf(f.before.filter((d) => mine.has(d.id))),
    line: {
      id: g.id, planId: plan?.id ?? null, name: g.name, aim: g.aiTarget, market: g.marketplace, currency: f.currencies.get(g.marketplace ?? '') ?? there[0]?.c.currency ?? 'EUR', state,
      product: { name: first?.name || first?.sku || first?.asin || 'A product', imageUrl: first?.imageUrl ?? null }, products: products.length, mode: modeOf(plan),
      campaigns: there.map(({ c, role }) => ({ id: c.id, role, name: c.name, state: STATE[c.status] ?? 'paused', budgetCents: c.budgetCents, there: c.there, numbers: numbersOf(sumOf(days.filter((d) => d.id === c.id))) })), planned: refs.length, rules,
      budget: { nowCents: running, goalCents: written, shared: g.budgetMode === 'SHARED', usedPct: lastDay && running > 0 ? Math.round((spentLast / running) * 100) : null },
      targetPct: limits.targetAcosPct, factor: preset.acosFactor, minBidCents: limits.bidMinCents, maxBidCents: limits.bidMaxCents, stepPct: Number((plan?.guardrails as { rampPct?: unknown } | null | undefined)?.rampPct) || preset.rampPct, numbers, earns, ...(earnsTax ? { earnsTax } : {}), earnedCents: earnedOf(numbers, earns),
      startedAt: started?.toISOString() ?? null, createdAt: g.createdAt.toISOString(), lastLookAt: plan?.lastEvaluatedAt?.toISOString() ?? null, changes7d: (said?.week ?? 0) + rules.reduce((n, r) => n + (f.byRule.get(r.id) ?? 0), 0),
      test: plan && said ? { days: Math.max(0, Math.floor((at.getTime() - plan.createdAt.getTime()) / DAY)), ofDays: GATE_NUMBERS.days, looks: said.looks, ofLooks: GATE_NUMBERS.runs, done: said.done, ofDone: GATE_NUMBERS.matches } : null,
    },
  }
}

export function pageOf(f: GoalFacts, q: GoalsQuery, at: Date): Omit<AdsGoalsAnswer, 'account'> {
  const here = (m: string | null) => !q.markets || (m !== null && q.markets.includes(m)), alive = f.goals.filter((g) => g.status !== 'ARCHIVED'), shown = alive.filter((g) => here(g.marketplace)).map((g) => goalLine(g, f, at))
  // The plan of an archived goal is off. One that is not works without a goal that names it, so it stands with the plans.
  const named = new Set(alive.flatMap((g) => g.planId ?? [])), gone = new Set(f.goals.filter((g) => g.status === 'ARCHIVED').flatMap((g) => g.planId ?? []))
  const plans = f.plans.filter((p) => here(p.marketplace) && !named.has(p.id) && !(gone.has(p.id) && modeOf(p) === 'OFF')).map((p): AdsGoalPlan => {
    const most = Number((p.guardrails as { maxDailySpendCents?: unknown } | null)?.maxDailySpendCents) || 0, rules = linksOf(p)
    return { planId: p.id, name: p.name, market: p.marketplace, currency: f.currencies.get(p.marketplace) ?? 'EUR', mode: modeOf(p), campaigns: list(p.campaignIds).length, lastLookAt: p.lastEvaluatedAt?.toISOString() ?? null, changes7d: (f.answers.get(p.id)?.week ?? 0) + rules.reduce((n, r) => n + (f.byRule.get(r.ruleId) ?? 0), 0), dayLimitCents: most || null }
  })
  const linked = new Set(f.plans.flatMap((p) => linksOf(p).map((l) => l.ruleId))), lost = (f.made ?? []).filter((r) => r.enabled && !linked.has(r.id) && (r.scopeMarketplace === null || here(r.scopeMarketplace))).map((r): AdsGoalRule => ({
    id: r.id, name: r.name, on: true, alone: resolveAutonomy(r) === 'AUTO', does: r.trigger === 'SEARCH_TERM_WASTING' || list<{ mode?: string }>(r.actions)[0]?.mode === 'negative' ? 'negate' : 'harvest',
  }))
  const sums = new Map<string, { now: Sums; before: Sums }>()
  for (const s of shown) { if (s.line.state === 'draft') continue; const x = sums.get(s.line.currency) ?? { now: none(), before: none() }; add(x.now, sumOf(s.days)); add(x.before, s.before); sums.set(s.line.currency, x) }
  const days = shown.flatMap((s) => { const by = new Map<string, Sums>(); for (const d of s.days) by.set(d.day, add(by.get(d.day) ?? none(), d)); return [...by].map(([day, x]) => ({ day, currency: s.line.currency, goalId: s.line.id, spendCents: Math.round(x.spend), salesCents: Math.round(x.sales), orders: x.orders, clicks: x.clicks })) })
  return {
    window: { from: q.from, to: q.to, days: daysBefore(q).days }, goals: shown.map((s) => s.line).sort((a, b) => b.numbers.spendCents! - a.numbers.spendCents! || b.createdAt.localeCompare(a.createdAt)), plans, ...(lost.length ? { lost } : {}),
    totals: [...sums].map(([currency, x]) => ({ currency, now: numbersOf(x.now), before: numbersOf(x.before) })).sort((a, b) => b.now.spendCents - a.now.spendCents),
    days: days.sort((a, b) => a.day.localeCompare(b.day)), through: days.reduce<string | null>((m, d) => (m === null || d.day > m ? d.day : m), null), archived: f.goals.length - alive.length,
  }
}

// ── the reads ────────────────────────────────────────────────────────────────

const GOAL = { id: true, name: true, aiTarget: true, budgetMode: true, totalBudgetCents: true, products: true, status: true, marketplace: true, campaignIds: true, planId: true, materializedAt: true, targetAcosPct: true, bidMinCents: true, bidMaxCents: true, createdAt: true, updatedAt: true } as const
/** The campaigns' own report rows of the days, one for each campaign and day. */
const NUMBERS = `SELECT p."localEntityId" AS id, to_char(p.date, 'YYYY-MM-DD') AS day, (SUM(p."costMicros") / 10000.0)::float8 AS spend, COALESCE(SUM(p."sales7dCents"), 0)::float8 AS sales, COALESCE(SUM(p."orders7d"), 0)::int AS orders, COALESCE(SUM(p.clicks), 0)::int AS clicks, COALESCE(SUM(p.impressions), 0)::int AS views
  FROM "AmazonAdsDailyPerformance" p WHERE p."entityType" = 'CAMPAIGN' AND p."localEntityId" = ANY($1::text[]) AND p.date >= $2::date AND p.date <= $3::date AND ${excludeAmsDailySql('p')} GROUP BY 1, 2`
/** What the rules of goals did in a week, by the name a rule signs with. */
const BY_RULE = `SELECT "userId" AS actor, COUNT(*)::int AS n FROM "AdvertisingActionLog" WHERE "createdAt" >= $1 AND "userId" = ANY($2::text[]) GROUP BY 1`

export async function readGoals(q: GoalsQuery, at = new Date()): Promise<AdsGoalsAnswer> {
  const [goals, plans] = await Promise.all([prisma.adProductGoal.findMany({ select: GOAL, orderBy: { createdAt: 'desc' }, take: 1000 }), prisma.autopilotPlan.findMany({ orderBy: { createdAt: 'desc' }, take: 1000 })])
  const ids = [...new Set(goals.filter((g) => g.status !== 'ARCHIVED').flatMap((g) => list<{ id?: string }>(g.campaignIds).flatMap((r) => (r?.id ? [String(r.id)] : []))))], ruleIds = [...new Set(plans.flatMap((p) => linksOf(p).map((l) => l.ruleId)))], before = daysBefore(q), week = new Date(at.getTime() - WEEK * DAY)
  const byMarket = new Map<string, string[]>(); for (const g of goals) if (g.status !== 'ARCHIVED' && g.marketplace) byMarket.set(g.marketplace, [...(byMarket.get(g.marketplace) ?? []), ...list<GoalProduct>(g.products).flatMap((p) => p.productId ?? [])])
  const [campaigns, rules, now, was, answered, done, weekly, byRule, earned, account, lists, ofGoals] = await Promise.all([
    ids.length ? prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, status: true, dailyBudget: true, dailyBudgetCurrency: true, externalCampaignId: true } }) : [],
    ruleIds.length ? prisma.automationRule.findMany({ where: { id: { in: ruleIds } }, select: { id: true, name: true, enabled: true, dryRun: true, autonomyLevel: true } }) : [],
    ids.length ? read<DayRow>(NUMBERS, [ids, q.from, q.to]) : [], ids.length ? read<DayRow>(NUMBERS, [ids, before.from, before.to]) : [],
    prisma.autopilotDecision.groupBy({ by: ['planId'], where: { status: { notIn: ['PROPOSED', 'EXPIRED'] } }, _count: { _all: true } }), prisma.autopilotDecision.groupBy({ by: ['planId'], where: { status: 'APPLIED' }, _count: { _all: true } }),
    prisma.autopilotDecision.groupBy({ by: ['planId'], where: { status: 'APPLIED', at: { gte: week } }, _count: { _all: true } }),
    ruleIds.length ? read<{ actor: string; n: number }>(BY_RULE, [week, ruleIds.flatMap((id) => [`automation:${id}`, `automation:rule-${id}`])]) : [],
    // What a sale leaves is a help, not the page: without it the column says "not known".
    Promise.all([...byMarket].map(([m, p]) => breakevenByProduct(p, [m], 90))).catch((e: unknown) => { logger.warn('[ai-goals] what a sale leaves could not be read', { error: String(e) }); return [] }), readEnginePosture(), adsMarketLists({ currency: true }),
    prisma.automationRule.findMany({ where: { enabled: true, domain: 'advertising', OR: [{ createdBy: 'autopilot' }, { description: 'Created by AI Advertising goal' }] }, select: { id: true, name: true, enabled: true, dryRun: true, autonomyLevel: true, trigger: true, actions: true, scopeMarketplace: true }, take: 500 }),
  ])
  const n = (rows: ReadonlyArray<{ planId: string; _count: { _all: number } }>) => new Map(rows.map((r) => [r.planId, r._count._all])), [looks, dones, weeks] = [n(answered), n(done), n(weekly)], ruleOf = (actor: string) => actor.replace(/^automation:(rule-)?/, ''), made = new Map<string, number>()
  for (const r of byRule) made.set(ruleOf(r.actor), (made.get(ruleOf(r.actor)) ?? 0) + r.n)
  const facts: GoalFacts = {
    made: ofGoals, goals, plans, campaigns: new Map(campaigns.map((c): [string, CampaignRow] => [c.id, { id: c.id, name: c.name, status: c.status, budgetCents: Math.round(Number(c.dailyBudget) * 100), currency: c.dailyBudgetCurrency, there: !!c.externalCampaignId }])), rules: new Map(rules.map((r): [string, RuleRow] => [r.id, r])), now, before: was,
    answers: new Map(plans.map((p) => [p.id, { looks: looks.get(p.id) ?? 0, done: dones.get(p.id) ?? 0, week: weeks.get(p.id) ?? 0 }])), byRule: made, earns: new Map(earned.flatMap((m) => [...m])), currencies: new Map(lists.markets.flatMap((m) => (m.currency ? [[m.code, m.currency] as const] : []))),
  }
  return { ...pageOf(facts, q, at), account: account.posture === 'auto' ? 'alone' : account.posture === 'suggest' ? 'asks' : 'stopped' }
}
/** The archived goals: they can come back, switched off. */
export async function goneGoals(markets: string[] | null): Promise<AdsGoalGone[]> {
  const rows = await prisma.adProductGoal.findMany({ where: { status: 'ARCHIVED', ...(markets ? { marketplace: { in: markets } } : {}) }, select: GOAL, orderBy: { updatedAt: 'desc' }, take: 200 })
  return rows.map((g) => ({ id: g.id, name: g.name, aim: g.aiTarget, market: g.marketplace, campaigns: list(g.campaignIds).length, archivedAt: g.updatedAt.toISOString() }))
}
