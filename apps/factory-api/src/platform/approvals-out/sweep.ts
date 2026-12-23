import type { FactoryDatabase } from '@nexus/factory-db'
import { HOLD_CAP_MS } from '@nexus/factory-domain/approvals-out/hold'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../core/command'
import { defineCron, type CronJob } from '../../core/cron'
import type { Log } from '../../core/queue'
import { serverClock, type Clock } from '../../core/time'
import { activeTenants, systemContext } from '../outbox/system'
import { partnerCallers } from '../outbox/dispatch'
import { giveLateYeses } from '../../modules/pricing/held-yes'
import { finishLateDiscards } from '../../modules/sales/portal-ordering/discard-held'
import { giveHeld } from './hold-give'
import { SETTLE_ACTION, settleRequest } from './settle'
import { RECORD } from './store'

/**
 * The approvals' clock (B-W2b-184), scheduler cron `approvalsOut.sweep` (every 10 minutes), per ACTIVE tenant in its system
 * scope:
 *   (owr-ov-a7, BLOCKS A50: no more expiry — the due day is a reminder; an OPEN request past it stays OPEN, its link and its
 *   partner task live, and its answer is taken late. A request expired before stays EXPIRED: the database never changes it.)
 *   settle   every request answered in the last 7 days whose settle never committed (no `approvalsOut.settle` audit row:
 *            the answer's own settle failed after the partner's command): settled now (./settle.ts, idempotent)
 *   prices   every yes to a new price whose seconds are long over and that no job gave (modules/pricing/held-yes.ts)
 *   deleted  every draft order a customer deleted whose seconds are long over and that no job deleted (portal-ordering/discard-held.ts)
 *   given    every answer a customer could take back whose seconds are long over and that nobody gave: given now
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
      // An answer whose seconds are over and that the worker never made the answer (./hold-give.ts).
      const late = await caller.withClient((client) => client.approvalAnswerHold.findMany({ where: { state: 'WAITING', finalAt: { lt: new Date(now.getTime() - HOLD_CAP_MS) } }, orderBy: [{ finalAt: 'asc' }, { id: 'asc' }], take: BATCH, select: { id: true } }))
      for (const { id } of late) {
        try {
          await giveHeld({ system: caller, asPartner: partnerCallers(options.database, { tenantId, correlationId: `approvals-sweep-${newId()}` }) }, id, clock)
        } catch (error) {
          result.failed += 1
          options.log.error({ err: error, tenantId, holdId: id }, 'a kept answer of a customer could not be given')
        }
      }
      await giveLateYeses({ system: caller, asPartner: partnerCallers(options.database, { tenantId, correlationId: `approvals-sweep-${newId()}` }) }, clock, (error, partyId) => {
        result.failed += 1
        options.log.error({ err: error, tenantId, partyId }, 'a waiting yes of a customer to a price could not be given')
      })
      await finishLateDiscards(caller, clock, (error, draftId) => {
        result.failed += 1
        options.log.error({ err: error, tenantId, requestId: draftId }, 'a deleted draft of a customer could not be finished')
      })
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
