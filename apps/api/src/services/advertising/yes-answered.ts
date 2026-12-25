/**
 * A yes writes first and is marked as answered after that. Stopped in between, the stop found a question that still waited, and
 * the mark came later: the question was gone and nothing of it was sent. So the mark looks, in one transaction with it, whether a
 * line of the yes still stands. A stop locks the same lines before it asks the question again (stop-writes.ts), so whichever of
 * the two comes second sees the other.
 */
import prisma from '../../db.js'
import type { Tx } from './ads-mutation.service.js'
import { personsWindow, type QueuedWrite } from './person-window.js'
import { stopWords } from './press-record.js'

/** The words, when somebody stopped the press this yes belongs to. */
export const pressStoppedWords = (): string | null => { const press = personsWindow()?.press; return press?.stopped ? stopWords(press) : null }

/**
 * Marks a question as answered. `queued`: what the yes queued (inPersonsWindow). Answers the words when it was not marked, because
 * all of it was stopped. A yes without the 20 seconds, or one that had nothing to queue, is marked as it is.
 */
export async function markAnswered(queued: readonly QueuedWrite[], mark: (db: Pick<Tx, 'adsRuleSuggestion' | 'autopilotDecision' | 'keywordBidProposal'>) => Promise<unknown>): Promise<string | null> {
  if (!queued.length) {
    const stopped = pressStoppedWords()
    if (!stopped) await mark(prisma)
    return stopped
  }
  return prisma.$transaction(async (tx) => {
    const lines = await tx.$queryRawUnsafe<Array<{ syncStatus: string; errorCode: string | null }>>('SELECT "syncStatus"::text AS "syncStatus", "errorCode" FROM "OutboundSyncQueue" WHERE id = ANY($1::text[]) ORDER BY id FOR SHARE', queued.map((q) => q.outboundQueueId))
    // A line that a newer change replaced was carried out by that one.
    if (lines.every((l) => l.syncStatus === 'CANCELLED' && l.errorCode !== 'ADS_SUPERSEDED')) return stopWords(personsWindow()?.press ?? {})
    await mark(tx)
    return null
  }, { maxWait: 10_000, timeout: 60_000 }) // a stop of a big press holds these lines for a while
}
