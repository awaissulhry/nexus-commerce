/**
 * Numbers of "Buyers in numbers" and "Forecast", written as the four Insights tabs write them (`app/insights/_lib/words.ts`):
 * €19,541 · 98.3 % · −12.3 %. Until 25 December 2026 these two pages used the Italian way: "19.541 €" stood one click beside
 * "€21,130.14", and read the English way it is nineteen and a half.
 */
const LOCALE = 'en-IE'
/** A real minus sign, as on the tabs. */
const minus = (text: string) => text.replace(/^-/, '−')

export const NUM_FMT = new Intl.NumberFormat(LOCALE)
export const COMPACT_NUM_FMT = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 })
const TENTH = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })

const currencyFormatters = new Map<string, Intl.NumberFormat>()
const compactCurrencyFormatters = new Map<string, Intl.NumberFormat>()
function kept(all: Map<string, Intl.NumberFormat>, code: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const fresh = all.get(code) ?? new Intl.NumberFormat(LOCALE, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', ...options })
  all.set(code, fresh)
  return fresh
}
export const currencyFormatter = (code: string) => kept(currencyFormatters, code, { maximumFractionDigits: 0 })
export const compactCurrencyFormatter = (code: string) => kept(compactCurrencyFormatters, code, { notation: 'compact', maximumFractionDigits: 1 })

/** An amount nobody knows is said so, never shown as 0. */
export function formatCurrency(n: number | null | undefined, code: string): string {
  if (n == null) return 'Not known'
  return minus(currencyFormatter(code).format(Math.round(n)))
}

export function formatCurrencyCompact(n: number | null | undefined, code: string): string {
  if (n == null) return 'Not known'
  return minus(compactCurrencyFormatter(code).format(n))
}

/** 98.3 → "98.3 %". */
export function formatPct(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—'
  return `${minus(TENTH.format(n))} %`
}

export function formatNum(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—'
  return minus(NUM_FMT.format(n))
}

export function formatNumCompact(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—'
  return minus(COMPACT_NUM_FMT.format(n))
}

/** "+12.3 %", "−12.3 %". */
export const formatSignedPct = (n: number): string => `${n > 0 ? '+' : ''}${formatPct(n)}`

/** A day, as every page writes it: "20 Oct 2026". */
export const formatDay = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export type DeltaTone = 'pos' | 'neg' | 'flat' | 'na'

export function deltaTone(
  pct: number | null | undefined,
  invert = false,
): DeltaTone {
  if (pct == null || Number.isNaN(pct)) return 'na'
  if (Math.abs(pct) < 0.5) return 'flat'
  const positive = pct > 0
  if (invert) return positive ? 'neg' : 'pos'
  return positive ? 'pos' : 'neg'
}

export function formatDelta(
  pct: number | null | undefined,
): { label: string; sign: string } {
  if (pct == null || Number.isNaN(pct)) return { label: '—', sign: '' }
  if (Math.abs(pct) < 0.5) return { label: 'same', sign: '' }
  return { label: formatSignedPct(pct), sign: pct > 0 ? '+' : '' }
}
