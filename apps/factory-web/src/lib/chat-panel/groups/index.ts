import type { ReactElement } from 'react'
import type { ChatSlotProps } from '../index'
import type { ConversationRow } from '../model'

// web B: owr-s1-6 — replace these stub bodies (and add files beside this one); never cp/slots.ts.

/**
 * owr-s1-4 SLOT (web B owns this folder) — New group (prototype chat.js `chatList`: the list head's "New group", the form under the head:
 * the office's Customer select, the name + Start, "Who is in it?", the lock note). The panel draws `NewGroupButton` in the list head only
 * while `GROUPS_BUILT` is true (a button that opens nothing would be a dead button), and `NewGroupForm` under the head while the button
 * is pressed (`useChatNav().newGroup`). Never on the floor door.
 */
export const GROUPS_BUILT: boolean = false

export function NewGroupButton(_props: ChatSlotProps): ReactElement | null {
  return null
}

export function NewGroupForm(_props: ChatSlotProps & { readonly onDone: (row?: ConversationRow) => void }): ReactElement | null {
  return null
}
