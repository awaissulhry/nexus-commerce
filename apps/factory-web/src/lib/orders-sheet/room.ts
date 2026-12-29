import type { SheetColumnId, SheetKind } from './model'
import { COLUMN_WIDTH, IDENTITY_WIDTH, type DataColumnId } from './rows'

/**
 * "Waits · news" is what an order says after every press, so it stands whole in sight before the pinned buttons, at every width of the page. Pure:
 * the sheet's widths for the room there is. The columns that stand before it (and the pinned Order) give the room: the subject, the customer and the
 * order's own column first (their words end in "…" and are whole under the pointer), then the news itself (its chips take more lines and the row
 * grows), then the days and the step. A width a person pulled is theirs and never moves. With too little room for the least of all, the sheet
 * scrolls, as before.
 */
export type RoomColumnId = DataColumnId | 'identity'

/** The least each column takes: its own words and buttons whole (a day, a step's chip, the longest chip beside "+ n"). */
const LEAST: Readonly<Record<DataColumnId, number>> = Object.freeze({ what: 112, customer: 100, wanted: 98, promised: 98, where: 160, news: 154, material: 150, sizes: 110, pieces: 72, details: 120 })
const LEAST_IDENTITY: Readonly<Record<SheetKind, number>> = Object.freeze({ office: 214, portal: 214 })
/** An order that has its number and is still being written: "+" and the bin stand beside the whole number (the stylesheet's `is-two`). */
export const LEAST_TWO = 250
/** With room to spare the news takes it first, until three chips stand in one line. */
const NEWS_MOST = 380
/** Who gives, in turns; within a turn each gives its part of what it can. */
const TURNS: readonly (readonly RoomColumnId[])[] = [['what', 'customer', 'identity', 'material', 'sizes', 'details', 'pieces'], ['news'], ['wanted', 'promised', 'where']]

/** `room`: what the ticks and the pinned buttons leave; `others`: the door's own columns that stand before the news (they keep their widths);
 * `two`: a row has a whole number and two buttons beside it. */
export function widthsForRoom(room: number, columns: readonly SheetColumnId[], kind: SheetKind, pulled: Readonly<Partial<Record<RoomColumnId, number>>> = {}, others = 0, two = false): Partial<Record<RoomColumnId, number>> {
  const data = columns.filter((id): id is DataColumnId => id !== 'act')
  const at = data.indexOf('news')
  if (room <= 0) return {}
  // Nothing to keep in sight: every column as wide as it starts.
  if (at < 0) return Object.fromEntries((['identity', ...data] as const).filter((id) => pulled[id] === undefined).map((id) => [id, id === 'identity' ? IDENTITY_WIDTH[kind] : COLUMN_WIDTH[id]]))
  const inSight: RoomColumnId[] = ['identity', ...data.slice(0, at + 1)]
  const first = (id: RoomColumnId) => pulled[id] ?? (id === 'identity' ? IDENTITY_WIDTH[kind] : COLUMN_WIDTH[id])
  const least = (id: RoomColumnId) => (id === 'identity' ? Math.max(two ? LEAST_TWO : 0, LEAST_IDENTITY[kind]) : LEAST[id])
  const widths = new Map(inSight.map((id) => [id, first(id)]))
  const free = inSight.filter((id) => pulled[id] === undefined)
  let short = [...widths.values()].reduce((sum, width) => sum + width, 0) + others - Math.floor(room)
  for (const turn of TURNS) {
    if (short <= 0) break
    const givers = free.filter((id) => turn.includes(id))
    const can = givers.reduce((sum, id) => sum + widths.get(id)! - least(id), 0)
    const part = Math.min(1, can > 0 ? short / can : 0)
    for (const id of givers) {
      const gives = Math.min(short, Math.ceil((widths.get(id)! - least(id)) * part))
      widths.set(id, widths.get(id)! - gives)
      short -= gives
    }
  }
  if (short < 0 && free.includes('news')) widths.set('news', Math.min(NEWS_MOST, widths.get('news')! - short))
  return Object.fromEntries(free.map((id) => [id, widths.get(id)!]))
}
