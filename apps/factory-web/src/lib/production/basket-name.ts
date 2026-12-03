/**
 * owr-s5-17 (look row W-82 (4); design walk 82: the prototype names a basket "B-0405", the printed card and page "B-0001J1"): the name
 * a basket SHOWS — "B-" and the running part of its card code (`BN-<tag>-<ref>-<check>` → `B-<ref>`, the print's own rule:
 * production/prints/sheet.ts basketNoOf; the API's production/baskets/name.ts basketNameOfCode), so the floor's head, cards, Undo bar
 * and For you, and the office's board, basket window and the order's Baskets (owr-s5-f3, look18 N4; P office.js:86, :174, ui.js:110)
 * say what the paper says. The card CODE stays what a scan reads, what opens the page and what is sent; a code of another shape stays
 * as it is.
 */
export function basketNameOf(code: string): string {
  const parts = code.split('-')
  return parts.length >= 3 && parts[2] ? `B-${parts[2]}` : code
}

/**
 * owr-s5-f4 (FLOOR finish plan row 8, the office chat's tag "For the floor · B-0405"): the running part ALONE ("BN-NZ-0405-1" → "0405"), for
 * words that write the "B-" themselves; a code of another shape stays as it is.
 */
export function basketRefOf(code: string): string {
  const parts = code.split('-')
  return parts.length >= 3 && parts[2] ? parts[2] : code
}
