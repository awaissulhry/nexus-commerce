/** The words of numbers, money and kinds in the lists about searches (Keyword harvest, Negative targeting). Pure. */
import { currencyOf, money } from '../bid/_shared/format'

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
export const searches = (n: number): string => plural(n, 'search', 'searches')
export interface Priced { currency?: string | null; market: string }
export const curOf = (c: Priced): string => c.currency || currencyOf(c.market)
/** Money of a row; "Hidden" when the server does not send it to this person, "–" when there is none. */
export const cash = (c: Priced, cents: number | null | undefined, whole = false): string => (cents === undefined ? 'Hidden' : cents === null ? '–' : whole && Math.abs(cents) >= 10_000 ? money(Math.round(cents / 100) * 100, curOf(c)).replace(/[.,]00(?=\D*$)/, '') : money(cents, curOf(c)))
const HOW: Readonly<Record<string, string>> = { AUTO: 'Auto', BROAD: 'Broad', PHRASE: 'Phrase', EXACT: 'Exact', PRODUCT: 'Products', ASIN: 'Products', CATEGORY: 'Category' }
/** How an ad found the buyer: Auto, Broad, Phrase. */
export const howWord = (role: string | null | undefined): string | null => (role ? HOW[role] ?? null : null)
/** What still waits, one sum for each currency: "€120.00 and £40.00"; never added up across them. */
export function sums(list: readonly (Priced & { cents: number | null | undefined })[], whole = true): string | null {
  const by = new Map<string, { of: Priced; cents: number }>()
  for (const x of list) if (typeof x.cents === 'number') { const c = curOf(x); by.set(c, { of: x, cents: (by.get(c)?.cents ?? 0) + x.cents }) }
  return by.size ? [...by.values()].sort((a, b) => b.cents - a.cents).map((x) => cash(x.of, x.cents, whole)).join(' and ') : list.length ? null : ''
}
