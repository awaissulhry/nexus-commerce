/**
 * The readiness check's sentence in words a person reads. The check speaks to the product sheet ("en content is missing;
 * showing it fallback.") and the sheet has its own words for it; the Listings page printed it as it is.
 *
 *   "en content is missing; showing it fallback."                    → "The English text is missing. The Italian one shows instead."
 *   "Title is required by Master — en content is missing; …"         → the same sentence: the row names the field
 *   "Color on eBay · DE binds to no attribute of this product type." → "No eBay · DE field is chosen for Color. Choose one in Variations."
 *   anything else (a channel's own message, "Required and empty")    → as it is
 */
const FALLBACK = /(?:^|— )([a-z]{2}(?:-[A-Za-z]{2,4})?) content is missing; showing ([a-z]{2}(?:-[A-Za-z]{2,4})?)? ?fallback\.?$/

let names: Intl.DisplayNames | null = null
function languageWord(code: string): string {
  try { return (names ??= new Intl.DisplayNames(['en'], { type: 'language' })).of(code) ?? code } catch { return code }
}

const NO_FIELD = /^(.+?)(?: on (.+))? binds to no attribute of this product type\.$/
const NO_TYPE = 'Product type is not set, so no channel schema can be resolved'
/** The one field whose code name old checks printed. */
const CODE_WORDS: Readonly<Record<string, string>> = { bulletPoints: 'Bullet points' }

/** "bulletPoints" → "Bullet points"; every other label as it is. */
export const plainField = (label: string): string => CODE_WORDS[label] ?? label

export function plainMessage(message: string): string {
  // A channel with one market has no name for it: "Craft supply is required by Etsy · GLOBAL".
  message = message.replace(/\b(Etsy|Shopify) · GLOBAL\b/g, '$1')
  if (message.startsWith(NO_TYPE)) return 'No product type yet. Choose one first: then Nexus can check the rest.'
  const homeless = NO_FIELD.exec(message)
  if (homeless) return `No ${homeless[2] ? `${homeless[2]} field` : 'field of the channel'} is chosen for ${homeless[1]}. Choose one in Variations.`
  const hit = FALLBACK.exec(message)
  if (!hit) return message.replace(/\bbulletPoints\b/g, 'bullet points')
    .replace(/^[a-z][a-z_]*(?= cannot be edited on an existing )/, (field) => `${field[0].toUpperCase()}${field.slice(1).replace(/_/g, ' ')}`)
  return `The ${languageWord(hit[1])} text is missing.${hit[2] ? ` The ${languageWord(hit[2])} one shows instead.` : ''}`
}
