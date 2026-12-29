'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { useSaidAtFoot } from './said-at-foot'

/**
 * Where the word after an act stands. A word that only says "it is done" is said at the foot of the page (./said-at-foot) and goes by itself. Every other
 * word (a refusal, one that names what is left to do, one with a link or with lines) stays on the page until it is closed, and comes into sight when it
 * comes: a person who has scrolled down does not see the top.
 */
export const onlyDone = (notice: { readonly tone: string; readonly link?: unknown; readonly href?: unknown; readonly lines?: readonly unknown[] | undefined }): boolean =>
  notice.tone === 'success' && !notice.link && !notice.href && !(notice.lines && notice.lines.length > 0)

/** `children` is the line as the page draws it; `words` what it says; `onSaid` takes it away (without it, a page that only shows, the line stays). */
export function ActNotice({ words, done, onSaid, children }: { readonly words: string; readonly done: boolean; readonly onSaid: (() => void) | undefined; readonly children: ReactNode }) {
  const foot = done && onSaid !== undefined
  useSaidAtFoot(foot ? words : null, onSaid)
  const at = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!foot) at.current?.scrollIntoView({ block: 'nearest' })
  }, [foot, words])
  return foot ? null : <div ref={at}>{children}</div>
}
