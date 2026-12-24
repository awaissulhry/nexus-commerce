/**
 * The numbers of a pricing rule and a promotion, read from what a person typed. The browser's number field dropped a decimal
 * comma in an English browser ("49,90" was 4990, "5,5 %" was 55), so these fields are text fields.
 */
import { matrixNumberText } from '@/design-system/grid/renderers/matrixCells'
import { NOT_AN_AMOUNT, amountError, typedAmount } from '@/lib/typed-money'

/** A percent or a factor of a rule: it may be under 0. `undefined` for an empty text or one that is no number. */
export const ruleNumber = (text: string | number): number | undefined => matrixNumberText(String(text))

/** The first text that is no number, in words; undefined when every one is a number or empty. */
export function ruleProblem(texts: ReadonlyArray<string | number | null | undefined>): string | undefined {
  for (const text of texts) {
    const t = String(text ?? '').trim()
    if (t !== '' && ruleNumber(t) === undefined) return amountError(t) ?? NOT_AN_AMOUNT
  }
  return undefined
}

/** Why a promotion's percent or price cannot go out; undefined when it can (or when none was typed). */
export function promotionProblem(type: 'PERCENT_OFF' | 'FIXED_PRICE', text: string): string | undefined {
  const n = typedAmount(text)
  if (n === null) return undefined
  if (n === undefined) return amountError(text)
  if (n <= 0) return 'Write a number above 0.'
  return type === 'PERCENT_OFF' && n >= 100 ? 'Write a percent under 100.' : undefined
}
