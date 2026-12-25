/**
 * A channel or a carrier says a word that Nexus does not know: a new state of an order, a shipment or a parcel.
 *
 * What stands in Nexus stays. Until 25 December 2026 such a word became a guess ("PENDING", "WORKING"), and the guess could go
 * backwards: a shipped order was "not paid" again. A person hears of the word: one line in the server's log and one row in
 * Channels › Activity, once in 24 hours for each word of a business.
 *
 * The row is a CronRun with the state FAILED: the list of overdue jobs counts only runs that ended well, and the health check of
 * the jobs reads only `triggeredBy: 'cron'`, so a word raises no alarm about a job.
 */
import prisma from '../db.js'
import { logger } from '../utils/logger.js'

export const UNKNOWN_WORD_JOB = 'unknown-channel-word'
const DAY = 86_400_000

export interface UnknownWord {
  channel: 'Amazon' | 'eBay' | 'Shopify' | 'Sendcloud'
  /** "the state of an order". */
  about: string
  word: string
  /** The first order, shipment or parcel with it: its number at the channel, never a name. */
  example: string
}

/** Never throws: the order itself must come in. Call it outside a transaction. */
export async function tellUnknownWord({ channel, about, word, example }: UnknownWord, now = new Date()): Promise<void> {
  const start = `${channel} says “${word.trim().slice(0, 80)}” for ${about}.`
  const words = `${start} Nexus does not know this word: what is here already keeps its state. First seen: ${example}.`
  try {
    const told = await prisma.cronRun.findFirst({ where: { jobName: UNKNOWN_WORD_JOB, startedAt: { gte: new Date(now.getTime() - DAY) }, errorMessage: { startsWith: start } }, select: { id: true } })
    if (told) return
    logger.warn(`[channel-word] ${words}`)
    await prisma.cronRun.create({ data: { jobName: UNKNOWN_WORD_JOB, status: 'FAILED', triggeredBy: 'channel', startedAt: now, finishedAt: now, errorMessage: words } })
  } catch (error) {
    logger.warn(`[channel-word] ${words} It could not be put into Channels › Activity.`, { error: error instanceof Error ? error.message : String(error) })
  }
}
