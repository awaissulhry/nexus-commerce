/**
 * RP-5a (S7) — one health read for the replenishment jobs: `GET /api/fulfillment/replenishment/health`.
 *
 * Per job: its gate env flag (name, the raw value the SCHEDULER sees, on/off by the scheduler's own parser), whether
 * the scheduler registered it, its schedule and next run (UTC), the last run (time, outcome, summary) and the last
 * error. Read only: it switches nothing, runs nothing.
 *
 * Sources, all shared (never this process's memory):
 *   - gate + scheduled: the scheduler's published runtime snapshot (`readLiveProcesses`, `schedulerFlagEnabled`,
 *     `readCronJobStatus` → `resolveScheduled`). Unknown → null plus an UnknownValue, never a guess.
 *   - runs: the CronRun rows `recordCronRun` writes, in the caller's business (workspace-scoped client).
 *
 * THE 11 JOBS — every cron in RE-1 §3.1 that feeds or acts on replenishment, the same 11 rows as board R18 Health:
 *    1 sales-aggregate-refresh   02:45      on unless NEXUS_ENABLE_SALES_AGGREGATE_REFRESH_CRON=0
 *    2 forecast                  03:30      only when NEXUS_ENABLE_FORECAST_CRON=1
 *    3 forecast-accuracy         04:00      on unless NEXUS_ENABLE_FORECAST_ACCURACY_CRON=0
 *    4 fba-restock-ingestion     04:00      on unless NEXUS_ENABLE_FBA_RESTOCK_CRON=0
 *    5 replenishment-recompute   04:30      on unless NEXUS_ENABLE_REPLENISHMENT_RECOMPUTE_CRON=0
 *    6 auto-po                   05:00      on unless NEXUS_ENABLE_AUTO_PO_CRON=0      (held OFF in production)
 *    7 lead-time-stats           06:00      on unless NEXUS_ENABLE_LEAD_TIME_STATS_CRON=0
 *    8 stockout-detector         06:30      on unless NEXUS_ENABLE_STOCKOUT_DETECTOR_CRON=0
 *    9 abc-classification        Mon 04:00  on unless NEXUS_ENABLE_ABC_CRON=0
 *   10 automation-rule-evaluator every 15 m only when NEXUS_ENABLE_AUTOMATION_RULE_CRON=1 (OFF in production)
 *   11 fba-automation            every 15 m only when NEXUS_ENABLE_FBA_AUTOMATION_CRON=1 (owned by Outbound › FBA)
 * Left out on purpose: scheduled PO (NEXUS_ENABLE_SCHEDULED_PO, "not involved" in RE-1), lot-expiry, FBA status poll,
 * sync drift, reservation sweep (Stock / Outbound jobs).
 *
 * Schedule: the job's own override env (e.g. NEXUS_AUTO_PO_SCHEDULE) as THIS process sees it, else the job's default —
 * the same assumption tracking-pushback-schedule.ts makes (the scheduler does not publish its schedule overrides;
 * `schedule.source` says which one was used). Next run is computed in UTC, the timezone the servers run in.
 */
import parser from 'cron-parser'
import prisma from '../../db.js'
import { readFlag, readLiveProcesses, type LiveProcesses, type UnknownValue } from '../../lib/runtime-status/process-snapshot.js'
import { readFailedSkus, type FailedSkus } from './failed-skus.js'
import { CRON_JOBS, flagIs, readCronJobStatus, schedulerFlagEnabled, type CronJobSpec } from '../runtime-status/cron-status.service.js'

export type GateRule = 'on_unless_0' | 'only_when_1'

export interface ReplenishmentJobSpec {
  key: string
  label: string
  /** The lane that owns the job's switch and screen. */
  area: 'replenishment' | 'outbound'
  cron: CronJobSpec
  gate: { name: string; rule: GateRule }
  schedule: { default: string; overrideEnv: string | null }
}

const job = (
  key: keyof typeof CRON_JOBS, label: string, gate: string, rule: GateRule, schedule: string, overrideEnv: string | null,
  area: ReplenishmentJobSpec['area'] = 'replenishment',
): ReplenishmentJobSpec => ({ key, label, area, cron: CRON_JOBS[key], gate: { name: gate, rule }, schedule: { default: schedule, overrideEnv } })

/** The 11 jobs, in the order they run each night (see the header). Defaults match each job file's own. */
export const REPLENISHMENT_JOBS: readonly ReplenishmentJobSpec[] = [
  job('salesAggregateRefresh', 'Sales refresh', 'NEXUS_ENABLE_SALES_AGGREGATE_REFRESH_CRON', 'on_unless_0', '45 2 * * *', 'NEXUS_SALES_AGGREGATE_REFRESH_SCHEDULE'),
  job('forecast', 'Forecast', 'NEXUS_ENABLE_FORECAST_CRON', 'only_when_1', '30 3 * * *', 'NEXUS_FORECAST_CRON_SCHEDULE'),
  job('forecastAccuracy', 'Forecast accuracy', 'NEXUS_ENABLE_FORECAST_ACCURACY_CRON', 'on_unless_0', '0 4 * * *', 'NEXUS_FORECAST_ACCURACY_SCHEDULE'),
  job('fbaRestock', 'FBA restock signal', 'NEXUS_ENABLE_FBA_RESTOCK_CRON', 'on_unless_0', '0 4 * * *', 'NEXUS_FBA_RESTOCK_SCHEDULE'),
  job('replenishmentRecompute', 'Suggestions recompute', 'NEXUS_ENABLE_REPLENISHMENT_RECOMPUTE_CRON', 'on_unless_0', '30 4 * * *', 'NEXUS_REPLENISHMENT_RECOMPUTE_SCHEDULE'),
  job('autoPo', 'Auto-PO', 'NEXUS_ENABLE_AUTO_PO_CRON', 'on_unless_0', '0 5 * * *', 'NEXUS_AUTO_PO_SCHEDULE'),
  job('leadTimeStats', 'Lead-time stats', 'NEXUS_ENABLE_LEAD_TIME_STATS_CRON', 'on_unless_0', '0 6 * * *', 'NEXUS_LEAD_TIME_STATS_SCHEDULE'),
  job('stockoutDetector', 'Stockout detector', 'NEXUS_ENABLE_STOCKOUT_DETECTOR_CRON', 'on_unless_0', '30 6 * * *', 'NEXUS_STOCKOUT_DETECTOR_SCHEDULE'),
  job('abcClassification', 'ABC classes', 'NEXUS_ENABLE_ABC_CRON', 'on_unless_0', '0 4 * * 1', 'NEXUS_ABC_CRON_SCHEDULE'),
  job('automationRuleEvaluator', 'Automation rules', 'NEXUS_ENABLE_AUTOMATION_RULE_CRON', 'only_when_1', '*/15 * * * *', 'NEXUS_AUTOMATION_RULE_SCHEDULE'),
  // FBA_AUTOMATION_SCHEDULE in jobs/fba-automation.job.ts; it has no override env.
  job('fbaAutomation', 'FBA send automation', 'NEXUS_ENABLE_FBA_AUTOMATION_CRON', 'only_when_1', '*/15 * * * *', null, 'outbound'),
]

export type RunOutcome = 'ok' | 'partial' | 'failed' | 'running' | 'not_configured'

export interface ReplenishmentJobHealth {
  key: string
  label: string
  area: ReplenishmentJobSpec['area']
  jobName: string
  gate: { name: string; rule: GateRule; raw: string | null; enabled: boolean | null }
  /** Registered in the live scheduler; null when that cannot be known (see `unknown`). */
  scheduled: boolean | null
  schedule: { expression: string; source: 'default' | 'override'; overrideEnv: string | null; timezone: 'UTC' }
  /** Next tick of the schedule; null when the gate is off, the scheduler did not register it, or it cannot be parsed. */
  nextRunAt: Date | null
  lastRun: {
    startedAt: Date
    finishedAt: Date | null
    outcome: RunOutcome
    ok: boolean | null
    summary: string | null
    /** The SKUs this run failed on, when it named them (failed-skus.ts). */
    failedSkus: FailedSkus | null
    triggeredBy: string
  } | null
  lastSuccessAt: Date | null
  lastError: { at: Date; status: string; message: string } | null
  unknown: UnknownValue[]
}

export interface ReplenishmentHealth {
  readAt: Date
  jobs: ReplenishmentJobHealth[]
  counts: { total: number; on: number; off: number; unknown: number }
}

const GATE_PARSER: Record<GateRule, (raw: string | null) => boolean> = { on_unless_0: flagIs.notZero, only_when_1: flagIs.one }

export function outcomeOf(status: string): RunOutcome {
  switch (status) {
    case 'SUCCESS': return 'ok'
    case 'PARTIAL': return 'partial'
    case 'FAILED': return 'failed'
    case 'RUNNING': return 'running'
    case 'NOT_CONFIGURED': return 'not_configured'
    default: return 'failed'
  }
}

/** The schedule the job uses and its next tick after `now` (UTC). */
export function scheduleOf(spec: ReplenishmentJobSpec, env: NodeJS.ProcessEnv = process.env) {
  const override = spec.schedule.overrideEnv ? env[spec.schedule.overrideEnv]?.trim() : undefined
  return {
    expression: override || spec.schedule.default,
    source: (override ? 'override' : 'default') as 'default' | 'override',
    overrideEnv: spec.schedule.overrideEnv,
    timezone: 'UTC' as const,
  }
}

export function nextRunAfter(expression: string, now: Date): Date | null {
  try {
    return parser.parseExpression(expression, { currentDate: now, tz: 'UTC' }).next().toDate()
  } catch {
    return null
  }
}

async function lastErrorOf(jobName: string) {
  return prisma.cronRun.findFirst({
    where: { jobName, errorMessage: { not: null } },
    orderBy: { startedAt: 'desc' },
    select: { startedAt: true, finishedAt: true, status: true, errorMessage: true },
  })
}

async function jobHealth(spec: ReplenishmentJobSpec, live: LiveProcesses, now: Date, env: NodeJS.ProcessEnv): Promise<ReplenishmentJobHealth> {
  const fieldPrefix = `jobs.${spec.key}.`
  const flag = schedulerFlagEnabled(live, spec.gate.name, (raw) => GATE_PARSER[spec.gate.rule](raw), `${fieldPrefix}gate.enabled`)
  const [status, lastError] = await Promise.all([
    readCronJobStatus(spec.cron, { live, fieldPrefix }),
    lastErrorOf(spec.cron.jobName),
  ])
  const raw = flag.value === null ? null : readFlag(live, 'scheduler', spec.gate.name).raw
  const schedule = scheduleOf(spec, env)
  const mayRun = flag.value !== false && status.scheduled !== false
  const run = status.lastRun
  const { summary, failed } = readFailedSkus(run?.outputSummary ?? null)
  return {
    key: spec.key,
    label: spec.label,
    area: spec.area,
    jobName: spec.cron.jobName,
    gate: { name: spec.gate.name, rule: spec.gate.rule, raw, enabled: flag.value },
    scheduled: status.scheduled,
    schedule,
    nextRunAt: mayRun ? nextRunAfter(schedule.expression, now) : null,
    lastRun: run
      ? {
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          outcome: outcomeOf(run.status),
          ok: run.status === 'RUNNING' ? null : run.status === 'SUCCESS',
          summary,
          failedSkus: failed,
          triggeredBy: run.triggeredBy,
        }
      : null,
    lastSuccessAt: status.lastRunAt,
    lastError: lastError?.errorMessage
      ? { at: lastError.finishedAt ?? lastError.startedAt, status: lastError.status, message: lastError.errorMessage }
      : null,
    unknown: [...(flag.unknown ? [flag.unknown] : []), ...status.unknown],
  }
}

export async function readReplenishmentHealth(
  options: { live?: LiveProcesses; now?: Date; env?: NodeJS.ProcessEnv } = {},
): Promise<ReplenishmentHealth> {
  const now = options.now ?? new Date()
  const live = options.live ?? (await readLiveProcesses())
  const jobs = await Promise.all(REPLENISHMENT_JOBS.map((spec) => jobHealth(spec, live, now, options.env ?? process.env)))
  return {
    readAt: now,
    jobs,
    counts: {
      total: jobs.length,
      on: jobs.filter((j) => j.gate.enabled === true).length,
      off: jobs.filter((j) => j.gate.enabled === false).length,
      unknown: jobs.filter((j) => j.gate.enabled === null).length,
    },
  }
}
