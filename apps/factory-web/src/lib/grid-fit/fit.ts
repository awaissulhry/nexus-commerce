/**
 * How wide the columns of a list are when they do not all fit (Owner 2026-12-24: no text leaves its place). Pure.
 *
 * A page gives each column the width it likes. Together they may be wider than the card; then the last one stood half under the buttons that
 * are pinned at the right end. Here the columns share the room there is:
 *
 *   1. every column whole, when the texts themselves fit (a page's own width is often wider than its texts);
 *   2. else the longest texts give first, down to their least width: they end in dots, and the whole text shows under the pointer. Numbers,
 *      dates, codes and buttons never give;
 *   3. else the list scrolls sideways, and what is seen first are whole columns: the edge falls between two of them.
 *
 * Where the page's widths do stand in the card, one may still cut a state ("Import stopp…") while its neighbours stand half empty: `evened`.
 */
export interface FitColumn {
  readonly id: string
  /** What the page gave it; a column that a person cannot size keeps exactly this. */
  readonly asked: number
  readonly fixed: boolean
  /** Its longest cell, or its head, whole. */
  readonly need: number
  /** The least it can be read in: `need` where it holds a number, a date or a button. */
  readonly least: number
  /** The page says that it may not be wider: that is for long texts and rows of numbers, and gives way to `state`. */
  readonly most?: number
  /** Its longest state, whole; 0: it has none, or its states go on in a second line. */
  readonly state?: number
  /** Its longest number, date or code, whole. */
  readonly number?: number
  /** It says what the row is about ("Price change: …"): the others give first. A page says so of one column, `context: { says: true }`. */
  readonly says?: boolean
}

const mostOf = (column: Pick<FitColumn, 'most' | 'state'>): number => Math.max(column.most ?? Number.POSITIVE_INFINITY, column.state ?? 0)
/** The longest state and number that a column has shown. A long list draws only the rows in view: read again farther down it would forget the long
 * ones of its first rows, its columns would move under the eye, and the states above would be cut again. Kept without `air`, the cell's own padding:
 * the cells of a list that slides stand closer, and the words are as long as before. */
export const longestOf = (was: Longest | undefined, seen: Longest | undefined, air: number): Longest => {
  const words = (cell: number | undefined): number => (cell ? cell - air : 0)
  return { state: Math.max(was?.state ?? 0, words(seen?.state)), number: Math.max(was?.number ?? 0, words(seen?.number)) }
}
/** The same in the cells as they stand now. */
export const inCells = (longest: Longest, air: number): Longest => ({ state: longest.state === 0 ? 0 : longest.state + air, number: longest.number === 0 ? 0 : longest.number + air })
export interface Longest {
  readonly state: number
  readonly number: number
}

/** What may not be cut in it, as far as its page lets it be wide. */
const wholeOf = (column: FitColumn): number => Math.min(Math.max(column.state ?? 0, column.number ?? 0), column.need, mostOf(column))

const sum = (widths: readonly number[]): number => widths.reduce((total, width) => total + width, 0)
/** A long text never takes more than this while others give. */
const TEXT_MAX = 360

/** Whole pixels that are `room` together: what is over goes to the columns that may take it, each as much as it is wide, none over its `most`. */
function filled(widths: readonly number[], room: number, open: readonly boolean[], most: readonly number[]): number[] {
  const out = widths.map(Math.floor)
  for (let turn = 0; turn <= out.length; turn += 1) {
    const rest = Math.round(room - sum(out))
    const takers = out.map((_, at) => at).filter((at) => open[at] && out[at]! < most[at]!).sort((a, b) => out[b]! - out[a]!)
    if (rest <= 0 || takers.length === 0) return out
    const base = sum(takers.map((at) => out[at]!)) || 1
    const shares = takers.map((at) => Math.floor((rest * out[at]!) / base))
    let left = rest - sum(shares)
    takers.forEach((at, index) => {
      const share = shares[index]! + (left > 0 ? 1 : 0)
      left -= 1
      out[at] = Math.min(most[at]!, out[at]! + share)
    })
  }
  return out
}

export function fitWidths(columns: readonly FitColumn[], room: number): { readonly widths: ReadonlyMap<string, number>; /** All stand in the room. */ readonly fits: boolean } {
  const most = columns.map(mostOf)
  const least = columns.map((column, at) => (column.fixed ? column.asked : Math.min(column.least, column.need, most[at]!)))
  // The one that says what the row is about keeps what its page asks for it, while the others have their least; a list that scrolls anyway gives it that.
  const says = columns.findIndex((column) => column.says && !column.fixed)
  if (says !== -1) {
    const asked = Math.max(least[says]!, Math.min(columns[says]!.need, columns[says]!.asked, most[says]!))
    const others = sum(least) - least[says]!
    least[says] = others + least[says]! > room ? asked : Math.min(asked, room - others)
  }
  const want = columns.map((column, at) => (column.fixed ? column.asked : Math.max(least[at]!, Math.min(column.need, most[at]!, Math.max(TEXT_MAX, column.asked)))))
  const open = columns.map((column) => !column.fixed)
  const answer = (widths: readonly number[], fits: boolean) => ({ widths: new Map(columns.map((column, at) => [column.id, widths[at]!])), fits })

  // 1. All whole.
  if (sum(want) <= room) return answer(filled(want, room, open, most), true)
  if (sum(least) <= room) {
    // 2. One height of water: whoever stands above it gives, the longest most.
    let [low, high] = [0, Math.max(...want)]
    const at = (level: number) => want.map((width, index) => Math.max(least[index]!, Math.min(width, level)))
    for (let turn = 0; turn < 40; turn += 1) {
      const middle = (low + high) / 2
      if (sum(at(middle)) > room) high = middle
      else low = middle
    }
    const level = at(low)
    return answer(filled(level, room, level.map((width, index) => open[index]! && width > least[index]!), want), true)
  }
  // 3. It scrolls: as many whole columns as there is room for, sharing it as above; the ones beyond the edge as the page asked.
  let seen = 0
  let used = 0
  while (seen < least.length && used + least[seen]! <= room) used += least[seen++]!
  const inView = seen > 0 ? fitWidths(columns.slice(0, seen), room).widths : new Map<string, number>()
  return answer(columns.map((column, at) => inView.get(column.id) ?? Math.round(column.fixed ? column.asked : Math.max(least[at]!, Math.min(want[at]!, column.asked)))), false)
}

/** What the page itself says about one column. */
export interface PageColumn {
  /** Its own width, or the least when it stretches. */
  readonly width: number
  /** Its share of the room that is left; 0: it does not stretch. */
  readonly flex: number
  readonly most?: number
  /** The least its head needs, as far as the page lets it. */
  readonly head: number
}

/**
 * The page's own widths in this room; null: they do not all stand in it. The columns that stretch share what is left, each at least its own width.
 * It asks nothing but the page's words and the room, never how wide a column is now: a list opens and rests in one way, whatever it went through
 * before (a card that was narrow for a moment, letters that came later).
 */
export function pageWidths(columns: readonly PageColumn[], room: number): readonly number[] | null {
  const widths = columns.map((column) => column.width)
  if (sum(widths) > room) return null
  const open = new Set(columns.flatMap((column, at) => (column.flex > 0 ? [at] : [])))
  while (open.size > 0) {
    const left = room - sum(widths.filter((_, at) => !open.has(at)))
    // Exactly as the grid does it. Shares that make less than 1 together take only that part of the room.
    const shares = Math.max(1, [...open].reduce((total, at) => total + columns[at]!.flex, 0))
    const over = [...open].map((at) => {
      const share = (left * columns[at]!.flex) / shares
      widths[at] = Math.min(columns[at]!.most ?? Number.POSITIVE_INFINITY, Math.max(columns[at]!.width, share))
      return { at, by: widths[at]! - share }
    })
    // Who stands at an end of its own keeps that, and the others share anew: in one round those at their least, or those at their most, never both.
    const all = sum(over.map(({ by }) => by))
    const held = over.filter(({ by }) => (all > 0 ? by > 0 : all < 0 ? by < 0 : true))
    for (const { at } of held) open.delete(at)
  }
  return widths
}

/** Whether they are good: all stand in the room, and no head is cut. */
export function pageIsRight(columns: readonly PageColumn[], room: number): boolean {
  const widths = pageWidths(columns, room)
  return widths !== null && columns.every((column, at) => widths[at]! >= column.head - 1)
}

/** Whether they cut a state, a number, a date or a code. */
export const cutsAState = (columns: readonly (FitColumn & PageColumn)[], room: number): boolean => {
  const widths = pageWidths(columns, room)
  return widths !== null && columns.some((column, at) => !column.fixed && widths[at]! < wholeOf(column) - 1)
}

/**
 * The page's widths are good but for a state that one of them cuts. What stands empty in the others goes there first, the smallest want first, so that
 * as many as possible are whole; then to the words that end in dots. No column gives what it needs itself.
 */
export function evened(columns: readonly (FitColumn & PageColumn)[], room: number): ReadonlyMap<string, number> {
  const out = (pageWidths(columns, room) ?? columns.map((column) => column.width)).map(Math.floor)
  const most = columns.map(mostOf)
  const spare = columns.map((column, at) => (column.fixed ? 0 : Math.max(0, out[at]! - Math.max(column.need, column.head))))
  const all = sum(spare)
  let left = all + Math.max(0, room - sum(out))
  const give = (wanted: (column: FitColumn) => number): void => {
    const wants = columns.map((column, at) => ({ at, more: column.fixed ? 0 : Math.ceil(Math.min(wanted(column), most[at]!) - out[at]!) }))
    for (const { at, more } of wants.filter((want) => want.more > 0).sort((a, b) => a.more - b.more)) {
      const part = Math.min(more, Math.floor(left))
      out[at]! += part
      left -= part
    }
  }
  give(wholeOf)
  give((column) => Math.min(column.need, TEXT_MAX))
  // What was given comes from the room beside the columns first, then from each that has too much, by how much that is.
  const taken = Math.max(0, all - left)
  let owed = taken
  spare.forEach((has, at) => {
    const part = Math.min(owed, Math.ceil((taken * has) / (all || 1)))
    out[at]! -= part
    owed -= part
  })
  // To the pixel, where the page's columns stretch to the edge.
  const last = columns.map((_, at) => at).filter((at) => columns[at]!.flex > 0 && out[at]! < most[at]!).sort((a, b) => out[b]! - out[a]!)[0]
  if (last !== undefined) out[last]! += Math.max(0, room - sum(out))
  return new Map(columns.map((column, at) => [column.id, out[at]!]))
}

/** Less room than this is no room to share: the columns are as wide as their words, and the list slides. */
export const LEAST_ROOM = 120

/**
 * The columns beside the pinned ones. A pinned column may leave next to nothing on a phone: then no column is made wider than its words, or the first
 * number would stand at the far end of its column, out of sight. `inside`: the width of the list's own window.
 */
export function fitBeside(columns: readonly FitColumn[], inside: number, pinned: number, bar = 0): ReturnType<typeof fitWidths> {
  const real = Math.floor(inside - pinned - bar)
  if (real >= LEAST_ROOM) return fitWidths(columns, real)
  return fitWidths(columns.map((column) => (column.fixed ? column : { ...column, most: Math.max(column.least, column.need) })), LEAST_ROOM)
}

/** Numbers with one unit after them: "337.8 / 2400 min". Without its end it says something else. */
const AMOUNT = /^[-+−±]?\d[\d.,\s/×–−+-]*\p{L}{0,5}[²³]?$/u
/** Sums and nothing else, one for each currency: "CHF 128,450.75 · € 90.50". */
const SUMS = /^(?:(?:^| · )[-+−]?(?:\p{Lu}{0,3}\p{Sc}?\s?)\d[\d.,]*(?:\s?(?:\p{Sc}|\p{Lu}{3}))?)+$/u
/** Words may end in dots; a number, an amount with its unit, a date, a code (one word with a digit in it) or a short word may not. */
export const mayGive = (text: string): boolean => text.trim().length >= 12 && /\p{L}{3}/u.test(text) && !/^\S*\d\S*$/.test(text.trim()) && !AMOUNT.test(text.trim()) && !SUMS.test(text.trim())
