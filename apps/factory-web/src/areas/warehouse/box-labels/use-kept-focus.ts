import { useLayoutEffect, useRef, type FocusEvent } from 'react'

/**
 * The keyboard's place while a button waits: the design system draws a held button (busy, nothing to save) inside its hint, so the
 * element with the focus is taken out and a new one drawn, and a printed label takes its button away. The focus then goes to the
 * button's new element (by its id), or to the first of `instead` that is on the page. A person who moved on is left where they are.
 */
export function useKeptFocus(instead: readonly string[] = []) {
  const last = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!last.current) return
    last.current = keptFocus(last.current, document, instead)
  })
  return {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      last.current = event.target
    },
    // Not called for an element taken out of the page. A window that opens over this one (the PDF) leaves the focus on its element.
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (document.activeElement !== event.target) last.current = null
    },
  }
}

/** The element that holds the focus now, after giving it back where its element was taken out; null: it is somewhere else. */
export function keptFocus(last: HTMLElement, page: Pick<Document, 'activeElement' | 'body' | 'getElementById'>, instead: readonly string[]): HTMLElement | null {
  if (last.isConnected) return last
  if (page.activeElement && page.activeElement !== page.body) return null
  for (const id of [last.id, ...instead]) {
    const element = id ? page.getElementById(id) : null
    if (!element) continue
    element.focus()
    return element
  }
  return null
}
