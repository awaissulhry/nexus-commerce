/**
 * W7.2 — Bulk-ops trigger emission.
 *
 * Bridges domain events into the AutomationRule evaluator. The
 * evaluator fires rules where `domain='bulk-operations' && trigger=X`
 * — this module owns the `X` values and the context shape each
 * trigger carries.
 *
 * Emit calls are fire-and-forget: a rule throwing inside the
 * evaluator must never block the bulk-action / schedule path that
 * fired the trigger. Failures log and move on.
 */

import prisma from '../../db.js'
import { evaluateAllRulesForTrigger } from '../automation-rule.service.js'
import { logger } from '../../utils/logger.js'

const DOMAIN = 'bulk-operations'

export interface BulkJobCompletedContext {
  job: {
    id: string
    jobName: string
    actionType: string
    channel: string | null
    status: string
    totalItems: number
    processedItems: number
    failedItems: number
    skippedItems: number
    progressPercent: number
    /** Failure rate as a 0..1 fraction. Lets rules write
     *  `bulk.failureRate gt 0.2` without recomputing. */
    failureRate: number
    durationMs: number | null
    createdBy: string | null
  }
}

export interface ScheduleFiredContext {
  schedule: {
    id: string
    name: string
    actionType: string
    runCount: number
    cronExpression: string | null
  }
  jobId: string | null
}

export interface BulkCronTickContext {
  /** ISO timestamp of the tick — useful for time-based rules. */
  tickAt: string
}

export interface BulkJobsFailingContext {
  jobs: { /** Bulk jobs that failed in the last hour. */ failed: number; /** All that ended in it. */ finished: number; /** 0..1 */ failureRate: number; lastFailedName: string | null; lastFailedKind: string | null }
}

/** The context a finished job gives its rules — also what AUTO-2's "Try it" tests a rule against (bulk-rule-try.ts). */
export function bulkJobCompletedContext(args: BulkJobFinished): BulkJobCompletedContext {
  const total = Math.max(args.totalItems, 1)
  return {
    job: {
      id: args.jobId,
      jobName: args.jobName,
      actionType: args.actionType,
      channel: args.channel,
      status: args.status,
      totalItems: args.totalItems,
      processedItems: args.processedItems,
      failedItems: args.failedItems,
      skippedItems: args.skippedItems,
      progressPercent: args.progressPercent,
      failureRate: args.failedItems / total,
      durationMs: args.startedAt && args.completedAt ? args.completedAt.getTime() - args.startedAt.getTime() : null,
      createdBy: args.createdBy,
    },
  }
}

export interface BulkJobFinished {
  jobId: string
  jobName: string
  actionType: string
  channel: string | null
  status: string
  totalItems: number
  processedItems: number
  failedItems: number
  skippedItems: number
  progressPercent: number
  startedAt: Date | null
  completedAt: Date | null
  createdBy: string | null
}

/**
 * Fire the `bulk_job_completed` trigger. Called from
 * BulkActionService.processJob after the terminal status update.
 * Emits in the background — the caller doesn't await.
 */
export function emitBulkJobCompleted(args: BulkJobFinished): void {
  const ctx = bulkJobCompletedContext(args)
  void evaluateAllRulesForTrigger({
    domain: DOMAIN,
    trigger: 'bulk_job_completed',
    context: ctx,
  }).catch((err) => {
    logger.warn(
      `[automation] bulk_job_completed evaluation failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  })
}

/**
 * Fire the `schedule_fired` trigger. Called from the W6.2 worker
 * after each schedule successfully creates a BulkActionJob.
 */
export function emitScheduleFired(args: {
  scheduleId: string
  name: string
  actionType: string
  runCount: number
  cronExpression: string | null
  jobId: string | null
}): void {
  const ctx: ScheduleFiredContext = {
    schedule: {
      id: args.scheduleId,
      name: args.name,
      actionType: args.actionType,
      runCount: args.runCount,
      cronExpression: args.cronExpression,
    },
    jobId: args.jobId,
  }
  void evaluateAllRulesForTrigger({
    domain: DOMAIN,
    trigger: 'schedule_fired',
    context: ctx,
  }).catch((err) => {
    logger.warn(
      `[automation] schedule_fired evaluation failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  })
}

/**
 * Fire the recurring `bulk_cron_tick` trigger. Mirrors the
 * replenishment 'cron_tick' but with domain='bulk-operations' so
 * bulk-ops rules don't fire when the replenishment evaluator runs.
 */
export async function fireBulkCronTick(): Promise<void> {
  const ctx: BulkCronTickContext = { tickAt: new Date().toISOString() }
  await evaluateAllRulesForTrigger({
    domain: DOMAIN,
    trigger: 'bulk_cron_tick',
    context: ctx,
  })
}

// ── Many bulk jobs fail ─────────────────────────────────────────────

/** "Many": fewer than this in one hour is an ordinary day. A rule may ask for more with a condition. */
export const FAILING_JOBS = 5
const HOUR_MS = 60 * 60_000
const ENDED = ['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED'] as const

/** What stands in the last hour. Counted from the jobs themselves, so also a job that ended with a crash is in it. */
export async function bulkJobsFailingContext(now = new Date()): Promise<BulkJobsFailingContext> {
  const completedAt = { gt: new Date(now.getTime() - HOUR_MS), lte: now }
  const [finished, failed, last] = await Promise.all([
    prisma.bulkActionJob.count({ where: { completedAt, status: { in: [...ENDED] } } }),
    prisma.bulkActionJob.count({ where: { completedAt, status: 'FAILED' } }),
    prisma.bulkActionJob.findFirst({ where: { completedAt, status: 'FAILED' }, orderBy: { completedAt: 'desc' }, select: { jobName: true, actionType: true } }),
  ])
  return { jobs: { failed, finished, failureRate: finished ? failed / finished : 0, lastFailedName: last?.jobName ?? null, lastFailedKind: last?.actionType ?? null } }
}

/**
 * The 15-minute clock: fires `bulk_jobs_failing` when many jobs failed in the last hour. A rule that ran for it in this hour is left
 * out, so one bad hour is one run and not four; its own run rows say so, for every server. Everything else (dry run, daily cap,
 * approval of prices and stock, history) is the engine's, as for every other start.
 */
export async function fireBulkJobsFailing(now = new Date()): Promise<{ failed: number; rules: number }> {
  const rules = await prisma.automationRule.findMany({ where: { domain: DOMAIN, trigger: 'bulk_jobs_failing', enabled: true, autonomyLevel: { not: 'OFF' } }, select: { id: true } })
  if (rules.length === 0) return { failed: 0, rules: 0 }
  const context = await bulkJobsFailingContext(now)
  if (context.jobs.failed < FAILING_JOBS) return { failed: context.jobs.failed, rules: 0 }
  // A run whose conditions did not match took nothing up: the next clock may ask that rule again.
  const ran = await prisma.automationRuleExecution.findMany({ where: { ruleId: { in: rules.map((rule) => rule.id) }, startedAt: { gt: new Date(now.getTime() - HOUR_MS) }, status: { not: 'NO_MATCH' } }, select: { ruleId: true }, distinct: ['ruleId'] })
  const done = new Set(ran.map((run) => run.ruleId)), ruleIds = rules.map((rule) => rule.id).filter((id) => !done.has(id))
  if (ruleIds.length > 0) await evaluateAllRulesForTrigger({ domain: DOMAIN, trigger: 'bulk_jobs_failing', context, ruleIds })
  return { failed: context.jobs.failed, rules: ruleIds.length }
}
