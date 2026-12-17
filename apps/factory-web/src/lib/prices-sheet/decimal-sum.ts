import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { Locale } from '../i18n/locales'
import { formatMoney } from '../i18n/format'
import { readNumber } from '../lines-grid/numbers'

/**
 * owr-s4-3 (S4 lead answer 2026-11-29: "The Decimal sum lives in S4's W/lib/prices-sheet/") — the ONE grammar of a typed money cell for
 * S4's two price parts (the agreed grid, owr-s4-3; the Prices sheet, owr-s4-4): a number, or a sum like `=480+20`, `3*150`, `(500+20)/2`.
 * Worked out in Decimal from the typed text, never a JavaScript number (no Number cast or float parse on money): `0.1+0.2` is exactly `0.30`. Only the
 * result is kept (lead answer 5: the sum text is not stored). Pure: no React, no fetch.
 */

/** A number that can be read two ways ("1.200" is twelve hundred in Bologna, one and a fifth in London): never guessed; both as plain text. */
export interface Unclear {
  readonly kind: 'unclear'
  readonly whole: string
  readonly decimal: string
}
/** What a typed money cell holds: nothing (empty), not a number or a sum, one not clear, or the value (two decimals, may be negative). */
export type DecimalSum = { readonly kind: 'empty' } | { readonly kind: 'bad' } | Unclear | { readonly kind: 'value'; readonly value: string }

const ALLOWED = /^[\d.,+\-*/()\s]+$/

/**
 * The value of a typed money cell. A leading `=` is optional; × and ÷ read as * and /. Each number is read as the lines grid reads one
 * (lib/lines-grid/numbers `readNumber`: "10,5", "1.234,50"; "1.200" is not clear). Numbers, + − * / and brackets only; anything else, a
 * division by zero or a dangling operator is `bad`. The value is rounded half up to cents and given as a plain decimal string (`"500.00"`).
 */
export function decimalSumOf(text: string): DecimalSum {
  const source = text.trim().replace(/^=/, '').replace(/×/g, '*').replace(/÷/g, '/').trim()
  if (source === '') return { kind: 'empty' }
  if (!ALLOWED.test(source)) return { kind: 'bad' }
  let at = 0
  const found: { unclear: Unclear | null } = { unclear: null }
  const peek = (): string => {
    while (source[at] === ' ' || source[at] === '\t') at++
    return source[at] ?? ''
  }
  // sum := term (('+' | '-') term)* · term := factor (('*' | '/') factor)* · factor := '-' factor | '(' sum ')' | number
  const factor = (): Decimal | null => {
    const char = peek()
    if (char === '-') {
      at++
      const inner = factor()
      return inner === null ? null : inner.negated()
    }
    if (char === '+') {
      at++
      return factor()
    }
    if (char === '(') {
      at++
      const inside = sum()
      if (inside === null || peek() !== ')') return null
      at++
      return inside
    }
    const typed = /^[\d.,]+/.exec(source.slice(at))?.[0]
    if (!typed) return null
    at += typed.length
    const read = readNumber(/^[.,]/.test(typed) ? `0${typed}` : typed)
    if (read.kind === 'unclear') found.unclear ??= read
    return read.kind === 'number' ? new Dec(read.text) : read.kind === 'unclear' ? new Dec(read.decimal) : null
  }
  const term = (): Decimal | null => {
    let left = factor()
    while (left !== null) {
      const op = peek()
      if (op !== '*' && op !== '/') break
      at++
      const right = factor()
      if (right === null) return null
      if (op === '/' && right.isZero()) return null
      left = op === '*' ? left.times(right) : left.dividedBy(right)
    }
    return left
  }
  const sum = (): Decimal | null => {
    let left = term()
    while (left !== null) {
      const op = peek()
      if (op !== '+' && op !== '-') break
      at++
      const right = term()
      if (right === null) return null
      left = op === '+' ? left.plus(right) : left.minus(right)
    }
    return left
  }
  const value = sum()
  if (value === null || peek() !== '' || !value.isFinite()) return { kind: 'bad' }
  if (found.unclear) return found.unclear
  return { kind: 'value', value: value.toDecimalPlaces(2, Dec.ROUND_HALF_UP).toFixed(2) }
}

/** A decimal string as a Decimal, or null when it is not one (a server value is a plain decimal string). */
export function decimalOf(value: string | null | undefined): Decimal | null {
  if (value === null || value === undefined) return null
  const text = value.trim()
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null
  return new Dec(text)
}

/** Two decimal strings hold the same amount (`"38"` and `"38.000000"`); null only equals null. */
export function sameAmount(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = decimalOf(a)
  const right = decimalOf(b)
  if (left === null || right === null) return left === right
  return left.equals(right)
}

/** What a money field shows when the person edits it: the amount without trailing zeros (`"520.000000"` → `"520"`, `"38.50"` → `"38.5"`). */
export function plainAmount(value: string | null | undefined): string {
  const amount = decimalOf(value)
  return amount === null ? '' : amount.toDecimalPlaces(2, Dec.ROUND_HALF_UP).toString()
}

/**
 * A price in words, as the design writes it (`eur`, prototype sheet.js): "€ 38", "€ 1,250", "€ 38.50" — cents only when there are some.
 * owr-s4-4: through the ONE money writer, lib/i18n/format `formatMoney` (owr-b-10: "no screen writes money another way"; Italian as
 * Intl it-IT, "38,50 €"). The amount is rounded in Decimal first and turned into a number for the WRITING only (never for a sum).
 */
export function euroWords(value: string | null | undefined, locale: Locale): string {
  const amount = decimalOf(value)
  if (amount === null) return '—'
  return formatMoney(amount.toDecimalPlaces(2, Dec.ROUND_HALF_UP).toNumber(), 'EUR', locale)
}

/** owr-s4-4: the Decimal sum of decimal strings (nulls skipped); null when none holds an amount. Never a JavaScript number. */
export function sumAmounts(values: ReadonlyArray<string | null | undefined>): string | null {
  const amounts = values.flatMap((value) => {
    const amount = decimalOf(value)
    return amount === null ? [] : [amount]
  })
  if (amounts.length === 0) return null
  return amounts.reduce<Decimal>((total, amount) => total.plus(amount), new Dec(0)).toFixed(2)
}

/** owr-s4-4: an amount without its sign (`"-40.00"` → `"40.00"`); null stays null. */
export function absAmount(value: string | null | undefined): string | null {
  const amount = decimalOf(value)
  return amount === null ? null : amount.abs().toFixed(2)
}

/** owr-s4-4: the amount is under 0 (`"-0.01"`); null or 0 is not. */
export function belowZero(value: string | null | undefined): boolean {
  const amount = decimalOf(value)
  return amount !== null && amount.isNegative() && !amount.isZero()
}
