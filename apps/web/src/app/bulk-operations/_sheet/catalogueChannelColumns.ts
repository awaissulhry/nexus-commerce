/**
 * Bulk operations › a channel × market view (PAGE-3, plan §4, P1 §3.2, board "Amazon IT"): its columns, its built-in
 * "Default" view, the Listing status cell, and its words. Pure: the tests import it in Node.
 *
 *   - Default: Title (the channel's own or the shared one; the channel's length mark) · Price (follows the base price or
 *     its own; on Amazon a saved change waits for Publish) · Sale price, start, end (Amazon) · Qty (read) · FBA (Amazon,
 *     locked) · Listing status (read) · Readiness.
 *   - Customise also offers: Mode and Buffer (read), Amazon's minimum and maximum seller price, B2B price and quantity
 *     discounts (read), the channel's ids and fulfilment (read). Nothing else.
 *   - A column with a Shopify field of its own is held: the bulk Shopify view shows what Nexus holds, never Shopify's live
 *     values (lead ruling 12-08), and its editor is the studio's.
 */
import { sellingStateOf } from '@nexus/shared/listing-actions'
import { SHEET_GROUPS } from '@nexus/shared/sheet-groups'
import type { SellingStatusValue } from '@/design-system/grid'
import type { SheetColumn } from '@/app/products/[id]/edit/_studio/sheet/channel/types'

/** The title column on every channel (Amazon `item_name`, eBay / Shopify / Etsy `title` — the read names it `name`). */
export const TITLE_KEY = 'name'

/** The title's length mark per channel (plan §4): Amazon 75 (its schema allows 200, with a warning past 75), eBay 80, Etsy 140, Shopify 255. */
export const TITLE_CAPS: Readonly<Record<string, number>> = { AMAZON: 75, EBAY: 80, ETSY: 140, SHOPIFY: 255 }

/** The listing's price: Amazon's offer price ("Your price"), every other channel's `price`. */
export const priceKeyOf = (channel: string) => (channel === 'AMAZON' ? 'purchasable_offer__our_price' : 'price')

/** Amazon's sale: price, start and end — saved together, sent with Publish. */
export const AMAZON_SALE_KEYS = [
  'purchasable_offer__discounted_price__value_with_tax',
  'purchasable_offer__discounted_price__start_at',
  'purchasable_offer__discounted_price__end_at',
] as const

/** The listing's quantity, read only on this page for now (the API holds it, D13). */
export const QTY_KEY = 'stock_qty'
/** Amazon's own units: never written (the API holds it). */
export const FBA_KEY = 'stock_fba'

/** The Listing status column: built here from the row's listing (read only; it changes with Publish). */
export const LISTING_STATUS_COLUMN = 'bulk:listingStatus'
export const LISTING_STATUS_LABEL = 'Listing status'
export const LISTING_STATUS_READ_ONLY = 'Read only. Change it with Publish…'

/** Hidden by default, offered in Customise (read only on this page except Amazon's seller price bounds). */
const HIDDEN_BY_CHANNEL: Readonly<Record<string, readonly string[]>> = {
  AMAZON: ['stock_mode', 'stock_buffer', 'purchasable_offer__minimum_seller_allowed_price', 'purchasable_offer__maximum_seller_allowed_price',
    'business_price', 'business_tiers', 'listing_asin', 'fulfillment_availability__fulfillment_channel_code'],
  EBAY: ['stock_mode', 'stock_buffer', 'listing_item_id'],
}
const HIDDEN_ELSEWHERE: readonly string[] = ['stock_mode', 'stock_buffer']

/** The Default view's columns for a channel, board order (the two client columns last: Listing status, then Readiness). */
export function channelDefaultKeys(channel: string, readinessKey: string): string[] {
  return [TITLE_KEY, priceKeyOf(channel), ...(channel === 'AMAZON' ? AMAZON_SALE_KEYS : []), QTY_KEY, ...(channel === 'AMAZON' ? [FBA_KEY] : []), LISTING_STATUS_COLUMN, readinessKey]
}

/** The columns Customise offers here and the read can serve, board order. */
export function channelOfferedKeys(channel: string): string[] {
  const shown = channelDefaultKeys(channel, '').filter((key) => key && key !== LISTING_STATUS_COLUMN)
  return [...shown, ...(HIDDEN_BY_CHANNEL[channel] ?? HIDDEN_ELSEWHERE)]
}

/** The built-in Default view of a channel view, as the studio's server-views list takes it. */
export function channelDefaultView(channel: string, readinessKey: string, id: string, label: string): { id: string; label: string; columnKeys: string[] } {
  return { id, label, columnKeys: channelDefaultKeys(channel, readinessKey) }
}

/**
 * What to ask the read for on a channel view: the Default view's columns, the hidden ones read already, and every hidden
 * one now on screen — in board order. The client columns (Listing status, Readiness) are not read columns.
 */
export function channelColumnsToRead(channel: string, read: readonly string[], onScreen: readonly string[]): string[] {
  const offered = channelOfferedKeys(channel)
  const hidden = new Set(HIDDEN_BY_CHANNEL[channel] ?? HIDDEN_ELSEWHERE)
  const wanted = new Set<string>([...channelDefaultKeys(channel, ''), ...read.filter((key) => hidden.has(key)), ...onScreen.filter((key) => hidden.has(key))])
  return offered.filter((key) => wanted.has(key))
}

/** A column with a Shopify field of its own: its editor is the studio's, and only the studio shows Shopify's live value. */
export const SHOPIFY_FIELD_HELD = "Edit Shopify fields in the product's studio."

const BOARD_LABELS: Readonly<Record<string, string>> = { [TITLE_KEY]: 'Title', price: 'Price', purchasable_offer__our_price: 'Price', [QTY_KEY]: 'Qty', [FBA_KEY]: 'FBA' }
/** Default widths (the board's); the title has none: it takes the room that is left. */
export const CHANNEL_WIDTHS: Readonly<Record<string, number>> = {
  price: 120, purchasable_offer__our_price: 120, purchasable_offer__discounted_price__value_with_tax: 112,
  purchasable_offer__discounted_price__start_at: 120, purchasable_offer__discounted_price__end_at: 120, [QTY_KEY]: 144, [FBA_KEY]: 72,
}

/**
 * The plan's channel columns from the read, in board order, with the board's names, the channel's title length mark, and
 * a Shopify field held with its reason. The read's own groups and tints are kept (the studio's).
 */
export function boardChannelColumns(columns: readonly SheetColumn[], channel: string): SheetColumn[] {
  const order = new Map(channelOfferedKeys(channel).map((key, index) => [key, index]))
  const cap = TITLE_CAPS[channel]
  return columns
    .filter((column) => order.has(column.key))
    .sort((a, b) => order.get(a.key)! - order.get(b.key)!)
    .map((column) => {
      const label = BOARD_LABELS[column.key]
      const named = label && label !== column.label ? { ...column, label, formerNames: [...(column.formerNames ?? []), column.label] } : column
      const sized = CHANNEL_WIDTHS[column.key] ? { ...named, width: CHANNEL_WIDTHS[column.key] } : named
      const capped = column.key === TITLE_KEY && cap ? { ...sized, maxLength: cap } : sized
      return column.shopifyField ? { ...capped, editable: false, writable: false, formulaWritable: false, writeBlockedReason: SHOPIFY_FIELD_HELD } : capped
    })
}

/** The Listing status column's entry (a client column: listed in Customise, never read or written). */
export function listingStatusSheetColumn(): SheetColumn {
  const group = SHEET_GROUPS.offerIdentity
  return {
    key: LISTING_STATUS_COLUMN, writeField: LISTING_STATUS_COLUMN, label: LISTING_STATUS_LABEL, kind: 'text',
    group: group.label, groupKey: group.key, groupTone: group.tone,
    storage: 'column', scope: 'global', requiredBy: [], editable: false, defaultVisible: true, helpText: LISTING_STATUS_READ_ONLY,
  }
}

/** The facts of a row's main listing here that the selling state reads (the read's `row.listing`). */
export interface ListingFacts {
  listingStatus?: string | null
  isPublished?: boolean | null
  externalListingId?: string | null
  offerClosedAt?: string | null
  offerCloseReason?: string | null
  offerActive?: boolean | null
}

/**
 * A row's Listing status: the selling state Nexus holds for its listing here (the studio's own rule, `sellingStateOf`;
 * no channel call), always locked with the reason. No listing here: Not listed.
 */
export function listingStatusValue(listing: ListingFacts | null | undefined, channel: string, notListed: string): SellingStatusValue {
  if (!listing) return { state: 'not_listed', reason: notListed, lockedReason: LISTING_STATUS_READ_ONLY }
  const read = sellingStateOf({
    channel, listingStatus: listing.listingStatus ?? null, isPublished: listing.isPublished ?? null, externalListingId: listing.externalListingId ?? null,
    offerClosedAt: listing.offerClosedAt ?? null, offerCloseReason: listing.offerCloseReason ?? null, offerActive: listing.offerActive ?? null,
  })
  return { state: read.state, reason: read.reason, lockedReason: LISTING_STATUS_READ_ONLY }
}

/** The subtitle on a channel view: "Amazon · IT · 298 listed of 340"; "Loading…"; never a zero on a failed read. */
export function channelSubtitleWords(input: { loading: boolean; failed: boolean; scopeLabel: string; totals: { families: number; listedHere: number } | null }): string {
  if (input.failed) return `${input.scopeLabel} · the counts could not be read`
  if (input.loading || !input.totals) return 'Loading…'
  return `${input.scopeLabel} · ${input.totals.listedHere.toLocaleString('en')} listed of ${input.totals.families.toLocaleString('en')}`
}

/**
 * After a title saved on a channel view (lead condition 12-09): the title is this listing's own now and goes with Publish
 * — never said as if it went live.
 */
export const pinNoteWords = (scopeLabel: string) => `Saved as this listing's own title. It goes to ${scopeLabel} with Publish.`

/** Amazon's saved offer changes on this page (board footer): "Saved · waits for Publish: 3 rows on this page. Publish… sends them to Amazon · IT." */
export function waitingNoteWords(rows: number, scopeLabel: string): string | null {
  if (rows <= 0) return null
  return `Saved · waits for Publish: ${rows.toLocaleString('en')} ${rows === 1 ? 'row' : 'rows'} on this page. Publish… sends ${rows === 1 ? 'it' : 'them'} to ${scopeLabel}.`
}

/**
 * PAGE-3c — Publish… for the ticked rows: their FAMILIES (a ticked variation means its family, as the Publish window reads
 * it), once each, in page order, for the products list's own Publish window (`ProductsPublishDialog`). Verified by code and
 * tests (12-09): that window's batch reviews each family with the studio's own preview, so a saved Amazon offer draft
 * ("Saved · waits for Publish") is among what it sends, and is made live when Amazon accepts it.
 */
export function publishFamilies(rows: ReadonlyArray<{ id: string; parentId?: string | null }>): { productIds: string[]; familyCount: number } {
  const families = [...new Set(rows.map((row) => row.parentId ?? row.id))]
  return { productIds: families, familyCount: families.length }
}
