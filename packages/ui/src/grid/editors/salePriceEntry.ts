import { matrixNumberText, matrixNumberTextAmbiguous } from '../renderers/matrixCells'

/**
 * The sale price as a person types it: "139,90" and "139.90" are the same price.
 *
 * Text that is no clear price ("1.050" is 1050 for one person and 1.05 for another, "12a", "-5") never becomes a price: the
 * one that stood there before the typing stays, not the last keystroke that happened to be a number. A separator at the end
 * ("139,") is a price still being typed: 139.
 */
export function salePriceEntry(text: string, before: number | null): { value: number | null; problem: string | null } {
  const typed = text.trim()
  if (typed === '') return { value: null, problem: null }
  const value = matrixNumberText(typed.replace(/[.,]$/, ''))
  if (value !== undefined && value >= 0) return { value, problem: null }
  return {
    value: before,
    problem: matrixNumberTextAmbiguous(typed) ? twoWays(typed) : 'This is not a price. Write it like 139,90.',
  }
}

/** The two numbers THIS text can be: under a typed "1.200" the field said "Write 1050 or 1,05". */
function twoWays(typed: string): string {
  const digits = typed.replace(/[^\d.,]/g, '')
  const whole = digits.replace(/[.,]/, ''), decimal = String(Number(digits.replace(',', '.'))).replace('.', ',')
  return `${typed} can be ${whole} or ${decimal}. Type ${whole} or ${decimal}.`
}
