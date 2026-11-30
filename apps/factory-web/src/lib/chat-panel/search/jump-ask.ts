'use client'

import { useEffect, useRef } from 'react'

/**
 * owr-s1-7 step 7.1 — "a hit opens its chat AT the message": the search asks, the thread of that chat jumps. The panel's nav opens a chat
 * (no message), so the search leaves its ask here; the chat's thread (the office's docked thread, the portal's PortalThread) takes it
 * once its feed is read and runs the jump it already has (lib/record-thread/jump.ts: older pages read until the message is there, then
 * centred and lit). One ask at a time, for one chat; a thread of another record never takes it. Pure module state + one hook.
 */

export interface JumpAsk {
  /** The chat's record (`SalesOrder` / `PortalOrderRequest` / `Party` / `ChatGroup` and its id). */
  readonly type: string
  readonly id: string
  readonly messageId: string
}

let pending: JumpAsk | null = null
const listeners = new Set<() => void>()

/** The search asks: open this chat's thread at this message. */
export function askJump(ask: JumpAsk): void {
  pending = ask
  for (const listener of [...listeners]) listener()
}

/** The ask for this record, taken once (null: none, or another record's). */
export function takeJump(record: { readonly type: string; readonly id: string }): string | null {
  if (!pending || pending.type !== record.type || pending.id !== record.id) return null
  const messageId = pending.messageId
  pending = null
  return messageId
}

/**
 * For a thread host: once its feed is `ready`, the ask for its record (now, or when it comes) runs `jump(messageId)` — the host's own
 * jump (DockedOfficeThread `jumpInView`, PortalThread `jumpTo`).
 */
export function useJumpAsk(record: { readonly type: string; readonly id: string }, ready: boolean, jump: (messageId: string) => unknown): void {
  const latest = useRef({ record, ready, jump })
  latest.current = { record, ready, jump }
  useEffect(() => {
    const tryTake = () => {
      const now = latest.current
      if (!now.ready) return
      const messageId = takeJump(now.record)
      if (messageId) void now.jump(messageId)
    }
    tryTake()
    listeners.add(tryTake)
    return () => {
      listeners.delete(tryTake)
    }
  }, [record.type, record.id, ready])
}
