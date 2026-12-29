'use client'

import { useLayoutEffect } from 'react'

/**
 * A part of a page says on `<html>` that it is there, while it is there: `<PageMark is="foot-bar" />` beside a bar at the foot, and the rules in
 * `page-marks.css` read `:root[data-page-foot-bar]`. Never `:root:has(…)`: the browser asked that question again at every change anywhere
 * (scripts/check-css-has-ratchet.mjs). It draws nothing. Several of one kind count as one, until the last is gone.
 *
 *   blue-states   "OK", "Live" and "Sent" are blue on this page (the shared frame draws them green for the fulfillment pages)
 *   foot-bar      a bar with buttons stands at the foot: a message stands above it
 *   messages      the write box stands at the foot: a message stands over the end of the list
 */
export type PageMarkName = 'blue-states' | 'foot-bar' | 'messages'

const held = new Map<PageMarkName, number>()

export function markPage(root: Pick<HTMLElement, 'toggleAttribute'>, mark: PageMarkName): () => void {
  const tell = (by: 1 | -1) => {
    const now = (held.get(mark) ?? 0) + by
    held.set(mark, now)
    root.toggleAttribute(`data-page-${mark}`, now > 0)
  }
  tell(1)
  return () => tell(-1)
}

export function PageMark({ is }: { is: PageMarkName }) {
  useLayoutEffect(() => markPage(document.documentElement, is), [is])
  return null
}
