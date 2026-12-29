/**
 * The small tables of the Factory (the design system's SummaryTable): what shape a table takes, by its own box and its own words.
 *
 *   plain   as the design system draws it, every column an equal share: when each word, number and field has its room
 *   words   each column takes at least its longest word; the rest of the box goes where the text is
 *   cards   each row a card, one line for each cell with its column's name before it: when the words do not fit the box side by side
 *
 * Pure: the browser's part is ./watch.ts.
 */
export type Shape = 'plain' | 'words' | 'cards'

export interface Measured {
  /** The width the table has where it stands. */
  readonly box: number
  /** Each column's width in the plain shape. */
  readonly plain: readonly number[]
  /** The least each column takes with its longest word, its number and its field whole. */
  readonly least: readonly number[]
  /** The least the whole table takes (its columns and what stands between them). */
  readonly total: number
  /** In the plain shape some words stand in a strip, or a field does not show what is in it. */
  readonly crowded: boolean
  /** The page made it to be moved sideways in its place (a chart whose first column stays): it is never cards. */
  readonly rolls?: boolean
}

/** Half a pixel too wide for its box is nothing a person sees; half a pixel too little for a column breaks its word. */
const BOX_NEARLY = 0.5
const NEARLY = 0.05

/** The shape by the measures; `words` is looked at once more when it stands (stillCrowded). */
export function shapeOf({ box, plain, least, total, crowded, rolls = false }: Measured): Shape {
  if (rolls) return 'words'
  if (total > box + BOX_NEARLY) return 'cards'
  if (!crowded && least.every((width, at) => width <= (plain[at] ?? 0) + NEARLY)) return 'plain'
  return 'words'
}

/** One text of a table: its widest line, in how many lines it stands, and whether it is a column's name (short, read once, over its numbers). */
export interface Strip {
  readonly width: number
  readonly lines: number
  readonly head: boolean
}

/**
 * Words in a strip: a person reads one or two words a line and loses the row. A thin column may hold a short text in two or three lines; the more
 * lines, the wider it must be.
 */
export const isStrip = ({ width, lines, head }: Strip): boolean => (lines >= (head ? 4 : 3) && width < 58) || (lines >= 5 && width < 96) || (lines >= 8 && width < 156)

/** After the columns took their words' room: a table that still has a strip, a cut field or a column under its least becomes cards. */
export const stillCrowded = (columns: readonly number[], least: readonly number[], crowded: boolean): boolean => crowded || columns.some((width, at) => width + NEARLY < (least[at] ?? 0))

/** A date, a code, a sum with its unit: read as one thing ("2026-11-20", "WO-0143", "STAB-N", "1.234,50 €", "12 pz"), so it never goes onto a second line. */
const ONE_THING = /^[^\s]{0,24}$/
const SUM = /^[A-Z]{0,3}[€$£]?\s?[+−–-]?\d[\d.,:'\s\u00a0\u202f]{0,14}\s?(?:[\p{L}€$£%°²³]{1,4})?$/u
export function isOneThing(text: string): boolean {
  const said = text.trim()
  if (/^[A-Z0-9]{1,8}(?:[-/][A-Z0-9]{1,8}){1,2}$/.test(said)) return true
  if (!/\d/.test(said)) return false
  return (ONE_THING.test(said) && /[^\p{L}\p{N}]/u.test(said)) || (said.length <= 20 && SUM.test(said))
}

/**
 * On a card of this width: how much of the line (in %) the names take, for their longest word. Two fifths as the design system's own cards have it, more
 * for a long word; null when that leaves too little for the values: the names then stand above them.
 */
export function nameShare(line: number, longest: number): number | null {
  if (line <= 0) return null
  const share = Math.max(40, Math.ceil(((longest + 10) / line) * 100))
  return share > 58 ? null : share
}

/**
 * The paper on which a table's words fit side by side: A4 upright (718 px between its margins), or only lying (1,047 px). null: on neither; it is printed
 * as the design system prints it.
 */
export const paperOf = (total: number): 'upright' | 'lying' | null => (total <= 718 ? 'upright' : total <= 1047 ? 'lying' : null)

/** A box took this width at this moment (in milliseconds). */
export interface Turn {
  readonly width: number
  readonly at: number
}

/**
 * A shape makes the page longer, a scroll bar comes and takes some width, the narrower shape is shorter, the bar goes, and so on for ever. When a box went
 * from one width to a second one, back and there again within a second, the shape of the narrower one stays: the step to the wider one is not taken.
 */
export function goesInCircles(turns: readonly Turn[]): boolean {
  const [first, second, third, fourth] = turns.slice(-4)
  if (!first || !second || !third || !fourth || fourth.at - first.at > 1000) return false
  const same = (a: Turn, b: Turn): boolean => Math.abs(a.width - b.width) < 0.5
  return same(first, third) && same(second, fourth) && fourth.width > third.width
}

/**
 * The words that may be too long for a room of this width. A browser goes on in the next line after a stroke or a slash, but never when a number
 * follows: `privacy/0190f0e2-1111` is one word.
 */
export const longWords = (room: number): RegExp => new RegExp(`(?:[^\\s/\\u2010-\\u2014-]|[/\\u2010-\\u2014-](?=\\d)){${Math.max(5, Math.floor(room / 12))},}`, 'gu')
