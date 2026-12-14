/**
 * Outbound v2 — THE money words of every Outbound page and the order popup / order list / order detail (lead ruling R6,
 * 2026-12-11; the boards' "€1,347.00"). Pure: Node tests import it.
 *
 *   moneyWords(value, currency, opts)   "€1,347.00" · "£12.50" · "$9.00" · "zł 1,347.00" — each currency with its own
 *                                       sign, a thousands comma, two decimals; no amount → "—" (KIT §D)
 *   centsWords(cents, currency, opts)   the same from cents (173600 → "€1,736.00")
 *
 * `decimals`: 'always' (default) two; 'whole' none ("€1,235", a monthly saving); 'auto' none on a whole amount
 * ("€500", "€99.90": a rule's threshold).
 */

export interface MoneyOptions { decimals?: 'always' | 'whole' | 'auto' }

export const NO_MONEY = '—'

const formats = new Map<string, Intl.NumberFormat | null>()
function format(currency: string, digits: number): Intl.NumberFormat | null {
  const key = `${currency}:${digits}`
  if (!formats.has(key)) {
    try {
      formats.set(key, new Intl.NumberFormat('en-GB', {
        style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: digits, maximumFractionDigits: digits,
      }))
    } catch {
      formats.set(key, null)
    }
  }
  return formats.get(key) ?? null
}

/** "€1,347.00"; another currency with its own sign; no currency = EUR; no amount → "—". */
export function moneyWords(value: number | string | null | undefined, currency?: string | null, opts: MoneyOptions = {}): string {
  if (value == null || value === '') return NO_MONEY
  const n = Number(value)
  if (!Number.isFinite(n)) return NO_MONEY
  const code = (currency || 'EUR').trim().toUpperCase()
  const mode = opts.decimals ?? 'always'
  const digits = mode === 'whole' || (mode === 'auto' && Number.isInteger(Math.round(n * 100) / 100)) ? 0 : 2
  const amount = mode === 'whole' ? Math.round(n) : n
  const f = format(code, digits)
  if (f) return f.format(amount)
  // A code Intl does not know: the number the same way, the code after it.
  return `${amount.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${code}`
}

/** The same from cents: 173600 → "€1,736.00". */
export function centsWords(cents: number | null | undefined, currency?: string | null, opts: MoneyOptions = {}): string {
  return cents == null || !Number.isFinite(cents) ? NO_MONEY : moneyWords(cents / 100, currency, opts)
}
