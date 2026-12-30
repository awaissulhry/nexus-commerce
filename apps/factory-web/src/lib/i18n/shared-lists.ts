/**
 * The small lists that parts of many pages read without naming them (the windows, Undo, the DS parts, the marks of an order), by door: brought when
 * the page is quiet (lists.tsx WordListsLater), so a window that opens later has its words. A part whose list is not here waits for it.
 */
const EVERY_DOOR = ['ds-words', 'window-shell', 'undo', 'typed-cell', 'scroll-hint', 'records', 'record-frame', 'record-picture', 'record-overview', 'department', 'order-life', 'order-waits', 'order-lines', 'chat-panel'] as const

/** A conversation opens on every record page of the office, and a file of a page opens in its viewer (record-thread/parts/ThreadMessages.tsx). */
const THREAD_LISTS = ['record-thread', 'record-thread-feed', 'record-thread-card', 'record-thread-composer', 'record-thread-attach', 'record-thread-send', 'record-thread-mail', 'record-files', 'record-thread-helpers', 'search', 'designer-contact'] as const

export const OFFICE_SHARED_LISTS: readonly string[] = [...EVERY_DOOR, ...THREAD_LISTS]
export const OUTSIDE_SHARED_LISTS: readonly string[] = [...EVERY_DOOR, 'outside-words']
