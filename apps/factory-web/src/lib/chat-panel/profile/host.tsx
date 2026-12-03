'use client'

import { createContext, useContext, type ReactNode } from 'react'

/**
 * owr-s1-6 — what the HOST of the chat panel knows and web A's slot props (`ChatSlotProps = { door, chat?, api }`) do not carry: the
 * reader's right to make a group (the list head's New group), the office owner's link to People by customer and the group photo's upload
 * (a PHOTO file of the group's record: the files routes, not the chat port). owr-s1-7b: the group delete window is no host extra any
 * more — the chat info opens owr-s1-5's `GroupDeleteWindow` itself (it calls the door's port).
 * The office and portal containers provide it around the panel (`chatPeopleHostOf`, ./host-of.ts — one line each, build/notes/owr-s1-6.md).
 * Without a provider every extra is off: no New group, no link, no "Load a photo…" (no door to nothing).
 */

export interface ChatPeopleHost {
  /** BASE rights: office `threads.groups.manageOwn` / `threads.groups.manage`, portal `portal.chatGroups.manage`. */
  readonly mayMakeGroups: boolean
  /** New group's "Who is in it?": the office's group makers, the portal's buyer (owr-s1-c5: anyone else starts a group alone). */
  readonly mayPickPeople: boolean
  /** The office owner's link under the add box (`roles.assign`); null elsewhere. */
  readonly peopleByCustomerHref: string | null
  /** A photo as the group's picture: uploads it as a PHOTO file of the group's record and answers its id; null: no photo door. */
  readonly uploadGroupPhoto: ((groupId: string, file: File) => Promise<string>) | null
}

export const NO_PEOPLE_HOST: ChatPeopleHost = Object.freeze({ mayMakeGroups: false, mayPickPeople: false, peopleByCustomerHref: null, uploadGroupPhoto: null })

export const ChatPeopleHostContext = createContext<ChatPeopleHost>(NO_PEOPLE_HOST)

export function useChatPeopleHost(): ChatPeopleHost {
  return useContext(ChatPeopleHostContext)
}

export function ChatPeopleHostProvider({ value, children }: { readonly value: ChatPeopleHost; readonly children?: ReactNode }) {
  return <ChatPeopleHostContext.Provider value={value}>{children}</ChatPeopleHostContext.Provider>
}
