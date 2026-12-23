/**
 * How a person names a return: by what stands on its parcel ("Brand · Return #4", "Reso #4"), by the number alone, or by a code. The number is
 * the customer's own count, so two customers may both have a #4: whoever reads it here shows all of them, inside the reader's own wall. Pure.
 */

const KIND = '(?:returns?|rma|res[oi]|rientr[oi])'
const NUMBER = '(?:n[or°º]?\\.?)?\\s*#?\\s*(\\d{1,6})'
const SAID = new RegExp(`(?:^|[^\\p{L}\\p{N}])${KIND}\\s*${NUMBER}\\s*$`, 'iu')

/** "Return #4", "Reso n. 4", "Made-up Brand · Return #4": the number and the words before it; null: it does not say "return". */
export function saidReturn(text: string): { readonly seq: number; readonly before: string } | null {
  const match = SAID.exec(text.trim())
  const seq = match ? Number(match[1]) : 0
  return match && seq > 0 ? { seq, before: text.trim().slice(0, match.index).replace(/[\s·|,:–-]+$/u, '').trim() } : null
}

/** The customer's number of a return in what was scanned or typed where only returns are looked for: "#4" and "4" say it too. */
export function returnSeqIn(text: string): number | null {
  const said = saidReturn(text)
  if (said) return said.seq
  const alone = /^#?\s*(\d{1,6})$/.exec(text.trim())
  return alone && Number(alone[1]) > 0 ? Number(alone[1]) : null
}
