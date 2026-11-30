/**
 * owr-s1-4 (plan § 1 group 2 "ONE chat part for the portal, the office and the floor"; prototype chat.js `door`) — the door a chat panel
 * is drawn for. The office and the portal draw the same panel; the floor (S5 owr-s5-3, its own Chat page on these parts) draws bigger
 * targets (class `is-floor`: rows 84, pictures 52, head buttons 48, round buttons 56), no New group, no tabs, no close, and reads its
 * words from the namespace its host passes. Pure: no React, no call.
 */
export type ChatDoor = 'office' | 'portal' | 'floor'

/** The panel's own catalogue (messages/<locale>/chat-panel.json); the floor's host passes its own (`ns`). */
export const CHAT_PANEL_NS = 'chat-panel'

/** The floor door: bigger targets, no New group, no Show tabs, no close (the floor's Chat is a page, not a panel). */
export const isFloor = (door: ChatDoor): boolean => door === 'floor'

/** A verb sentence has an office form and a portal form (office IT "tu" / impersonal, portal IT "voi"); the floor reads the office's. */
export const formOf = (door: ChatDoor): 'office' | 'portal' => (door === 'portal' ? 'portal' : 'office')
