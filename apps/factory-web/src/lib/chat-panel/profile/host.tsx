'use client'

import { createContext, useContext, type ReactNode } from 'react'
import type { ChatPicture } from '../model'

/**
 * owr-s1-6 — what the HOST of the chat panel knows and web A's slot props (`ChatSlotProps = { door, chat?, api }`) do not carry: the
 * reader's right to make a group (the list head's New group), the office owner's link to People by customer, the group photo's upload
 * (a PHOTO file of the group's record: the files routes, not the chat port) and the group delete window (owr-s1-5's `GroupDeleteWindow`).
 * The office and portal containers provide it around the panel (`chatPeopleHostOf`, ./host-of.ts — one line each, build/notes/owr-s1-6.md).
 * Without a provider every extra is off: no New group, no link, no "Load a photo…", no "Delete the group" (no door to nothing).
 */

/** What the delete window needs (prototype modal `deltopic`: picture, name, messages, people). */
export interface GroupDeleteAsk {
  readonly groupId: string
  /** The group's version (DELETE …?version=); null when this tab has not seen one (the window reads it, or the server says stale). */
  readonly version: number | null
  readonly name: string
  readonly people: number
  readonly picture: ChatPicture
}

export interface ChatPeopleHost {
  /** BASE rights: office `threads.groups.manageOwn` / `threads.groups.manage`, portal `portal.chatGroups.manage`. */
  readonly mayMakeGroups: boolean
  /** The office owner's link under the add box (`roles.assign`); null elsewhere. */
  readonly peopleByCustomerHref: string | null
  /** A photo as the group's picture: uploads it as a PHOTO file of the group's record and answers its id; null: no photo door. */
  readonly uploadGroupPhoto: ((groupId: string, file: File) => Promise<string>) | null
  /** Draws owr-s1-5's group delete window; null until it lands (then "Delete the group" is not offered). */
  readonly renderDeleteGroup: ((ask: GroupDeleteAsk & { readonly onClose: () => void; readonly onDeleted: () => void }) => ReactNode) | null
}

export const NO_PEOPLE_HOST: ChatPeopleHost = Object.freeze({ mayMakeGroups: false, peopleByCustomerHref: null, uploadGroupPhoto: null, renderDeleteGroup: null })

export const ChatPeopleHostContext = createContext<ChatPeopleHost>(NO_PEOPLE_HOST)

export function useChatPeopleHost(): ChatPeopleHost {
  return useContext(ChatPeopleHostContext)
}

export function ChatPeopleHostProvider({ value, children }: { readonly value: ChatPeopleHost; readonly children?: ReactNode }) {
  return <ChatPeopleHostContext.Provider value={value}>{children}</ChatPeopleHostContext.Provider>
}
