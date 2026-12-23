import type { FactoryDatabase } from '@nexus/factory-db'
import { ALWAYS_TOLD_PREFIX, ALWAYS_TOLD_TRIES_MS, triesAgainNow } from '@nexus/factory-domain/notifications/preferences/preferences'
import { callerFor } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { activeTenants, systemContext } from '../../outbox/system'
import { deliverInstant } from './deliver'

/**
 * The mail of the news nobody can switch off (the factory's own bank account) is tried again until it went. The factory's mailbox may be paused,
 * silent or not connected at that moment; every other notice then stands in the bell alone, this one must arrive. Every five minutes: the
 * ones of the last three days whose mail did not go, each at its own time (factory-domain triesAgainNow: soon at first, then every hour).
 */
export async function runAlarmsAgain(options: { readonly database: FactoryDatabase; readonly log: Pick<Log, 'error'>; readonly clock?: Clock }): Promise<{ tried: number; mailed: number }> {
  const now = (options.clock ?? serverClock).now()
  const total = { tried: 0, mailed: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, `alarms-${now.getTime()}`))
    try {
      const due = await caller.withClient(async (client) => {
        const rows = await client.notification.findMany({
          where: { recordType: 'Company', messageKey: { startsWith: ALWAYS_TOLD_PREFIX }, createdAt: { gt: new Date(now.getTime() - ALWAYS_TOLD_TRIES_MS) }, deliveries: { none: { channel: 'EMAIL', outcome: 'SENT' } } },
          select: { eventId: true, createdAt: true, deliveries: { where: { channel: 'EMAIL', emailOutboundId: { not: null } }, select: { emailOutboundId: true } } },
          orderBy: { id: 'asc' },
          take: 200,
        })
        const ids = rows.flatMap((row) => row.deliveries.map((delivery) => delivery.emailOutboundId!))
        const tried = new Map(ids.length ? (await client.emailOutbound.findMany({ where: { id: { in: ids } }, select: { id: true, updatedAt: true } })).map((mail) => [mail.id, mail.updatedAt]) : [])
        const lastTry = (row: (typeof rows)[number]): Date => row.deliveries.map((delivery) => tried.get(delivery.emailOutboundId!)).find((at) => at !== undefined) ?? row.createdAt
        return [...new Set(rows.filter((row) => triesAgainNow({ madeAt: row.createdAt, triedAt: lastTry(row) }, now)).map((row) => row.eventId))]
      })
      for (const eventId of due) {
        total.tried += 1
        total.mailed += (await deliverInstant(caller, eventId, ['EMAIL'], true)).mailed
      }
    } catch (error) {
      options.log.error({ err: error, tenantId }, 'the mails nobody can switch off could not be tried again')
    }
  }
  return total
}

export const alarmsAgainCron = (options: { readonly database: FactoryDatabase; readonly log: Log }): CronJob =>
  defineCron({
    name: 'notifications.alarmsAgain',
    schedule: '*/5 * * * *',
    async run() {
      const result = await runAlarmsAgain(options)
      if (result.tried > 0) options.log.info(result, 'mails that must arrive, tried again')
    },
  })
