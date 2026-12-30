/**
 * What a sale leaves for ads, in one form on every page: two numbers with their names. The one that Nexus works with stands first, the
 * other one beside it. Which one is in force the server says, for each shop and market. Pure (`leaves.vitest.test.ts`).
 *
 *   "A sale leaves 52% for ads. Without the tax: 42%."     a sentence: `leavesWords`
 *   "Loses money over 52%. Without the tax: 42%."          the same from the other side: `losesWords`
 *   "52%" over "without tax 42%"                                a cell or a tile: `percent(first)` and `besideWords`
 */
import type { AdsPieceLimit } from '@nexus/shared/ads-left'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import { percent } from '../campaigns/_manager/format'

export interface Limits {
  first: number
  /** null: there is only one. The prices carry no tax, or nobody knows how much (`held: 'no_rate'`). */
  second: number | null
  firstIs: 'with_tax' | 'without_tax'
  /** The lower one: every goal is counted from it. null while the tax is not known: no goal is counted from the higher one alone. */
  safe: number | null
  /** Why the number without the tax is not in force; null: it is, or there is no tax. */
  held: 'off' | 'not_proven' | 'waits' | 'no_rate' | null
  /** Several products or markets together, and so many of them lose money. The number with the tax does not count a loss, the other one does. */
  loses?: { count: number; of: 'product' | 'market' }
}
/** From an answer: the number in force and, beside it, both (`AdsTaxPair`). Without the pair nobody knows the tax. Percent points. */
export function limitsFrom(inForce: number | null | undefined, tax: AdsTaxPair | null | undefined, of: 'product' | 'market' = 'product'): Limits | null {
  if (inForce == null) return null
  const { withTax, withoutTax } = tax ?? {}
  if (withTax === undefined || withoutTax === undefined) return { first: inForce, second: null, firstIs: 'with_tax', safe: null, held: 'no_rate' }
  if (withTax === withoutTax) return { first: inForce, second: null, firstIs: 'without_tax', safe: inForce, held: null }
  const without = tax!.held === null
  return { first: inForce, second: without ? withTax : withoutTax, firstIs: without ? 'without_tax' : 'with_tax', safe: Math.min(withTax, withoutTax), held: tax!.held, ...(tax!.loses ? { loses: { count: tax!.loses, of } } : {}) }
}
/** From one piece (`pieceLimit`). */
export function limitsOf(p: Pick<AdsPieceLimit, 'todayPct' | 'withoutTaxPct' | 'held'> | null | undefined): Limits | null {
  if (p?.todayPct == null) return null
  return limitsFrom(p.held || p.withoutTaxPct === null ? p.todayPct : p.withoutTaxPct, p.withoutTaxPct === null || p.held === 'no_rate' ? null : { withTax: p.todayPct, withoutTax: p.withoutTaxPct, held: p.held })
}

const NOT_OFF = 'The tax in the price is not taken off: Nexus does not know it'
const YET: Readonly<Partial<Record<NonNullable<Limits['held']>, string>>> = {
  not_proven: 'The lower one does not count yet: it is not proven that Amazon counts ad sales here without the tax.',
  waits: 'The lower one does not count yet: this market waits for a yes in Ads settings.',
}
/** "One product here loses money; today Nexus does not count that loss." Why the two numbers are further apart than the tax. */
export function lossSaid(l: Limits | null): string | null {
  if (!l?.loses) return null
  const { count, of } = l.loses, one = count === 1
  return `${one ? `One ${of}` : `${count} ${of}s`} here ${one ? 'loses' : 'lose'} money; ${l.firstIs === 'with_tax' ? 'today Nexus' : 'the number with the tax'} does not count ${one ? 'that loss' : 'those losses'}.`
}
const other = (l: Limits): string => (l.second === null ? '' : ` ${l.firstIs === 'with_tax' ? 'Without' : 'With'} the tax: ${percent(l.second, 0)}.`) + (l.loses ? ` ${lossSaid(l)}` : '') + (l.held && YET[l.held] ? ` ${YET[l.held]}` : '')
/** Both the same (prices without a tax, or nothing is left either way): one number, and no word about the tax. */
const named = (l: Limits): string => (l.held === 'no_rate' ? `. ${NOT_OFF}` : l.second !== null && l.firstIs === 'without_tax' ? ', without the tax' : '')
/** "A sale leaves 52% for ads. Without the tax: 42%." */
export const leavesWords = (l: Limits): string => `A sale leaves ${percent(l.first, 0)} for ads${named(l)}.${other(l)}`
/** "Loses money over 52%. Without the tax: 42%." */
export const losesWords = (l: Limits, start = 'Loses money over'): string => `${start} ${percent(l.first, 0)}${named(l)}.${other(l)}`
/** The second number alone, in a sentence: "without the tax 42%". */
export const secondWords = (l: Limits): string | null => (l.second === null ? null : `${l.firstIs === 'with_tax' ? 'without' : 'with'} the tax ${percent(l.second, 0)}`)
/** The second line of a cell or a tile, short enough for a narrow column: "without tax 42%", "with tax 52%"; "tax not known" when there is none. */
export const besideWords = (l: Limits): string | null => (l.second !== null ? `${l.firstIs === 'with_tax' ? 'without tax' : 'with tax'} ${percent(l.second, 0)}` : l.held === 'no_rate' ? 'tax not known' : null)

/** Beside an ACoS, in the second line of a list: "limit 52%, without tax 42%". */
export const limitSaid = (l: Limits): string => `limit ${percent(l.first, 0)}${besideWords(l) ? `, ${besideWords(l)}` : ''}`

/** Each ad sale may cost more than it leaves, on the lower number; while the tax is not known, for sure over the higher one. */
export const mayLose = (may: number, l: Limits | null): boolean => l !== null && may > (l.safe ?? l.first)
/** What a goal means for one sale. It is measured against both numbers, and says on which one it stands. */
export function goalLine(may: number, l: Limits | null): string {
  if (!l) return `The ads may cost ${percent(may, 0)} of their sales.`
  const high = Math.max(l.first, l.second ?? l.first), kind = l.second === null ? '' : 'Without the tax, ', cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  if (l.safe === null) return may > high ? `So an ad sale may lose ${percent(may - high, 0)} of its price or more.` : 'As long as the tax is not known, nobody can say what stays with you.'
  if (Math.round(may) === Math.round(l.safe)) return cap(`${kind}an ad sale earns nothing, it only brings buyers.`)
  if (may > high) return `So an ad sale may lose ${percent(may - high, 0)} of its price or more.`
  if (may > l.safe) return `${cap(`${kind}an ad sale may lose up to ${percent(may - l.safe, 0)}`)}.`
  return `${cap(`${kind}at least ${percent(l.safe - may, 0)} of each sale stays with you`)}.`
}
/** Without the tax only the number with the tax in it is there. No goal is offered from that one; a person may still type a number. */
export const NO_TAX = 'The tax of this market is not known, so Nexus cannot say what an ad may cost'
