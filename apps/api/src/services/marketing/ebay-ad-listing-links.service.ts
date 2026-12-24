/**
 * Which listing of which product an eBay ad promotes.
 *
 * A product can have several live eBay listings in one market on purpose: its main listing and any number of aliases,
 * each with its own title, photos and price. An ad only knows the eBay item number (`EbayAd.listingId`). The studio
 * stores that number on the listing's own rows (`ChannelListing.externalListingId`, one row per family member) with the
 * alias they belong to, so the number says which product and which of its listings the ad is for.
 *
 * Never a guess: a number with no listing row in the ad's market, or with rows of two products or two aliases, is
 * "Not linked" with the reason. Read only: stored rows, no eBay call.
 */
import prisma from '../../db.js'
import { marketplaceShortOrNull } from '../ads-core/ebay-marketplace.js'

/** The studio's name of the listing that is no alias. */
export const MAIN_LISTING_LABEL = 'Main listing'
export const NOT_LINKED_LABEL = 'Not linked'

/**
 * no_listing    no listing in Nexus carries this item number in this market
 * several       listings of more than one product, or of more than one alias, carry it
 * placeholder   the listing hangs on a placeholder product an import made, not on the product it sells
 */
export type NotLinkedReason = 'no_listing' | 'several' | 'placeholder'

export type EbayListingLink =
  | {
      linked: true
      /** The family the listing sells (its root product). */
      productId: string
      sku: string
      name: string
      /** null = the main listing. */
      aliasId: string | null
      /** "Main listing", or the alias's own name. */
      label: string
      /** 0 = the main listing; an alias counts from 1. */
      position: number
      /** ACTIVE | ARCHIVED (an archived alias can still have a live listing with an ad). */
      status: string
    }
  | { linked: false; label: string; why: NotLinkedReason }

interface ListingRow {
  externalListingId: string | null
  marketplace: string
  aliasKey: string
  product: FamilyMember & { parent: FamilyMember | null }
  alias: { id: string; label: string; position: number; status: string; product: FamilyMember } | null
}
interface FamilyMember { id: string; sku: string; name: string; productType: string | null }

const PLACEHOLDER_TYPE = 'EBAY_LISTING_SHELL'
const notLinked = (why: NotLinkedReason): EbayListingLink => ({ linked: false, label: NOT_LINKED_LABEL, why })
const key = (marketplace: string, listingId: string) => `${marketplace}|${listingId}`
/** EBAY_GB → UK, as listings are stored; a market this map does not name keeps its own code. */
const listingMarket = (marketplace: string) => marketplaceShortOrNull(marketplace) ?? marketplace.replace(/^EBAY_/, '')

/** Pure: the listing rows that carry one item number in one market → what the ad is linked to. */
export function ebayListingLinkOf(rows: ListingRow[]): EbayListingLink {
  if (!rows.length) return notLinked('no_listing')
  const families = new Map(rows.map((r) => { const root = r.alias?.product ?? r.product.parent ?? r.product; return [root.id, root] }))
  if (families.size > 1 || new Set(rows.map((r) => r.aliasKey)).size > 1) return notLinked('several')
  const root = [...families.values()][0]!
  if (root.productType === PLACEHOLDER_TYPE) return notLinked('placeholder')
  const alias = rows[0]!.alias
  return {
    linked: true,
    productId: root.id,
    sku: root.sku,
    name: root.name,
    aliasId: alias?.id ?? null,
    label: alias?.label ?? MAIN_LISTING_LABEL,
    position: alias?.position ?? 0,
    status: alias?.status ?? 'ACTIVE',
  }
}

/** The links of these ads' listings, in one query. Ask the answer with the ad's own marketplace and item number. */
export async function ebayListingLinks(ads: Array<{ marketplace: string; listingId: string | null }>): Promise<(marketplace: string, listingId: string | null) => EbayListingLink> {
  const ids = [...new Set(ads.map((a) => a.listingId).filter((id): id is string => !!id))]
  const member = { select: { id: true, sku: true, name: true, productType: true } } as const
  const rows: ListingRow[] = ids.length
    ? await prisma.channelListing.findMany({
        where: { channel: 'EBAY', externalListingId: { in: ids } },
        select: {
          externalListingId: true, marketplace: true, aliasKey: true,
          product: { select: { ...member.select, parent: member } },
          alias: { select: { id: true, label: true, position: true, status: true, product: member } },
        },
      })
    : []
  const byListing = new Map<string, ListingRow[]>()
  for (const r of rows) {
    const k = key(r.marketplace, r.externalListingId!)
    byListing.set(k, [...(byListing.get(k) ?? []), r])
  }
  return (marketplace, listingId) => (listingId ? ebayListingLinkOf(byListing.get(key(listingMarket(marketplace), listingId)) ?? []) : notLinked('no_listing'))
}
