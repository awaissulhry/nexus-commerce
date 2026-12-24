'use client'

import { useEffect, useRef } from 'react'

/**
 * A page begins a message for the person ("We paid: 118."): it opens the chat and leaves the words here; that chat's box takes them once it is read — only
 * into an empty box, and never sent by itself: the person reads them and presses Send. One at a time, for one chat; another chat never takes them.
 * `typed`: words the person typed themselves in another chat. They are never dropped: they stand after what is in the box, once (`withBegun`).
 */
export interface BegunText {
  readonly type: string
  readonly id: string
  readonly text: string
  readonly typed?: boolean
}

/** The box's words with the begun ones. */
export const withBegun = (now: string, begun: Pick<BegunText, 'text' | 'typed'>): string => (now.trim() === '' ? begun.text : begun.typed && !now.includes(begun.text.trim()) ? `${now.trimEnd()}\n${begun.text}` : now)

let pending: BegunText | null = null
const listeners = new Set<() => void>()

export function beginText(begun: BegunText): void {
  pending = begun.text.trim() === '' ? null : begun
  for (const listener of [...listeners]) listener()
}

/** What is begun for this chat, taken once (null: none, or another chat's). */
export function takeBegun(record: { readonly type: string; readonly id: string }): BegunText | null {
  if (!pending || pending.type !== record.type || pending.id !== record.id) return null
  const begun = pending
  pending = null
  return begun
}

export const takeBegunText = (record: { readonly type: string; readonly id: string }): string | null => takeBegun(record)?.text ?? null

/** For a box: once its chat is `ready`, the words begun for it (now, or when they come). */
export function useBegunText(record: { readonly type: string; readonly id: string }, ready: boolean, put: (begun: BegunText) => void): void {
  const latest = useRef({ record, ready, put })
  latest.current = { record, ready, put }
  useEffect(() => {
    const take = () => {
      if (!latest.current.ready) return
      const begun = takeBegun(latest.current.record)
      if (begun) latest.current.put(begun)
    }
    take()
    listeners.add(take)
    return () => void listeners.delete(take)
  }, [record.type, record.id, ready])
}
