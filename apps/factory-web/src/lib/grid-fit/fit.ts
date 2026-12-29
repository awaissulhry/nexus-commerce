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
  /** The page says that it may not be wider. */
  readonly most?: number
}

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
  const least = columns.map((column) => (column.fixed ? column.asked : Math.min(column.least, column.need, column.most ?? column.need)))
  const most = columns.map((column) => column.most ?? Number.POSITIVE_INFINITY)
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
 * Whether the page's own widths are good in this room: all stand in it, and no head is cut. The columns that stretch share what is left, each at
 * least its own width. It asks nothing but the page's words and the room, never how wide a column is now: a list opens and rests in one way,
 * whatever it went through before (a card that was narrow for a moment, letters that came later).
 */
export function pageIsRight(columns: readonly PageColumn[], room: number): boolean {
  const widths = columns.map((column) => column.width)
  if (sum(widths) > room) return false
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
  return columns.every((column, at) => widths[at]! >= column.head - 1)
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
/** Words may end in dots; a number, an amount with its unit, a date, a code (one word with a digit in it) or a short word may not. */
export const mayGive = (text: string): boolean => text.trim().length >= 12 && /\p{L}{3}/u.test(text) && !/^\S*\d\S*$/.test(text.trim()) && !AMOUNT.test(text.trim())
