'use client'

import { useOfficeChatCount } from '../../../areas/_shared/chat-panel/OfficeChatPanel'

/**
 * owr-b-3 SLOT → owr-s1-4: the number of new messages in every chat the office person is in (`GET /chat/count`, S1-contract § 2; read by
 * the chat panel's host, re-read on the live thread changes): the top bar's Chat (OfficeChatButton) draws it as a red count ("99+" above
 * 99; the server's `capped` shows "99+"). null = not read yet or not known: no number, never 0. The read keeps the order wall (#2209)
 * and the brand wall: a chat the person may not open is never counted.
 */
export function useChatCount(): number | null {
  return useOfficeChatCount()
}
