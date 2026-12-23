'use client'

import { useEffect, useRef } from 'react'

/**
 * A page begins a message for the person ("We paid: 118."): it opens the chat and leaves the words here; that chat's box takes them once it is read — only
 * into an empty box, and never sent by itself: the person reads them and presses Send. One at a time, for one chat; another chat never takes them.
 */
export interface BegunText {
  readonly type: string
  readonly id: string
  readonly text: string
}

let pending: BegunText | null = null
const listeners = new Set<() => void>()

export function beginText(begun: BegunText): void {
  pending = begun.text.trim() === '' ? null : begun
  for (const listener of [...listeners]) listener()
}

/** The words for this chat, taken once (null: none, or another chat's). */
export function takeBegunText(record: { readonly type: string; readonly id: string }): string | null {
  if (!pending || pending.type !== record.type || pending.id !== record.id) return null
  const { text } = pending
  pending = null
  return text
}

/** For a box: once its chat is `ready`, the words begun for it (now, or when they come). */
export function useBegunText(record: { readonly type: string; readonly id: string }, ready: boolean, put: (text: string) => void): void {
  const latest = useRef({ record, ready, put })
  latest.current = { record, ready, put }
  useEffect(() => {
    const take = () => {
      if (!latest.current.ready) return
      const text = takeBegunText(latest.current.record)
      if (text !== null) latest.current.put(text)
    }
    take()
    listeners.add(take)
    return () => void listeners.delete(take)
  }, [record.type, record.id, ready])
}
