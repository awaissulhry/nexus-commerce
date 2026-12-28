/**
 * GET /advertising/room/helper?id= — what the window of one helper says beside its line in the list: how far a rule is on its way to
 * Auto, its last looks (14 days), its own limits, where it may act, what it changes next, and whether it can be started by hand. A
 * helper that has its switch on a page of its own (a plan, a goal) has no window here: null.
 */
import type { AdsRoomOne, AdsRoomRun } from '@nexus/shared/ads-room'
import prisma from '../../../db.js'
import type { RuleGuardrails } from '../../ads-core/ebay-rule-guardrails.js'
import { isRefused } from '../../automation/service-outcome.js'
import { getEngineDetail } from '../ads-control-room-detail.service.js'
import { getEngineLevers } from '../ads-control-room.service.js'
import { adsRuleGateStatus, GRADUATION_GATE } from '../ads-rule-crud.service.js'
import { ruleStoredSchedule } from '../ads-rule-schedule.js'
import { builderScopeCampaignIds, producedActionTypes } from '../ads-rule-adapter.service.js'
import { ruleRunTimes, ruleWords, scheduleWords } from '../bid-rules/pure.js'
import { harvestSentence } from '../harvest/rules.js'
import { kindOfActions } from '../today/kinds.js'
import { wasteSentence } from '../waste-rules/pure.js'
import { normalizeMarketplaceCode } from '../../../utils/marketplace-code.js'
import { jobOfKind } from './pure.js'

const DAY = 86_400_000, DAYS = 14, SHOWN = 20
const NONE = { says: null, nextAt: null, proof: null, runs: null, limits: [], scope: null, every: null, next: [], job: null, server: null, run: null }
/** Shown apart (days, looks, finds) or said by the switch itself. */
const KNOWN = new Set(['RULE_ENABLED', 'RULE_DRY_RUN', 'OBSERVATION_WINDOW', 'HAS_EVALUATIONS', 'HAS_MATCHES'])
const RESULT: Readonly<Record<string, AdsRoomRun['result']>> = { SUCCESS: 'done', PARTIAL: 'done', FAILED: 'failed', DRY_RUN: 'nothing', RUNNING: 'running' }
/** Pure. */
export const resultOf = (status: string): AdsRoomRun['result'] => RESULT[status] ?? 'nothing'

export async function roomOne(id: string, now = new Date()): Promise<AdsRoomOne | null> {
  const [kind, key] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
  return !key ? null : kind === 'rule' ? ruleOne(id, key, now) : kind === 'ebay' ? ebayOne(id, key, now) : kind === 'engine' ? engineOne(id, key) : null
}

/** What a rule does, as the page that lists it says it. Pure. */
export function sentenceOf(r: { trigger: string; conditions: unknown; actions: unknown; scopeMarketplace?: string | null }): string {
  const job = jobOfKind(kindOfActions(producedActionTypes(r))), sign = /^(UK|GB)$/.test(normalizeMarketplaceCode(r.scopeMarketplace) ?? '') ? '£' : '€'
  return job === 'harvest' ? harvestSentence(r) : job === 'blocks' ? wasteSentence(r, (x) => ruleWords(x, sign).line) : ruleWords(r, sign).line
}

async function ruleOne(id: string, key: string, now: Date): Promise<AdsRoomOne | null> {
  const since = new Date(now.getTime() - DAYS * DAY), where = { ruleId: key, startedAt: { gte: since } }
  const r = await prisma.automationRule.findFirst({ where: { id: key, domain: 'advertising' } })
  if (!r) return null
  const [gate, list, count, failed] = await Promise.all([
    adsRuleGateStatus(key).catch(() => null), prisma.automationRuleExecution.findMany({ where, orderBy: { startedAt: 'desc' }, take: SHOWN, select: { id: true, startedAt: true, status: true, durationMs: true, errorMessage: true } }),
    prisma.automationRuleExecution.count({ where }), prisma.automationRuleExecution.count({ where: { ...where, status: 'FAILED' } }),
  ])
  const missing = gate && !isRefused(gate) ? gate.value.checks.filter((c) => !c.passed && !KNOWN.has(c.id)).map((c) => c.label) : []
  const picked = r.scopeCampaignId || r.scopePortfolioId ? null : builderScopeCampaignIds(r.actions)
  return {
    ...NONE, id, says: sentenceOf(r), nextAt: r.enabled ? ruleRunTimes(ruleStoredSchedule(r.actions), r.lastEvaluatedAt, now).nextRunAt?.toISOString() ?? null : null,
    proof: { days: Math.floor((now.getTime() - r.createdAt.getTime()) / DAY), daysNeeded: GRADUATION_GATE.observationDays, checks: r.evaluationCount, checksNeeded: GRADUATION_GATE.evaluations, finds: r.matchCount, findsNeeded: GRADUATION_GATE.matches, other: missing },
    runs: { list: list.map((x) => ({ id: x.id, at: x.startedAt.toISOString(), result: resultOf(x.status), tookMs: x.durationMs, said: x.errorMessage, byHand: false })), days: DAYS, count, failed, byHand: 0 },
    limits: [
      { key: 'changes_day', value: r.maxWritesPerDay, unit: 'count', edit: true }, { key: 'looks_day', value: r.maxExecutionsPerDay, unit: 'count', edit: true },
      { key: 'one_change', value: r.maxValueCentsEur, unit: 'money', edit: true }, { key: 'spend_day', value: r.maxDailyAdSpendCentsEur, unit: 'money', edit: true },
    ],
    scope: { market: r.scopeMarketplace, portfolioId: r.scopePortfolioId, campaignId: r.scopeCampaignId, productId: r.scopeProductId, picked: picked ? new Set(picked).size : null }, every: scheduleWords(ruleStoredSchedule(r.actions)),
  }
}

async function ebayOne(id: string, key: string, now: Date): Promise<AdsRoomOne | null> {
  const since = new Date(now.getTime() - DAYS * DAY), r = await prisma.ebayAdsRule.findFirst({ where: { id: key } })
  if (!r) return null
  const where = { ruleId: key, createdAt: { gte: since } }, own = (r.guardrails && typeof r.guardrails === 'object' ? r.guardrails : {}) as RuleGuardrails
  const [list, count, failed] = await Promise.all([prisma.ebayAdsRuleExecution.findMany({ where, orderBy: { createdAt: 'desc' }, take: SHOWN, select: { id: true, createdAt: true, status: true, matched: true, proposed: true, applied: true } }), prisma.ebayAdsRuleExecution.count({ where }), prisma.ebayAdsRuleExecution.count({ where: { ...where, status: 'FAILED' } })])
  return {
    ...NONE, id,
    runs: { list: list.map((x) => ({ id: x.id, at: x.createdAt.toISOString(), result: x.status === 'FAILED' ? 'failed' : x.applied + x.proposed > 0 ? 'done' : 'nothing', tookMs: null, said: x.applied + x.proposed > 0 ? `${x.applied} changed, ${x.proposed} asked` : null, byHand: false })), days: DAYS, count, failed, byHand: 0 },
    limits: [
      { key: 'changes_look', value: own.maxActionsPerRun ?? null, unit: 'count', edit: false }, { key: 'step_most', value: own.maxBidChangePct ?? null, unit: 'percent', edit: false },
      { key: 'least_clicks', value: own.minClicks ?? null, unit: 'count', edit: false }, { key: 'least_spend', value: own.minSpendCents ?? null, unit: 'money', edit: false }, { key: 'rest_hours', value: r.cooldownHours, unit: 'count', edit: false },
    ],
    scope: { market: r.marketplace, portfolioId: null, campaignId: null, productId: null, picked: null }, every: 'daily',
  }
}

async function engineOne(id: string, key: string): Promise<AdsRoomOne | null> {
  const [d, { levers }] = await Promise.all([getEngineDetail(key, { days: DAYS }), getEngineLevers()]), l = levers.find((x) => x.key === key)
  if (!d || !l) return null
  return {
    ...NONE, id, every: l.schedule, job: l.cron, server: l.control.env.reason, next: [l.scope, l.exposure.start].filter((x): x is string => !!x),
    runs: { list: d.runs.slice(0, SHOWN).map((x) => ({ id: x.id, at: x.startedAt.toISOString(), result: resultOf(x.status), tookMs: x.durationMs, said: x.summary, byHand: x.triggeredBy === 'manual' })), days: DAYS, count: d.health.runs14d, failed: d.health.failures14d, byHand: d.health.manual14d },
    run: d.run.jobName ? { job: d.run.jobName, held: d.run.available ? null : d.run.why } : null,
  }
}
