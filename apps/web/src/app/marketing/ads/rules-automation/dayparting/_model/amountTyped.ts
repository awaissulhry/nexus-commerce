import { readAmount } from '../../../_shared/budgetInput'

/**
 * What the page holds for the text in an amount box, and why it cannot be sent (null: it can). A text that is no amount, or is
 * under the least, stays as it is typed and is not taken: the page holds the amount of before, and the save is held.
 */
export function amountTyped(text: string, { min, mayBeEmpty, came, say }: { min: number; mayBeEmpty: boolean; came: number | null; say: (cents: number) => string }): { cents: number | null; why: string | null } {
  if (!text.trim()) return mayBeEmpty ? { cents: null, why: null } : { cents: came, why: 'Type an amount' }
  const v = readAmount(text), cents = v == null ? null : Math.round(v * 100)
  return cents == null ? { cents: came, why: 'Only an amount' } : cents < min ? { cents: came, why: `At least ${say(min)}` } : { cents, why: null }
}
