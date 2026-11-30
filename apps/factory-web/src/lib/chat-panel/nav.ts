import { createContext, useContext } from 'react'
import type { ChatDoor } from './door'
import type { ChatTarget } from './model'
import type { ChatView } from './state'

/**
 * owr-s1-4 — the panel's navigation, for the slots (web B's group info, profiles, search; S5's floor page): what the panel shows and how
 * to move. `ChatPanel` provides it around every view; null outside a panel.
 */
export interface ChatNav {
  readonly view: ChatView
  readonly door: ChatDoor
  readonly openChat: (chat: ChatTarget) => void
  readonly openInfo: () => void
  readonly openPerson: (faceKey: string) => void
  readonly openFind: () => void
  /** owr-s1-7: the list (a person's "All messages of …" shows the list search there). */
  readonly openList: () => void
  readonly back: () => void
  readonly close: () => void
  /** Reads the list again (after a group was made, renamed or deleted, a person added). */
  readonly refresh: () => void
  /** The list head's New group is pressed (its form shows under the head). */
  readonly newGroup: boolean
  readonly setNewGroup: (open: boolean) => void
}

export const ChatNavContext = createContext<ChatNav | null>(null)

export function useChatNav(): ChatNav | null {
  return useContext(ChatNavContext)
}
