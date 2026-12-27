/**
 * 2026-09-27 — what the channel sheet says about the channel's rules (`meta.schemaMissing`), in ONE place: the status
 * chip, the Requirements dialog and the empty-grid notice used to phrase it three ways, and none of them said the
 * plain fact behind "Incomplete: OUTERWEAR" — Amazon's rules for that product type in that market are not downloaded,
 * so the sheet shows only its fixed columns.
 *
 * Keys, as the API writes them (`sheet-columns.service.ts`): an Amazon product type (`OUTERWEAR`),
 * `AMAZON:category not selected`, `EBAY:<leaf>` / `EBAY:*`, `ETSY:<taxonomy>` / `ETSY:*`, `SHOPIFY:*`.
 */
import { categoryHref } from '@/app/catalog/categories/api'
import { AMAZON_TYPE_UNSET_KEY as AMAZON_TYPE_UNSET, FAMILY_UNSET_KEY, missingRuleSentence, SHOPIFY_FIELDS_UNREAD_KEY as SHOPIFY_FIELDS_UNREAD } from '@nexus/shared/listing-readiness'

/** The Shared product's own key (`sheet-columns.service.ts`): the family that declares the shared fields is not chosen. */
export const FAMILY_UNSET = FAMILY_UNSET_KEY
/** The sentences live beside the readiness types: the dot (API) says the same words as this sheet. */
export { missingRuleSentence }

export interface RulesStatus {
  tone: 'warning' | 'neutral'
  label: string
  /** One sentence per missing key, then what to do. */
  detail: string
  /** The categories the download action can fetch (Amazon types, eBay/Etsy category ids). */
  downloadable: string[]
}

/** The category a key names when the download action can fetch it, else null. */
export function downloadableCategory(key: string): string | null {
  if (key === SHOPIFY_FIELDS_UNREAD || key === AMAZON_TYPE_UNSET || key === FAMILY_UNSET || key.endsWith(':*')) return null
  const scoped = /^(EBAY|ETSY):(.+)$/.exec(key)
  if (scoped) return scoped[2]
  return key.includes(':') ? null : key
}

/**
 * The Shared product's sheets list every channel's keys: a key names its channel by its prefix, and a bare key is an
 * Amazon product type (`sheet-columns.service.ts`).
 */
export function setupSentence(market: string, key: string): string {
  const prefix = /^([A-Z]+):/.exec(key)?.[1]
  return missingRuleSentence(prefix && prefix !== 'MASTER' ? prefix : 'AMAZON', market, key)
}

/**
 * Where the missing category is chosen, when the sheet can point there. eBay (`EBAY:*`): a site's category comes from
 * the Categories workspace's assignment for that site, so the pointer opens its eBay assignments for this market.
 */
export function chooseCategoryLink(channel: string, market: string, missing: readonly string[]): { href: string; label: string } | null {
  if (channel !== 'EBAY' || !missing.includes('EBAY:*')) return null
  return { href: categoryHref('assignments', { channel: 'EBAY', market }), label: 'Choose one in Categories' }
}

export function rulesStatus(channel: string, market: string, missing: readonly string[]): RulesStatus {
  const downloadable = [...new Set(missing.map(downloadableCategory).filter((c): c is string => c !== null))]
  if (!missing.length) {
    return { tone: 'neutral', label: 'Requirements', downloadable, detail: 'Requirements depend on the listing category and marketplace. Refresh them after changing categories and before publishing.' }
  }
  const sentences = missing.map(key => missingRuleSentence(channel, market, key))
  const next = downloadable.length ? 'Open Requirements and choose Download rules.' : 'Readiness cannot be confirmed until these requirements are available.'
  return { tone: 'warning', label: downloadable.length ? 'Rules not downloaded' : 'Requirements incomplete', downloadable, detail: `${sentences.join(' ')} ${next}` }
}
