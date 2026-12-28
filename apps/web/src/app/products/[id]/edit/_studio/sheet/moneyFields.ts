import type { ColDef } from '@/design-system/grid'
import { parseScalarValue } from '@/design-system/grid/editors/scalarValue'
import { amountError, typedAmount } from '@/lib/typed-money'

/**
 * A sheet NUMBER that is money (Owner 1A, 2026-10-13: "99.75" sat next to "105" in Base price, so the digits of a
 * right-aligned column did not line up). The field list carries no money flag, so the key decides: a number whose key
 * names a price — the master's `basePrice` / `costPrice` / `minPrice` / `maxPrice`, a channel's `list_price`,
 * `purchasable_offer__our_price`, `…__value_with_tax`, Shopify's `compare_at_price` — draws two decimals. eBay's two best-offer
 * limits are money too: "1.200" for "auto-accept from" would sell for 1.20.
 *
 * The cell's value, its editor, copy and export keep the stored number, so "105.00" never has to be parsed back; a pasted text is
 * read by `readMoney`. A stored value with more decimals keeps them (99.999 stays 99.999): the screen never hides precision.
 */
const MONEY_KEY = /(^|_)(price|value_with_tax)(_|$)|Price$|^bestOffer(Floor|Ceiling)$/

export const isMoneyColumn = (col: { key: string; kind: string }): boolean => col.kind === 'number' && MONEY_KEY.test(col.key)

const decimalsOf = (n: number): number => {
  const text = String(Math.abs(n))
  const dot = text.indexOf('.')
  return dot === -1 || /e/i.test(text) ? 0 : Math.min(text.length - dot - 1, 6)
}

/** "105.00", "1,234.50", "99.999" — the same in every browser (grid audit 1A); null when the value is not a number. */
export function moneyText(value: unknown): string | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  if (!Number.isFinite(n)) return null
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.max(2, decimalsOf(n)) }).format(n)
}

/**
 * What a text means as money, before the cell takes it. "1,234.50" and "€ 105,00" (what another cell or a spreadsheet copies) are
 * numbers; "1.200" stays a text, because it is 1200 or 1.2 and a price a thousand times off is never a guess. Everything else goes
 * on as it was: the cell's own reader and the server judge it.
 */
export function readMoney(raw: unknown): unknown {
  return typeof raw === 'string' ? typedAmount(raw) ?? raw : raw
}

/** Why a money cell does not take this text; null when it may. The sheet's setter refuses it and the page says these words. */
export function moneyRefusal(col: { key: string; kind: string }, raw: unknown): string | null {
  return typeof raw === 'string' && isMoneyColumn(col) ? amountError(raw, '') || null : null
}

/**
 * A value typed over a formula goes straight to the server, past the cell's setter, and the server reads "1.200" as 1.2. So it is
 * read here by the setter's rule: money that reads two ways is refused with the same words, a weight or a length is a number.
 */
export function literalOf(col: { key: string; kind: string }, raw: unknown): { value: unknown } | { refusal: string } {
  if (col.kind !== 'number') return { value: raw }
  const refusal = moneyRefusal(col, raw)
  return refusal ? { refusal } : { value: raw === '' ? raw : parseScalarValue(col, isMoneyColumn(col) ? readMoney(raw) : raw) }
}

/** A pasted text reaches the setter unread: AG would run the plain number reader first, and that one makes 1.2 of "1.200". */
export function moneyColumnDef<T>(col: { key: string; kind: string }): Partial<ColDef<T>> {
  return isMoneyColumn(col) ? { valueParser: (p) => readMoney(p.newValue) } : {}
}
