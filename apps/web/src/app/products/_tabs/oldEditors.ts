/**
 * The three old editors closed on 29 December 2026: the list wizard, the Amazon file page and the eBay file page. Their addresses still stand in
 * bookmarks, mails and old notes, so each leads to the page that does the job now, for the same product, market and account. Pure.
 *
 *   /products/<id>/list-wizard?channel=&marketplace=&accountId=&aliasKey=   → the studio of the product, on that listing
 *   /products/amazon-flat-file?marketplace=&familyId=                       → the studio of the family, on Amazon of that market;
 *   /products/ebay-flat-file?marketplace=&familyId=                           without a family: Bulk operations, the same sheet for all products
 */
import { productStudioPath } from '@/lib/products/studio-path'

export type OldSearch = Record<string, string | string[] | undefined>
/** A letter code (AMAZON, IT); anything else in an address is nothing. */
const code = (search: OldSearch, ...names: string[]): string | null => { for (const name of names) { const raw = search[name], value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase(); if (value && /^[A-Z_]{2,20}$/.test(value)) return value } return null }
const word = (search: OldSearch, name: string): string | null => { const raw = search[name], value = (Array.isArray(raw) ? raw[0] : raw)?.trim(); return value && value.length <= 200 ? value : null }

/** Steps of the wizard that are a tab of the studio; the others are its sheet, the page it opens by itself. */
const TAB_OF_STEP: Record<string, string> = { '5': 'variants', '7': 'images' }

export function wizardGoesTo(productId: string, search: OldSearch): string {
  const path = productStudioPath(productId, { channel: code(search, 'channel'), market: code(search, 'marketplace', 'market'), account: word(search, 'accountId'), listing: word(search, 'aliasKey') }), tab = TAB_OF_STEP[word(search, 'step') ?? '']
  return tab ? `${path}${path.includes('?') ? '&' : '?'}tab=${tab}` : path
}
/** Without a market the old pages opened Italy. */
export function filePageGoesTo(channel: 'AMAZON' | 'EBAY', search: OldSearch): string {
  const market = code(search, 'marketplace', 'market') ?? 'IT', family = word(search, 'familyId'), account = word(search, 'accountId')
  return family ? productStudioPath(family, { channel, market, account }) : `/bulk-operations?${new URLSearchParams({ scope: [channel, market, ...(account ? [account] : [])].join(':') })}`
}
