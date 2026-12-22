import { isPhoneWidth } from './model'

/**
 * Next round 2026-12-18 (E5, Owner D4 = A) — the lines grid pins its price band at the right, beside the ⋯ (the approved design), only when
 * the whole row fits the grid: ☐ + the left-pinned columns + every middle column + the price band + ⋯. When it does not (an office request at
 * 1440 for a person who sees prices: the card is about 1314 px, the row needs about 1609), the prices scroll at the end with the middle, so
 * Files and Deliver to are never pushed out of sight by them. A pure width rule: the grid measures its own box (useRoomWidth on `.fw-lg`,
 * never the window) and asks this; a person without prices has no price band to move.
 *
 * Next round look fault (row 12): at 1920 a confirmed order with the Person column (SEED-SO-0107) needed 1911 px in a 1854 px grid, so the
 * prices let go of their pin and the last one showed half cut at the right edge. A middle column may now give up to a tenth of its own width
 * while the prices are pinned (`leastOf`; the grid draws it no narrower, `minWidthIn`): that row needs 1838 px and is pinned at 1920. When the
 * row does not fit even so, every column is drawn at its own width and the row scrolls by at least that tenth, never by a sliver. The grid's
 * box also holds its frame's edges and, with many rows, a vertical scroll bar (`FRAME_ROOM`).
 */

/** A column as the rule reads it: where it is pinned and its own width. */
export interface FitColumn {
  readonly pinned?: 'left' | 'right' | undefined
  readonly width?: number | undefined
}

/** A column without a width of its own: the grid's own (LinesGrid draws it at 140). */
export const COLUMN_WIDTH = 140

/** How much of its own width a middle column may give while the prices are pinned. */
export const MIDDLE_GIVES = 0.1

/** What the grid's box holds beside its columns: the frame's two 1 px edges and a vertical scroll bar (15 px) when the rows scroll. */
export const FRAME_ROOM = 17

/** The least a middle column is drawn at while the prices are pinned: its own width less a tenth of it (that tenth in whole pixels, down). */
export const leastOf = (width: number): number => width - Math.floor(width * MIDDLE_GIVES)

/**
 * What the whole row needs with its prices pinned: a pinned column (left or right) at its own width, a middle one at its least, the grid's
 * fixed columns (`fixed`: ☐ and ⋯) and FRAME_ROOM.
 */
export const rowNeedOf = (columns: readonly FitColumn[], fixed: number): number =>
  fixed + FRAME_ROOM + columns.reduce((sum, column) => sum + (column.pinned ? (column.width ?? COLUMN_WIDTH) : leastOf(column.width ?? COLUMN_WIDTH)), 0)

/**
 * The grid's room: a phone (cards, no grid), the price band pinned (it fits), or the prices scrolling at the end (it does not). Not measured
 * yet (0): pinned, as the design draws it.
 */
export type GridRoom = 'phone' | 'pinned' | 'scrolls'
export const gridRoomOf = (width: number, need: number): GridRoom => (isPhoneWidth(width) ? 'phone' : width > 0 && width < need ? 'scrolls' : 'pinned')

/**
 * Where a column stands in this room: a right pin (the price band) only while it fits; a left pin (Status, Product) always. `null` (not
 * `undefined`): the grid's own way to take a pin away when the columns are made again.
 */
export const pinIn = (pinned: FitColumn['pinned'], room: GridRoom): 'left' | 'right' | null => (pinned === 'right' && room === 'scrolls' ? null : (pinned ?? null))

/** The least a column that is not pinned is drawn at in this room: its least while the prices are pinned, else its own width (it scrolls). */
export const minWidthIn = (width: number, room: GridRoom): number => (room === 'scrolls' ? width : leastOf(width))
