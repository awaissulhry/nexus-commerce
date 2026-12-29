/**
 * owr-b-13 13.4 (look S4 K6) — the sideways-scroll hint's pure side (prototype js/app.js:323-326 `sheetEdge`, css/v2.css:1380-1383
 * `.sheetmore`). Pure: no React, no DOM.
 */

/** The design's threshold (js/app.js:324): the hint shows while more than 6 px are still out of sight on the right. */
export const MORE_RIGHT_PX = 6

/** The width of the soft edge (css/v2.css:1381 `.sheetmore{width:30px}`). */
export const EDGE_WIDTH_PX = 30

/** The "›" button's box: the 22 px circle (v2.css:1382) inside a 32 px square, centred on the edge (the circle 5 px from the right, as the
 * design; a finger or a mouse hits the square). */
export const MORE_BUTTON_PX = 32

/** The scroll box the hint reads (an element's own numbers). */
export interface ScrollBox {
  readonly scrollWidth: number
  readonly clientWidth: number
  readonly scrollLeft: number
}

/** Is there more to the right than the design's 6 px? (js/app.js:324 `w.scrollWidth - w.clientWidth - w.scrollLeft > 6`) */
export function hasMoreRight(box: ScrollBox): boolean {
  return box.scrollWidth - box.clientWidth - box.scrollLeft > MORE_RIGHT_PX
}

/** How far "›" scrolls: one view, less what stands still at its two ends and the soft edge, so the column the edge covered stays in sight. */
export function oneViewStep(clientWidth: number, held = 0): number {
  return Math.max(clientWidth - held - EDGE_WIDTH_PX, EDGE_WIDTH_PX)
}

/** Where the edge sits in the hint's box: the scroll box's top and its height without its own scroll bar (js/app.js:324). */
export interface Edge {
  readonly on: boolean
  readonly top: number
  readonly height: number
  /** What stands still at the right end (a grid's column of buttons): the edge lies where the scrolling part ends, never on the buttons. */
  readonly held?: number
}

/** How far from the right the "›" stands: at the end as the design has it, or in the middle of the line between the two parts, where no words are. */
export const moreRight = (held = 0): number => (held > 0 ? held - MORE_BUTTON_PX / 2 : 0)

export const NO_EDGE: Edge = { on: false, top: 0, height: 0 }

/** The same edge (no new state when nothing moved). */
export function sameEdge(a: Edge, b: Edge): boolean {
  return a.on === b.on && a.top === b.top && a.height === b.height && (a.held ?? 0) === (b.held ?? 0)
}
