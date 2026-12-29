/** The part Brand of Reporting: Amazon's numbers of the brand in the words of a person. One category at a time, nothing is ever added. Pure. */
import { count, percent } from '../campaigns/_manager/format'
import type { BrandBand, BrandBenchmark, BrandSeriesPoint, BrandStrategy } from './strategy-api'

/** Amazon's 13 numbers by our words. A number that is not here keeps the name of the server. */
const SAID: Readonly<Record<string, { label: string; says?: string }>> = {
  viewedDetailPageOnly: { label: 'Looked at a page, no more', says: 'More is not always better: they looked and went away' }, brandedSearchesAndDetailPageViews: { label: 'Searched your name and looked', says: 'People who know you' }, brandedSearchesOnly: { label: 'Searched your name, no more', says: 'Amazon sends this only in some weeks' },
  addToCarts: { label: 'Put in the cart' }, brandCustomers: { label: 'Buyers' }, highValueCustomers: { label: 'Good customers', says: 'Buyers who spend the most. They are part of “Buyers”' }, customerConversionRate: { label: 'Bought after a look' }, newToBrandCustomerRate: { label: 'New buyers', says: 'Did not buy from you in the last 12 months. For the whole brand, not for ads' },
  roeBrandCustomers: { label: 'Return for each buyer', says: 'What this kind of interest brought back' }, roeAddToCarts: { label: 'Return for each cart' }, roeHighValueCustomers: { label: 'Return for each good customer' }, roeViewedDetailPage: { label: 'Return for each look' }, roeBrandedSearchesAndDetailPageViews: { label: 'Return for each search and look' },
}
export const labelOf = (b: Pick<BrandBenchmark, 'id' | 'label'>): string => SAID[b.id]?.label ?? b.label
export const saysOf = (b: Pick<BrandBenchmark, 'id'>): string | undefined => SAID[b.id]?.says
/** A rate comes as 0 to 1. Nothing sent is said, never written as 0. */
export const valueOf = (v: number | null | undefined, format: string): string => (v == null ? 'Not sent' : format === 'pct' ? percent(v * 100) : format === 'ratio' ? v.toFixed(2) : count(v))
/** 0 to 1 as points out of 100. */
export const points = (v: number | null | undefined): number | null => (v == null ? null : Math.round(v * 100))

export type Verdict = 'ahead' | 'behind' | 'level' | 'no-value' | 'no-median' | 'cannot-discriminate'
/** How far from the middle brand: "5.3 times more". Six times fills the bar; the words say the rest. */
export function farOf(b: BrandBenchmark): { off: number | null; words: string; verdict: Verdict } {
  if (!b.discriminates) return { off: null, words: 'the same for all', verdict: 'cannot-discriminate' }
  if (b.value == null) return { off: null, words: 'Not sent', verdict: 'no-value' }
  if (b.median == null) return { off: null, words: 'No middle sent', verdict: 'no-median' }
  if (b.median === 0) return { off: null, words: 'The middle is zero', verdict: 'no-median' }
  if (!b.ratio || b.ratio <= 0) return { off: null, words: 'Yours is zero', verdict: 'behind' }
  const off = Math.max(-1, Math.min(1, Math.log(b.ratio) / 1.8))
  if (b.verdict === 'level') return { off, words: 'about the same', verdict: 'level' }
  return b.ratio > 1 ? { off, words: `${b.ratio.toFixed(1)} times more`, verdict: 'ahead' } : { off, words: `${(1 / b.ratio).toFixed(1)} times less`, verdict: 'behind' }
}
/** Beside the middle brand of a market, short: "5.3×". */
export const timesOf = (b: BrandBenchmark | undefined): string => (!b || b.value == null || b.median == null ? 'Not sent' : b.ratio == null ? '–' : `${b.ratio.toFixed(1)}×`)
export const bandWords = (lower: number | null, upper: number | null): string => (lower == null || upper == null ? 'Not sent' : `${lower} to ${upper}%`)
export const bandVerdict = (b: BrandBand): string => (b.lower == null || b.medianLower == null ? 'Not sent' : !b.discriminates ? 'the same for all' : b.lower >= (b.medianUpper ?? 0) ? 'over the middle' : (b.upper ?? 0) <= b.medianLower ? 'under the middle' : 'about the same')

/** "/Categorie/Moto/Giacche" → "Moto › Giacche": the first word is only Amazon's word for "categories". */
export function nodeWords(name: string): string { const parts = name.split('/').map((x) => x.trim()).filter(Boolean); return (parts.length > 1 ? parts.slice(1) : parts).join(' › ') }

export interface BrandDay { day: string; known: number | null; liked: number | null; bought: number | null; buyers: number | null; mid: number | null; cart: number | null; looks: number | null; isNew: number | null; old: number | null }
export const LINES = { known: { label: 'Known', points: true }, liked: { label: 'Liked', points: true }, bought: { label: 'Bought', points: true }, buyers: { label: 'Buyers' }, mid: { label: 'Buyers, middle brand' }, cart: { label: 'Put in the cart' }, looks: { label: 'Looked at a page' } } as const
export type LineKey = keyof typeof LINES
export const lineKey = (raw: string | null, start: LineKey): LineKey => (raw && raw in LINES ? (raw as LineKey) : start)
export function weeksOfBrand(series: readonly BrandSeriesPoint[], say: (day: string) => string): BrandDay[] {
  return series.map((p) => { const isNew = p.brandCustomers == null || p.newToBrandRate == null ? null : Math.round(p.brandCustomers * p.newToBrandRate); return { day: say(p.week), known: points(p.awarenessIndex), liked: points(p.considerationIndex), bought: points(p.salesIndex), buyers: p.brandCustomers, mid: p.brandCustomersMedian, cart: p.addToCarts, looks: p.viewedDetailPageOnly, isNew, old: isNew === null ? null : p.brandCustomers! - isNew } })
}
/** The week before this one, for the three points; null when Amazon sent only one week. */
export const weekBefore = (a: BrandStrategy): BrandSeriesPoint | null => (a.series.length > 1 && a.series.at(-1)!.week === a.week ? a.series.at(-2)! : null)
