/**
 * The month limit of eBay. It holds only its own market: Nexus changes nothing there, and a person neither, and the ads go on. It starts
 * again by itself on the 1st, or when the limit is raised. "Start" of all eBay does not lift it, so the pages say it beside that switch.
 */
import { monthSpent, nextFirst, RAISE_FIRST } from '@nexus/shared/ads-ebay-stop'
import { adsMarketName } from '@nexus/shared/ads-places'
import { euro } from '../_parts/money/format'
import { listWords } from '../_where/whereModel'
import { ebayMarket } from './ebayMarket'

/** Where a limit is raised: the eBay rules, with the pointer in the box of that market (`IT`), or of the first one that waits. */
export const raiseHref = (market?: string | null): string => `/marketing/ads/ebay/automation?raise=${market ?? 'first'}`
/** The market whose box that address opens. One that was asked for by name is never another one, also when it does not wait any more. */
export const raiseMarket = (asked: string | null, held: readonly MonthOf[], sites: readonly string[]): string | undefined => (!asked ? undefined : asked === 'first' ? held[0]?.marketplace : sites.find((m) => ebayMarket(m) === ebayMarket(asked)))
/** Who may not see costs gets no cents, only how full the month is. */
export interface MonthOf { marketplace: string; mtdCents?: number; /** Fees of it that Nexus did not count before. */ newCents?: number; capCents?: number; pct?: number; /** The limit holds this market now, and since when. */ halted?: boolean; since?: string | null }
const isSpent = (c: MonthOf) => (c.mtdCents != null && c.capCents != null ? c.capCents > 0 && c.mtdCents >= c.capCents : (c.pct ?? 0) >= 100)
/** The markets that stand still by their month limit now. The server says it; from an older answer: the ones at or over their limit. */
export const heldOf = <T extends MonthOf>(ceilings: readonly T[] | null | undefined): T[] => (ceilings ?? []).filter((c) => c.halted ?? isSpent(c))
/** "Italy and Germany". Null: none. */
export function heldMarkets(ceilings: readonly MonthOf[] | null | undefined): string | null {
  const names = heldOf(ceilings).map((c) => adsMarketName(ebayMarket(c.marketplace)))
  return names.length ? listWords(names) : null
}
/** The words of a page about them: `n` markets, called `names`. */
export const heldTitle = (names: string, n: number): string => `eBay ${names} ${n === 1 ? 'is stopped by its month limit' : 'are stopped by their month limits'}`
/** `allStopped`: a person has stopped all of eBay too. Then no other market goes on, and the 1st alone starts nothing. */
export const heldSays = (n: number, allStopped: boolean, now: Date = new Date()): string => (allStopped
  ? `The ads go on. eBay is stopped by a person too: after you start it again, ${n === 1 ? 'this market still waits' : 'these markets still wait'} until ${nextFirst(now)}, or until you raise the limit.`
  : `Nexus changes nothing there, and you cannot either. The ads go on, and a market under its limit goes on too. ${n === 1 ? 'It starts' : 'They start'} again by ${n === 1 ? 'itself' : 'themselves'} on ${nextFirst(now)}, or when you raise the limit.`)
/** In a small place, where three names would push the line out of a phone: "Italy stopped", "3 markets stopped". Null: none. */
export const heldShort = (names: readonly string[]): string | null => (names.length === 0 ? null : names.length === 1 ? `${names[0]} stopped` : `${names.length} markets stopped`)
/** Behind the words of another switch: "Italy waits: it reached its month limit". */
export const heldToo = (names: string, n: number): string => `${names} ${n === 1 ? 'waits: it reached its month limit' : 'wait: they reached their month limits'}`
/** Why the sum of this month is higher than it was: one sentence with the markets it is about, or null. `currencyOf`: the money of a market. */
export function newInMonth(ceilings: readonly MonthOf[] | null | undefined, currencyOf: (marketplace: string) => string): string | null {
  const more = (ceilings ?? []).filter((c) => (c.newCents ?? 0) > 0).map((c) => `${euro(c.newCents!, currencyOf(c.marketplace))} in ${adsMarketName(ebayMarket(c.marketplace))}`)
  return more.length ? `Nexus now counts all fees of Priority. Not in the sum before: ${listWords(more)}.` : null
}
/** Why eBay does not run after somebody started it; null: it runs. `s` is the answer of the server. */
export function stillStopped(s: { halted?: boolean; haltReason?: string | null } | null | undefined): string | null {
  if (!s?.halted) return null
  const month = monthSpent(s.haltReason)
  return month ? `It stopped itself again at once: ${month}. ${RAISE_FIRST}` : 'It is still stopped. Read the page again'
}
