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
 * - The need. After its first placement a `.nds-menu` (whose only height cap is the room) is already capped at it, so its
 *   drawn height is the cap, not what it needs — every later placement (scroll, resize, the next open) decided on the cap.
 *   `panelNeed` uses the content's height for such a panel only.
 * - Above, a panel that fits keeps its TOP edge pinned, as before FR-9: a DateField month with one week row more or less
 *   grows or shrinks at its foot, so the ‹ › buttons stay under the pointer.
 * - Above, capped (it fits neither side): a `.nds-menu` is drawn exactly `room` tall, so its top edge is pinned at
 *   `anchorTop − offset − room` and its foot sits on the trigger. That sum needs no screen height: on a phone whose
 *   address bar slides away, `clientHeight` stays short of the fixed layer, and a `bottom` landed ~56 px low, over the
 *   trigger (review N9). Any other panel capped above has its BOTTOM edge pinned instead (`bottom`, with `top: 'auto'`
 *   inline: `.nds-dp-pop` sets its own `top`): its drawn height is not the room, so only that keeps its foot on the trigger.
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
  /**
   * The panel's ONLY height cap is the room (`.nds-menu`: `max-height: var(--nds-popover-room, none)`). False for a panel
   * with a cap of its own (a Listbox's 8 rows, a MultiSelect's 260 px, a picker's `min(340px, room)`), even when the room
   * happens to equal that cap.
   */
  readsRoom: boolean
}

/**
 * How tall the panel wants to be, without the room cap the hook put on it.
 * - A panel that reads the room and is capped at it now: the content's height plus its frame.
 * - Anything else keeps its drawn height. 🔴 Never `scrollHeight` for a panel with a cap of its own: a Listbox's is its
 *   whole list (say 50 rows), not its 8-row cap. With a room that equals its cap (298 px) it was taken for capped by the
 *   room, measured its whole list, went to the other side, then measured 298 again and came back: it jumped sides on
 *   every scroll event, its own list's included (FR-9 review S1).
 */
export function panelNeed(m: PanelMeasure): number {
  const cappedByRoom = m.readsRoom && m.maxHeight != null && m.room != null && Math.abs(m.maxHeight - m.room) < 0.5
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
  /**
   * The height a fixed panel is placed in: `document.documentElement.clientHeight`, which leaves out a horizontal scroll
   * bar (`window.innerHeight` counts it, and a `bottom` is measured from the edge above it).
   */
  viewportHeight: number
  /** The gap between trigger and panel. */
  offset: number
  /** The gap from the screen's edges. Default `POPOVER_EDGE`. */
  edge?: number
  /** The panel's only height cap is the room (`.nds-menu`, see `PanelMeasure.readsRoom`): capped, it is drawn `room` tall. */
  readsRoom?: boolean
}

/**
 * The side, the edge that is pinned and the room the panel may fill there (never negative).
 * - `pin: 'top'`: the panel's top edge (`top`). Below, always; above, when the whole panel fits there, or when it is a
 *   `.nds-menu` capped at the room (its top at `anchorTop − offset − room`).
 * - `pin: 'bottom'`: above, any other panel capped at the room: its bottom edge, as the CSS `bottom` (px from the foot of
 *   the screen).
 */
export type VerticalPlacement =
  | { side: 'below' | 'above'; pin: 'top'; top: number; room: number }
  | { side: 'above'; pin: 'bottom'; bottom: number; room: number }

/** Which side the panel opens on, which edge is pinned where, and the room it may fill there. */
export function placeVertical({ anchorTop, anchorBottom, need, viewportHeight, offset, edge = POPOVER_EDGE, readsRoom = false }: VerticalInput): VerticalPlacement {
  const below = viewportHeight - edge - (anchorBottom + offset)
  const above = anchorTop - offset - edge
  if (need <= below || (need > above && below >= above)) {
    return { side: 'below', pin: 'top', top: anchorBottom + offset, room: Math.max(0, Math.floor(below)) }
  }
  const room = Math.max(0, Math.floor(above))
  // It fits above: the top edge stays put while its height changes (a DateField month of 4, 5 or 6 week rows).
  if (need <= above) return { side: 'above', pin: 'top', top: anchorTop - offset - need, room }
  // Capped above. A `.nds-menu` is drawn `room` tall: its foot lands on the trigger with no screen height in the sum (N9).
  if (readsRoom) return { side: 'above', pin: 'top', top: anchorTop - offset - room, room }
  return { side: 'above', pin: 'bottom', bottom: viewportHeight - anchorTop + offset, room }
}
