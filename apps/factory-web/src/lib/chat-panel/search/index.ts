// web B: owr-s1-7 — the search slot, built (owr-s1-4's stub body replaced; cp/slots.ts re-exports ChatSearch, MentionBadge,
// MentionPicker, SEARCH_BUILT, useChatSearchOpen). owr-s1-7b: `MentionPicker` — the composer's @ — is built: the hosts put it around
// the panel (office areas/_shared/chat-panel/OfficeChatPanel.tsx, portal pc/PortalChatPanel.tsx), the boxes read it (rt/ MentionInput).

/**
 * owr-s1-7 — search and mentions (prototype chat.js `chatSearchBar`, `chatResults`, the row's yellow @). `ChatSearch` draws under the list
 * head (`inChat` false) and, in a chat, replaces the feed while the view is `find`; `useChatSearchOpen()` says the list search holds
 * something (its results then replace the Show tabs and rows); `MentionBadge` sits after a row's preview. With `SEARCH_BUILT` true the
 * heads draw their Search door.
 */
export const SEARCH_BUILT: boolean = true

export { chatMentionsOf, ChatSearch, MentionBadge, MentionPicker, type ChatSearchProps, type MentionBadgeProps, type MentionPickerProps } from './containers'
export { clearListSearch, searchFrom, setListSearch, useChatSearchOpen, useListSearch, useSearchRun } from './use-chat-search'
export { askJump, takeJump, useJumpAsk, type JumpAsk } from './jump-ask'
export { CHAT_SEARCH_NS, markOf, queryOf, searchable, searchOpen, SEARCH_NAMESPACES, type FromPick, type SearchCriteria, type SearchKind } from './model'
export { ChatSearchView, type ChatSearchActions, type ChatSearchModel } from './view/ChatSearch'
export { HitRow, type HitRowModel } from './view/HitRow'
export { MentionBadgeView } from './view/MentionBadge'
export { mentionChipsOf, mentionFacesOf, mentionPeopleOf, type MentionFace } from './mentions'
export { MentionAtButton, MentionChips, MentionEmpty, MentionNote, MentionOption } from './view/MentionPicker'
