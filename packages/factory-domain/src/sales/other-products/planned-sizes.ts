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
  const mine = picks.filter((pick) => pick.lineId === line.requestLineId)
  if (mine.length === 0) return { line, words: [] }
  const known = new Set([...facts.range, ...facts.scale])
  const words: string[] = []
  let later = 0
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
    words.push(row.size.trim())
    later += row.quantity
    return []
  })
  const pieces = line.pieces ?? (later > 0 ? line.sizes.reduce((sum, row) => sum + row.quantity, 0) : undefined)
  return { line: { ...line, sizes, ...(pieces !== undefined ? { pieces } : {}) }, words }
}

/**
 * What of a line is made to measure because the office picked it, or because the customer wrote it: each piece is a line of its own, for its own person
 * where the row says who; the customer's words stay on it. The other sizes of the line stay together. Several people never share one line, one basket
 * and one sheet of measures. Only on an order: a quote keeps its row.
 */
function measuredApart(sent: PlannedLine, facts: SizeFacts | undefined, as: AcceptAs, picks: readonly SizePick[]): readonly PlannedLine[] {
  if (as !== 'ORDER' || sent.madeToMeasure) return [sent]
  const isMeasured = (words: string): boolean => {
    // What the office picks goes before what the words say; a size the product has asks nothing.
    const picked = facts !== undefined && sizeOnLine(words, facts)?.guessed !== undefined ? picks.find((pick) => pick.lineId === sent.requestLineId && sameWords(pick.words, words)) : undefined
    return picked ? picked.pick === 'MADE_TO_MEASURE' : saysMeasured(words) && !(facts?.scale ?? []).includes(words.trim())
  }
  const measured = sent.sizes.filter((row) => isMeasured(row.size))
  if (measured.length === 0) return [sent]
  const taken = new Set<string>()
  const lines = measured.flatMap((row) => {
    const who = (sent.people ?? []).filter((person) => person.size !== null && sameWords(person.size, row.size))
    const words = saysMeasured(row.size) ? null : row.size.trim()
    return Array.from({ length: row.quantity }, (_, index): PlannedLine => {
      const { people, ...line } = sent
      const own = people?.length === 1 ? people : who.length === row.quantity ? [who[index]!] : undefined
      for (const person of own ?? []) taken.add(person.id)
      return { ...line, sizes: [], pieces: 1, madeToMeasure: true, measured: true, ...(words === null ? {} : { note: noteWithSizeAsked(sent.note, words), sizeText: words }), ...(own ? { people: own } : {}) }
    })
  })
  const { people, ...line } = sent
  const sizes = sent.sizes.filter((row) => !measured.includes(row))
  const pieces = (sent.pieces ?? sent.sizes.reduce((sum, row) => sum + row.quantity, 0)) - lines.length
  if (pieces <= 0) return lines
  const left = people?.length === 1 ? people : lines.every((made) => made.people) ? (people ?? []).filter((person) => !taken.has(person.id)) : []
  return [{ ...line, sizes, ...(sent.pieces === undefined ? {} : { pieces }), ...(left.length > 0 ? { people: left } : {}) }, ...lines]
}

/** The lines a planned line becomes, each in the sizes of its product: what is made to measure apart, one line for each piece. */
export const linesOnScale = (sent: PlannedLine, facts: SizeFacts | undefined, as: AcceptAs, picks: readonly SizePick[] = []): readonly LineOnScale[] =>
  measuredApart(sent, facts, as, picks).map((line) => plannedOnScale(line, facts, as, picks))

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
  // Made to measure: no size of the product is asked.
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
