/**
 * The month limit of eBay. Over it, the server stops eBay again at once when somebody starts it: so a page says before the press
 * which market is over, and after the press it reads in the answer if eBay runs.
 */
import { monthSpent, RAISE_FIRST } from '@nexus/shared/ads-ebay-stop'
import { adsMarketName } from '@nexus/shared/ads-places'
import { listWords } from '../_where/whereModel'
import { ebayMarket } from './ebayMarket'

/** Who may not see costs gets no cents, only how full the month is. */
export interface MonthOf { marketplace: string; mtdCents?: number; capCents?: number; pct?: number }
const isSpent = (c: MonthOf) => (c.mtdCents != null && c.capCents != null ? c.capCents > 0 && c.mtdCents >= c.capCents : (c.pct ?? 0) >= 100)
/** "Italy and Germany": the markets at or over their limit. Null: none. */
export function spentMarkets(ceilings: readonly MonthOf[] | null | undefined): string | null {
  const over = (ceilings ?? []).filter(isSpent).map((c) => adsMarketName(ebayMarket(c.marketplace)))
  return over.length ? listWords(over) : null
}
/** Why eBay does not run after somebody started it; null: it runs. `s` is the answer of the server. */
export function stillStopped(s: { halted?: boolean; haltReason?: string | null } | null | undefined): string | null {
  if (!s?.halted) return null
  const month = monthSpent(s.haltReason)
  return month ? `It stopped itself again at once: ${month}. ${RAISE_FIRST}` : 'It is still stopped. Read the page again'
}
