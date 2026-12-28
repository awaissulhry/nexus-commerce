import { readAmount } from '../../../_shared/budgetInput'

/** What the page holds for the text in an amount box, and whether the box is marked. A text that is no amount, or is under the least, is not taken: the page holds the amount that stood there before. */
export function amountTyped(text: string, { min, mayBeEmpty, came }: { min: number; mayBeEmpty: boolean; came: number | null }): { cents: number | null; wrong: boolean } {
  if (!text.trim()) return mayBeEmpty ? { cents: null, wrong: false } : { cents: came, wrong: true }
  const v = readAmount(text), cents = v == null ? null : Math.round(v * 100)
  return cents == null || cents < min ? { cents: came, wrong: true } : { cents, wrong: false }
}
