import type { CommandCaller } from '../../core/command'

/**
 * STUB — S4 FILLS IT (owr-b-4 leaves it; owr-s4-2 replaces the body; lead 68 in LF2/shared-asks.md 2026-11-30 00:50: "the Prices
 * 'not equal' counts call S4's notEqualCount(db, scope) / its route per door; never a second count").
 *
 * The office menu's Finance › Prices by customer count (coverage O1; prototype ui.js `pageCount('prices')`: the red "not equal" lines
 * of every order the reader sees). `GET /shell/nav-counts` (./nav-counts.ts) calls this ONLY for an office reader who holds the page's
 * rights — pricelists.view AND the price grain money.price (areas/finance/nav.ts `alsoNeeds`) — and sends `pricesNotEqual` only when
 * this answers a number. Until owr-s4-2 lands it answers undefined: no key, so no badge (never a guessed 0).
 *
 * S4: replace the body with ONE call of your `notEqualCount(db, scope)` (the office door's scope: this caller's price grain and own
 * customers), e.g. `return caller.withClient((db) => notEqualCount(db, officeScopeOf(caller)))`. Keep the name and the signature: the
 * shell's read and its PG test (./nav-counts.pg.vitest.test.ts, "pricesNotEqual") call it by this name.
 */
export async function officePricesNotEqualCount(caller: CommandCaller): Promise<number | undefined> {
  void caller
  return undefined
}
