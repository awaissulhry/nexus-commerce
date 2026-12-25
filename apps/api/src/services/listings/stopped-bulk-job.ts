/**
 * A change of many listings runs inside the API. When the API starts again in the middle (each release does that), nobody goes on
 * with it: the job said "running" for ever, and its Undo was refused with "still running". A job writes its progress after every
 * listing, or every part of 50 prices; one that did not move for ten minutes has stopped. It ends here: what is done is done and can
 * be taken back, the rest is named and can be tried again (the same price once more changes nothing).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { failureLine, nameListings } from './listing-bulk-price.service.js'

export const LISTING_BULK = 'LISTING_BULK_ACTION'
const STOPPED_AFTER_MS = 10 * 60_000
export const STOPPED_LINE = 'Nexus was started again before it was sure of this one. Look at it, or try it again.'

export async function endStoppedListingJobs(only?: string, now = new Date()): Promise<string[]> {
  const stopped = await prisma.bulkActionJob.findMany({
    where: { ...(only ? { id: only } : {}), actionType: LISTING_BULK, status: { in: ['QUEUED', 'IN_PROGRESS'] }, updatedAt: { lt: new Date(now.getTime() - STOPPED_AFTER_MS) } },
    select: { id: true, status: true, updatedAt: true, processedItems: true, failedItems: true, totalItems: true, targetProductIds: true, errorLog: true },
  })
  const ended: string[] = []
  for (const job of stopped) {
    const done = job.processedItems + job.failedItems, rest = job.targetProductIds.slice(done), names = await nameListings(rest)
    const { count } = await prisma.bulkActionJob.updateMany({
      // Only while nobody moved it: two servers can look at the same moment.
      where: { id: job.id, status: job.status, updatedAt: job.updatedAt },
      data: {
        status: job.processedItems > 0 ? 'PARTIALLY_COMPLETED' : 'FAILED', completedAt: now, progressPercent: 100, failedItems: job.failedItems + rest.length,
        lastError: `Nexus was started again in the middle: ${done} of ${job.totalItems} were done.`,
        errorLog: [...(Array.isArray(job.errorLog) ? job.errorLog : []), ...rest.map((id) => failureLine(id, { words: STOPPED_LINE, again: true }, names.get(id)))] as unknown as Prisma.InputJsonValue,
      },
    })
    if (count) ended.push(job.id)
  }
  return ended
}
