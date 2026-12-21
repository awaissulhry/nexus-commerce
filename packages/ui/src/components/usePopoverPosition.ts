'use client'

import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'

import { POPOVER_EDGE, panelNeed, placeVertical, pxOrNull } from './popoverPlacement'

export interface PopoverPositionOptions {
  /**
   * `'anchor'` makes the trigger's width the panel's FLOOR — right for a select-like control. The
   * panel then grows to its longest label and is capped by `--nds-popover-max-w` (D18), so it is
   * `clamp(anchor, content, 320px)`, not a fixed copy of the trigger.
   * `'auto'` leaves width alone so the panel sizes to its content and its own CSS `min-width`;
   * right for a menu, whose trigger may be a 28px icon button.
   */
  width?: 'anchor' | 'auto'
  /** `'end'` aligns the panel's RIGHT edge to the anchor's, for a right-aligned menu */
  align?: 'start' | 'end'
  /** gap between anchor and panel */
  offset?: number
}

/**
 * Fixed-position coordinates for a panel portaled to `<body>`.
 *
 * WHY PORTAL AT ALL: an absolutely-positioned panel is clipped by any ancestor that scrolls or
 * hides overflow. Measured 2026-08-25 — `.nds-modal` is `overflow: hidden` and `.nds-modal-b` is
 * `overflow-y: auto`, so every DS dropdown opened inside a DS Modal was cut off at the dialog
 * edge, and the same happened inside every grid. `HoverCard` already portals for exactly this
 * reason; this puts the other four on the same footing instead of a fifth bespoke fix.
 *
 * Vertically (FR-9, `popoverPlacement.ts`): below when the panel fits below; else above when it fits
 * above (its top edge pinned, as before); else on the LARGER side, never past the screen's foot or
 * top — there, above, its foot sits on the anchor (a `.nds-menu` by its top at `anchor − room`, any
 * other panel by its bottom edge). The room on the chosen side is published as `--nds-popover-room`
 * (0 or more). Horizontally it stays tied to its anchor:
 * left-aligned by default, right-aligned to the anchor when left-aligning would overflow, and clamped
 * to the viewport only when neither fits (D18). Re-measures on scroll (capturing, so inner scroll
 * containers count) and on resize.
 */
export function usePopoverPosition(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  options: PopoverPositionOptions = {},
) {
  const { width = 'anchor', align = 'start', offset = 4 } = options
  const popRef = useRef<HTMLDivElement>(null)
  // Off-screen until measured, so the panel never paints at the wrong place for one frame.
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', top: -9999, left: -9999 })

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect()
      if (!a) return
      const panel = popRef.current
      const p = panel?.getBoundingClientRect()
      // The one panel class whose only height cap is the room (`max-height: var(--nds-popover-room, none)`).
      const readsRoom = !!panel?.classList.contains('nds-menu')
      // FR-9 — what the panel NEEDS, not the height it is capped at: after its first placement a
      // `.nds-menu` is already capped at the room, so its drawn height is the cap (scroll, resize and
      // the next open all decided on it). `panelNeed` reads the content's height only for a panel
      // whose ONLY cap is the room: `.nds-menu` (Menu, SuggestField). A Listbox, MultiSelect or
      // picker keeps its drawn height even when the room equals its own cap (review S1: it jumped
      // sides on every scroll).
      const ph = panel && p
        ? panelNeed({
            height: p.height,
            scrollHeight: panel.scrollHeight,
            frameY: panel.offsetHeight - panel.clientHeight,
            maxHeight: pxOrNull(window.getComputedStyle(panel).maxHeight),
            room: pxOrNull(panel.style.getPropertyValue('--nds-popover-room')),
            readsRoom,
          })
        : 0
      // 🔴 The clamp must use the width the panel will RENDER at. That was the 2026-09-01 bug: the
      // hook set `width: a.width` AFTER measuring, so `place()` clamped on the natural width and
      // then painted a narrower panel — measured 76.3px adrift on the studio's locale Listbox, and
      // only ever near the right edge, because that is the only place the clamp fires.
      // D18 — the panel is sized by CSS now, not by this hook: `'anchor'` mode emits `min-width`
      // (below) and the stylesheet caps it with `--nds-popover-max-w`, so the rendered width is
      // `clamp(anchor, content, 320)` and the browser computes it. That makes `p.width` the width
      // the panel will ACTUALLY have at the moment we measure it — which is exactly what the
      // earlier `width: a.width` broke, and why this clamp had to be told the anchor's width
      // instead. `Math.max` still guards the first frame, when the panel has no `min-width` yet
      // and may measure narrower than its anchor.
      const pw = width === 'anchor' ? Math.max(a.width, p?.width ?? 0) : (p?.width ?? a.width)
      const vw = window.innerWidth
      // FR-9 — the height a fixed panel is placed in: `clientHeight` leaves out a horizontal scroll
      // bar, which `innerHeight` counts. A `bottom` is measured from the edge above that bar, so with
      // `innerHeight` a panel above floated ~15 px over its trigger, and the room below was over-counted.
      const vh = document.documentElement.clientHeight || window.innerHeight
      const m = POPOVER_EDGE

      // FR-9 — below if it fits; else above if it fits; else the larger side (a tie: below). The
      // office order's "More ▾" (~716 px; 322 below, 428 above at 1440 × 810) stayed below before.
      const vertical = placeVertical({ anchorTop: a.top, anchorBottom: a.bottom, need: ph, viewportHeight: vh, offset, edge: m, readsRoom })

      // 🔴 HORIZONTAL PLACEMENT IS ANCHOR-PINNED, NOT WIDTH-DERIVED. A right-aligned panel used to
      // be placed as `left = a.right - pw`, which is only correct while `pw` equals the width the
      // panel finally renders at. D18 made the width content-driven (`min-width` + a CSS cap), so
      // `pw` became an ESTIMATE — and UX.1 measured the consequence within the hour: the locale
      // panel rendered 200px where the estimate said 210, its left edge unchanged and its right
      // edge 10px short of its trigger at all three widths. A width-only check passes that; only
      // the anchoring assertion catches it.
      // Pinning `right` to the anchor's right edge removes the dependency entirely: whatever the
      // panel ends up measuring, that edge is where it was asked to be. `pw` now only DECIDES the
      // branch, where being a few px out changes which alignment is chosen, never how well it
      // lands.
      const horizontal: CSSProperties =
        align === 'end'
          ? { right: Math.max(m, vw - a.right) }
          : a.left + pw <= vw - m
            ? { left: Math.max(m, a.left) }
            : a.right - pw >= m
              ? { right: Math.max(m, vw - a.right) }
              : { right: m }

      setStyle({
        position: 'fixed',
        // The top edge is pinned below, and above when the whole panel fits there (a DateField's ‹ ›
        // stay put when the next month has a week row more or less: review S2), and for a `.nds-menu`
        // capped above (top = anchor − offset − room, no screen height in it: review N9). Any other
        // panel capped above has its bottom edge pinned to the anchor. `top: 'auto'` inline, because
        // `.nds-dp-pop` sets its own `top`.
        ...(vertical.pin === 'top' ? { top: vertical.top } : { top: 'auto', bottom: vertical.bottom }),
        ...horizontal,
        // 🔴 `minWidth`, never `width`. D18: the panel must be at least as wide as its trigger and
        // as wide as its longest label needs, capped by `--nds-popover-max-w`. A fixed `width`
        // made the panel ignore its own content — the Owner's "too long in a single cell" is the
        // same defect seen from the other end, a label clipped inside a box sized for something
        // else. `min-width` states the floor and lets the content and the cap do the rest.
        ...(width === 'anchor' ? { minWidth: a.width } : {}),
        /* SHEET-VIEWS P2 (2026-09-26) — "let it scroll" needs a height to scroll WITHIN. The room on the
           chosen side is published as a variable, not as `maxHeight`, so a panel with its own CSS cap
           keeps it; a panel opts in with `max-height: var(--nds-popover-room)` (`.nds-menu`). Measured:
           the sheet's views menu grew to 756px under a 906px viewport and its last item, Delete…, sat
           33px below the fold.
           FR-9 — the room on the chosen side, floored at 0. It was floored at 120px: a trigger within
           ~132px of the foot got room it did not have, and the menu ran past the foot. */
        ['--nds-popover-room' as string]: `${vertical.room}px`,
      } as CSSProperties)
    }
    place()
    // capture phase: a scroll inside a grid or a modal body does not bubble to window
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, anchorRef, width, align, offset])

  return { popRef, style }
}
