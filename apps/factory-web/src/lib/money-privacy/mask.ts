import { maskWrittenMoney } from '../i18n/format'

/**
 * N18 — the eye's text rule (the Owner, 2026-12-17: one button that hides every amount on the screen, for privacy; plan row N18,
 * pick 1A). Plain module: the screen mask (screen-mask.ts) and the contract test (mask.vitest.test.ts) both read it.
 *
 * An amount becomes a FIXED `••••` — four dots, whatever its size, so the size of the amount does not leak — and keeps its currency
 * mark where the writer put it: `€ ••••`, `•••• €`, `CHF ••••`. Which text is an amount is the writer's own pattern
 * (lib/i18n/format.ts `maskWrittenMoney`): its currency marks + a number, or a bare amount it wrote; `DDT 45`, `ISO 9001`,
 * `12 pieces`, dates and order numbers stay.
 *
 * Inside an element with the class `fw-money` (a figure with no currency mark: a margin %, a bare money number drawn by hand) every
 * figure standing alone is dots too (`•••• %`, `•••• points`); the words around it, codes (`BAG-0012`, `#101`) and dates stay.
 */

/** The fixed mask of an amount. */
export const MONEY_DOTS = '••••'

/** The class of an element whose every number is money-like (a margin %, an unmarked amount). */
export const MONEY_CLASS = 'fw-money'

/** A figure standing alone (`24`, `24.5`, `-3,2`): a number glued to a letter, `-`, `/`, `:`, `.`, `_` or `#` is part of a code, a date or a time. */
const FIGURE = /(?<![\p{L}\p{N}\-/:._#])[-\u2212+]?\d+(?:[.,]\d+)*(?![\p{L}\p{N}\-/:_])/gu

/**
 * The text with every amount as `••••`, or null when it holds none (nothing to change). `figures`: the text sits in a `fw-money`
 * element — every number in it is dots.
 */
export function maskText(text: string, figures = false): string | null {
  if (!/\d/.test(text)) return null
  const amounts = maskWrittenMoney(text, MONEY_DOTS)
  const masked = figures ? amounts.replace(FIGURE, MONEY_DOTS) : amounts
  return masked === text ? null : masked
}
