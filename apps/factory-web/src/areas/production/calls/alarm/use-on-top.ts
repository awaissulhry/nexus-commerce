'use client'

import { useEffect, useState } from 'react'

/** The class of the page's own window (view/HurtScreenView.tsx). */
export const HURT_WINDOW = 'fw-hurt-screen'

/**
 * The page "Someone is hurt" lies over every other window, also over one that opens after it: whoever says "I am coming" to one call gets that
 * call's own window, and a second person who is hurt must not lie behind it. The last window opened is on top, and it makes everything under it
 * `inert`: when that happens to the page, it opens anew. The number is the `key` of its view.
 */
export function useOnTop(shown: boolean): number {
  const [opened, setOpened] = useState(0)
  useEffect(() => (shown ? watchCovered(() => setOpened((times) => times + 1)) : undefined), [shown])
  return opened
}

/** Calls `covered` each time another window lies over the page. */
export function watchCovered(covered: () => void): () => void {
  const watch = new MutationObserver(() => {
    if (document.querySelector(`.${HURT_WINDOW}`)?.closest('[inert]')) covered()
  })
  watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['inert'] })
  return () => watch.disconnect()
}
