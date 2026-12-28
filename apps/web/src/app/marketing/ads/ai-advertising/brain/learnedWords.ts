/** What the Brain learned, from its own two views, in lines for a person. Pure (`learnedWords.vitest.test.ts`). */
import { percent } from '../../campaigns/_manager/format'

export interface HoursView { products?: Array<{ learnedAt: string; evidence?: { productOrders?: number } | null; topOfSearch?: { ratio: number; lo: number; hi: number; ownOrders: number; capPct: number | null } | null; week?: Array<{ day: string; learned: Array<number | null>; confidence: string }> }>; mode?: string }
interface Curve { usable: boolean; stale: boolean; sharesPct: { orders: number[] }; basis: { vintageDays: number } }
export interface LateView { nowcast?: string; markets?: Array<{ curve: Curve | null; products: Curve[] }> }
export interface Line { id: string; about: string; learned: string; from: string; does: string; sure: string }

const two = (h: number) => `${String(h).padStart(2, '0')}:00`
const SURE: Readonly<Record<string, string>> = { H: 'Very', M: 'Good', L: 'Some' }
/** The best and the weakest hours that it is sure enough about: over all days, because one hour of one day has few orders. */
function hoursOf(v: HoursView): Line[] {
  const p = v.products?.[0], week = p?.week
  if (!week?.length) return []
  const all = Array.from({ length: 24 }, (_, h) => { const xs = week.flatMap((d) => (d.learned[h] != null && 'HM'.includes(d.confidence[h] ?? '') ? [d.learned[h]!] : [])); return { h, n: xs.length, v: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null } }).filter((x): x is { h: number; n: number; v: number } => x.v !== null && x.n >= 4)
  if (all.length < 6) return []
  const best = all.reduce((a, b) => (b.v > a.v ? b : a)), low = all.reduce((a, b) => (b.v < a.v ? b : a)), sure = week.some((d) => d.confidence[best.h] === 'H') ? 'H' : 'M', from = p?.evidence?.productOrders ? `${Math.round(p.evidence.productOrders)} orders of this product` : 'your hourly numbers', on = v.mode === 'on'
  // Under a tenth from the middle there is nothing to tell.
  return [...(best.v >= 1.1 ? [{ id: 'best', about: 'Hours', learned: `A click brings most around ${two(best.h)}`, from, does: on ? 'Keeps your full price there' : 'Only writes it down today', sure: SURE[sure]! }] : []), ...(low.v <= 0.9 ? [{ id: 'low', about: 'Hours', learned: `A click brings least around ${two(low.h)}`, from, does: on ? 'Pays less there, inside your limit' : 'Only writes it down today', sure: SURE[sure]! }] : [])]
}
function placeOf(v: HoursView): Line[] {
  const t = v.products?.[0]?.topOfSearch
  if (!t || !(t.ratio > 0)) return []
  const more = t.ratio >= 1.1, less = t.ratio <= 0.9, sure = t.lo > 0 && t.hi / t.lo <= 1.5 ? 'Very' : t.lo > 0 && t.hi / t.lo <= 2.5 ? 'Good' : 'Some'
  return !more && !less ? [] : [{ id: 'top', about: 'Places', learned: `On top of search people buy ${more ? `${percent((t.ratio - 1) * 100, 0)} more often` : `${percent((1 - t.ratio) * 100, 0)} less often`}`, from: `${t.ownOrders} orders of this product`, does: t.capPct == null ? 'Looks at it for each bid' : `Never pays more than ${percent(t.capPct, 0)} on top`, sure }]
}
function lateOf(v: LateView): Line[] {
  const m = v.markets?.[0], c = m?.products[0] ?? m?.curve
  if (!c?.usable || c.stale || !c.sharesPct.orders.length) return []
  const day = c.sharesPct.orders.findIndex((x) => x >= 95), first = c.sharesPct.orders[0]!
  return first >= 95 ? [] : [{ id: 'late', about: 'Late sales', learned: `The morning after a day, ${percent(first, 0)} of its orders are known${day > 0 ? `. After ${day} days nearly all` : ''}`, from: `${c.basis.vintageDays} days of reports${m?.products[0] ? ' of this product' : ' of this market'}`, does: v.nowcast === 'on' ? 'Counts the late ones in' : 'Does not judge the last days', sure: c.basis.vintageDays >= 28 ? 'Very' : c.basis.vintageDays >= 14 ? 'Good' : 'Some' }]
}
export const learnedOf = (hours: HoursView | null, late: LateView | null): Line[] => [...(hours ? [...hoursOf(hours), ...placeOf(hours)] : []), ...(late ? lateOf(late) : [])]
