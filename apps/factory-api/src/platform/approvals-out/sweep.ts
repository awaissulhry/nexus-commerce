import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../core/command'
import { defineCron, type CronJob } from '../../core/cron'
import type { Log } from '../../core/queue'
import { serverClock, type Clock } from '../../core/time'
import { activeTenants, systemContext } from '../outbox/system'
import { SETTLE_ACTION, settleRequest } from './settle'
import { RECORD } from './store'

/**
 * The approvals' clock (B-W2b-184), scheduler cron `approvalsOut.sweep` (every 10 minutes), per ACTIVE tenant in its system
 * scope:
 *   (owr-ov-a7, BLOCKS A50: no more expiry — the due day is a reminder; an OPEN request past it stays OPEN, its link and its
 *   partner task live, and its answer is taken late. A request expired before stays EXPIRED: the database never changes it.)
 *   settle   every request answered in the last 7 days whose settle never committed (no `approvalsOut.settle` audit row:
 *            the answer's own settle failed after the partner's command): settled now (./settle.ts, idempotent)
 */

const BATCH = 200
const SETTLE_WINDOW_MS = 7 * 86_400_000

export interface SweepOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
}

export async function sweepApprovals(options: SweepOptions): Promise<{ readonly settled: number; readonly failed: number }> {
  const clock = options.clock ?? serverClock
  const now = clock.now()
  const result = { settled: 0, failed: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, `approvals-sweep-${newId()}`))
    try {
      const answered = await caller.withClient(async (client) => {
        const rows = await client.approvalRequest.findMany({ where: { answeredAt: { gte: new Date(now.getTime() - SETTLE_WINDOW_MS) } }, orderBy: [{ answeredAt: 'asc' }, { id: 'asc' }], take: BATCH, select: { id: true } })
        if (rows.length === 0) return []
        const settled = new Set((await client.auditLog.findMany({ where: { action: SETTLE_ACTION, recordType: RECORD, recordId: { in: rows.map((row) => row.id) } }, select: { recordId: true } })).map((row) => row.recordId))
        return rows.filter((row) => !settled.has(row.id))
      })
      for (const { id } of answered) {
        try {
          if ((await settleRequest(caller, id, clock)).settled) result.settled += 1
        } catch (error) {
          result.failed += 1
          options.log.error({ err: error, tenantId, requestId: id }, 'an answered approval request could not be settled')
        }
      }
    } catch (error) {
      result.failed += 1
      options.log.error({ err: error, tenantId }, 'the approval requests of a tenant could not be swept')
    }
  }
  return result
}

export function approvalsSweepCron(options: SweepOptions): CronJob {
  return defineCron({
    name: 'approvalsOut.sweep',
    schedule: '*/10 * * * *',
    lockTtlMs: 540_000,
    async run() {
      const result = await sweepApprovals(options)
      if (result.settled + result.failed > 0) options.log.info({ ...result }, 'approval requests swept')
    },
  })
}
