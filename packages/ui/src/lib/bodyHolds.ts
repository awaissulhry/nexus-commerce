'use client'

/**
 * What the page holds, said on `<body>`: a light-pinned shell (`.h10-shell`), a section that follows the theme
 * (`.nds-theme-responsive`), an area with a phone bottom bar. The colour tokens of everything that opens at
 * `document.body` — a menu, a dialog, a toast — hang on the first two, and the Ask AI button, which stands outside the
 * page, on the third, so the rules read them on the body itself:
 *
 *   body[data-nds-has-h10-shell]                       the light pin (the app's shared-shell.css)
 *   .dark body[data-nds-has-theme-responsive]          the dark tokens again (the generated tokens*.css)
 *   body[data-nds-has-bottombar] .nds-fab              the button rides above the bar (patterns.css)
 *   body[data-nds-has-window], [data-nds-has-detail]   a message stands beside an open window, not on it (components.css)
 *
 * WHY not `body:has(.h10-shell)`, as they were written until 2026-12-24: every element that came or went anywhere on the
 * page made the browser work out the body's style again, and in dark mode that is some four hundred colour values.
 * Measured on a page with a big table, after the grid's own `:has()` rules were gone, in dark mode: 3.8 s of style work
 * while the page opened, 1.8 s without the first two; at phone width 6 s, 0.8 s without the third.
 *
 * The app's shell calls `useBodyHolds()` once. It sees what `:has()` saw, whoever draws the element or changes its class,
 * and it writes before the browser paints. The server writes nothing: there the page is light, and the pin's values are
 * the light values.
 */
import { useLayoutEffect } from 'react'

export const BODY_HOLDS = {
  '.h10-shell': 'data-nds-has-h10-shell',
  '.nds-theme-responsive': 'data-nds-has-theme-responsive',
  '.nds-area-frame.has-bottombar': 'data-nds-has-bottombar',
  '.nds-backdrop, .nds-drawer-bd': 'data-nds-has-window',
  '.nds-backdrop.detail': 'data-nds-has-detail',
} as const

const HOLDER = Object.keys(BODY_HOLDS).join(', ')

/** Can this change have brought, or changed, one of them? (What LEFT is seen on the ones already known.) */
export function mayHold(record: Pick<MutationRecord, 'type' | 'target' | 'addedNodes'>, known: readonly Element[]): boolean {
  const target = record.target as Element
  if (record.type === 'attributes') return known.includes(target) || target.matches(HOLDER)
  // A table draws thousands of cells and never a shell.
  if (target.closest('.ag-root-wrapper')) return false
  return Array.from(record.addedNodes).some((node) => node.nodeType === 1 && ((node as Element).matches(HOLDER) || (node as Element).querySelector(HOLDER) !== null))
}

/** Say it on the body now, and after every change, until the returned stop. */
export function watchBodyHolds(body: HTMLElement): () => void {
  let known: Element[] = []
  const say = () => {
    known = Array.from(body.querySelectorAll(HOLDER))
    for (const [holder, mark] of Object.entries(BODY_HOLDS)) {
      const on = known.some((el) => el.matches(holder))
      if (on !== body.hasAttribute(mark)) body.toggleAttribute(mark, on)
    }
  }
  const observer = new MutationObserver((records) => {
    if (known.some((el) => !body.contains(el)) || records.some((record) => mayHold(record, known))) say()
  })
  observer.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  say()
  return () => {
    observer.disconnect()
    for (const mark of Object.values(BODY_HOLDS)) body.removeAttribute(mark)
  }
}

export function useBodyHolds(): void {
  useLayoutEffect(() => watchBodyHolds(document.body), [])
}
