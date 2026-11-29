'use client'

/**
 * owr-b-3 — SLOT. Owner: S1 (owr-s1-1 builds the read `GET /chat/count`, owr-s1-4 replaces this file's body, e.g. from its panel's own
 * state; nothing else changes here). The number of new messages in every chat the office person is in: the top bar's Chat
 * (OfficeChatButton) draws it as a red count ("99+" above 99). null = not read yet or not known: no number, never 0. The read keeps the
 * order wall (#2209) and the brand wall: a chat the person may not open is never counted. (A record band's "Chat · n new" is the record's
 * own conversation, counted by its thread: RecordFrame `reportNew`.)
 */
export function useChatCount(): number | null {
  // STUB until owr-s1-4: no read yet, so no number.
  return null
}
