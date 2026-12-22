import type { Words } from '../change-requests/rules'
import type { AcceptAs, PlannedLine } from '../portal-ordering/office'
import { noteWithSizeAsked } from './custom-size'
import { sizeInWordsWarning, sizesOnLine, type SizeFacts } from './rules'
import type { SizeNotNamed } from './size-not-named'

/** A planned line in the sizes of its product: the line, what is said beside the order made, what is asked before it is made. */
export interface LineOnScale {
  readonly line: PlannedLine
  /** Words that name a size ("54 long" is made as 54): said, never asked. */
  readonly warnings: readonly Words[]
  /** Words that name none ("as the sample"): the Confirm asks first (./size-not-named.ts). */
  readonly notNamed: readonly SizeNotNamed[]
}

/**
 * s2-lines-tabs (D3, "a size outside the scale = one size + the words + a warning"): a line the Confirm is about to make, in the sizes of its
 * product. Words the scale does not have ("54 long", "as the sample"; a person's own size in a team list) are made as one size and stay on the
 * line: in its note for the floor, and on an order in its `sizeText`, which the customer reads. Never a stop, for a catalogue line as for a
 * described one. A size of the scale outside the product's range stays itself: the Confirm's ONE 409 asks for it.
 */
export function plannedOnScale(line: PlannedLine, facts: SizeFacts | undefined, as: AcceptAs): LineOnScale {
  if (facts === undefined) return { line, warnings: [], notNamed: [] }
  const made = sizesOnLine(line.sizes, facts, line.pieces !== undefined)
  if (made.words === null) return { line: { ...line, sizes: made.sizes }, warnings: [], notNamed: [] }
  const name = `Line ${line.requestSeq}`
  return {
    line: { ...line, sizes: made.sizes, note: noteWithSizeAsked(line.note, made.words), ...(as === 'ORDER' ? { sizeText: made.words } : {}) },
    warnings: made.said.flatMap((said) => (said.guessed === undefined ? [sizeInWordsWarning(name, said.words, said.size)] : [])),
    notNamed: made.said.flatMap(({ words, size, guessed }) => (guessed === undefined ? [] : [{ line: name, words, size, guessed }])),
  }
}
