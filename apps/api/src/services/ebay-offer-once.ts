/**
 * An offer goes to eBay once. eBay takes no key for a press, so Nexus keeps the count itself, on the row of the offer:
 *
 *   SENDING   one hand sends it now (`lastSyncedAt` = since when). Whoever comes second leaves it alone.
 *   UNKNOWN   it left, and no clear answer came back. Nobody knows if buyers get it.
 *
 * With either of them, and no number of eBay on the row, nothing is sent, changed or thrown away before a look at the offers that eBay
 * has (`lookForOffer`): found = it is ours; clearly not there = it may go again; not readable = it waits.
 * Until 27 December 2026 a broken line was called "eBay did not take it", and the next press made a second offer.
 */
import { readEbayOffers } from './ebay-marketing-dispatch.service.js'

export const SENDING = 'SENDING', UNKNOWN = 'UNKNOWN'
export const NO_CLEAR_ANSWER = 'eBay gave no clear answer, so nobody knows if buyers get it. Nexus looks at eBay before it sends it once more.'
export const BEING_SENT = 'It is on its way to eBay at this moment. Wait a minute, then look again.'
export const ON_EBAY = 'This offer is on eBay already. To change it, end it and make a new one.'
/** Longer than the gateway waits for an answer (120 seconds). */
const GOING_MS = 3 * 60_000
/** eBay may still work on a call whose line broke: "not there" counts only after this. */
const SURE_MS = 60_000
/** eBay may round the first moment of an offer. */
const NEAR_MS = 3 * 60_000

type Sent = { externalPromotionId: string | null; lastSyncStatus: string | null; lastSyncedAt: Date | null }
/** It left once, and nobody wrote down what became of it. */
export const isOpen = (row: Sent): boolean => !row.externalPromotionId && (row.lastSyncStatus === SENDING || row.lastSyncStatus === UNKNOWN)

export type Look = { state: 'FOUND'; promotionId: string; words?: undefined } | { state: 'NOT_THERE'; promotionId?: undefined; words?: undefined } | { state: 'WAIT'; words: string; promotionId?: undefined }
/** `startsAt`: left out when the name alone is ours. `taken`: this number of eBay stands on another offer of Nexus. */
export async function lookForOffer(row: Sent, wanted: { marketplaceId: string; name: string; startsAt?: Date; taken?: (promotionId: string) => Promise<boolean> }, now = new Date()): Promise<Look> {
  const age = row.lastSyncedAt ? now.getTime() - row.lastSyncedAt.getTime() : Infinity
  if (row.lastSyncStatus === SENDING && age < GOING_MS) return { state: 'WAIT', words: BEING_SENT }
  const seen = await readEbayOffers(wanted.marketplaceId)
  if (!seen) return { state: 'WAIT', words: NO_CLEAR_ANSWER }
  for (const o of seen) {
    if (o.name.trim() !== wanted.name.trim()) continue
    if (wanted.startsAt && !(o.startsAt && Math.abs(o.startsAt.getTime() - wanted.startsAt.getTime()) <= NEAR_MS)) continue
    if (await wanted.taken?.(o.promotionId)) continue
    return { state: 'FOUND', promotionId: o.promotionId }
  }
  return age < SURE_MS ? { state: 'WAIT', words: NO_CLEAR_ANSWER } : { state: 'NOT_THERE' }
}
