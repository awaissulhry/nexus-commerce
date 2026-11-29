'use client'

import type { ChatRecord } from './chat-door'

/**
 * owr-b-3 — SLOT. Owner: S1 (owr-s1-1 builds the read, owr-s1-4 replaces this file's body; nothing else changes here). The number of
 * new chat messages for the office person:
 *   - `'all'`: every chat the person is in (the top bar's Chat, OfficeChatButton);
 *   - a record: that record's chat (a record band whose chat target is `panel`: "Chat · 2 new");
 *   - null: not asked (the band's chat is the docked thread, which counts its own) — the hook reads nothing.
 * null back = not read yet or not known: the button shows no number, never 0. The read must keep the order wall (#2209) and the brand
 * wall: a chat the person may not open is never counted.
 */
export type ChatCountScope = 'all' | ChatRecord | null

export function useChatCount(_scope: ChatCountScope): number | null {
  // STUB until owr-s1-4: no read yet, so no number.
  return null
}
