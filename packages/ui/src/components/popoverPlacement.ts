/**
 * popoverPlacement — the vertical maths of `usePopoverPosition`, with no hooks and no DOM, so a Node test can check it
 * (FR-9, 2026-12-21).
 *
 * 🔴 Not exported from `components/index.ts`, and no `'use client'`: it has no hooks, and Server Component pages import
 * that barrel (#3143). Only `usePopoverPosition` imports it, by path.
 *
 * What it fixes (all measured on the Factory office order's "More ▾", ~22 rows ≈ 716 px, at 1440 × 810: 322 px below the
 * trigger, 428 px above):
 * - The side. A panel moved above only when the WHOLE panel fitted above, so a menu that fitted on neither side stayed
 *   on the smaller side. Now: below if it fits below; else above if it fits above; else the larger side (a tie: below).
 * - Past the foot. The room was floored at 120 px, so a menu whose trigger sat near the foot of the screen got 120 px it
 *   did not have and ran up to 120 px past the foot. Now the room is the room on the chosen side, floored at 0.
 * - The need. After its first placement a panel that reads the room (`.nds-menu`) is already capped at it, so its drawn
 *   height is the cap, not what it needs — every later placement (scroll, resize, the next open) decided on the cap.
 *   `panelNeed` uses the content's height when, and only when, the panel's `max-height` is the room it was given.
 * - Above, the panel's BOTTOM edge is pinned to the trigger (`bottom`, with `top: 'auto'` inline: `.nds-dp-pop` sets its
 *   own `top`), the same idea as the horizontal pin in the hook: a capped or shrinking panel never leaves the trigger.
 */

/** The gap the panel keeps from the screen's edges. */
export const POPOVER_EDGE = 8

export interface PanelMeasure {
  /** The panel's drawn height (`getBoundingClientRect().height`). */
  height: number
  /** Its content's height, padding included (`scrollHeight`). */
  scrollHeight: number
  /** What `scrollHeight` leaves out: the borders and a horizontal scroll bar (`offsetHeight − clientHeight`). */
  frameY: number
  /** Its computed `max-height` in px; null for `none`. */
  maxHeight: number | null
  /** The room the hook published on the panel last time (`--nds-popover-room`) in px; null before the first placement. */
  room: number | null
}

/**
 * How tall the panel wants to be, without the room cap the hook put on it.
 * - Its `max-height` is the room (`.nds-menu`, a picker that reads the room): the content's height plus its frame. A
 *   panel whose inner list does the scrolling (a capped DetailPopover's) shows all of its own content: its drawn height.
 * - Anything else keeps its drawn height. 🔴 Never `scrollHeight` for every panel: a Listbox's is its whole list (say 50
 *   rows), not its own 8-row cap, and would send it to the other side for nothing.
 */
export function panelNeed(m: PanelMeasure): number {
  const cappedByRoom = m.maxHeight != null && m.room != null && Math.abs(m.maxHeight - m.room) < 0.5
  return cappedByRoom ? Math.max(m.height, m.scrollHeight + m.frameY) : m.height
}

/** `'428px'` → 428; `'none'`, `''` or anything else that is not a length in px → null. */
export function pxOrNull(value: string | null | undefined): number | null {
  if (!value) return null
  const text = value.trim()
  if (!/^-?\d*\.?\d+px$/.test(text)) return null
  return Number.parseFloat(text)
}

export interface VerticalInput {
  /** The trigger's top and bottom edges (viewport px). */
  anchorTop: number
  anchorBottom: number
  /** How tall the panel wants to be (`panelNeed`). */
  need: number
  /** `window.innerHeight`. */
  viewportHeight: number
  /** The gap between trigger and panel. */
  offset: number
  /** The gap from the screen's edges. Default `POPOVER_EDGE`. */
  edge?: number
}

/** Below: the panel's top edge (`top`). Above: its bottom edge, as the CSS `bottom` (px from the screen's foot). */
export type VerticalPlacement =
  | { side: 'below'; top: number; room: number }
  | { side: 'above'; bottom: number; room: number }

/** Which side the panel opens on, where its near edge sits, and the room it may fill there (never negative). */
export function placeVertical({ anchorTop, anchorBottom, need, viewportHeight, offset, edge = POPOVER_EDGE }: VerticalInput): VerticalPlacement {
  const below = viewportHeight - edge - (anchorBottom + offset)
  const above = anchorTop - offset - edge
  const side = need <= below ? 'below' : need <= above ? 'above' : above > below ? 'above' : 'below'
  return side === 'below'
    ? { side, top: anchorBottom + offset, room: Math.max(0, Math.floor(below)) }
    : { side, bottom: viewportHeight - anchorTop + offset, room: Math.max(0, Math.floor(above)) }
}
