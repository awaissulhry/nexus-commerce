/**
 * The rules of the Budgets and Placements pages (routes/advertising-money-pages.routes.ts), in the row shape of the Bids page
 * (../bid-rules/read.ts BidRuleRow: the honest mode, where it works, 7 days, its next check, did it help), so every list of
 * rules says the same things in the same words.
 *
 *   listMoneyRules        every budget rule or every placement rule of the business, archived ones too; each with its stored
 *                         parts, from which the page writes the rule in words
 *   moneyRuleDays         the campaigns it changed, day by day
 *   setMoneyRuleArchived  out of every list and inert, and back at Off: what the Bids page does with its rules
 */
import { settledLagDays } from '@nexus/shared/data-vintage'
import prisma from '../../../db.js'
import { ARCHIVED_ADS_DOMAIN, autoGateHold, dayKey, EFFECT_LOOKBACK_DAYS, effectOf, effectWindows, modeActs, ruleMode, ruleRunTimes, scheduleWords, utcDay, type AccountPosture, type BidRuleMode, type CampaignSplit, type Hold, type PerfDay } from '../bid-rules/pure.js'
import { RefBook, ruleActors, writableMarkets } from '../bid-rules/read.js'
import { notCapRefusal } from '../../automation-cap-predicate.js'
import { microsToCents } from '../../ads-core/metrics-math.js'
import { normalizeMarketplaceCode } from '../../../utils/marketplace-code.js'
import { resolveAutonomy, type AutonomyLevel } from '../ads-autonomy.js'
import { graduationCeiling } from '../ads-graduation.js'
import type { AdsActor } from '../ads-mutation.service.js'
import { contestedLanesByCampaign } from '../ads-placement-autonomy.js'
import { engineRuleToBuilderView, producedActionTypes } from '../ads-rule-adapter.service.js'
import { campaignsReachedBy, type ReachRule } from '../ads-rule-reach.service.js'
import { ruleStoredSchedule } from '../ads-rule-schedule.js'
import { settledLag } from '../ads-settled-window.js'
import { readLeverHolds } from '../brain/engine-skips.js'

export type MoneyRuleKind = 'budget' | 'placement'
/** The builder's own name, and the actions of the rules Nexus made (web rules-automation/_shared/tabs.tsx RULE_TAB_ACTION_TYPES). */
const TYPES: Record<MoneyRuleKind, ReadonlySet<string>> = { budget: new Set(['budget', 'adjust_ad_budget']), placement: new Set(['placement', 'set_placement_multiplier', 'defend_top_of_search']) }
export const isMoneyRule = (kind: MoneyRuleKind, actions: unknown): boolean => (Array.isArray(actions) ? actions : []).some((a) => TYPES[kind].has(String((a as { type?: unknown } | null)?.type ?? '')))

const DAY = 86_400_000, WEEK = 7
const UNSENT = new Set(['FAILED', 'SKIPPED', 'CANCELLED', 'SUPERSEDED'])
const CHANGE: Record<MoneyRuleKind, string[]> = { budget: ['AD_BUDGET_UPDATE'], placement: ['update_placement_bidding'] }
const SELECT = {
  id: true, name: true, domain: true, trigger: true, enabled: true, dryRun: true, autonomyLevel: true, conditions: true, actions: true, description: true, priority: true,
  maxExecutionsPerDay: true, maxWritesPerDay: true, maxValueCentsEur: true, maxDailyAdSpendCentsEur: true, scopeMarketplace: true, scopePortfolioId: true, scopeCampaignId: true, scopeProductId: true,
  evaluationCount: true, matchCount: true, lastEvaluatedAt: true, createdAt: true,
} as const
const marketOf = (m: string | null | undefined) => { const raw = (m ?? '').trim(); return !raw || raw.toLowerCase() === 'all' ? null : normalizeMarketplaceCode(raw, raw.toUpperCase()) }

/** The words of a hold for a budget or a place: the ones of the Bids page speak of bids and keywords. */
export function holdFor(kind: MoneyRuleKind, h: Hold): Hold {
  const of = kind === 'budget' ? 'budget' : 'places', names = /: ([^.]+)\.$/.exec(h.reason)?.[1], tail = names ? `: ${names}` : ''
  if (h.kind === 'brain') return { ...h, reason: `The Brain sets the ${of} there, so this rule leaves ${kind === 'budget' ? 'it' : 'them'} alone${tail}.` }
  if (h.kind === 'allowlist') return { ...h, reason: `Closed for Nexus, only read, or the ${of} ${kind === 'budget' ? 'is' : 'are'} locked by a person, so nothing changes there${tail}.` }
  return { ...h, reason: h.reason.replace('matches a keyword once', 'finds a campaign once').replace('matched a keyword', 'found a campaign').replace(/\bkeywords?\b/g, (w) => (w.endsWith('s') ? 'campaigns' : 'campaign')).replace('sets these bids', 'sets these places').replace('bid changes are', 'changes are').replace('Amazon\'s bid limits', 'Amazon\'s limits') }
}

/** The campaigns a rule works on, by what happens to its change there. */
function split(kind: MoneyRuleKind, ids: readonly string[], book: RefBook, f: { markets: ReadonlySet<string>; locked: ReadonlySet<string>; brain: (id: string) => boolean }): CampaignSplit {
  const s: CampaignSplit = { total: ids.length, open: 0, locked: 0, market: 0, brain: 0, brainStopped: 0 }, names = { locked: [] as string[], market: [] as string[], brain: [] as string[], brainStopped: [] as string[] }
  for (const id of ids) {
    const c = book.campaigns.get(id), part = f.brain(id) ? 'brain' as const : !c?.marketplace || !f.markets.has(c.marketplace) || !c.liveBidWritesEnabled || f.locked.has(id) ? 'locked' as const : 'open' as const
    s[part]++
    if (part !== 'open') names[part].push(c?.name ?? id)
  }
  for (const list of Object.values(names)) list.sort((a, b) => a.localeCompare(b))
  return { ...s, names }
}

export async function listMoneyRules(kind: MoneyRuleKind, now: Date = new Date()) {
  const weekAgo = new Date(now.getTime() - WEEK * DAY), lookback = new Date(now.getTime() - EFFECT_LOOKBACK_DAYS * DAY)
  const rules = (await prisma.automationRule.findMany({ where: { domain: { in: ['advertising', ARCHIVED_ADS_DOMAIN] } }, select: SELECT, orderBy: [{ name: 'asc' }] })).filter((r) => isMoneyRule(kind, r.actions))
  const ids = rules.map((r) => r.id), live = rules.filter((r) => r.domain !== ARCHIVED_ADS_DOMAIN)
  const { getAutomationState } = await import('../ads-automation-state.service.js')
  const { refusalCountsByActor } = await import('../../automation-refusals.service.js')
  const [state, reached, runs, asks, writes, refusals, contested, pins] = await Promise.all([
    getAutomationState(), campaignsReachedBy(rules as unknown as ReachRule[]),
    ids.length ? prisma.automationRuleExecution.findMany({ where: { ruleId: { in: ids }, startedAt: { gte: weekAgo }, ...notCapRefusal() }, select: { ruleId: true, startedAt: true, status: true } }) : [],
    ids.length ? prisma.adsRuleSuggestion.groupBy({ by: ['ruleId', 'status'], where: { ruleId: { in: ids }, OR: [{ status: 'pending' }, { createdAt: { gte: weekAgo } }] }, _count: { _all: true } }) : [],
    ids.length ? prisma.advertisingActionLog.findMany({ where: { userId: { in: ids.flatMap(ruleActors) }, actionType: { in: CHANGE[kind] }, entityType: 'CAMPAIGN', createdAt: { gte: lookback } }, select: { userId: true, entityId: true, amazonResponseStatus: true, createdAt: true } }) : [],
    refusalCountsByActor(WEEK), kind === 'placement' ? contestedLanesByCampaign(null) : new Map<string, string[]>(),
    prisma.campaign.findMany({ where: kind === 'budget' ? { pinBudget: true } : { pinPlacement: true }, select: { id: true } }),
  ])
  const posture: AccountPosture = { autonomy: state.autonomy, halted: state.halted, killed: process.env.NEXUS_ADS_AUTOMATION_KILL === '1', degraded: state.degraded }
  const reachOf = new Map(rules.map((r) => [r.id, (reached.byRule.get(r.id) ?? []).filter((c) => c.status !== 'ARCHIVED').map((c) => c.id)]))
  const book = new RefBook()
  await book.load({ campaigns: [...[...reachOf.values()].flat(), ...writes.map((w) => w.entityId)], portfolios: rules.map((r) => r.scopePortfolioId ?? '') })
  const everyone = [...book.campaigns.keys()], lever = kind === 'budget' ? 'budgets' as const : 'placements' as const
  const [holds, markets] = await Promise.all([readLeverHolds(everyone, { actor: 'automation:rule' }, `${kind}-rules`), writableMarkets([...book.campaigns.values()].map((c) => c.marketplace))])
  const facts = { markets, locked: new Set(pins.map((p) => p.id)), brain: (id: string) => !!holds.peek(id, lever) }
  const gates = await autoGates(live.filter((r) => resolveAutonomy(r) !== 'AUTO'), now)

  // Did it help: its first change of each campaign, as many settled days before as after.
  const settled = new Date(utcDay(now).getTime() - settledLagDays('SPONSORED_PRODUCTS', settledLag()) * DAY), byRule = new Map<string, typeof writes>()
  for (const w of writes) { const id = String(w.userId).replace(/^(automation:)+/, ''); byRule.set(id, [...(byRule.get(id) ?? []), w]) }
  const windows = new Map([...byRule].map(([id, list]) => {
    const first = new Map<string, Date>()
    for (const w of list) if (!UNSENT.has(String(w.amazonResponseStatus ?? '')) && !(first.get(w.entityId)! <= w.createdAt)) first.set(w.entityId, w.createdAt)
    return [id, effectWindows(first, settled)] as const
  }))
  const watched = [...new Set([...windows.values()].flatMap((w) => w.windows.map((x) => x.targetId)))], earliest = Math.min(now.getTime(), ...[...windows.values()].flatMap((w) => w.windows.map((x) => x.beforeFrom.getTime())))
  const perf = await campaignDays(watched, new Date(earliest), settled)

  const rows = rules.map((r) => {
    const archived = r.domain === ARCHIVED_ADS_DOMAIN, level = resolveAutonomy(r) as AutonomyLevel, reach = reachOf.get(r.id) ?? [], produced = producedActionTypes(r)
    const ceiling = graduationCeiling({ actionTypes: produced, hasKeywordProtections: false, actions: r.actions }), mine = byRule.get(r.id) ?? [], week = mine.filter((w) => w.createdAt >= weekAgo), landed = week.filter((w) => !UNSENT.has(String(w.amazonResponseStatus ?? '')))
    const byReason = refusals.get(r.id)?.byReason ?? {}, capped = byReason.DAILY_CAP_EXCEEDED ?? 0, part = split(kind, reach, book, facts)
    const mode = saidFor(kind, ruleMode({
      level, archived, account: posture, adsLive: (process.env.NEXUS_AMAZON_ADS_MODE ?? 'sandbox') === 'live', ceiling: ceiling.maxLevel, ceilingBlockedBy: ceiling.blockedBy,
      manualBelt: (Array.isArray(r.actions) ? (r.actions[0] as { control?: unknown } | undefined) : undefined)?.control === 'manual', matchesCapHit: false, writeCapHit: false, valueCapZero: r.maxValueCentsEur === 0,
      caps: { matchesPerDay: r.maxExecutionsPerDay, writesPerDay: r.maxWritesPerDay }, campaigns: part, autoGate: gates.get(r.id) ?? null,
    }))
    const schedule = ruleStoredSchedule(r.actions), times = modeActs(mode) ? ruleRunTimes(schedule, r.lastEvaluatedAt, now) : { nextRunAt: null, firstRunAt: null, thenRunAt: null }
    const ran = runs.filter((x) => x.ruleId === r.id), ticks = (list: typeof ran) => new Set(list.map((x) => Math.floor(x.startedAt.getTime() / 900_000))).size
    const count = (...status: string[]) => asks.filter((a) => a.ruleId === r.id && (!status.length || status.includes(a.status))).reduce((n, a) => n + a._count._all, 0), w = windows.get(r.id)
    const narrow = !!(r.scopeCampaignId || r.scopePortfolioId || r.scopeProductId || pickedIn(r.actions)), last = landed.reduce<Date | null>((a, x) => (!a || x.createdAt > a ? x.createdAt : a), null) ?? mine.reduce<Date | null>((a, x) => (!a || x.createdAt > a ? x.createdAt : a), null)
    return {
      id: r.id, name: r.name, archived, mode, market: marketOf(r.scopeMarketplace), all: !narrow,
      rule: { id: r.id, name: r.name, trigger: r.trigger, enabled: r.enabled, autonomyLevel: r.autonomyLevel, dryRun: r.dryRun, createdAt: r.createdAt.toISOString(), scopeMarketplace: r.scopeMarketplace, maxDailyAdSpendCentsEur: r.maxDailyAdSpendCentsEur, maxWritesPerDay: r.maxWritesPerDay, maxExecutionsPerDay: r.maxExecutionsPerDay, scopeCampaignId: r.scopeCampaignId, scopePortfolioId: r.scopePortfolioId, scopeProductId: r.scopeProductId, conditions: r.conditions, actions: r.actions },
      builderView: engineRuleToBuilderView({ id: r.id, conditions: r.conditions, actions: r.actions }),
      campaignIds: reach, open: part.open, planned: kind === 'placement' ? reach.filter((id) => contested.has(id)).length : 0,
      last7d: { runs: ticks(ran), none: ticks(ran.filter((x) => x.status === 'NO_MATCH')), asks: count(), applied: count('applied'), changed: landed.length, refused: week.length - landed.length, capped }, changedIds: [...new Set(landed.map((x) => x.entityId))], lastChangeAt: last?.toISOString() ?? null,
      waiting: archived ? 0 : count('pending'), lastRunAt: r.lastEvaluatedAt?.toISOString() ?? null, nextRunAt: times.nextRunAt?.toISOString() ?? null, schedule: scheduleWords(schedule),
      effect: w ? effectOf(w.windows, w.tooEarly, perf, settled) : null, autoWay: { days: [Math.floor((now.getTime() - r.createdAt.getTime()) / DAY), GATE.days], checks: [r.evaluationCount, GATE.checks], finds: [r.matchCount, GATE.finds] },
    }
  })
  return { now: now.toISOString(), settledThrough: dayKey(settled), rules: rows }
}
const GATE = { days: 14, checks: 10, finds: 1 }
const saidFor = (kind: MoneyRuleKind, m: BidRuleMode): BidRuleMode => ({ ...m, heldBy: m.heldBy && holdFor(kind, m.heldBy), also: m.also.map((h) => holdFor(kind, h)), autoLocked: m.autoLocked && holdFor(kind, m.autoLocked) })
const pickedIn = (actions: unknown): boolean => { const a = (Array.isArray(actions) ? actions[0] : null) as { campaigns?: unknown; campaignIds?: unknown } | null; return (Array.isArray(a?.campaigns) && a.campaigns.length > 0) || (Array.isArray(a?.campaignIds) && a.campaignIds.length > 0) }

/** Why Auto cannot be picked: what the rule does, its age and checks from the rows that are read already, then the level dial's own answer. */
async function autoGates(rules: ReadonlyArray<{ id: string; actions: unknown; enabled: boolean; createdAt: Date; evaluationCount: number; matchCount: number; trigger: string }>, now: Date): Promise<Map<string, Hold | null>> {
  const { adsRuleLevelRefusal, GRADUATION_GATE } = await import('../ads-rule-crud.service.js')
  const { isRefused } = await import('../../automation/service-outcome.js')
  return new Map(await Promise.all(rules.map(async (r) => {
    const days = Math.floor((now.getTime() - r.createdAt.getTime()) / DAY), ceiling = graduationCeiling({ actionTypes: producedActionTypes(r), hasKeywordProtections: false, actions: r.actions })
    let refusal: { error?: unknown; failures?: unknown; blockedBy?: unknown } | null = ceiling.maxLevel !== 'AUTO' ? { error: 'above_ceiling', blockedBy: ceiling.blockedBy }
      : !r.enabled ? { error: 'gate_not_open', failures: ['RULE_ENABLED'] } : days < GRADUATION_GATE.observationDays ? { error: 'gate_not_open', failures: ['OBSERVATION_WINDOW'] }
      : r.evaluationCount < GRADUATION_GATE.evaluations ? { error: 'gate_not_open', failures: ['HAS_EVALUATIONS'] } : r.matchCount < GRADUATION_GATE.matches ? { error: 'gate_not_open', failures: ['HAS_MATCHES'] } : null
    if (!refusal) { const asked = await adsRuleLevelRefusal(r.id, 'AUTO'); refusal = isRefused(asked) ? asked.body as typeof refusal : null }
    return [r.id, autoGateHold(refusal, r.createdAt, { observationDays: GRADUATION_GATE.observationDays, evaluations: { have: r.evaluationCount, need: GRADUATION_GATE.evaluations } })] as const
  })))
}

async function campaignDays(ids: readonly string[], from: Date, to: Date): Promise<PerfDay[]> {
  if (!ids.length) return []
  const rows = await prisma.amazonAdsDailyPerformance.findMany({ where: { entityType: 'CAMPAIGN', localEntityId: { in: [...ids] }, date: { gte: from, lte: to } }, select: { localEntityId: true, date: true, clicks: true, orders7d: true, costMicros: true, sales7dCents: true, currencyCode: true } })
  return rows.map((r) => ({ targetId: r.localEntityId as string, date: r.date, clicks: r.clicks ?? 0, orders: r.orders7d ?? 0, spendCents: microsToCents(r.costMicros), salesCents: r.sales7dCents ?? 0, currency: r.currencyCode }))
}

const findRule = async (kind: MoneyRuleKind, id: string) => {
  const r = await prisma.automationRule.findUnique({ where: { id }, select: { id: true, name: true, domain: true, actions: true, enabled: true, dryRun: true, autonomyLevel: true } })
  return r && (r.domain === 'advertising' || r.domain === ARCHIVED_ADS_DOMAIN) && isMoneyRule(kind, r.actions) ? r : null
}

/** Sales, spend and its own changes, day by day, of the campaigns it changed in 30 days. */
export async function moneyRuleDays(kind: MoneyRuleKind, id: string, days: number, now: Date = new Date()) {
  if (!await findRule(kind, id)) return null
  const from = new Date(utcDay(now).getTime() - days * DAY)
  const writes = await prisma.advertisingActionLog.findMany({ where: { userId: { in: ruleActors(id) }, actionType: { in: CHANGE[kind] }, entityType: 'CAMPAIGN', createdAt: { gte: new Date(now.getTime() - EFFECT_LOOKBACK_DAYS * DAY) } }, select: { entityId: true, createdAt: true, amazonResponseStatus: true } })
  const mine = writes.filter((w) => !UNSENT.has(String(w.amazonResponseStatus ?? ''))), perf = await campaignDays([...new Set(mine.map((w) => w.entityId))], from, now)
  return Array.from({ length: days }, (_, i) => {
    const day = dayKey(new Date(from.getTime() + i * DAY)), on = perf.filter((p) => dayKey(p.date) === day), one = new Set(perf.map((p) => p.currency)).size === 1
    return { day, changes: mine.filter((w) => dayKey(w.createdAt) === day).length, orders: on.reduce((n, p) => n + p.orders, 0), ...(one ? { spendCents: on.reduce((n, p) => n + p.spendCents, 0), salesCents: on.reduce((n, p) => n + p.salesCents, 0) } : {}) }
  })
}

export interface MoneyArchive { id: string; name: string; archived: boolean; already: boolean; expiredAsks: number; cancelledWrites: number }
export async function setMoneyRuleArchived(kind: MoneyRuleKind, id: string, archived: boolean, actor: AdsActor): Promise<MoneyArchive | null> {
  const rule = await findRule(kind, id)
  if (!rule) return null
  const base = { id: rule.id, name: rule.name, archived, expiredAsks: 0, cancelledWrites: 0 }
  if ((rule.domain === ARCHIVED_ADS_DOMAIN) === archived) return { ...base, already: true }
  const before = { domain: rule.domain, enabled: rule.enabled, dryRun: rule.dryRun, autonomyLevel: rule.autonomyLevel }, after = { domain: archived ? ARCHIVED_ADS_DOMAIN : 'advertising', enabled: false, dryRun: true, autonomyLevel: 'OFF' }
  const expiredAsks = await prisma.$transaction(async (tx) => {
    await tx.automationRule.update({ where: { id }, data: after })
    const gone = archived ? (await tx.adsRuleSuggestion.updateMany({ where: { ruleId: id, status: 'pending' }, data: { status: 'expired', decidedAt: new Date(), decidedBy: 'system:archived' } })).count : 0
    await tx.advertisingActionLog.create({ data: { userId: actor, actionType: archived ? 'archive_rule' : 'restore_rule', entityType: 'RULE', entityId: id, payloadBefore: before, payloadAfter: after, amazonResponseStatus: 'SUCCESS', evidence: { metric: 'operator_rule_edit', note: archived ? `${rule.name} archived (runs and changes kept; ${gone} waiting asks expired)` : `${rule.name} restored at Off` } } })
    return gone
  })
  // Its writes that wait in the queue do not go any more; one the worker has taken already lands.
  let cancelledWrites = 0
  if (archived) {
    const queued = await prisma.advertisingActionLog.findMany({ where: { userId: { in: ruleActors(id) }, amazonResponseStatus: 'PENDING', outboundQueueId: { not: null } }, select: { outboundQueueId: true } })
    const { cancelPendingMutation } = await import('../ads-mutation.service.js')
    for (const q of new Set(queued.map((x) => x.outboundQueueId as string))) if ((await cancelPendingMutation(q).catch(() => ({ ok: false }))).ok) cancelledWrites++
  }
  return { ...base, already: false, expiredAsks, cancelledWrites }
}
