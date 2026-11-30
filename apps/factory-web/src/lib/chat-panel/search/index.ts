import type { ReactElement } from 'react'
import type { ChatSlotProps } from '../index'
import type { ConversationRow } from '../model'

// web B: owr-s1-7 — replace these stub bodies (and add files beside this one); never cp/slots.ts.

/**
 * owr-s1-4 SLOT (web B owns this folder) — search and mentions (prototype chat.js `chatSearchBar`, `chatResults`, the row's yellow @, the
 * composer's @ list). `ChatSearch` draws under the list head (`inChat` false) and, in a chat, replaces the feed while the view is `find`;
 * `useChatSearchOpen()` says the list search holds a query (its results then replace the Show tabs and rows); `MentionBadge` sits after a
 * row's preview; `MentionPicker` is the composer's @ list. While `SEARCH_BUILT` is false the heads draw no Search door.
 */
export const SEARCH_BUILT: boolean = false

export function ChatSearch(_props: ChatSlotProps & { readonly inChat: boolean }): ReactElement | null {
  return null
}

export function MentionBadge(_props: ChatSlotProps & { readonly row: ConversationRow }): ReactElement | null {
  return null
}

export function MentionPicker(_props: ChatSlotProps): ReactElement | null {
  return null
}

/** The list search holds a query (or a kind, or a person): its results replace the tabs and the rows. The stub: never. */
export function useChatSearchOpen(): boolean {
  return false
}
