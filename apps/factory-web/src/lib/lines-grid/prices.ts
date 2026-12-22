import { formatBareMoney, formatLegalMoney } from '../i18n/format'
import type { Locale } from '../i18n/locales'

/**
 * Session 2 PR 2 (O2, O5) — the grid's money, pure. MONEY WALL: the price columns (Brand price · Same? · Factory price · Line total)
 * exist only when the host passes price data (a person with the price right); without it the grid has no such column and writes no
 * amount. "Same?" is money data too: it is said only from the two prices a price holder already reads.
 *
 * `gridMoney` is THE ONE function every amount of the grid goes through: the factory's one money writer (lib/i18n/format.ts) —
 * `formatLegalMoney`, and `formatBareMoney` for the Same? difference, which has no currency mark ("≠ +15.00", the design) — so the
 * money eye (N18, lib/money-privacy) hides every amount of the grid, on the cells there and on the ones drawn later. The amounts
 * below are numbers, never hand-written strings. A cell where a price is typed carries `fw-money-input` (view/LinesGrid.tsx,
 * view/LineCards.tsx): its typed value hides too.
 */
export function gridMoney(amount: string | number | null | undefined, currency: string | null, locale: Locale, options: { readonly signed?: boolean } = {}): string {
  if (amount === null || amount === undefined || amount === '') return ''
  const value = typeof amount === 'number' ? amount : Number(amount)
  if (!Number.isFinite(value)) return ''
  const shown = options.signed ? Math.abs(value) : value
  const written = currency === null ? formatBareMoney(shown, locale) : formatLegalMoney(shown, currency, locale)
  if (!options.signed) return written
  return value > 0 ? `+${written}` : value < 0 ? `−${written}` : written
}

/** A decimal amount as whole cents ("545.5" → 54550); null when it is not an amount. */
export function centsOf(amount: string | null | undefined): number | null {
  if (amount === null || amount === undefined) return null
  const plain = amount.trim()
  if (!/^-?\d+(\.\d+)?$/.test(plain)) return null
  return Math.round(Number(plain) * 100)
}

/** The line's price check: the same, a difference (factory − brand), no brand price, or no factory price yet. */
export type PriceCheck = { readonly kind: 'same' } | { readonly kind: 'differs'; readonly diff: number } | { readonly kind: 'noBrand' } | { readonly kind: 'noFactory' }

/**
 * Same? (O5; lead's rule 12-17): the difference is ALWAYS the factory price − the brand price, on BOTH doors (office and portal) —
 * never "ours − theirs" from the reader's side. Brand € 545.00 beside factory € 560.00 reads "≠ +15.00" for the office and for the
 * customer alike.
 */
export function priceCheckOf(brand: string | null | undefined, factory: string | null | undefined): PriceCheck {
  const brandCents = centsOf(brand)
  const factoryCents = centsOf(factory)
  if (brandCents === null) return { kind: 'noBrand' }
  if (factoryCents === null) return { kind: 'noFactory' }
  const diff = factoryCents - brandCents
  return diff === 0 ? { kind: 'same' } : { kind: 'differs', diff: diff / 100 }
}

/** The check's words: "✓ same" · "≠ +15.00" · "— no brand price" · "— no factory price" (`t` = the grid's catalogue). */
export function priceCheckWords(check: PriceCheck, locale: Locale, t: (key: string, params?: Record<string, string | number>) => string): string {
  if (check.kind === 'differs') return t('price.differs', { diff: gridMoney(check.diff, null, locale, { signed: true }) })
  return t(`price.${check.kind}`)
}

/** The line total of a price and its pieces (an amount, written by `gridMoney`); null without either. */
export function lineTotalOf(price: string | null | undefined, pieces: number | null | undefined): number | null {
  const cents = centsOf(price)
  if (cents === null || pieces === null || pieces === undefined || !Number.isFinite(pieces)) return null
  return Math.round(cents * pieces) / 100
}

/** The bar's and the foot's counts: how many lines are the same, differ, have no brand price. */
export function priceCheckCounts(checks: readonly PriceCheck[]): { readonly same: number; readonly differ: number; readonly noBrand: number } {
  return {
    same: checks.filter((check) => check.kind === 'same').length,
    differ: checks.filter((check) => check.kind === 'differs').length,
    noBrand: checks.filter((check) => check.kind === 'noBrand').length,
  }
}

// ---- the Status column (O1) --------------------------------------------------------------------------------------------------------
/**
 * CHANGE_REFUSED is a line that stays on the order as it was (a change of it was refused); REFUSED a new line the factory does not make.
 * TAKEN_BACK is a new line asked no more: by the customer, or because the order ended (its words never say by whom).
 */
export const LINE_STATES = ['CONFIRMED', 'NEW', 'CHANGE', 'COUNTER', 'NOT_ASKED', 'NOT_SAVED', 'REFUSED', 'CHANGE_REFUSED', 'TAKEN_OUT', 'TAKEN_BACK'] as const
export type LineState = (typeof LINE_STATES)[number]
export type StateTone = 'success' | 'warning' | 'info' | 'neutral'

export type StateVerb = 'confirm' | 'answer' | 'see' | 'again'
const TONES: Readonly<Record<LineState, StateTone>> = Object.freeze({ CONFIRMED: 'success', NEW: 'warning', CHANGE: 'warning', COUNTER: 'warning', NOT_ASKED: 'info', NOT_SAVED: 'info', REFUSED: 'neutral', CHANGE_REFUSED: 'neutral', TAKEN_OUT: 'neutral', TAKEN_BACK: 'neutral' })
/** Whose turn it is has the verb: the office confirms a new line and answers a change (a counter-offer it only sees); the customer answers that one, and asks a refused line again. */
const VERBS: Readonly<Record<'office' | 'portal', Partial<Readonly<Record<LineState, StateVerb>>>>> = Object.freeze({ office: { NEW: 'confirm', CHANGE: 'answer', COUNTER: 'see' }, portal: { COUNTER: 'answer', REFUSED: 'again' } })

/** A state as the cell draws it: its words' key, its tone, and the reader's verb on the row (Confirm… / Answer…). */
export function stateFaceOf(state: LineState, door: 'office' | 'portal'): { readonly words: string; readonly tone: StateTone; readonly verb: StateVerb | null } {
  return { words: `state.${state}`, tone: TONES[state], verb: VERBS[door][state] ?? null }
}
