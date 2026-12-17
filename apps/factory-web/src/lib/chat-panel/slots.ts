/**
 * owr-s1-4 — the panel's SLOTS: what web B (owr-s1-6, owr-s1-7) builds into the ONE chat panel. Each comes from a folder web B owns
 * (cp/groups, cp/profile, cp/search); web B replaces those folders' stub bodies, never this file. Props: `ChatSlotProps` (cp/index.ts).
 */
export { NewBridgeButton } from './bridge/containers' // session 5 N23: the office's chat with the floor
export { GROUPS_BUILT, NewGroupButton, NewGroupForm } from './groups'
export { ChatInfo, PeopleFaces, PersonProfile, PROFILE_BUILT } from './profile'
export { ChatSearch, MentionBadge, MentionPicker, SEARCH_BUILT, useChatSearchOpen } from './search'
