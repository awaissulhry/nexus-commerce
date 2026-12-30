/**
 * The office's conversation of a record, for a page: `<OfficeRecordThread docked record={…} title recordLabel party />` (OfficeThread.tsx says what it is). Its
 * program is large and is drawn when somebody opens the chat, so it comes after the page (office-thread.later.ts): every record page takes it from here.
 */
export { OfficeRecordThread } from './office-thread.later'
export type { GoesOn } from './OfficeThread'
