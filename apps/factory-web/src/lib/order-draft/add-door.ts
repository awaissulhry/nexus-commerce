/**
 * owr-s2-fl1 (full list row 1, the Owner's yes 2026-12-02 — S4's "+" on a DRAFT or SENT row of the Prices sheet; prototype sheet.js:127
 * sheetAddLine, core.js:496 canEditOrder: the office on a draft or sent order, the portal on a draft) — the `add=1` door of the draft
 * pages, the same term as the order page's `?tab=lines&add=1` (areas/sales/orders/record/lines-add-door.ts, owr-s2-27):
 *
 *   office  /w/<co>/sales/orders/new?draft=<id>&add=1  → the page's own "Add a line" ONCE (a DRAFT: orders.manage; a SENT order: the
 *           confirm right, the page's `sentAdds`)
 *   portal  /p/<party>/orders/new?draft=<id>&add=1     → the product picker ONCE (a DRAFT, for a draft keeper, never in a preview)
 *
 *   open   the page's own Add is live for this person on this request (the page says it: `may`)
 *   drop   anything else (another status, a reader, a request that cannot be read): the page only — no window, no error
 *   null   no `add` asked, or the request is still reading (decided once it is read)
 *
 * Either way the page then drops `add` from the address (replace, no history entry): a reload or Back never opens it again.
 */
export const ADD_TERM = 'add'

export type AddDoor = 'open' | 'drop'

export type DraftRead = 'reading' | 'read' | 'failed'

export function draftAddDoorOf(add: string | null, read: DraftRead, may: boolean): AddDoor | null {
  if (add === null) return null
  if (add !== '1') return 'drop'
  if (read === 'reading') return null
  if (read === 'failed') return 'drop'
  return may ? 'open' : 'drop'
}

/** The address without `add` (every other term and the hash kept as they are). */
export function withoutAddTerm(href: string): string {
  const url = new URL(href, 'http://local')
  url.searchParams.delete(ADD_TERM)
  const search = url.searchParams.toString()
  return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`
}
