import type { Locale } from '../i18n/locales'
import { typedShown } from '../i18n/typed-decimal'
import type { CellInput } from './model'

/**
 * Session 2 PR 2 (the lead's point 4) — THE one way the lines grid reads a number, typed or pasted: a price, pieces, a number column of
 * the customer's own. Italian and English write the same signs for other things ("1.200" is twelve hundred in Bologna, one and a fifth in
 * London), so a number that can be read both ways is never guessed: its cell refuses it and says what to write.
 *
 * - € and spaces go away ("€ 545,00", "1 200,50").
 * - Both signs: the last one is the decimal ("1.234,50", "1,234.50").
 * - One sign, more than once: it can only part thousands ("1.234.567").
 * - One sign, once, with exactly 3 digits after it: not clear ("1.200", "12,500") — unless it can only be a decimal: a 0 before it
 *   ("0.125"), or more than 3 digits ("1234.567").
 * - One sign otherwise: the decimal ("9,50", "545.00").
 *
 * Each reading also comes as plain text ("-1234.50": a point, no thousands' sign, every digit typed), for money cells that keep their
 * amount as a Decimal.
 */
export type NumberRead =
  | { readonly kind: 'empty' }
  | { readonly kind: 'number'; readonly value: number; readonly text: string }
  /** Two numbers, as plain text: `whole` (its sign parts thousands, "1200") and `decimal` (its sign is the decimal's, "1.200"). */
  | { readonly kind: 'unclear'; readonly whole: string; readonly decimal: string }
  | { readonly kind: 'none' }

export function readNumber(text: string): NumberRead {
  const plain = text.replace(/[€\s]/g, '')
  if (plain === '') return { kind: 'empty' }
  const found = /^([-−]?)(\d[\d.,]*)$/.exec(plain)
  if (!found) return { kind: 'none' }
  const minus = found[1] === '' ? '' : '-'
  const digits = found[2]!
  const number = (plainDigits: string): NumberRead => ({ kind: 'number', value: Number(minus + plainDigits), text: minus + plainDigits })
  const points = digits.split('.').length - 1
  const commas = digits.split(',').length - 1
  if (points === 0 && commas === 0) return number(digits)
  const grouped = (value: string, sign: string) => new RegExp(`^\\d{1,3}(\\${sign}\\d{3})+$`).test(value)
  if (points > 0 && commas > 0) {
    const decimal = digits.lastIndexOf('.') > digits.lastIndexOf(',') ? '.' : ','
    const [whole, cents, more] = digits.split(decimal)
    const sign = decimal === '.' ? ',' : '.'
    return more === undefined && /^\d+$/.test(cents!) && grouped(whole!, sign) ? number(`${whole!.split(sign).join('')}.${cents}`) : { kind: 'none' }
  }
  const sign = points > 0 ? '.' : ','
  if (points + commas > 1) return grouped(digits, sign) ? number(digits.split(sign).join('')) : { kind: 'none' }
  const [whole, after] = digits.split(sign) as [string, string]
  if (after === '') return { kind: 'none' }
  if (after.length === 3 && whole.length <= 3 && !whole.startsWith('0')) return { kind: 'unclear', whole: `${minus}${whole}${after}`, decimal: `${minus}${whole}.${after}` }
  return number(`${whole}.${after}`)
}

/** What a number that can be read two ways says: the key of the lines grid's catalogue and its values ("Write 1200 or 1.20"). */
export const unclearSay = (read: { readonly whole: string; readonly decimal: string }, whole = false): { readonly key: string; readonly params: Readonly<Record<string, string>> } => ({ key: whole ? 'unclear.whole' : 'unclear.number', params: { whole: read.whole, decimal: plainNumber(read.decimal, 2) } })

/** The values of such a sentence as its reader types them: "Scrivi 1200 oppure 1,20". */
export const sayParams = (params: Readonly<Record<string, string | number>>, locale: Locale): Record<string, string | number> =>
  typeof params.decimal === 'string' ? { ...params, decimal: typedShown(params.decimal, locale) } : { ...params }

/** Its words, for a screen that reads a number the same way outside the grid (`t`: the lines grid's catalogue). */
export const unclearIn = (t: (key: string, params?: Record<string, string | number>) => string, read: { readonly whole: string; readonly decimal: string }, locale: Locale, whole = false): string => {
  const { key, params } = unclearSay(read, whole)
  return t(key, sayParams(params, locale))
}

/**
 * A typed or pasted number as the cell's write: the number; cleared (nothing typed); no number (NaN: the host says what it wants); or not
 * clear — refused by the grid in its cell, with the ways to write it ("Write 1200 or 1.20"). `whole`: the column takes whole numbers only.
 */
export function numberInput(text: string, whole = false): CellInput {
  const read = readNumber(text)
  if (read.kind === 'empty') return { kind: 'number', value: null }
  if (read.kind === 'none') return { kind: 'number', value: Number.NaN, text: text.trim() }
  if (read.kind === 'number') return { kind: 'number', value: read.value }
  return { kind: 'unclear', text: text.trim(), say: unclearSay(read, whole) }
}

/**
 * A stored number as a cell gives it out (its editor opens with it; the fill handle and ⌘C take it): a point, and never 3 digits after it
 * ("1.125" → "1.1250"), so `readNumber` always reads it back as the same number. `decimals`: at least so many (a price: 2).
 */
export function plainNumber(value: string | number, decimals = 0): string {
  if (value === '') return ''
  const [whole, after = ''] = String(value).split('.') as [string, string?]
  const kept = after.replace(/0+$/, '').padEnd(decimals, '0')
  return kept === '' ? whole : `${whole}.${kept.length === 3 ? `${kept}0` : kept}`
}
