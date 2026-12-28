/**
 * GET /advertising/today/kinds — how far Nexus goes with each kind of change, as it is true today: the steps of the rules, the
 * goals and the rules of eBay, and what ran without a question in 7 days. There is no switch for a whole kind: each rule has its own.
 * GET /advertising/today/judge — what the judge found about the changes that Nexus made alone (AdsAutoUndoJudgement), and its switch.
 */
import type { AdsTodayHelp, AdsTodayJudge, AdsTodayKind, AdsTodayKindLine, AdsTodayKinds, AdsTodayRule, AdsTodayStep } from '@nexus/shared/ads-today'
import { ADS_TODAY_KINDS } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { resolveAutonomy } from '../ads-autonomy.js'
import { autoUndoLevel } from '../ads-auto-undo.service.js'
import { getGraduationBoard } from '../ads-graduation-readiness.service.js'
import { familyOf } from '../ads-suggestions.service.js'
import { producedActionTypes } from '../ads-rule-adapter.service.js'
import { read } from '../manager/run.js'
import { runsAs } from '../rule-runs-as.js'

const DAY = 86_400_000
export const STEP: Record<string, AdsTodayStep> = { OFF: 'OFF', OBSERVE: 'WATCH', WATCH: 'WATCH', PROPOSE: 'ASK', SUGGEST: 'ASK', ASK: 'ASK', AUTO: 'AUTO', AUTOPILOT: 'AUTO' }
const RANK: AdsTodayStep[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
const FAMILY: Record<string, AdsTodayKind> = { bids: 'bid', 'new-keywords': 'new', negatives: 'block', budget: 'budget', placement: 'place', other: 'other' }
/** The kind of a rule: the first of its actions that has one. Pure. */
export function kindOfActions(types: readonly string[]): AdsTodayKind {
  for (const t of types) { const k = FAMILY[familyOf(t)]!; if (k !== 'other') return k }
  return 'other'
}
/** The strongest step of a list, and how many stand on each. Pure. */
export function stepsOf(rules: ReadonlyArray<Pick<AdsTodayRule, 'step'>>): { step: AdsTodayStep; steps: Record<AdsTodayStep, number> } {
  const steps: Record<AdsTodayStep, number> = { OFF: 0, WATCH: 0, ASK: 0, AUTO: 0 }
  for (const r of rules) steps[r.step]++
  return { step: [...RANK].reverse().find((s) => steps[s] > 0) ?? 'OFF', steps }
}

/** What a line of the ads log is about. A bid of the hourly plan is no question of this page: the plan is a setting of a person. */
const ALONE_SQL = `SELECT kind, "userId" AS actor, COUNT(*)::int AS n FROM (SELECT "userId", CASE
    WHEN "actionType" IN ('AD_BUDGET_UPDATE', 'adjust_ad_budget') THEN 'budget' WHEN "actionType" = 'update_placement_bidding' THEN 'place' WHEN "actionType" IN ('create_negative_keyword', 'create_negative_product_target') THEN 'block'
    WHEN "actionType" IN ('create_keyword', 'create_target') THEN 'new' WHEN "actionType" IN ('AD_BID_UPDATE', 'AD_ENTITY_STATE_UPDATE') THEN 'bid' END AS kind
  FROM "AdvertisingActionLog" WHERE "createdAt" >= $1 AND "userId" LIKE 'automation:%' AND "userId" NOT LIKE 'automation:rank-%' AND "userId" NOT LIKE '%-finish' AND ("amazonResponseStatus" IS NULL OR "amazonResponseStatus" IN ('SUCCESS', 'PENDING'))) x
  WHERE kind IS NOT NULL GROUP BY 1, 2`

export async function kindsNow(now = new Date()): Promise<AdsTodayKinds> {
  const week = new Date(now.getTime() - 7 * DAY), month = new Date(now.getTime() - 30 * DAY), unread: string[] = []
  const or = <T>(part: string, work: Promise<T>, none: T): Promise<T> => work.catch((e: unknown) => { unread.push(part); logger.warn('[ads-today] a part of the kinds could not be read', { part, error: String(e) }); return none })
  const [rules, plans, ebay, alone, ebayAlone, answers, ebayAnswers, board] = await Promise.all([
    or('rules', prisma.automationRule.findMany({ where: { domain: 'advertising' }, select: { id: true, name: true, enabled: true, dryRun: true, autonomyLevel: true, actions: true, conditions: true } }), []),
    or('goals', prisma.autopilotPlan.findMany({ select: { id: true, name: true, enabled: true, autonomy: true } }), []),
    or('ebay', prisma.ebayAdsRule.findMany({ select: { id: true, name: true, enabled: true, mode: true, action: true } }), []),
    or('changes', read<{ kind: AdsTodayKind; actor: string; n: number }>(ALONE_SQL, [week]), []),
    or('ebay changes', prisma.ebayAdsProposal.groupBy({ by: ['ruleId', 'kind'], where: { status: 'APPLIED', decidedBy: { startsWith: 'automation' }, decidedAt: { gte: week } }, _count: { _all: true } }), [] as never),
    or('answers', prisma.adsRuleSuggestion.groupBy({ by: ['ruleId', 'status'], where: { status: { in: ['applied', 'dismissed'] }, decidedAt: { gte: month } }, _count: { _all: true } }), [] as never),
    or('ebay answers', prisma.ebayAdsProposal.groupBy({ by: ['ruleId', 'status'], where: { status: { in: ['APPLIED', 'REJECTED'] }, NOT: { decidedBy: { startsWith: 'automation' } }, decidedAt: { gte: month } }, _count: { _all: true } }), [] as never),
    or('proof', getGraduationBoard(), null),
  ])
  const said = new Map<string, { yes: number; no: number }>(), add = (id: string | null, yes: boolean, n: number) => { const x = said.get(id ?? '') ?? { yes: 0, no: 0 }; x[yes ? 'yes' : 'no'] += n; said.set(id ?? '', x) }
  for (const a of answers) add(a.ruleId, a.status === 'applied', a._count._all)
  for (const a of ebayAnswers) add(a.ruleId, a.status === 'APPLIED', a._count._all)
  const why = new Map([...(board?.ready ?? []), ...(board?.others ?? [])].map((r) => [r.ruleId, r.canGraduate ? null : r.verdict === 'capped' ? r.ceilingReason : r.summary])), of = new Map<AdsTodayKind, AdsTodayRule[]>(ADS_TODAY_KINDS.map((k) => [k, []]))
  const self = (id: string) => alone.filter((a) => a.actor === `automation:${id}` || a.actor === `automation:rule-${id}`).reduce((n, a) => n + a.n, 0), base = (id: string) => ({ id, yes: said.get(id)?.yes ?? 0, no: said.get(id)?.no ?? 0, limits: null })
  for (const r of rules) { const step = STEP[runsAs(resolveAutonomy(r), r.actions)] ?? 'OFF'; of.get(kindOfActions(producedActionTypes(r)))!.push({ ...base(r.id), name: r.name, step, channel: 'amazon', from: 'rule', closed: step === 'AUTO' ? null : why.get(r.id) ?? null, alone7d: self(r.id) }) }
  for (const p of plans) of.get('ai')!.push({ ...base(p.id), name: p.name, step: p.enabled ? STEP[p.autonomy] ?? 'OFF' : 'OFF', channel: 'amazon', from: 'goal', closed: null, alone7d: alone.filter((a) => a.actor.includes(p.id)).reduce((n, a) => n + a.n, 0) })
  for (const r of ebay) of.get(ebayKind(r.action))!.push({ ...base(r.id), name: r.name, step: r.enabled ? STEP[r.mode] ?? 'ASK' : 'OFF', channel: 'ebay', from: 'rule', closed: null, alone7d: ebayAlone.filter((a) => a.ruleId === r.id).reduce((n, a) => n + a._count._all, 0) })
  const goals = alone.filter((a) => /autopilot/.test(a.actor)).reduce((n, a) => n + a.n, 0)
  const kinds = ADS_TODAY_KINDS.map((kind): AdsTodayKindLine => {
    const list = of.get(kind)!, ebayN = list.filter((r) => r.channel === 'ebay').reduce((n, r) => n + (r.alone7d ?? 0), 0)
    return { kind, ...stepsOf(list), alone7d: kind === 'ai' ? goals : alone.filter((a) => a.kind === kind && !/autopilot/.test(a.actor)).reduce((n, a) => n + a.n, 0) + ebayN, rules: list.sort((a, b) => RANK.indexOf(b.step) - RANK.indexOf(a.step) || a.name.localeCompare(b.name)) }
  })
  return { at: now.toISOString(), kinds, unread }
}
/** A rule of eBay by what it does. Pure. */
export function ebayKind(action: unknown): AdsTodayKind {
  const types = (Array.isArray(action) ? action : [action]).map((a) => String((a as { type?: unknown } | null)?.type ?? ''))
  return types.some((t) => /negative/.test(t)) ? 'block' : types.some((t) => /budget/.test(t)) ? 'budget' : types.some((t) => /rate|bid|keyword/.test(t)) ? 'bid' : 'other'
}

// ── did it help? ────────────────────────────────────────────────────────────────────────────────

/** A verdict with the outcome of its days, in the four words of the page. Pure. */
export function helpOf(r: { verdict: string; outcome: string | null }): AdsTodayHelp | null {
  if (r.verdict === 'superseded') return null
  if (r.verdict === 'worse') return 'worse'
  if (r.verdict === 'not_enough_data') return 'few'
  return r.outcome === 'better' ? 'better' : r.outcome === 'worse' ? 'worse' : 'same'
}
export async function judgeNow(days = 30, now = new Date()): Promise<AdsTodayJudge> {
  const [rows, level] = await Promise.all([
    prisma.adsAutoUndoJudgement.groupBy({ by: ['verdict', 'outcome', 'action'], where: { final: true, judgedAt: { gte: new Date(now.getTime() - days * DAY) } }, _count: { _all: true } }), autoUndoLevel(),
  ])
  const counts: Record<AdsTodayHelp, number> = { better: 0, same: 0, worse: 0, few: 0 }
  for (const r of rows) { const h = helpOf(r); if (h) counts[h] += r._count._all }
  const did = (a: string) => rows.filter((r) => r.action === a).reduce((n, r) => n + r._count._all, 0)
  return { days, counts, wouldBack: did('would_undo'), putBack: did('undone'), step: STEP[level.level] ?? 'OFF', closed: level.why || null }
}
