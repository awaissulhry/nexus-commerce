/** When a page offers no goal, and the number of the person's own that stands in its place: what it needs before anything can be saved. Pure (`ownNumber.vitest.test.ts`). */
import type { AdsLosing } from '@nexus/shared/ads-places'
import { percent, readNumber } from '../campaigns/_manager/format'
import { NO_TAX, type Limits } from './leaves'

/** The number with the tax is there, the one without it is not: nothing to count a goal from. */
export const isWithoutTax = (l: Limits | null): boolean => l !== null && l.safe === null
/** The same for a page that counts several markets together. */
const ONE_NO_TAX = 'The tax of one of these markets is not known, so Nexus cannot say what an ad may cost'
/** Nobody can fill in the tax on a page yet: the words say so. */
export const isTaxWords = (why: string): boolean => why === NO_TAX || why === ONE_NO_TAX
/** Why no goal is offered; null: they are open. `least`: under this percent the page can save no target. */
export const goalsClosed = (l: Limits | null, { least = 0, markets = 1 }: { least?: number; markets?: number } = {}): string | null =>
  l === null ? null : l.safe === null ? (markets > 1 ? ONE_NO_TAX : NO_TAX) : l.safe <= 0 ? 'A sale leaves nothing for ads here, so there is no goal to pick' : l.safe < least ? `A sale leaves only ${percent(l.safe, 1)} for ads here, and the lowest goal is ${least}%` : null
/** Who loses money before any ad: "Italy loses money: €1,200 of costs and €180 of tax, on sales of €1,000." Without the amounts for who may not see them. The first two; `name`: of a market or a product. */
export const losingWords = (list: readonly AdsLosing[], name: (id: string) => string, euro: (cents: number) => string): string[] => [
  ...list.slice(0, 2).map((l) => (l.costsCents === undefined || l.taxCents === undefined || l.soldCents === undefined ? `${name(l.id)} loses money.` : `${name(l.id)} loses money: ${euro(l.costsCents)} of costs${l.taxCents > 0 ? ` and ${euro(l.taxCents)} of tax` : ''}, on sales of ${euro(l.soldCents)}.`)),
  ...(list.length > 2 ? [`${list.length - 2} more ${list.length === 3 ? 'loses' : 'lose'} money too.`] : []),
]
/** What a person ticks for a number that nobody could check. */
export const MAY_LOSE = 'I understand: each sale from an ad may lose money.'

/** The target as the form holds it, and what was ticked for: a tick counts for this number in this market only. */
export interface OwnTarget { market: string; acos: string; sure: string }
export const tickOf = (f: Pick<OwnTarget, 'market' | 'acos'>): string => `${f.market} ${f.acos.trim()}`
export const isTicked = (f: OwnTarget): boolean => f.acos.trim() !== '' && f.sure === tickOf(f)
/** `was`: the number that a goal holds already. It stays as it is, and needs no tick. */
export function ownStop(f: OwnTarget, [least, most]: readonly [number, number], was?: string): { id: string; words: string } | null {
  const n = readNumber(f.acos)
  if (was !== undefined && n !== null && readNumber(was) === n) return null
  if (!f.acos.trim()) return { id: 'acos', words: 'Type a number of your own' }
  if (n === null || n < least || n > most) return { id: 'acos', words: `Your own number is from ${least} to ${most}` }
  return isTicked(f) ? null : { id: 'sure', words: 'Tick the box first' }
}
