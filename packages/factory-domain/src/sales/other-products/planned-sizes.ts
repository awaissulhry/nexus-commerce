import type { AcceptAs, PlannedLine } from '../portal-ordering/office'
import { noteWithSizeAsked } from './custom-size'
import { sizeInWordsWarning, sizesOnLine, type SizeFacts } from './rules'

/**
 * s2-lines-tabs (D3, "a size outside the scale = one size + the words + a warning"): a line the Confirm is about to make, in the sizes of its
 * product. Words the scale does not have ("54 long", "as the sample"; a person's own size in a team list) are made as one size and stay on the
 * line: in its note for the floor, and on an order in its `sizeText`, which the customer reads. Said in words, never a stop, for a
 * catalogue line as for a described one. A size of the scale outside the product's range stays itself: the Confirm's ONE 409 asks for it.
 */
export function plannedOnScale(line: PlannedLine, facts: SizeFacts | undefined, as: AcceptAs): { readonly line: PlannedLine; readonly warnings: readonly string[] } {
  if (facts === undefined) return { line, warnings: [] }
  const made = sizesOnLine(line.sizes, facts, line.pieces !== undefined)
  if (made.words === null) return { line: { ...line, sizes: made.sizes }, warnings: [] }
  return {
    line: { ...line, sizes: made.sizes, note: noteWithSizeAsked(line.note, made.words), ...(as === 'ORDER' ? { sizeText: made.words } : {}) },
    warnings: made.said.map((said) => sizeInWordsWarning(`Line ${line.requestSeq}`, said.words, said.size).en),
  }
}
