import type { Words } from '../change-requests/rules'
import type { AcceptAs, PlannedLine } from '../portal-ordering/office'
import { noteWithSizeAsked } from './custom-size'
import { sizeInWordsWarning, sizeOnLine, sizesOnLine, type SizeFacts } from './rules'
import type { SizeNotNamed } from './size-not-named'

/**
 * What the office picked for a size in words that names none ("M" on sizes 44 to 56): the size it is made in, "the sizes come later", or
 * made to measure. Asked in the Confirm window at the line itself; the customer's words stay on the line whatever is picked.
 */
export interface SizePick {
  readonly lineId: string
  /** The customer's words the pick answers, as the window said them. */
  readonly words: string
  readonly pick: { readonly size: string } | 'LATER' | 'MADE_TO_MEASURE'
}

/** The question a window draws: the line, the customer's words, and the sizes to pick from. */
export interface SizeQuestion {
  readonly lineId: string
  readonly seq: number
  readonly words: string
  readonly sizes: readonly string[]
}

/** A planned line in the sizes of its product: the line, what is said beside the order made, what is asked before it is made. */
export interface LineOnScale {
  readonly line: PlannedLine
  /** Words that name a size ("54 long" is made as 54): said, never asked. */
  readonly warnings: readonly Words[]
  /** Words that name none ("as the sample"): the Confirm asks first (./size-not-named.ts). */
  readonly notNamed: readonly SizeNotNamed[]
  /** The same as the window asks them: one question for each words of the line. */
  readonly questions: readonly SizeQuestion[]
}

/** The customer's own words for "made to measure", in the languages they write: that is their answer, nobody has to pick it again. */
const MEASURED = /^\s*(made[\s-]*to[\s-]*measure|mtm|bespoke|custom[\s-]*(made|size)|(su|a)\s+misura|sur[\s-]*mesure|nach\s+ma(ß|ss)|ma(ß|ss)anfertigung|a\s+medida)\s*$/i
export const saysMeasured = (words: string): boolean => MEASURED.test(words)

const sameWords = (one: string, other: string): boolean => one.trim().toLocaleLowerCase('en') === other.trim().toLocaleLowerCase('en')

/** The line with what the office picked for its sizes in words; a pick for a size the product has is left alone. */
function withPicks(line: PlannedLine, facts: SizeFacts, as: AcceptAs, picks: readonly SizePick[]): { readonly line: PlannedLine; readonly words: readonly string[] } {
  const said = as !== 'ORDER' ? [] : line.sizes.filter((row) => saysMeasured(row.size)).map((row): SizePick => ({ lineId: line.requestLineId, words: row.size, pick: 'MADE_TO_MEASURE' }))
  // What the office picks goes before what the words say.
  const mine = [...picks.filter((pick) => pick.lineId === line.requestLineId), ...said]
  if (mine.length === 0) return { line, words: [] }
  const known = new Set([...facts.range, ...facts.scale])
  const words: string[] = []
  let later = 0
  let measured = false
  const sizes = line.sizes.flatMap((row) => {
    const found = sizeOnLine(row.size, facts)?.guessed === undefined ? undefined : mine.find((pick) => sameWords(pick.words, row.size))
    if (!found) return [row]
    // A quote needs its sizes: only a size answers it there.
    if (typeof found.pick === 'string' && as !== 'ORDER') return [row]
    if (typeof found.pick !== 'string') {
      if (!known.has(found.pick.size)) return [row]
      words.push(row.size.trim())
      return [{ size: found.pick.size, quantity: row.quantity }]
    }
    if (found.pick === 'MADE_TO_MEASURE') {
      measured = true
      return [row]
    }
    words.push(row.size.trim())
    later += row.quantity
    return []
  })
  if (measured) return { line: { ...line, madeToMeasure: true }, words: [] }
  const pieces = line.pieces ?? (later > 0 ? line.sizes.reduce((sum, row) => sum + row.quantity, 0) : undefined)
  return { line: { ...line, sizes, ...(pieces !== undefined ? { pieces } : {}) }, words }
}

/**
 * s2-lines-tabs (D3, "a size outside the scale = one size + the words + a warning"): a line the Confirm is about to make, in the sizes of its
 * product. Words the scale does not have ("54 long", "as the sample"; a person's own size in a team list) are made as one size and stay on the
 * line: in its note for the floor, and on an order in its `sizeText`, which the customer reads. Never a stop, for a catalogue line as for a
 * described one. A size of the scale outside the product's range stays itself: the Confirm's ONE 409 asks for it.
 */
export function plannedOnScale(sent: PlannedLine, facts: SizeFacts | undefined, as: AcceptAs, picks: readonly SizePick[] = []): LineOnScale {
  if (facts === undefined) return { line: sent, warnings: [], notNamed: [], questions: [] }
  const picked = withPicks(sent, facts, as, picks)
  const { line } = picked
  // Made to measure: its base sizes stay as they were said, no size of the product is asked.
  if (line.madeToMeasure) return { line, warnings: [], notNamed: [], questions: [] }
  const made = sizesOnLine(line.sizes, facts, line.pieces !== undefined)
  // A picked size changes what is made, never what was asked: the words stay as the customer said them, each size with its pieces.
  const words = picked.words.length > 0 ? sizesOnLine(sent.sizes, facts, sent.pieces !== undefined).words : made.words
  if (made.words === null) return { line: { ...line, sizes: made.sizes, ...(words === null ? {} : { note: noteWithSizeAsked(line.note, words), ...(as === 'ORDER' ? { sizeText: words } : {}) }) }, warnings: [], notNamed: [], questions: [] }
  const name = `Line ${line.requestSeq}`
  return {
    line: { ...line, sizes: made.sizes, note: noteWithSizeAsked(line.note, words!), ...(as === 'ORDER' ? { sizeText: words } : {}) },
    warnings: made.said.flatMap((said) => (said.guessed === undefined ? [sizeInWordsWarning(name, said.words, said.size)] : [])),
    notNamed: made.said.flatMap(({ words, size, guessed }) => (guessed === undefined ? [] : [{ line: name, words, size, guessed }])),
    questions: [...new Set(made.said.flatMap((said) => (said.guessed === undefined ? [] : [said.words])))].map((asked) => ({ lineId: line.requestLineId, seq: line.requestSeq, words: asked, sizes: facts.range.length > 0 ? facts.range : facts.scale })),
  }
}
