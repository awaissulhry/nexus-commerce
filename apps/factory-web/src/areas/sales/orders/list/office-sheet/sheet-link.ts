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
