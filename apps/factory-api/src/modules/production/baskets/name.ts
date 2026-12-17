/**
 * A basket's NAME as the floor shows it — "B-" and the running part of its card code (`BN-<tag>-<ref>-<check>` → `B-<ref>`; the print's
 * basketNoOf, the web's floor/basket/model basketNameOf). Pure, so the read (./read.ts: a typed name opens its basket), the floor note's
 * words (../floornotes/notes.ts) and the photo count (./photo-count.ts) read ONE rule.
 *
 * owr-s5-24 step 1 (look S5-3 (5); design walk 16: the prototype's photo note names "B-0405"): the floor note says the basket's name,
 * never its card code; refOfCode moved here from ./read.ts (no change), so the count and the note need not load the basket read.
 */

/** The code's running part as the name reads it: its third part ("BN-NZ-0001J2-2" → "0001J2"); null: a code of another shape. */
export const refOfCode = (code: string): string | null => code.split('-')[2] || null

/** The basket's name of a card code ("BN-NZ-0001J2-2" → "B-0001J2"); a code of another shape stays as it is. */
export function basketNameOfCode(code: string): string {
  const ref = refOfCode(code)
  return ref ? `B-${ref}` : code
}

/** S5 N26: what a search looks for in the card codes: a basket's name as the screens say it ("B-0001J2") finds its code; other words as they are. */
export const codeSearchOf = (q: string): string => q.replace(/^B-(?=[0-9A-Z])/i, '-')
