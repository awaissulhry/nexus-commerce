import { matrixNumberText, matrixNumberTextAmbiguous } from '@/design-system/grid/renderers/matrixCells'
import { amountError } from '@/lib/typed-money'

/**
 * A number typed in the record (2026-12-24). The field was the browser's own number box, which drops a comma it does not
 * expect: "139,90" was stored as 13990. It is a text box now, read by the grids' one number reader.
 *
 * "1.050" reads two ways. For money that is never guessed; a weight or a length is the decimal it looks like, as in the sheet.
 */
export function typedNumber(text: string, money: boolean): { value: string } | { problem: string } {
  const typed = text.trim()
  if (typed === '') return { value: '' }
  const read = matrixNumberText(typed)
  if (read !== undefined) return { value: String(read) }
  if (matrixNumberTextAmbiguous(typed)) {
    if (!money) return { value: String(Number(typed.replace(/[^\d.,+-]/g, '').replace(',', '.'))) }
    return { problem: amountError(typed)! }
  }
  return { problem: `“${typed}” is not a number. Write it like 25,90 or 25.90. Nothing was saved.` }
}
