import type { CommandCaller } from '../../core/command'
import { officeNotEqualCountFor } from '../../modules/pricing/prices'

/**
 * The office menu's Finance › Prices by customer count (coverage O1; prototype ui.js `pageCount('prices')`: the red "not equal" lines
 * of every order the reader sees). `GET /shell/nav-counts` (./nav-counts.ts) calls this ONLY for an office reader who holds the page's
 * rights — pricelists.view AND the price grain money.price (areas/finance/nav.ts `alsoNeeds`) — and sends `pricesNotEqual` only when
 * this answers a number.
 *
 * owr-s4-f3 (PRODUCTS row 12; the stub owr-b-4 left for S4, lead 68 "never a second count"): ONE call of S4's count (modules/pricing
 * prices.ts officeNotEqualCountFor → notEqualCount, the Prices sheet's own build and compare). It answers undefined — no key, so no
 * badge, never a guessed 0 — for anyone without pricelists.view AND the price grain.
 */
export async function officePricesNotEqualCount(caller: CommandCaller): Promise<number | undefined> {
  return officeNotEqualCountFor(caller)
}
