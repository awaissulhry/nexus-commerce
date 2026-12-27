/**
 * RP-5a — `GET /api/fulfillment/replenishment/health`: one read for the 11 replenishment jobs. The scheduler's runtime
 * snapshot (flags + registered crons) and the CronRun rows are stand-ins; the route, the service and cron-status run
 * for real. Also: the URL is a replenishment VIEW read in the permissions manifest.
 */
import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Run = { id: string; jobName: string; status: string; startedAt: Date; finishedAt: Date | null; outputSummary: string | null; errorMessage: string | null; triggeredBy: string }

const s = vi.hoisted(() => ({ runs: [] as Run[], live: null as unknown }))

vi.mock('../db.js', () => ({
  default: {
    cronRun: {
      findFirst: vi.fn(async ({ where }: { where: { jobName: string; status?: string; errorMessage?: { not: null } } }) => {
        const rows = s.runs
          .filter((r) => r.jobName === where.jobName)
          .filter((r) => (where.status ? r.status === where.status : true))
          .filter((r) => (where.errorMessage ? r.errorMessage != null : true))
          .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
        return rows[0] ?? null
      }),
    },
  },
}))

vi.mock('../lib/runtime-status/process-snapshot.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/runtime-status/process-snapshot.js')>()),
  readLiveProcesses: vi.fn(async () => s.live),
}))

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { FEATURES } from '@nexus/shared/permissions'
import replenishmentHealthRoutes from './replenishment-health.routes.js'
import { REPLENISHMENT_JOBS, nextRunAfter } from '../services/replenishment/replenishment-health.service.js'
import { CRON_JOBS } from '../services/runtime-status/cron-status.service.js'

const NOW = new Date()
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000)

const scheduler = (flags: Record<string, string>, scheduledJobs: string[]) => ({
  snapshots: [
    { v: 1, role: 'api', instanceId: 'api:1', pid: 1, startedAt: ago(60).toISOString(), publishedAt: NOW.toISOString(), ready: true, sections: {} },
    { v: 1, role: 'scheduler', instanceId: 'sch:1', pid: 2, startedAt: ago(60).toISOString(), publishedAt: NOW.toISOString(), ready: true, sections: { flags, scheduledJobs } },
  ],
  redisUnavailable: null,
})

// Production as RE-1 §3.1 reads it: auto-PO =0, the rule cron and FBA automation not 1, the forecast =1.
const PROD_FLAGS = { NEXUS_ENABLE_AUTO_PO_CRON: '0', NEXUS_ENABLE_FORECAST_CRON: '1' }
const ON_MODULES = REPLENISHMENT_JOBS
  .filter((j) => !['autoPo', 'automationRuleEvaluator', 'fbaAutomation'].includes(j.key))
  .map((j) => j.cron.module)

async function get() {
  const app = Fastify()
  await app.register(replenishmentHealthRoutes, { prefix: '/api' })
  const res = await app.inject({ method: 'GET', url: '/api/fulfillment/replenishment/health' })
  await app.close()
  return res
}

beforeEach(() => {
  s.runs = []
  s.live = scheduler(PROD_FLAGS, ON_MODULES)
})

describe('GET /api/fulfillment/replenishment/health', () => {
  it('lists the 11 replenishment jobs, each a cron the status read knows', () => {
    expect(REPLENISHMENT_JOBS).toHaveLength(11)
    expect(REPLENISHMENT_JOBS.map((j) => j.cron.jobName)).toEqual([
      'sales-aggregate-refresh', 'forecast', 'forecast-accuracy', 'fba-restock-ingestion', 'replenishment-recompute', 'auto-po',
      'lead-time-stats', 'stockout-detector', 'abc-classification', 'automation-rule-evaluator', 'fba-automation',
    ])
    for (const j of REPLENISHMENT_JOBS) expect(Object.values(CRON_JOBS)).toContainEqual(j.cron)
  })

  it('answers each job: gate as the scheduler sees it, scheduled, next run, last run, last error', async () => {
    s.runs = [
      { id: 'r1', jobName: 'replenishment-recompute', status: 'FAILED', startedAt: ago(600), finishedAt: ago(598), outputSummary: null, errorMessage: 'Database timeout after 120 s', triggeredBy: 'cron' },
      { id: 'r2', jobName: 'replenishment-recompute', status: 'SUCCESS', startedAt: ago(30), finishedAt: ago(28), outputSummary: '1184 checked · 214 stored', errorMessage: null, triggeredBy: 'cron' },
      { id: 'r3', jobName: 'fba-restock-ingestion', status: 'PARTIAL', startedAt: ago(60), finishedAt: ago(58), outputSummary: 'IT DE ES read', errorMessage: 'FR report not ready', triggeredBy: 'cron' },
    ]
    const res = await get()
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.jobs).toHaveLength(11)
    expect(body.counts).toEqual({ total: 11, on: 8, off: 3, unknown: 0 })

    const byKey = Object.fromEntries(body.jobs.map((j: any) => [j.key, j]))
    expect(byKey.autoPo).toMatchObject({
      gate: { name: 'NEXUS_ENABLE_AUTO_PO_CRON', rule: 'on_unless_0', raw: '0', enabled: false },
      scheduled: false, nextRunAt: null, lastRun: null, lastError: null,
    })
    expect(byKey.automationRuleEvaluator).toMatchObject({
      gate: { name: 'NEXUS_ENABLE_AUTOMATION_RULE_CRON', rule: 'only_when_1', raw: null, enabled: false }, scheduled: false, nextRunAt: null,
    })
    expect(byKey.fbaAutomation).toMatchObject({ area: 'outbound', gate: { enabled: false } })
    expect(byKey.salesAggregateRefresh).toMatchObject({ gate: { raw: null, enabled: true }, scheduled: true, schedule: { expression: '45 2 * * *', source: 'default', timezone: 'UTC' } })
    expect(new Date(byKey.salesAggregateRefresh.nextRunAt).toISOString()).toBe(nextRunAfter('45 2 * * *', new Date(body.readAt))!.toISOString())
    expect(new Date(byKey.salesAggregateRefresh.nextRunAt).getUTCHours()).toBe(2)

    expect(byKey.replenishmentRecompute.lastRun).toMatchObject({ outcome: 'ok', ok: true, summary: '1184 checked · 214 stored' })
    expect(byKey.replenishmentRecompute.lastError).toMatchObject({ status: 'FAILED', message: 'Database timeout after 120 s' })
    expect(byKey.fbaRestock.lastRun).toMatchObject({ outcome: 'partial', ok: false })
    expect(byKey.fbaRestock.lastError).toMatchObject({ status: 'PARTIAL', message: 'FR report not ready' })
    for (const job of body.jobs) expect(job.unknown).toEqual([])
  })

  it('the SKUs a run failed on stand apart from its summary; a run that named none says null', async () => {
    s.runs = [
      { id: 'r1', jobName: 'forecast', status: 'PARTIAL', startedAt: ago(60), finishedAt: ago(58), outputSummary: 'series=9 rows=700 errors=2 · failed SKUs: GALE-L; GALE-M', errorMessage: null, triggeredBy: 'cron' },
      { id: 'r2', jobName: 'lead-time-stats', status: 'SUCCESS', startedAt: ago(60), finishedAt: ago(58), outputSummary: 'suppliersUpdated=3 errors=0', errorMessage: null, triggeredBy: 'cron' },
    ]
    const byKey = Object.fromEntries((await get()).json().jobs.map((j: any) => [j.key, j]))
    expect(byKey.forecast.lastRun).toMatchObject({ outcome: 'partial', summary: 'series=9 rows=700 errors=2', failedSkus: { skus: ['GALE-L', 'GALE-M'], more: 0 } })
    expect(byKey.leadTimeStats.lastRun).toMatchObject({ summary: 'suppliersUpdated=3 errors=0', failedSkus: null })
  })

  it('no live scheduler: gate and scheduled are unknown (null + a reason), never a guessed off', async () => {
    s.live = { snapshots: [], redisUnavailable: 'Redis is not available in this process' }
    const body = (await get()).json()
    expect(body.counts).toEqual({ total: 11, on: 0, off: 0, unknown: 11 })
    const autoPo = body.jobs.find((j: any) => j.key === 'autoPo')
    expect(autoPo.gate).toMatchObject({ raw: null, enabled: null })
    expect(autoPo.scheduled).toBeNull()
    expect(autoPo.unknown.map((u: any) => u.field)).toEqual(['jobs.autoPo.gate.enabled', 'jobs.autoPo.scheduled'])
  })

  it('is a replenishment VIEW read in the permissions manifest', () => {
    expect(permissionForRoute('GET', '/api/fulfillment/replenishment/health')).toBe(FEATURES.replenishmentView)
  })
})
