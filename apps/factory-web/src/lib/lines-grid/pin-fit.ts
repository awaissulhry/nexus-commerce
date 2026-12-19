import { isPhoneWidth } from './model'

/**
 * Next round 2026-12-18 (E5, Owner D4 = A) — the lines grid pins its price band at the right, beside the ⋯ (the approved design), only when
 * the whole row fits the grid: ☐ + the left-pinned columns + every middle column at its own width + the price band + ⋯. When it does not
 * (an office request at 1440 for a person who sees prices: the card is about 1314 px, the row needs about 1609), the prices scroll at the end
 * with the middle, so Files and Deliver to are never pushed out of sight by them. A pure width rule: the grid measures its own room
 * (useRoomWidth) and asks this; nothing else of a column changes, and a person without prices has no price band to move.
 */

/** A column as the rule reads it: where it is pinned and its own width. */
export interface FitColumn {
  readonly pinned?: 'left' | 'right' | undefined
  readonly width?: number | undefined
}

/** A column without a width of its own: the grid's own (LinesGrid draws it at 140). */
export const COLUMN_WIDTH = 140

/**
 * What the whole row needs: every shown column at its own width — a pinned one is drawn at it, a middle one never narrower — and the grid's
 * fixed columns (`fixed`: ☐ and ⋯).
 */
export const rowNeedOf = (columns: readonly FitColumn[], fixed: number): number => fixed + columns.reduce((sum, column) => sum + (column.width ?? COLUMN_WIDTH), 0)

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
