/**
 * The readiness check's sentence in words a person reads. The check speaks to the product sheet ("en content is missing;
 * showing it fallback.") and the sheet has its own words for it; the Listings page printed it as it is.
 *
 *   "en content is missing; showing it fallback."                    → "The English text is missing. The Italian one shows instead."
 *   "Title is required by Master — en content is missing; …"         → the same sentence: the row names the field
 *   anything else (a channel's own message, "Required and empty")    → as it is
 */
const FALLBACK = /(?:^|— )([a-z]{2}(?:-[A-Za-z]{2,4})?) content is missing; showing ([a-z]{2}(?:-[A-Za-z]{2,4})?)? ?fallback\.?$/

let names: Intl.DisplayNames | null = null
function languageWord(code: string): string {
  try { return (names ??= new Intl.DisplayNames(['en'], { type: 'language' })).of(code) ?? code } catch { return code }
}

export function plainMessage(message: string): string {
  const hit = FALLBACK.exec(message)
  if (!hit) return message
  return `The ${languageWord(hit[1])} text is missing.${hit[2] ? ` The ${languageWord(hit[2])} one shows instead.` : ''}`
}
