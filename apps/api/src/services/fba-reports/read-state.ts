/**
 * How the nightly read of an FBA list stands, for the page that shows the list: is the switch on, when did Amazon last give
 * the list, and did the last try fail. The switch acts in the scheduler, so its own published flags are asked; when the
 * scheduler does not report, the answer is null ("not known"), never "off".
 */
import prisma from '../../db.js'
import { readLiveProcesses } from '../../lib/runtime-status/process-snapshot.js'
import { flagIs, schedulerFlagEnabled } from '../runtime-status/cron-status.service.js'

export interface FbaReportState {
  /** The switch of the nightly read; null = the scheduler does not say. */
  on: boolean | null
  /** When a read last ended with a list (ISO); null = never. */
  lastReadAt: string | null
  /** The last try did not bring everything: when, and Amazon's words. Null = the last try was good, or there was none. */
  problem: { at: string; words: string } | null
  /** A read runs now. */
  running: boolean
  /** The words the last good read left (`key=value …`). */
  summary: string | null
}

/** A run that says RUNNING for longer than this was stopped with its process. */
const STALE_MS = 2 * 3_600_000

export async function readFbaReportState(jobName: string, flag: string, now = new Date()): Promise<FbaReportState> {
  const select = { status: true, startedAt: true, finishedAt: true, outputSummary: true, errorMessage: true } as const
  const [live, last, good, busy] = await Promise.all([
    readLiveProcesses(),
    prisma.cronRun.findFirst({ where: { jobName, status: { not: 'RUNNING' } }, orderBy: { startedAt: 'desc' }, select }),
    prisma.cronRun.findFirst({ where: { jobName, status: { in: ['SUCCESS', 'PARTIAL'] } }, orderBy: { startedAt: 'desc' }, select }),
    prisma.cronRun.count({ where: { jobName, status: 'RUNNING', startedAt: { gte: new Date(now.getTime() - STALE_MS) } } }),
  ])
  const bad = last && (last.status === 'FAILED' || last.status === 'PARTIAL') ? last : null
  return {
    on: schedulerFlagEnabled(live, flag, flagIs.one).value,
    lastReadAt: good ? (good.finishedAt ?? good.startedAt).toISOString() : null,
    problem: bad ? { at: bad.startedAt.toISOString(), words: (bad.errorMessage ?? /problem=(.+)$/.exec(bad.outputSummary ?? '')?.[1] ?? 'Amazon did not give the whole list.').slice(0, 300) } : null,
    running: busy > 0,
    summary: good?.outputSummary ?? null,
  }
}
