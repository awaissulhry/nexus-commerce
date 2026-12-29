import type { FactoryDatabase, Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { callerFor, command, type CommandCaller } from '../../core/command'
import { defineCron, type CronJob } from '../../core/cron'
import { serverClock, type Clock } from '../../core/time'
import { activeTenants, systemContext } from '../../platform/outbox/system'
import { lockOrderForReceipt, statusFromReceipts } from './receiving'
import type { Reader } from './store'

/**
 * Orders that are complete by now and still say "partly received". An order's state moves with its receipts; how far a delivery may differ (the
 * supplier's rule, the company's own for leather) can be changed after the goods came, and then no line waits for anything any more while no receipt
 * comes to say so. Every quarter of an hour the worker reads such orders again from all their posted receipts and closes the ones that are complete.
 * Goods at the dock (an open receipt) are waited for.
 *
 * A wrong number put right leaves nothing behind: what THIS job closed (its own audit row, and no receipt since) it opens again when the order is not
 * complete any more, for a month. What a receipt closed is never opened by a smaller tolerance.
 */
const PAGE = 200
const OPENS_AGAIN_DAYS = 31
/** The orders' own audit actions of what came; `byTolerance` on the newest of them: this job closed it. */
const CAME_ACTIONS = ['purchasing.received', 'purchasing.receiptReversed']

export interface CompleteOrdersOptions {
  readonly database: FactoryDatabase
  readonly clock?: Clock
  readonly log: { info(facts: object, words: string): void; error(facts: object, words: string): void }
}

const NO_DOCK = { goodsReceipts: { none: { status: 'OPEN' } } } as const satisfies Prisma.PurchaseOrderWhereInput
const TURNS = [
  { from: 'PARTLY_RECEIVED', to: 'RECEIVED' },
  { from: 'RECEIVED', to: 'PARTLY_RECEIVED' },
] as const
type Turn = (typeof TURNS)[number]

/** Of these received orders, those this job closed and no receipt touched since. */
async function closedByJob(db: Reader, orderIds: readonly string[]): Promise<Set<string>> {
  const rows = orderIds.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'PurchaseOrder', recordId: { in: [...orderIds] }, action: { in: CAME_ACTIONS } }, select: { recordId: true, after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
  const newest = new Map<string, unknown>()
  for (const row of rows) if (!newest.has(row.recordId)) newest.set(row.recordId, row.after)
  return new Set([...newest].filter(([, after]) => (after as { byTolerance?: unknown } | null)?.byTolerance === true).map(([id]) => id))
}

async function turnOne(caller: CommandCaller, orderId: string, turn: Turn): Promise<boolean> {
  const { result } = await command(caller, { name: 'purchasing.completeOrder', idempotencyKey: `complete-order-${newId()}`, input: { orderId, to: turn.to } }, async (tools): Promise<{ done: boolean }> => {
    const order = await lockOrderForReceipt(tools, orderId)
    // Read again under the lock: a receipt, a change or a cancel may have come first.
    if (!order || (await tools.tx.purchaseOrder.count({ where: { id: orderId, status: turn.from, ...NO_DOCK } })) === 0) return { done: false }
    if (turn.to === 'PARTLY_RECEIVED' && !(await closedByJob(tools.tx, [orderId])).has(orderId)) return { done: false }
    if ((await statusFromReceipts(tools.tx, order)) !== turn.to) return { done: false }
    await tools.tx.purchaseOrder.update({ where: { id: order.id }, data: { status: turn.to }, select: { id: true } })
    tools.audit({ action: 'purchasing.received', recordType: 'PurchaseOrder', recordId: order.id, companyId: order.companyId, siteId: order.siteId, before: { status: order.status }, after: { status: turn.to, fromReceipts: true, byTolerance: turn.to === 'RECEIVED' } })
    return { done: true }
  })
  return result.done
}

/** One pass over every tenant (the cron's body; tests call it). */
export async function runCompleteOrders(options: CompleteOrdersOptions): Promise<{ readonly completed: number; readonly opened: number }> {
  const requestId = `complete-orders-${newId()}`
  const since = new Date((options.clock ?? serverClock).now().getTime() - OPENS_AGAIN_DAYS * 86_400_000)
  const sum = { completed: 0, opened: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, requestId))
    for (const turn of TURNS) {
      let after: string | null = null
      do {
        const page: { id: string; companyId: string; partyId: string; confirmedAt: Date | null }[] = await caller.withClient((db) =>
          db.purchaseOrder.findMany({
            where: { status: turn.from, ...NO_DOCK, ...(turn.from === 'RECEIVED' ? { updatedAt: { gte: since } } : {}), ...(after ? { id: { gt: after } } : {}) },
            orderBy: { id: 'asc' },
            take: PAGE,
            select: { id: true, companyId: true, partyId: true, confirmedAt: true },
          }),
        )
        const ours = turn.from === 'RECEIVED' ? await caller.withClient((db) => closedByJob(db, page.map((row) => row.id))) : null
        for (const row of page) {
          if (ours && !ours.has(row.id)) continue
          // One order that cannot be read or closed stops none behind it.
          try {
            const status = await caller.withClient((db) => statusFromReceipts(db, { ...row, status: turn.from, confirmed: row.confirmedAt !== null }))
            if (status === turn.to && (await turnOne(caller, row.id, turn))) sum[turn.to === 'RECEIVED' ? 'completed' : 'opened']++
          } catch (error) {
            options.log.error({ err: error, tenantId, orderId: row.id }, 'a purchase order could not be read again from its receipts')
          }
        }
        after = page.length === PAGE ? page.at(-1)!.id : null
      } while (after !== null)
    }
  }
  if (sum.completed + sum.opened > 0) options.log.info(sum, 'purchase orders read again from their receipts')
  return sum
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
