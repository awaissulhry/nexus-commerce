import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, COMMAND_SETTINGS } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { evaluateKind } from '../../alerts/engine'
import { activeTenants, systemContext } from '../../outbox/system'

/**
 * Who watches the jobs when the scheduler itself stands still: the WORKER, the other process. Every five minutes it asks the rule JOB_FAILING alone, for
 * every business (the scheduler asks it with all the others: platform/alerts/engine). Both may ask: one evaluation of a rule at a time (its lock), and an
 * alert that stands is not made twice. So it needs no claim, and speaks when Redis stands still too (then no job runs, and each is late). It writes no run of its own: it is no work of the business, and the jobs page would call it late by itself.
 */
export async function watchJobs(options: { readonly database: FactoryDatabase; readonly log: Log; readonly clock?: Clock }): Promise<{ raised: number; cleared: number }> {
  const settings = { ...COMMAND_SETTINGS, clock: options.clock ?? serverClock }
  const requestId = `jobs-watch-${newId()}`
  const total = { raised: 0, cleared: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    try {
      const done = await evaluateKind(callerFor(options.database, systemContext(tenantId, requestId)), 'JOB_FAILING', settings)
      total.raised += done.raised
      total.cleared += done.cleared
    } catch (error) {
      options.log.error({ err: error, tenantId }, 'the jobs of a tenant could not be watched')
    }
  }
  return total
}

/** The worker's clock (background.ts): not one of the scheduler's jobs. */
export function jobsWatchClock(options: { readonly database: FactoryDatabase; readonly log: Log }): CronJob {
  return defineCron({ name: 'jobs.watch', schedule: '2-57/5 * * * *', claim: false, run: async () => void (await watchJobs(options)) })
}
