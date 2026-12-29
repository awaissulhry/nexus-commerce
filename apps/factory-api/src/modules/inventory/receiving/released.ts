import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { receiptAskedAgain } from '@nexus/factory-domain/inventory/receipts/released'
import { callerFor } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import { serverClock, type Clock } from '../../../core/time'
import { activeTenants, systemContext } from '../../../platform/outbox/system'
import { RELEASED_RECEIPT, stoppedBy } from '../receipts/refusals'
import { postReleasedReceipt } from './tolerance-hold'

/**
 * Receipts that have every yes and could not be posted (tolerance-hold.ts postReleased): the goods stand there and are in no stock. Why is said on
 * the receipt (receipts/read.ts) and on the page Today (insights/sources/receipts.ts), and every five minutes the worker asks again, until it goes or
 * somebody posts or cancels it; also one whose first job gave up without a word. Not one that a person has to say something about (domain
 * receiptAskedAgain): a closed month, a count at its place, more of the same goods that came since.
 */
const MOST = 50

export interface ReleasedSweepOptions {
  readonly database: FactoryDatabase
  readonly clock?: Clock
  readonly log: { info(facts: object, words: string): void; error(facts: object, words: string): void }
}

/** One pass over every tenant (the cron's body; tests call it). */
export async function runReleasedReceipts(options: ReleasedSweepOptions): Promise<{ readonly posted: number; readonly held: number }> {
  const requestId = `released-receipts-${newId()}`
  const now = (options.clock ?? serverClock).now()
  const sum = { posted: 0, held: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, requestId))
    const waiting = await caller.withClient(async (db) => {
      const rows = await db.goodsReceipt.findMany({ where: RELEASED_RECEIPT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
      const asked: string[] = []
      // One the worker was refused, or whose own job gave up: the first try is the event's.
      for (const row of rows) {
        const last = await stoppedBy(db, row.id, now)
        if (last && receiptAskedAgain(last.stop)) asked.push(row.id)
      }
      return asked.slice(0, MOST)
    })
    for (const receiptId of waiting) {
      try {
        const outcome = await postReleasedReceipt(caller, receiptId)
        if (outcome === 'POSTED') sum.posted++
        else if (outcome === 'HELD') sum.held++
      } catch (error) {
        options.log.error({ err: error, tenantId, receiptId }, 'a released goods receipt could not be asked again')
      }
    }
  }
  if (sum.posted > 0) options.log.info(sum, 'goods receipts that waited are posted')
  return sum
}

/** The clustered cron (scheduler only; one replica per tick): every five minutes. */
export function releasedReceiptsCron(options: ReleasedSweepOptions): CronJob {
  return defineCron({
    name: 'inventory.releasedReceipts',
    schedule: '*/5 * * * *',
    async run() {
      await runReleasedReceipts(options)
    },
  })
}
