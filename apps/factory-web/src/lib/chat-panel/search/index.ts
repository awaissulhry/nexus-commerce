import type { ReactElement } from 'react'
import type { ChatSlotProps } from '../index'

// web B: owr-s1-7 — the search slot, built (owr-s1-4's stub body replaced; cp/slots.ts re-exports ChatSearch, MentionBadge,
// MentionPicker, SEARCH_BUILT, useChatSearchOpen). `MentionPicker` (the composer's @ list) is step 7.2: it lands with the rt/ changes
// after owr-s1-5 (the S1 lead's order); until then it draws nothing and the composer keeps today's mentions (office notes).

/**
 * owr-s1-7 — search and mentions (prototype chat.js `chatSearchBar`, `chatResults`, the row's yellow @). `ChatSearch` draws under the list
 * head (`inChat` false) and, in a chat, replaces the feed while the view is `find`; `useChatSearchOpen()` says the list search holds
 * something (its results then replace the Show tabs and rows); `MentionBadge` sits after a row's preview. With `SEARCH_BUILT` true the
 * heads draw their Search door.
 */
export const SEARCH_BUILT: boolean = true

export { ChatSearch, MentionBadge, type ChatSearchProps, type MentionBadgeProps } from './containers'
export { clearListSearch, searchFrom, setListSearch, useChatSearchOpen, useListSearch, useSearchRun } from './use-chat-search'
export { askJump, takeJump, useJumpAsk, type JumpAsk } from './jump-ask'
export { CHAT_SEARCH_NS, markOf, queryOf, searchable, searchOpen, SEARCH_NAMESPACES, type FromPick, type SearchCriteria, type SearchKind } from './model'
export { ChatSearchView, type ChatSearchActions, type ChatSearchModel } from './view/ChatSearch'
export { HitRow, type HitRowModel } from './view/HitRow'
export { MentionBadgeView } from './view/MentionBadge'

/** Step 7.2 (after owr-s1-5): the composer's @ list. Draws nothing until then (no door to nothing). */
export function MentionPicker(_props: ChatSlotProps): ReactElement | null {
  return null
}
