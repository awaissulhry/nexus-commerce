import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, command, type CommandCaller } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import { ifNothingChanged, NothingChanged } from '../../../core/nothing-changed'
import type { Log } from '../../../core/queue'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { activeTenants, systemContext } from '../../../platform/outbox/system'
import { boxIsGone, joinReleased, leftWithout, yesIsGone } from './acts'
import { THE_APP } from './store'

/**
 * What the app does with packages by itself, as the tenant's system (background.ts):
 *
 *   shipping.packagesJoin     quality.garments_released: a confirmed package that waits for just this piece gets it, on its shipment; the
 *                             package that was asked first comes first
 *   shipping.packagesFollow   shipment.status_changed of a shipment of a package: it left while a piece was still waited for → that piece
 *                             stays open on its order; its last shipment was cancelled by hand → the package is the customer's ask again;
 *                             one of several was → what lay on it does not go, and the customer is told
 *   shipping.packageReminder  (cron, hourly) a change the customer has not answered for 2 days: one reminder, never a second
 *
 * Each looks first and runs a command only when there is something to do; a repeat finds nothing.
 */

const run = async (caller: CommandCaller, packageId: string, name: `packages.${string}`, causationId: string, work: Parameters<typeof command>[2]): Promise<void> => {
  await command(caller, { name, input: { packageId }, causationId, record: { type: 'Package', id: packageId } }, work).catch(ifNothingChanged(() => null))
}

export function packageHandlers(): EventHandler[] {
  return [
    defineHandler({
      name: 'shipping.packagesJoin',
      events: ['quality.garments_released'],
      attempts: 10,
      async handle(event, { caller }) {
        const { workOrderSizeId } = event.payload as { workOrderSizeId?: string }
        if (!workOrderSizeId) return
        const waiting = await caller.withClient(async (client) => {
          const cell = await client.workOrderSize.findUnique({ where: { id: workOrderSizeId }, select: { salesOrderLineId: true, size: true, partyId: true } })
          if (!cell?.salesOrderLineId || !cell.partyId) return []
          return client.package.findMany({
            where: { partyId: cell.partyId, state: 'CONFIRMED', lines: { some: { takenOutAt: null, place: 'FACTORY', OR: [{ salesOrderLineId: cell.salesOrderLineId, size: cell.size }, { insteadSalesOrderLineId: cell.salesOrderLineId, insteadSize: cell.size }] } } },
            select: { id: true },
            orderBy: [{ askedAt: 'asc' }, { id: 'asc' }],
          })
        })
        for (const pack of waiting) {
          await run(caller, pack.id, 'packages.join', event.eventId, async (tools) => {
            if ((await joinReleased(tools, pack.id, THE_APP)) === 0) throw new NothingChanged()
            return null
          })
        }
      },
    }),
    defineHandler({
      name: 'shipping.packagesFollow',
      events: ['shipment.status_changed'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { shipmentId: string; to: string }
        if (payload.to !== 'SHIPPED' && payload.to !== 'CANCELLED') return
        const shipment = await caller.withClient((client) => client.shipment.findUnique({ where: { id: payload.shipmentId }, select: { packageId: true } }))
        const packageId = shipment?.packageId
        if (!packageId) return
        await run(caller, packageId, 'packages.follow', event.eventId, async (tools) => {
          const done = payload.to === 'SHIPPED' ? await leftWithout(tools, packageId, THE_APP) : (await yesIsGone(tools, packageId, THE_APP)) || (await boxIsGone(tools, packageId, payload.shipmentId))
          if (!done) throw new NothingChanged()
          return null
        })
      },
    }),
  ]
}

const REMIND_AFTER_MS = 2 * 86_400_000

/** One pass over every tenant (the cron's body; tests call it with their own time). How many customers were reminded. */
export async function runPackageReminders(options: { readonly database: FactoryDatabase; readonly log: Log; readonly now?: Date }): Promise<number> {
  const now = options.now ?? new Date()
  let reminded = 0
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, `package-reminders-${newId()}`))
    const due = await caller.withClient((client) => client.package.findMany({ where: { state: 'CHANGED', remindedAt: null, answeredAt: { lte: new Date(now.getTime() - REMIND_AFTER_MS) } }, select: { id: true, companyId: true, partyId: true }, orderBy: { id: 'asc' }, take: 500 }))
    for (const pack of due) {
      try {
        await command(caller, { name: 'packages.remind', input: { packageId: pack.id }, record: { type: 'Package', id: pack.id } }, async (tools) => {
          // Answered while the list was read: nobody is reminded.
          const { count } = await tools.tx.package.updateMany({ where: { id: pack.id, state: 'CHANGED', remindedAt: null }, data: { remindedAt: tools.now } })
          if (count === 0) throw new NothingChanged()
          tools.audit({ recordType: 'Package', recordId: pack.id, companyId: pack.companyId, after: { reminded: true } })
          tools.emit({ type: 'package.reminded', subject: pack.id, companyId: pack.companyId, payload: { packageId: pack.id, partyId: pack.partyId } })
          return null
        })
        reminded++
      } catch (error) {
        if (!(error instanceof NothingChanged)) options.log.error({ err: error, tenantId, packageId: pack.id }, 'a package reminder could not be made')
      }
    }
  }
  if (reminded > 0) options.log.info({ reminded }, 'customers reminded of a changed package')
  return reminded
}

/** The clustered cron (scheduler only; one replica per tick): hourly at minute 27. */
export function packageRemindersCron(options: { readonly database: FactoryDatabase; readonly log: Log }): CronJob {
  return defineCron({
    name: 'shipping.packageReminder',
    schedule: '27 * * * *',
    async run() {
      await runPackageReminders(options)
    },
  })
}
