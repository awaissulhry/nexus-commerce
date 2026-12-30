/**
 * ads-ebay-stop.ts — eBay ads that are stopped, in the words of a person: why, and where they start again. The server answers a write
 * with them, and the pages say the same. Pure.
 *
 * Three stops: all of eBay, by a person · one market by its own switch · one market by its month limit, which Nexus makes and ends itself.
 */
import { adsMarketName } from './ads-places.js'

/** "Italy", from eBay's own code (EBAY_IT). */
export const ebayMarketName = (market: string): string => adsMarketName(market.toUpperCase().replace(/^EBAY_/, '').replace(/^GB$/, 'UK'))
const nameOf = ebayMarketName
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** The day a market starts again after its month limit: "1 January". The month ends at midnight UTC, as its sum does. */
export const nextFirst = (now: Date = new Date()): string => `1 ${MONTHS[(now.getUTCMonth() + 1) % 12]!}`
/** The limit is reached only because Nexus counts more fees than before. */
export const limitRose = (c: { mtdCents: number; newCents?: number; capCents: number }): boolean => (c.newCents ?? 0) > 0 && c.mtdCents >= c.capCents && c.mtdCents - c.newCents! < c.capCents
const SPENT = /spend ceiling breached(?: for (?:EBAY_)?([A-Z]{2})\b)?/i
/** The server writes this behind the reason when the limit is reached only because it counts more fees than before. */
export const ALL_PRIORITY_FEES = 'all fees of Priority count now'
const ROSE = 'Nexus now counts all fees of Priority, so the sum rose', rose = (reason: string | null | undefined): boolean => !!reason?.includes(ALL_PRIORITY_FEES)
/** Behind words of its own about such a stop: one more sentence, or nothing. */
export const roseWords = (is: boolean): string => (is ? ` ${ROSE}.` : '')
/** "the money of the month for eBay Germany is used up", when that is the reason the server wrote; null: it is another reason. */
export function monthSpent(reason: string | null | undefined): string | null {
  const m = SPENT.exec(reason ?? '')
  return m ? `the money of the month${m[1] ? ` for eBay ${nameOf(m[1])}` : ''} is used up${rose(reason) ? `. ${ROSE}` : ''}` : null
}
/** Where eBay starts again after that: over the limit the server stops it at once. */
export const RAISE_FIRST = 'Raise its limit in the eBay rules, then start it there'
/** The Control room can always start again. The button at the top of a page follows Amazon only, and a phone has no room for it. */
export const START_IN_ROOM = 'Start it again in the Control room first'

/** Why eBay ads stand still. `clean`: another reason as a person may read it; empty when it is only code. */
export function ebayStoppedWords(reason: string | null | undefined, clean: (text: string) => string = (t) => t): string {
  const why = (reason ?? '').trim(), spent = monthSpent(why)
  if (spent) return `eBay ads automation stopped itself: ${spent}. ${RAISE_FIRST}`
  if (/^Stopped with Stop all$/i.test(why)) return `eBay ads automation was stopped with “Stop all”. ${START_IN_ROOM}`
  if (/^eBay stopped in the Control room$/i.test(why)) return 'eBay ads automation was stopped in the Control room. Start it again there first'
  if (!why || /^(?:no reason recorded|operator halt)$/i.test(why)) return `eBay ads automation is stopped, and nobody wrote down why. ${START_IN_ROOM}`
  const said = clean(why)
  return said ? `eBay ads automation is stopped. The reason: “${said}”. Look at that first, then start it again in the Control room` : 'eBay ads automation is stopped, for a reason that Nexus has no plain words for. Look at it in the Control room first'
}
/** The switch of one market: its own stop, beside the one of all eBay. */
export const ebayMarketStoppedWords = (market: string): string => `All ads of eBay ${nameOf(market)} are stopped by the switch of this market`
/** Once stopped, a market starts again by a corrected report only when its sum is under this part of the limit: a few cents must not make it jump. */
export const CLEARLY_UNDER = 0.95
/** One market that its month limit holds: the others go on. Nexus starts it again by itself. It "reached" the limit: that is true also at 97%, after eBay corrected the sum down. */
export const ebayLimitStoppedWords = (market: string, isNew = false): string => `eBay ${nameOf(market)} stopped itself: it reached its month limit.${roseWords(isNew)} Raise the limit in the eBay rules. If you do not, it starts again by itself on the 1st`
