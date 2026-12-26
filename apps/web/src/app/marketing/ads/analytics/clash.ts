/** "We against ourselves": the words and sums of the searches where two of our campaigns want the same buyer. Pure (`clash.vitest.test.ts`). */
import type { AdsClash, AdsClashClear, AdsClashSide } from '@nexus/shared/ads-insight'
import { count, money, percent } from '../campaigns/_manager/format'

export type How = 'block' | 'low'
export const CLEAR: Readonly<Record<AdsClashClear, { word: string; tone: 'success' | 'warning' | 'neutral' }>> = { clear: { word: 'Clear', tone: 'success' }, look: { word: 'Look first', tone: 'warning' }, unknown: { word: 'Not known', tone: 'neutral' } }
export const runningOf = (c: AdsClash): AdsClashSide[] => c.sides.filter((s) => s.runs)
/** Who was seen or runs; the others only hold the word. */
export const asleepOf = (c: AdsClash): AdsClashSide[] => c.sides.filter((s) => !s.runs)
export const stayOf = (c: AdsClash, id = c.stay): AdsClashSide => c.sides.find((s) => s.campaign.id === id) ?? c.sides[0]!
/** Those that go, the dearest first. */
export const goOf = (c: AdsClash, stay = c.stay): AdsClashSide[] => runningOf(c).filter((s) => s.campaign.id !== stay).sort((a, b) => (b.spendCents ?? 0) - (a.spendCents ?? 0))
/** An exact keyword would be killed by a block on its own words, so there the lowest bid is the way. */
export const firstHow = (c: Pick<AdsClash, 'match'>): How => (c.match === 'EXACT' ? 'low' : 'block')
export const blockHeld = (c: Pick<AdsClash, 'match'>): string | null => (c.match === 'EXACT' ? 'These are exact keywords: a block on their own words would kill them' : null)
export const canStop = (c: AdsClash): string | null => (c.clear === 'unknown' ? 'No numbers yet: nobody knows which one is better' : !c.product ? 'Nexus does not know which product these ads show' : null)
/** "€0.44 a click · ACoS 12%", "€0.52 a click · no sale", "€0.22 a click · not seen". */
export function sideWords(s: AdsClashSide, currency: string): string {
  const result = s.acosPct === undefined ? null : s.acosPct !== null ? `ACoS ${percent(s.acosPct, 0)}` : s.clicks ? 'no sale' : s.views ? 'no click' : 'not seen'
  return [s.bidCents === undefined ? null : `${money(s.bidCents, currency)} a click`, result ?? `${count(s.clicks)} clicks`].filter(Boolean).join(' · ')
}
export function whyStays(c: AdsClash): string {
  const name = stayOf(c).campaign.name
  if (c.why.by === 'bid') return `None of these campaigns was seen in 30 days, so nobody can say which one is better. ${name} stands first because its bid is the highest.`
  if (c.why.by === 'spent') return `None of them sold in 30 days. ${name} stands first because it spent the most, not because it is good.`
  return `${name} stays because it has the lowest ACoS on this search${c.why.clicks < 5 ? `, but from only ${count(c.why.clicks)} ${c.why.clicks === 1 ? 'click' : 'clicks'}` : ''}. When two are the same, the one that spent more stays.`
}
export const changesOf = (c: AdsClash, stay: string, how: How): number => goOf(c, stay).reduce((n, s) => n + (how === 'low' ? s.targets : s.groups).length, 0)
/** The money of the others when this one stays. */
export const secondOf = (c: AdsClash, stay = c.stay): number | null => (c.secondCents === undefined ? null : goOf(c, stay).reduce((n, s) => n + (s.spendCents ?? 0), 0))
export const searchText = (c: AdsClash): string => `${c.word} ${c.product?.name ?? ''} ${c.product?.sku ?? ''} ${c.sides.map((s) => s.campaign.name).join(' ')}`
