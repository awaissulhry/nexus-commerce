import type { FactoryDatabase } from '@nexus/factory-db'
import { ALWAYS_TOLD_PREFIX, ALWAYS_TOLD_TRIES_MS, triesAgainNow } from '@nexus/factory-domain/notifications/preferences/preferences'
import { callerFor } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import type { Log } from '../../../core/queue'
import { serverClock, type Clock } from '../../../core/time'
import { activeTenants, systemContext } from '../../outbox/system'
import { mailboxOf, stopOf } from '../../email-out/mailbox/account'
import { deliverInstant } from './deliver'
import { ALWAYS_TEMPLATE_KEY } from './mail'

/**
 * The mail of the news nobody can switch off (the factory's own bank account) is tried again until it went. The factory's mailbox may be paused,
 * silent or not connected at that moment; every other notice then stands in the bell alone, this one must arrive. Every five minutes: the
 * ones of the last two weeks whose mail did not go, each at its own time (factory-domain triesAgainNow: soon at first, then every six hours); as soon as
 * a mailbox that was stopped goes on.
 */
export async function runAlarmsAgain(options: { readonly database: FactoryDatabase; readonly log: Pick<Log, 'error'>; readonly clock?: Clock }): Promise<{ tried: number; mailed: number }> {
  const now = (options.clock ?? serverClock).now()
  const total = { tried: 0, mailed: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, `alarms-${now.getTime()}`))
    try {
      const due = await caller.withClient(async (client) => {
        const since = new Date(now.getTime() - ALWAYS_TOLD_TRIES_MS)
        const rows = await client.notification.findMany({
          where: { recordType: 'Company', messageKey: { startsWith: ALWAYS_TOLD_PREFIX }, createdAt: { gt: since }, deliveries: { none: { channel: 'EMAIL', outcome: 'SENT' } } },
          select: { userId: true, eventId: true, createdAt: true },
          orderBy: { id: 'asc' },
          take: 200,
        })
        if (rows.length === 0) return []
        // The factory's mailbox lets nothing out now: no try (and no line in the list of mails) before it does.
        const mailbox = await mailboxOf(client)
        if (mailbox && stopOf(mailbox, now)) return []
        const tried = new Map<string, Date>()
        for (const mail of await client.emailOutbound.findMany({ where: { recordType: 'User', recordId: { in: rows.map((row) => row.userId) }, templateKey: ALWAYS_TEMPLATE_KEY, createdAt: { gt: since } }, select: { recordId: true, updatedAt: true }, orderBy: { updatedAt: 'asc' } })) tried.set(mail.recordId!, mail.updatedAt)
        return [...new Set(rows.filter((row) => triesAgainNow({ madeAt: row.createdAt, triedAt: tried.get(row.userId) ?? row.createdAt }, now)).map((row) => row.eventId))]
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
