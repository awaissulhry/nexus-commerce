import { Dec, parseDecimal } from '../../tax/decimal'
import { QUANTITY_SCALE } from '../ledger/moves'

/**
 * "COUNT…": the app says what should lie at a place, the person changes only what is different. Pure; one line is one lot (or one hide, or a
 * material without lots) at one place. The window sends what the app said when it opened (`says`), so a press never writes a difference that
 * somebody's move in between made: such lines are read again.
 */

export const COUNT_NOW = Object.freeze({ lines: 300, note: 300 })

export type CountDifference = { readonly state: 'SAME' } | { readonly state: 'LESS' | 'MORE'; readonly by: string } | { readonly state: 'NO_NUMBER' }

export function countDifference(says: string, counted: string): CountDifference {
  const there = new Dec(says)
  const typed = parseDecimal(counted)
  if (typed === null || typed.isNegative()) return { state: 'NO_NUMBER' }
  if (typed.eq(there)) return { state: 'SAME' }
  return typed.lt(there) ? { state: 'LESS', by: there.minus(typed).toFixed(QUANTITY_SCALE) } : { state: 'MORE', by: typed.minus(there).toFixed(QUANTITY_SCALE) }
}

/** Is what the window said still so? */
export const stillSays = (says: string, now: string): boolean => new Dec(says).eq(new Dec(now))
