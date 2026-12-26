/**
 * GET /advertising/today/health — what stands under the alerts: the products with trouble in stock or buy box (stock.ts), and the
 * helpers of Nexus: does each one run, how far may it go, what did it do today. The engines come from the Control Room's own list
 * (ads-control-room.service.ts), so both pages say the same step for the same engine.
 */
import type { AdsTodayHealth, AdsTodayHelper, AdsTodayStep } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { resolveAutonomy } from '../ads-autonomy.js'
import { autoUndoLevel } from '../ads-auto-undo.service.js'
import { getEngineLevers, type EngineLever } from '../ads-control-room.service.js'
import { read } from '../manager/run.js'
import { runsAs } from '../rule-runs-as.js'
import { STEP, stepsOf } from './kinds.js'
import { limitsNow } from './marks.js'
import { holdsNow } from './stock.js'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
/** The helpers a person knows, the engines behind each, and how often each one looks. */
interface Of { id: string; name: string; engines: readonly string[]; jobs: readonly string[]; everyMs: number }
export const HELPERS: readonly Of[] = [
  { id: 'rules', name: 'Rules', engines: [], jobs: ['advertising-rule-evaluator'], everyMs: 15 * MIN },
  { id: 'hourly', name: 'Hourly bids', engines: ['rank-defend', 'dayparting'], jobs: ['ad-rank-defend'], everyMs: 15 * MIN },
  { id: 'brain', name: 'Nexus Brain', engines: ['bid-brain', 'brain-money', 'brain-state', 'brain-negatives', 'brain-harvest', 'brain-strategy', 'brain-hours', 'brain-structure'], jobs: ['ads-bid-brain-shadow'], everyMs: 6 * HOUR },
  { id: 'budget', name: 'Budget Manager', engines: ['budget-enforce', 'budget-schedules', 'budget-pools'], jobs: ['ad-budget-enforce'], everyMs: 30 * MIN },
  { id: 'ebay', name: 'eBay rules', engines: [], jobs: ['ebay-ads-automation-evaluate'], everyMs: DAY },
  { id: 'goals', name: 'AI goals and Claude', engines: ['autopilot'], jobs: ['ad-autopilot'], everyMs: 15 * MIN },
  { id: 'judge', name: 'The judge', engines: [], jobs: ['ads-auto-undo'], everyMs: DAY },
  { id: 'brake', name: 'Emergency brake', engines: ['anomaly-guard'], jobs: ['ads-anomaly-guard'], everyMs: 10 * MIN },
  { id: 'send', name: 'Sending to the shops', engines: ['write-delivery'], jobs: ['drain-ads-sync'], everyMs: MIN },
]
const RANK: AdsTodayStep[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
export const strongest = (steps: readonly AdsTodayStep[]): AdsTodayStep => steps.reduce<AdsTodayStep>((a, b) => (RANK.indexOf(b) > RANK.indexOf(a) ? b : a), 'OFF')
/**
 * What is wrong with a helper: its last look failed, or it is late (three times its rhythm, and never under half an hour), while it
 * should be working. One that is off cannot be late. Pure; the page writes the words.
 */
export function troubleOf(h: { step: AdsTodayStep; everyMs: number; lastAt: Date | null; lastStatus: string | null }, now: Date): 'failed' | 'late' | 'never' | null {
  if (h.step === 'OFF') return null
  if (!h.lastAt) return 'never'
  if (h.lastStatus === 'FAILED') return 'failed'
  return now.getTime() - h.lastAt.getTime() > Math.max(3 * h.everyMs, 30 * MIN) ? 'late' : null
}

export async function healthNow(now = new Date()): Promise<AdsTodayHealth> {
  const unread: string[] = [], or = <T>(part: string, work: Promise<T>): Promise<T | null> => work.catch((e: unknown) => { unread.push(part); logger.warn('[ads-today] a part of the health could not be read', { part, error: e instanceof Error ? e.message : String(e) }); return null })
  const [holds, helpers, rules] = await Promise.all([or('stock', limitsNow().then(holdsNow)), or('helpers', helpersNow(now)), or('rules', rulesNow(now))])
  return { at: now.toISOString(), holds, helpers, rules, unread }
}

async function rulesNow(now: Date): Promise<NonNullable<AdsTodayHealth['rules']>> {
  const since = new Date(now.getTime() - 30 * DAY)
  const [rules, ebay, runs, ebayRuns] = await Promise.all([
    prisma.automationRule.findMany({ where: { domain: 'advertising' }, select: { enabled: true, dryRun: true, autonomyLevel: true, actions: true } }), prisma.ebayAdsRule.findMany({ select: { enabled: true, mode: true } }),
    prisma.automationRuleExecution.groupBy({ by: ['status'], where: { rule: { domain: 'advertising' }, startedAt: { gte: since } }, _count: { _all: true } }), prisma.ebayAdsRuleExecution.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
  ])
  const all = [...runs, ...ebayRuns], n = (f: (s: string) => boolean) => all.filter((r) => f(r.status)).reduce((x, r) => x + r._count._all, 0)
  return { steps: stepsOf([...rules.map((r) => ({ step: STEP[runsAs(resolveAutonomy(r), r.actions)] ?? 'OFF' as const })), ...ebay.map((r) => ({ step: r.enabled ? STEP[r.mode] ?? 'ASK' as const : 'OFF' as const }))]).steps, looks: n(() => true), failed: n((s) => s === 'FAILED' || s === 'PARTIAL') }
}

async function helpersNow(now: Date): Promise<AdsTodayHelper[]> {
  const today = new Date(now); today.setHours(0, 0, 0, 0)
  const [{ levers, global }, runs, did, ebay, ebayRules, goals, rules, judge, dead] = await Promise.all([
    getEngineLevers(), read<{ job: string; at: Date; status: string }>(`SELECT DISTINCT ON ("jobName") "jobName" AS job, "startedAt" AS at, status::text AS status FROM "CronRun" WHERE "jobName" = ANY($1::text[]) ORDER BY "jobName", "startedAt" DESC`, [HELPERS.flatMap((h) => h.jobs)]),
    read<{ actor: string; n: number }>(`SELECT COALESCE("userId", '') AS actor, COUNT(*)::int AS n FROM "AdvertisingActionLog" WHERE "createdAt" >= $1 AND ("amazonResponseStatus" IS NULL OR "amazonResponseStatus" IN ('SUCCESS', 'PENDING')) GROUP BY 1`, [today]),
    prisma.ebayAdsProposal.count({ where: { status: 'APPLIED', decidedBy: { startsWith: 'automation' }, decidedAt: { gte: today } } }), prisma.ebayAdsRule.findMany({ select: { enabled: true, mode: true } }), prisma.autopilotPlan.findMany({ select: { enabled: true, autonomy: true } }),
    prisma.automationRule.findMany({ where: { domain: 'advertising' }, select: { id: true, enabled: true, dryRun: true, autonomyLevel: true, actions: true } }), autoUndoLevel(), prisma.outboundSyncQueue.count({ where: { syncType: { startsWith: 'AD_' }, isDead: true, createdAt: { gte: new Date(now.getTime() - 7 * DAY) } } }),
  ])
  const ruleIds = new Set(rules.map((r) => r.id)), modes = new Map(levers.map((l: EngineLever) => [l.key, STEP[l.mode] ?? 'OFF' as const])), stopped = global.halted || global.envKill
  const count = (f: (actor: string) => boolean) => did.filter((d) => f(d.actor.replace(/^(automation:)+/, 'automation:'))).reduce((n, d) => n + d.n, 0), rule = (a: string) => ruleIds.has(a.replace(/^automation:(rule-)?/, ''))
  const own: Record<string, { step?: AdsTodayStep; today: number }> = {
    rules: { step: strongest(rules.map((r) => STEP[runsAs(resolveAutonomy(r), r.actions)] ?? 'OFF')), today: count(rule) }, hourly: { today: count((a) => /^automation:(rank-(defend|plan)|dayparting)/.test(a)) }, brain: { today: count((a) => /^automation:.*brain/.test(a)) },
    budget: { today: count((a) => /^automation:budget/.test(a)) }, ebay: { step: strongest(ebayRules.map((r) => (r.enabled ? STEP[r.mode] ?? 'ASK' : 'OFF'))), today: ebay }, goals: { step: strongest(goals.map((g) => (g.enabled ? STEP[g.autonomy] ?? 'OFF' : 'OFF'))), today: count((a) => /^automation:(autopilot|ad-autopilot)|claude|^agent:/.test(a)) },
    judge: { step: STEP[judge.level] ?? 'OFF', today: count((a) => a === 'automation:auto-undo') }, brake: { today: 0 }, send: { today: did.reduce((n, d) => n + d.n, 0) },
  }
  return HELPERS.map((h): AdsTodayHelper => {
    const run = runs.filter((r) => h.jobs.includes(r.job)).sort((a, b) => b.at.getTime() - a.at.getTime())[0], me = own[h.id]!, step = me.step ?? strongest(h.engines.map((e) => modes.get(e) ?? 'OFF')), wrong = troubleOf({ step, everyMs: h.everyMs, lastAt: run?.at ?? null, lastStatus: run?.status ?? null }, now)
    return { id: h.id, name: h.name, step, lastAt: run?.at.toISOString() ?? null, nextAt: run && step !== 'OFF' ? new Date(Math.max(now.getTime(), run.at.getTime() + h.everyMs)).toISOString() : null, today: me.today, trouble: h.id === 'send' && dead > 0 ? `not_arrived:${dead}` : stopped && h.id !== 'send' && h.id !== 'brake' && step !== 'OFF' ? 'stopped' : wrong }
  })
}
