/**
 * Stock › Amazon FBA › "Ask Amazon now": one fresh read of what Amazon holds, by the same read that runs every 15 minutes
 * (jobs/amazon-inventory-sync.job.ts). It only reads at Amazon; no quantity is ever sent.
 *
 * One at a time for a business, and a person may ask once in 15 minutes: the press makes the row of the run itself, under a
 * lock, so a second press at the same moment finds it. The read goes on in the background; the page reads the state again.
 */
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../db.js'
import { runInventorySweep } from '../jobs/amazon-inventory-sync.job.js'
import { readLiveProcesses } from '../lib/runtime-status/process-snapshot.js'
import { amazonInventoryService } from './amazon-inventory.service.js'
import { flagIs, schedulerFlagEnabled } from './runtime-status/cron-status.service.js'
import { FBA_INVENTORY_SYNC_JOB, readFbaSync } from './replenishment/fba-send-qty.service.js'

/** A person asks at most once in this time. */
export const ASK_EVERY_MS = 15 * 60_000
/** A run that says RUNNING for longer than this was stopped with its process. */
const RUN_MS = 10 * 60_000

export interface FbaReadNow {
  /** The business has an Amazon account that can be read. */
  configured: boolean
  /** The read every 15 minutes is on; null = the scheduler does not say. */
  on: boolean | null
  running: boolean
  /** The last read that ended (ISO), who asked for it, and Amazon's words when it brought nothing. */
  last: { at: string; byPerson: boolean; problem: string | null } | null
  /** When a person last asked, and from when one may ask again (both ISO); null = now. */
  askedAt: string | null
  askAgainAt: string | null
}

const going = (now: Date) => ({ jobName: FBA_INVENTORY_SYNC_JOB, status: 'RUNNING', startedAt: { gte: new Date(now.getTime() - RUN_MS) } })
const asked = (now: Date) => ({ jobName: FBA_INVENTORY_SYNC_JOB, triggeredBy: 'manual', startedAt: { gte: new Date(now.getTime() - ASK_EVERY_MS) } })

export async function readFbaReadNow(now = new Date()): Promise<FbaReadNow> {
  const [configured, live, running, press, sync, ended] = await Promise.all([
    amazonInventoryService.isConfigured(), readLiveProcesses(), prisma.cronRun.count({ where: going(now) }),
    prisma.cronRun.findFirst({ where: asked(now), orderBy: { startedAt: 'desc' }, select: { startedAt: true } }), readFbaSync(),
    prisma.cronRun.findFirst({ where: { jobName: FBA_INVENTORY_SYNC_JOB, status: { not: 'RUNNING' } }, orderBy: { startedAt: 'desc' }, select: { startedAt: true, finishedAt: true, triggeredBy: true } }),
  ])
  return {
    configured, running: running > 0,
    on: schedulerFlagEnabled(live, 'NEXUS_ENABLE_AMAZON_INVENTORY_CRON', flagIs.one).value,
    last: ended ? { at: (ended.finishedAt ?? ended.startedAt).toISOString(), byPerson: ended.triggeredBy === 'manual', problem: sync.failed ? sync.errorMessage ?? 'Amazon did not answer.' : null } : null,
    askedAt: press?.startedAt.toISOString() ?? null,
    askAgainAt: press ? new Date(press.startedAt.getTime() + ASK_EVERY_MS).toISOString() : null,
  }
}

export type AskAnswer = { started: true } | { started: false; code: 'not_connected' | 'running' | 'too_soon'; error: string }

export async function askAmazonNow(now = new Date(), run: (runId: string) => Promise<void> = (runId) => runInventorySweep({ triggeredBy: 'manual', runId })): Promise<AskAnswer> {
  if (!(await amazonInventoryService.isConfigured())) return { started: false, code: 'not_connected', error: 'No Amazon account is connected that can be read. Look in Settings › Channels.' }
  const made = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['fba-read-now', workspaceIdForQuery()])}, 0))`
    if (await tx.cronRun.findFirst({ where: going(now), select: { id: true } })) return 'running' as const
    if (await tx.cronRun.findFirst({ where: asked(now), select: { id: true } })) return 'too_soon' as const
    return tx.cronRun.create({ data: { jobName: FBA_INVENTORY_SYNC_JOB, status: 'RUNNING', triggeredBy: 'manual', startedAt: now }, select: { id: true } })
  })
  if (made === 'running') return { started: false, code: 'running', error: 'Nexus is asking Amazon right now. Wait a moment.' }
  if (made === 'too_soon') return { started: false, code: 'too_soon', error: 'Amazon was asked less than 15 minutes ago. Its numbers do not change faster.' }
  // The run writes its own end, also a bad one. One that never began would say "running" until its time is over.
  const close = (words: string) => prisma.cronRun.updateMany({ where: { id: made.id, status: 'RUNNING' }, data: { status: 'FAILED', finishedAt: new Date(), errorMessage: words } })
  void run(made.id).then(() => close('The read did not begin.'), (e: unknown) => close(e instanceof Error ? e.message : String(e))).catch(() => undefined)
  return { started: true }
}
