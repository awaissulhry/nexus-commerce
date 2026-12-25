/**
 * The words of one date in a narrow place. The name may end in "…"; the price or the percent of a sale is always whole; what comes
 * after the comma ("150 pieces", "Amazon IT") stands there whole, or "…" stands for it: a number that is cut says something wrong.
 */
export interface EntryParts { name: string; amount: string; rest: string }
export function entryParts(text: string): EntryParts {
  const comma = text.lastIndexOf(', '), head = comma > 0 ? text.slice(0, comma) : text, rest = comma > 0 ? text.slice(comma) : ''
  const found = / (?:−?[€£$]\d[\d.,]*(?:–[€£$]\d[\d.,]*)?|−\d+(?:[.,]\d+)? %)$/.exec(head)
  return found && found.index > 0 ? { name: head.slice(0, found.index), amount: found[0], rest } : { name: head, amount: '', rest }
}
/** Is there room for what comes after the comma? `letter`: how wide a letter is here, a little more than the true one. */
export const restFits = (text: string, room: number, letter: number): boolean => text.length * letter <= room
