import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { settles } from '@nexus/factory-domain/product/minutes/rules'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandSettings } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { dayToSay, groupToday, lastDayOf } from '../../../core/today'
import { activeTenants, systemContext } from '../../../platform/outbox/system'
import { dateOf, lockOperation, readVersions, settleOperation, storedMinutesOf, MINUTES_OPERATION_COLUMNS, type Settled } from './store'

/**
 * An approved SMV version takes effect on its day (B-W2b-215; PRD-113): the clustered cron `product.smvTakeEffect` (hourly,
 * at minute 7; one replica per tick) finds, per ACTIVE tenant, the operations with an APPROVED version whose first day has
 * come, and settles each one that has something to do (./store settleOperation: the versions before it SUPERSEDED, the
 * operation's numbers set to it, `operation.smv_changed` by SCHEDULE) in ONE system command keyed by the operation and the
 * hour (a second tick of the hour answers from its receipt). An hour with nothing to do writes nothing. An approval whose
 * day has come settles in its own command, so this job only catches the days that come later.
 */

export interface SmvTakeEffectOptions {
  readonly database: FactoryDatabase
  readonly log: Log
  readonly clock?: Clock
  /** How many operations are read at a time (a test: few). */
  readonly page?: number
}

export const TAKE_EFFECT_LIMIT = 500

export async function runSmvTakeEffect(options: SmvTakeEffectOptions): Promise<{ readonly tenants: number; readonly settled: number; readonly failed: number }> {
  const settings: CommandSettings = { ...COMMAND_SETTINGS, clock: options.clock ?? serverClock }
  const requestId = `smv-take-effect-${newId()}`
  const now = settings.clock.now()
  const page = options.page ?? TAKE_EFFECT_LIMIT
  const hour = now.toISOString().slice(0, 13)
  let settled = 0
  let failed = 0
  const tenants = await activeTenants(options.database)
  for (const tenantId of tenants) {
    const caller = callerFor(options.database, systemContext(tenantId, requestId))
    // The first day of a version is a day of its operation's company: those of the last day there is, and each is asked on its own.
    const today = await caller.withClient((client) => groupToday(client, now))
    // A version in force stays approved, so they are many: read on by their operation until none is left.
    for (let after: string | null = null; ; ) {
      const due = await caller.withClient((client) =>
        client.operationTimeVersion.findMany({ where: { status: 'APPROVED', effectiveFrom: { lte: dateOf(lastDayOf(today)) }, ...(after ? { operationId: { gt: after } } : {}) }, select: { operationId: true, operation: { select: { companyId: true } } }, distinct: ['operationId'], orderBy: { operationId: 'asc' }, take: page }),
      )
      for (const { operationId, operation: owner } of due) {
        const day = dayToSay(today, owner.companyId)
        try {
          const needed = await caller.withClient(async (client) => {
            const operation = await client.operation.findUnique({ where: { id: operationId }, select: MINUTES_OPERATION_COLUMNS })
            return operation !== null && settles(await readVersions(client, operationId), day, storedMinutesOf(operation))
          })
          if (!needed) continue
          await runCommand(
            caller,
            { name: 'product.smv.takeEffect', idempotencyKey: `smv-take-effect:${operationId}:${hour}`, input: { operationId, day } },
            async (tools): Promise<Settled> => settleOperation(tools, await lockOperation(tools.tx, operationId), 'SCHEDULE'),
            settings,
          )
          settled++
        } catch (error) {
          failed++
          options.log.error({ err: error, tenantId, operationId }, 'an approved SMV version could not take effect')
        }
      }
      if (due.length < page) break
      after = due.at(-1)!.operationId
    }
  }
  if (settled + failed > 0) options.log.info({ tenants: tenants.length, settled, failed }, 'SMV versions took effect')
  return { tenants: tenants.length, settled, failed }
}

/** The clustered cron (scheduler only; one replica per tick): hourly, at minute 7. */
export function smvTakeEffectCron(options: SmvTakeEffectOptions): CronJob {
  return defineCron({
    name: 'product.smvTakeEffect',
    schedule: '7 * * * *',
    async run() {
      await runSmvTakeEffect(options)
    },
  })
}
