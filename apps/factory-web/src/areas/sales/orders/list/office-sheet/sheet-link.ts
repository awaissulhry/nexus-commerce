/**
 * owr-s1-f4b (F4 rows 10 + 17; prototype app.js:96 sheetGo): "Open the sheet" — the office sheet filtered to the order (its number) with the
 * cursor on one line's product cell. Pure, no import: the Draft / Sent page's notice and lines card build it, the sheet reads it.
 */

/** The address parameter that names the line whose product cell takes the cursor. */
export const SHEET_CELL_PARAM = 'cell'

/** The office sheet filtered to the order (its number), the cursor on that line's product cell (none: the order only). */
export function sheetLineHref(prefix: string, number: string, lineId: string | null): string {
  return `${prefix}/sales/orders?q=${encodeURIComponent(number)}${lineId ? `&${SHEET_CELL_PARAM}=${encodeURIComponent(lineId)}` : ''}`
}

/**
 * owr-s1-fx18 (S1's last walk; P app.js:96 sheetGo `UI.office.filter = o.life === 'draft' ? 'draft' : 'all'`): the address for an order —
 * by its number when it has one; a draft with no number yet opens the sheet's Drafts, the cursor on that line. Anything else: none.
 */
export function sheetLineHrefOf(prefix: string, order: { readonly number: string | null; readonly status: string }, lineId: string | null): string | null {
  if (order.number) return sheetLineHref(prefix, order.number, lineId)
  if (order.status !== 'DRAFT') return null
  return `${prefix}/sales/orders?life=drafts${lineId ? `&${SHEET_CELL_PARAM}=${encodeURIComponent(lineId)}` : ''}`
}
