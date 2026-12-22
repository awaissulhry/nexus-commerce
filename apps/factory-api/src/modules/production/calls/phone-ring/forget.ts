import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor } from '../../../../core/command'
import { defineCron, type CronJob } from '../../../../core/cron'
import type { Log } from '../../../../core/queue'
import { serverClock, type Clock } from '../../../../core/time'
import { activeTenants, systemContext } from '../../../../platform/outbox/system'

/**
 * Which person's phone showed which call, and when, is kept to look at an accident and to find a phone that does not ring. After 90 days it is
 * nobody's business: the scheduler's nightly cron `production.forgetRings` deletes the alarms and their rings, and the row of a phone that is not
 * on and did not change for as long (a phone that was taken away, a person who left; never the "no" of somebody who is still there). The database lets nobody do it earlier. The call itself stays.
 */

export const KEPT_DAYS = 90
const BATCH = 1_000

export interface ForgetOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
}

export async function forgetRings(options: ForgetOptions): Promise<{ readonly alarms: number; readonly rings: number; readonly phones: number; readonly failed: number }> {
  // An hour more than the guard asks: the two clocks may differ.
  const before = new Date((options.clock ?? serverClock).now().getTime() - KEPT_DAYS * 86_400_000 - 3_600_000)
  const sum = { alarms: 0, rings: 0, phones: 0, failed: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, `call-rings-forget-${newId()}`))
    try {
      for (;;) {
        const old = (await caller.withClient((db) => db.callAlarm.findMany({ where: { createdAt: { lt: before }, rings: { every: { createdAt: { lt: before } } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: BATCH, select: { id: true } }))).map((alarm) => alarm.id)
        if (old.length === 0) break
        sum.rings += (await caller.withClient((db) => db.callRing.deleteMany({ where: { alarmId: { in: old } } }))).count
        sum.alarms += (await caller.withClient((db) => db.callAlarm.deleteMany({ where: { id: { in: old } } }))).count
        if (old.length < BATCH) break
      }
      sum.phones += (await caller.withClient((db) => db.phoneAlarm.deleteMany({ where: { state: { not: 'ON' }, updatedAt: { lt: before }, rings: { none: {} }, OR: [{ declinedAt: null }, { device: { status: { not: 'ACTIVE' } } }, { worker: { status: { not: 'ACTIVE' } } }] } }))).count
    } catch (error) {
      sum.failed++
      options.log.error({ err: error, tenantId }, 'the old rings of help calls could not be deleted')
    }
  }
  if (sum.alarms + sum.phones > 0) options.log.info({ ...sum }, 'old rings of help calls deleted')
  return sum
}

/** Nightly at 03:20, one replica. */
export function forgetRingsCron(options: ForgetOptions): CronJob {
  return defineCron({
    name: 'production.forgetRings',
    schedule: '20 3 * * *',
    async run() {
      await forgetRings(options)
    },
  })
}
