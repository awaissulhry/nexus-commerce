/** Amounts, percents and hours as the money pages write them. Cents of one currency; pure. */
import { currencySymbol, formatMoney } from '../../_shell/adsMarkets'

/** "€7", "€10.50"; without a currency (two kinds, or hidden from this person) the caller gets "–". */
export const euro = (cents: number | null | undefined, currency: string | null | undefined = 'EUR'): string => (cents == null || !Number.isFinite(cents) || !currency ? '–' : formatMoney(cents / 100, currency, cents % 100 === 0 ? 0 : 2))
/** Whole units: "€8,488". */
export const euro0 = (cents: number | null | undefined, currency: string | null | undefined = 'EUR'): string => (cents == null || !currency ? '–' : formatMoney(cents / 100, currency, 0))
export const signOf = (currency: string | null | undefined): string => currencySymbol(currency) || '€'
export const pct = (v: number | null | undefined, digits = 0): string => (v == null || !Number.isFinite(v) ? '–' : `${v.toFixed(digits)}%`)
export const int = (v: number): string => Math.round(v).toLocaleString('en-GB')
export { many } from '../words'
/** Minutes of the day → "13:42". */
export const clock = (minutes: number): string => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(Math.round(minutes) % 60).padStart(2, '0')}`
export const acosOf = (spend: number | null | undefined, sales: number | null | undefined): number | null => (spend != null && sales ? (spend / sales) * 100 : null)
/** The one currency of some campaigns; null for two kinds. */
export const oneCurrency = (cs: ReadonlyArray<{ currency: string | null }>): string | null => { const all = [...new Set(cs.map((c) => c.currency ?? 'EUR'))]; return all.length === 1 ? all[0]! : all.length ? null : 'EUR' }

/** A budget a person typed: cents, null for an empty box, NaN for a text that is no number. */
export function centsOf(text: string): number | null { const t = text.trim().replace(',', '.'); return t === '' ? null : /^\d+(\.\d{0,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN }
/** What is wrong with a day budget, in one sentence; null when it can go. */
export const budgetFault = (cents: number | null | undefined, empty = 'Type a budget: an empty box changes nothing', shop: 'Amazon' | 'eBay' = 'Amazon'): string | null => (cents == null ? empty : Number.isNaN(cents) ? 'Type a number, for example 12.50' : cents < 100 ? (shop === 'eBay' ? 'The smallest budget a day on eBay is 1' : 'Amazon’s smallest budget a day is €1') : cents > 100_000_000 ? 'This is too much for one day' : null)
