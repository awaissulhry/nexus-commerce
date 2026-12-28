'use client'

import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { USES } from './keepTop'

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
  /**
   * For a list that opens, with or without a search field: while a person types, the list gets shorter and narrower, and
   * the panel keeps the width and, above its anchor, the height it had. So the field stays where it is. It still grows, with
   * options that come later or with bigger letters.
   */
  hold?: boolean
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
 * Flips above the anchor only when there is no room below AND genuine room above — never into a
 * worse position. Horizontally it stays tied to its anchor: left-aligned by default, right-aligned
 * to the anchor when left-aligning would overflow, and clamped to the viewport only when neither
 * fits (D18). Re-measures on scroll (capturing, so inner scroll containers count) and on resize.
 */
export function usePopoverPosition(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  options: PopoverPositionOptions = {},
) {
  const { width = 'anchor', align = 'start', offset = 4, hold = false } = options
  const popRef = useRef<HTMLDivElement>(null)
  // Off-screen until measured, so the panel never paints at the wrong place for one frame.
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', top: -9999, left: -9999 })

  useLayoutEffect(() => {
    if (!open) return
    // `hold`: the biggest the panel was since a person used it, and the side it stands on. Until the first press or key
    // nothing is written, so an open list looks as it would without it.
    const most = { width: 0, height: 0 }
    let above = false, room = 0, bar = false
    const kept = (anchorWidth: number): CSSProperties => most.height
      ? { minWidth: Math.max(width === 'anchor' ? anchorWidth : 0, Math.min(most.width, window.innerWidth - 16)), minHeight: above ? Math.min(most.height, room) : undefined, scrollbarGutter: bar ? 'stable' : undefined }
      : {}
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect()
      if (!a) return
      const p = popRef.current?.getBoundingClientRect()
      const ph = Math.max(most.height, p?.height ?? 0)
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
      const pw = Math.max(most.width, width === 'anchor' ? Math.max(a.width, p?.width ?? 0) : (p?.width ?? a.width))
      const vw = window.innerWidth
      const vh = window.innerHeight
      const m = 8

      let top = a.bottom + offset
      const under = vh - m - top, over = a.top - offset - m
      const stay = most.height > 0 && !!popRef.current?.querySelector<HTMLInputElement>('.nds-combo-search input')?.value
      // flip up when it fits there, or when it fits on neither side and there is more room above — else stay put and let it scroll
      // (a list, `hold`: while a person types it stays on its side)
      if (!stay) above = top + ph > vh - m && (over > ph || over > under)
      room = above ? over : under
      if (above) top = a.top - offset - Math.min(ph, over)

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
      // A right-aligned panel that is wider than the room left of its anchor's right edge stood half outside the window (25 December
      // 2026, the business switch on a phone): then it takes the anchor's left edge, and when that does not fit either, the window's.
      const horizontal: CSSProperties =
        align === 'end'
          ? a.right - pw >= m
            ? { right: Math.max(m, vw - a.right) }
            : { left: a.left + pw <= vw - m ? Math.max(m, a.left) : m }
          : a.left + pw <= vw - m
            ? { left: Math.max(m, a.left) }
            : a.right - pw >= m
              ? { right: Math.max(m, vw - a.right) }
              : { right: m }

      setStyle({
        position: 'fixed',
        top,
        ...horizontal,
        // 🔴 `minWidth`, never `width`. D18: the panel must be at least as wide as its trigger and
        // as wide as its longest label needs, capped by `--nds-popover-max-w`. A fixed `width`
        // made the panel ignore its own content — the Owner's "too long in a single cell" is the
        // same defect seen from the other end, a label clipped inside a box sized for something
        // else. `min-width` states the floor and lets the content and the cap do the rest.
        ...(width === 'anchor' ? { minWidth: a.width } : {}),
        ...kept(a.width),
        /* SHEET-VIEWS P2 (2026-09-26) — "let it scroll" needs a height to scroll WITHIN. The room on the
           chosen side is published as a variable, not as `maxHeight`, so a panel with its own CSS cap
           keeps it; a panel opts in with `max-height: var(--nds-popover-room)` (`.nds-menu`). Measured:
           the sheet's views menu grew to 756px under a 906px viewport and its last item, Delete…, sat
           33px below the fold. */
        ['--nds-popover-room' as string]: `${Math.max(120, Math.floor(room))}px`,
      } as CSSProperties)
    }
    place()
    const panel = hold ? popRef.current : null
    const size = () => {
      const p = panel!.getBoundingClientRect(), grew = p.width > most.width + 0.5 || p.height > most.height + 0.5
      if (grew) { most.width = Math.max(most.width, p.width); most.height = Math.max(most.height, p.height) }
      return grew
    }
    const use = () => {
      const a = anchorRef.current?.getBoundingClientRect()
      if (most.height || !a) return
      // a list that scrolls keeps the room of its scroll bar too, also when what is left needs none
      bar = panel!.offsetWidth - panel!.clientWidth > 4
      size(); setStyle((s) => ({ ...s, ...kept(a.width) }))
      grows?.observe(panel!)
    }
    // Used, and then bigger (options came, or the letters grew): it is placed again. Smaller: nothing, that is what it holds.
    const grows = panel && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (size()) place() }) : null
    for (const e of USES) panel?.addEventListener(e, use, true)
    // capture phase: a scroll inside a grid or a modal body does not bubble to window
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      grows?.disconnect()
      for (const e of USES) panel?.removeEventListener(e, use, true)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      // Shut: what it held is gone, so the next opening measures the panel in its own size.
      if (most.height) setStyle(({ minHeight: _height, scrollbarGutter: _bar, minWidth: _width, ...s }) => (width === 'anchor' ? { ...s, minWidth: anchorRef.current?.getBoundingClientRect().width } : s))
    }
  }, [open, anchorRef, width, align, offset, hold])

  return { popRef, style }
}
