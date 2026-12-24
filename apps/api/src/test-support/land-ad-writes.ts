/**
 * Amazon takes every ad write that waits in the queue: what the ads worker records when a write landed (its queue row, its
 * typed rows, and a stop's memory: low-bid-memory.ts), for tests that have no worker, gate or Amazon stand-in of their own.
 */
import type { AdMutationPayload } from '../workers/ads-sync.worker.js'

type Client = {
  outboundSyncQueue: { findMany: (a: object) => Promise<Array<{ id: string; payload: unknown }>>; update: (a: object) => Promise<unknown> }
  adMutation: { updateMany: (a: object) => Promise<unknown> }
}

/** Call it inside the business whose writes land. Returns how many landed. */
export async function landAdWrites(db: unknown): Promise<number> {
  const client = db as Client
  const { lowBidWriteOf, settleLowBidWrite } = await import('../services/advertising/low-bid-memory.js')
  const { supersedeOlderWrites } = await import('../services/advertising/ads-mutation.service.js')
  const rows = await client.outboundSyncQueue.findMany({ where: { syncStatus: 'PENDING', syncType: { startsWith: 'AD_' } }, orderBy: { createdAt: 'asc' }, select: { id: true, payload: true } })
  let landed = 0
  for (const r of rows) {
    const older = await supersedeOlderWrites(r.id)
    const sent = !older.typed || older.remaining > 0
    await client.outboundSyncQueue.update({ where: { id: r.id }, data: { syncStatus: sent ? 'SUCCESS' : 'CANCELLED' } })
    if (!sent) continue
    await client.adMutation.updateMany({ where: { outboundQueueId: r.id, state: { in: ['PENDING', 'IN_FLIGHT'] } }, data: { state: 'APPLIED', settledAt: new Date() } })
    await settleLowBidWrite(r.payload as AdMutationPayload, lowBidWriteOf(r.payload))
    landed++
  }
  return landed
}
