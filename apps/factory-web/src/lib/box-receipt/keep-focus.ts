'use client'

import { useEffect, useRef, type RefObject } from 'react'

/** The parts of a page's elements this reads (a test passes its own). */
interface Focusable {
  focus: (options?: { preventScroll?: boolean }) => void
  readonly dataset: { readonly [key: string]: string | undefined }
}
export interface FocusRoot {
  querySelectorAll: (selector: string) => Iterable<unknown>
}

/** Where the focus goes after a press: the button that stands in the pressed one's place (`data-box-act`), else what says the result. */
export function focusAfterPress(root: FocusRoot, key: string): Focusable | null {
  const acts = [...root.querySelectorAll('[data-box-act]')] as Focusable[]
  return acts.find((entry) => entry.dataset.boxAct === key) ?? ([...root.querySelectorAll('[data-box-result]')] as Focusable[])[0] ?? null
}

/**
 * A press on a box replaces its button (held while it saves, then "Undo" or none), and the browser drops the focus with it. This puts it
 * back until the save is over, and only when it was dropped: a person who moved on keeps their place.
 */
export function useKeptFocus<Root extends HTMLElement>(busy: string | null): { readonly root: RefObject<Root | null>; readonly pressed: (key: string) => void } {
  const root = useRef<Root>(null)
  const key = useRef<string | null>(null)
  const saving = useRef(false)
  useEffect(() => {
    if (key.current === null || !root.current) return
    if (document.activeElement === null || document.activeElement === document.body) focusAfterPress(root.current, key.current)?.focus({ preventScroll: true })
    if (busy === null && saving.current) key.current = null
    saving.current = busy !== null
  })
  return {
    root,
    pressed: (next) => {
      key.current = next
    },
  }
}
