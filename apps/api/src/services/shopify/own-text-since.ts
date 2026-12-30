/**
 * From this moment the reviewed synchronization sends a listing's own title and description (`own-text.ts`). What stood in Nexus before was written
 * when nothing sent it, and the store may have a newer text: it never goes by itself. A test that is older than this moment names its own.
 */
export const OWN_TEXT_SINCE = new Date('2026-12-30T09:00:00Z')
