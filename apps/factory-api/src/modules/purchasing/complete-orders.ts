import type { FactoryDatabase, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, command, type CommandCaller } from '../../core/command'
import { defineCron, type CronJob } from '../../core/cron'
import { activeTenants, systemContext } from '../../platform/outbox/system'
import { lockOrderForReceipt, statusFromReceipts } from './receiving'

/**
 * Orders that are complete by now and still say "partly received". An order's state moves with its receipts; how far a delivery may differ (the
 * supplier's rule, the company's own for leather) can be changed after the goods came, and then no line waits for anything any more while no receipt
 * comes to say so. Every quarter of an hour the worker reads such orders again from all their posted receipts and closes the ones that are complete.
 * One way only: an order that is received is never opened again by a smaller tolerance. Goods at the dock (an open receipt) are waited for.
 */
const PAGE = 200

export interface CompleteOrdersOptions {
  readonly database: FactoryDatabase
  readonly log: { info(facts: object, words: string): void; error(facts: object, words: string): void }
}

const WAITING = { status: 'PARTLY_RECEIVED', goodsReceipts: { none: { status: 'OPEN' } } } as const satisfies Prisma.PurchaseOrderWhereInput

async function completeOne(caller: CommandCaller, orderId: string): Promise<boolean> {
  const { result } = await command(caller, { name: 'purchasing.completeOrder', idempotencyKey: `complete-order-${newId()}`, input: { orderId } }, async (tools): Promise<{ done: boolean }> => {
    const order = await lockOrderForReceipt(tools, orderId)
    // Read again under the lock: a receipt, a change or a cancel may have come first.
    if (!order || (await tools.tx.purchaseOrder.count({ where: { id: orderId, ...WAITING } })) === 0) return { done: false }
    const to = await statusFromReceipts(tools.tx, order)
    if (to !== 'RECEIVED') return { done: false }
    await tools.tx.purchaseOrder.update({ where: { id: order.id }, data: { status: to }, select: { id: true } })
    tools.audit({ action: 'purchasing.received', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, before: { status: order.status }, after: { status: to, fromReceipts: true } })
    return { done: true }
  })
  return result.done
}

/** One pass over every tenant (the cron's body; tests call it). */
export async function runCompleteOrders(options: CompleteOrdersOptions): Promise<{ readonly completed: number }> {
  const requestId = `complete-orders-${newId()}`
  let completed = 0
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, requestId))
    let after: string | null = null
    for (;;) {
      const { last, complete } = await caller.withClient(async (db): Promise<{ last: string | null; complete: string[] }> => {
        const rows = await db.purchaseOrder.findMany({
          where: { ...WAITING, ...(after ? { id: { gt: after } } : {}) },
          orderBy: { id: 'asc' },
          take: PAGE,
          select: { id: true, companyId: true, partyId: true, status: true, confirmedAt: true },
        })
        const found: string[] = []
        for (const row of rows) if ((await statusFromReceipts(db, { ...row, confirmed: row.confirmedAt !== null })) === 'RECEIVED') found.push(row.id)
        return { last: rows.length === PAGE ? rows.at(-1)!.id : null, complete: found }
      })
      for (const orderId of complete) {
        try {
          if (await completeOne(caller, orderId)) completed++
        } catch (error) {
          options.log.error({ err: error, orderId }, 'a complete purchase order could not be closed')
        }
      }
      if (last === null) break
      after = last
    }
  }
  if (completed > 0) options.log.info({ completed }, 'purchase orders that were complete are received')
  return { completed }
}

/** The clustered cron (scheduler only; one replica per tick). */
export function completeOrdersCron(options: CompleteOrdersOptions): CronJob {
  return defineCron({
    name: 'purchasing.completeOrders',
    schedule: '8,23,38,53 * * * *',
    async run() {
      await runCompleteOrders(options)
    },
  })
}
