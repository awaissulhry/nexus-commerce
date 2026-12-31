/**
 * What the brake counts of a stop. The brake halts all ads automation when an engine writes more than its limit in an hour (ads-anomaly-guard.service.ts), and an
 * engine writes no more than its limit in a day (ads-engine-guard.ts). A stop is one decision and many writes: 200 campaigns with 20 bids are 4,000 writes at
 * the month limit, and 4,000 more on the 1st. Counted like any other write they halted everything in the middle: the rest was never stopped, or never came back.
 *
 *   the note      a write that is part of a stop says so in its log row (`payloadAfter.stopBid`), and the write path itself looks whether it is true: 'low', a stop
 *                 lowers this bid; 'back', it goes back, and not above the bid that Nexus remembered for it
 *   the places    the percents of the places go to 0 with the bids, and come back with them (stop-places.ts): one write for each campaign, and its row says so
 *                 too (`payloadAfter.placesOf`)
 *   not counted   the first of each in each direction for a bid, or for the places of a campaign. Nothing like it by the same writer in the 3 hours before
 *   counted       the second one within these hours (stopped and given back again and again is a runaway), a bid above the remembered one, and every other write
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { lowBidWriteOf, type LowBidWrite } from './low-bid-memory.js'

export type StopBid = 'low' | 'back'
/** So long nothing like it may have been written before: a slow back and forth is a runaway too. */
export const FIRST_AGAIN_MS = 3 * 60 * 60_000

/** The note for the log row of a bid write. `asStop`: the bid brain lowers for a stop of its own. Pure. */
export function stopBidNote(w: { lowBid?: LowBidWrite | null; asStop?: boolean; from: number | null | undefined; to: number | null | undefined; /** The bid that Nexus remembered for the end of the stop. */ remembered: number | null | undefined }): { stopBid?: StopBid } {
  if (w.from == null || w.to == null) return {}
  const kind = lowBidWriteOf({ lowBid: w.lowBid ?? null })
  if ((kind === 'stop' || w.asStop === true) && w.to < w.from) return { stopBid: 'low' }
  if ((kind === 'back' || kind === 'brain-back') && w.to >= w.from && w.remembered != null && w.to <= w.remembered) return { stopBid: 'back' }
  return {}
}

/** How many writes since then are not counted, by writer. It cannot be read: none, so everything counts as before. */
export async function firstStopWrites(since: Date): Promise<Map<string, number>> {
  try {
    const rows = await prisma.$queryRaw<Array<{ userId: string | null; n: number }>>`
      SELECT f."userId", COUNT(*)::int AS n FROM (
        SELECT "userId" FROM "AdvertisingActionLog"
         WHERE "createdAt" >= ${new Date(since.getTime() - FIRST_AGAIN_MS)} AND ("payloadAfter"->>'stopBid' IN ('low', 'back') OR "payloadAfter"->>'placesOf' IN ('stop', 'back'))
         GROUP BY "userId", "entityType", "entityId", COALESCE("payloadAfter"->>'stopBid', "payloadAfter"->>'placesOf')
        HAVING COUNT(*) FILTER (WHERE "createdAt" >= ${since}) = COUNT(*)
      ) f GROUP BY f."userId"`
    return new Map(rows.flatMap((r) => (r.userId ? [[r.userId, Number(r.n)] as const] : [])))
  } catch (error) {
    logger.warn('[stop-writes-count] the writes of the stops could not be told apart — all of them count', { error: error instanceof Error ? error.message : String(error) })
    return new Map()
  }
}

/** For its own limit a run counts the stop of a campaign, or its way back, as one change, however many bids it has. A market's own cap still counts every bid. */
export const asOne = (writes: number): number => (writes > 0 ? 1 : 0)
