/** Which searches can become keywords, or be blocked, in one go. eBay keeps both in one ad group of one campaign; Amazon takes many places at once. Pure. */
import { ADS_MANAGER_PAGE_SIZES, ADS_MANAGER_STATUSES, type AdsManagerSearchLine } from '@nexus/shared/ads-manager'

export interface SearchUse { lines: AdsManagerSearchLine[]; ebay: boolean; /** Why they cannot be used together; null: they can. */ why: string | null }
export function searchUse(picked: readonly AdsManagerSearchLine[]): SearchUse {
  const lines = picked.filter((l) => l.state === 'new'), shops = new Set(lines.map((l) => l.channel)), ebay = lines[0]?.channel === 'EBAY'
  if (!lines.length) return { lines, ebay, why: 'Only new searches can be used here' }
  if (shops.size > 1) return { lines, ebay, why: 'One shop at a time: Amazon or eBay' }
  if (ebay && lines.some((l) => !l.campaign)) return { lines, ebay, why: 'eBay did not say which campaign it was' }
  return { lines, ebay, why: ebay && new Set(lines.map((l) => l.campaign!.id)).size > 1 ? 'On eBay the searches of one campaign at a time' : null }
}
/** Reads the one eBay campaign of these searches, whatever its state. The server knows only the page sizes of the list. */
export const campaignOf = (id: string): string => `/advertising/manager/lines?${new URLSearchParams({ level: 'campaigns', channels: 'ebay', campaign: id, size: String(ADS_MANAGER_PAGE_SIZES[0]), status: ADS_MANAGER_STATUSES.join() })}`
