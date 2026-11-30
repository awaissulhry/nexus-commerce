/**
 * owr-b-21 (the Owner, 2026-11-30: "Why do I still find the print option …"; the design draws no Print and no print view): the office
 * print view (`?print=1`) went — the shell draws no print frame and ignores the term. What stays here is kept ONLY so other lanes' files
 * compile until their owners take them out ("owr-b-21: no print; the owner lane removes the prop"):
 *  - `printHref`: the record pages still hand it to the docked thread's head ("Print or save as PDF", S1's A6); it now opens the plain
 *    page in a new tab;
 *  - `PrintKind`: the type of the kept `view/PrintFrameView` (S1's design screen SCR-006-print draws it).
 */

const PRINT_PARAM = 'print'

/** owr-b-21: no print; the owner lane removes the prop. The same address plus `print=1` (ignored by the shell since owr-b-21). */
export function printHref(fullPath: string, search: string): string {
  const terms = new URLSearchParams(search)
  terms.set(PRINT_PARAM, '1')
  return `${fullPath}?${terms.toString()}`
}

/** owr-b-21: kept only for the kept `view/PrintFrameView` (S1's design screen). */
export type PrintKind = 'record' | 'view'
