/**
 * MX.1 / Add 4(b) — the ONE channel price write (design §2 Change 2, §3.7; report 25 §5.2/5.3/5.8, report 19 §5.5).
 *
 * Three routes wrote three different columns: `channel-pricing` wrote `price`, the listings pricing route wrote
 * `price` while calling it `priceOverride`, and `pricing/bulk-override` wrote `priceOverride` WITHOUT
 * `followMasterPrice = false` — so the engine ignored it and the audit row, the timeline row and `updated: N` all
 * reported a change the resolved price did not reflect. The push reads `ChannelListing.price` and nothing else.
 *
 * Here, ONE shape, in ONE transaction per listing:
 *   - a price: `price` AND `priceOverride` = the value, `followMasterPrice = false`, `lastOverrideAt/By`;
 *     `null` clears both and hands the listing back to the master price (`followMasterPrice = true`).
 *   - a sale: `salePrice` + the two window columns (`sale-window.ts`); a value needs BOTH dates (Amazon's
 *     `discounted_price.schedule` requires start_at and end_at) — refused by name otherwise.
 *   - a `ChannelListingOverride` audit row and a `PriceChangeEvent` timeline row (the PH.1 helper's shape).
 *   - the pending PRICE_UPDATE rows for the listing are cancelled and ONE fresh PRICE_UPDATE row is enqueued through
 *     the existing instant lane with the price AND the sale window in its payload, so a price push never wipes the
 *     sale on Amazon (report 19 §5.9) and a sale push never wipes the price. An Amazon row that removes Nexus's own
 *     sale carries `saleRemoved: true`: Amazon's price push (a merge) leaves any other sale alone, so a removal must be
 *     named.
 *   - CAS on `ChannelListing.version` (bumped on every applied row); `noop` spends nothing.
 *   - NCF D2 A — Shopify's compare-at price (`compareAt`), kept at `platformAttributes.compareAtPrice`
 *     (`compare-at-price.ts`), through the same CAS and audit. Record-only: it comes from Shopify's own file, and no
 *     PRICE_UPDATE carries it, so a sending write refuses it by name.
 *   - Amazon sheet gaps — Amazon's own offer settings (`offer`: minimum / maximum seller price, MAP price, offer window,
 *     Automate Pricing rule), kept at EXACTLY `amazonOfferLivePath(leaf)` (`platformAttributes.amazonOffer.*`) through the
 *     same CAS and audit, sent by the PRICE_UPDATE row (the price job re-reads the listing's live facts). The price sent is
 *     checked against Amazon's minimum and maximum after the change. Every write announces `listing.values_changed`
 *     after COMMIT, so open sheets and Matrix tabs re-read the row.
 *
 * `channel-pricing` PATCH, `pricing/bulk-override` and the Matrix door delegate here. No snapshot refresh: the
 * pricing engine's chain is in no publish path (M8) and its hourly cron re-materialises the snapshot.
 *
 * FOLLOWER MODE (2026-10-01, "pricing rules reach the channels") — every change to a listing's pricing rule, its
 * adjustment percent or its follow-master flag comes here too, and a hand-back (`price: null`) is one of them. The
 * columns are written in the same compare-and-set transaction; then, for a listing that follows the master, the
 * price is recomputed by the rules the master-price cascade applies (`follower-price.ts`, one module for both):
 *   - MATCH_AMAZON (no price from the master), or no master price → the price stays, nothing is queued;
 *   - the market sells in another currency than the master → the price stays, nothing is queued, and the cascade's
 *     refusal sentence comes back (`notSent`) and is logged as a sync-health conflict after the commit;
 *   - outside the product's own floor or ceiling, or zero or less → REFUSED, nothing is written;
 *   - a paused listing or a still-draft → the price is stored, nothing is queued (`notSent` says why);
 *   - the same price and no follow flag turned on → nothing to send (a no-op when nothing else changed);
 *   - otherwise `price` = the computed price, `masterPrice` = the master, and ONE PRICE_UPDATE row exactly as the
 *     cascade queues it (its payload fields, its 30 s hold) plus this door's sale window and `saleRemoved` handling.
 * A listing that stops following (`follow: false`) keeps the price it carries: flags only, nothing is sent.
 */
import { createOutboundRow } from '../outbound-rows.js'
import { assertPushAllowed } from '@nexus/shared/push-lock'
import prisma from '../../db.js'
import type { Prisma } from '@prisma/client'
import { logger } from '../../utils/logger.js'
import { priceChangeData, type PriceChangeSourceLiteral } from '../price-history.service.js'
import { fireOutboundJobs } from '../outbound-enqueue.js'
import { readSaleWindows, saleWindowColumnsExist, validateSaleWindow, writeSaleWindow, type SaleWindow } from './sale-window.js'
import { decimalToNumber } from './sheet-rows.service.js'
import { limitsSayToday, WRITE_IT } from './floor-today.js'
import { CHANNEL_FIELD_MAP, channelOverrideKeys } from './channel-field-map.js'
import { activeDatabaseTransaction, afterDatabaseCommit } from '../../lib/database-context.js'
import { storedCompareAt, withCompareAt } from './compare-at-price.js'
import { adjustmentPercentProblem, normalisePricingRule, PRICING_RULE_REFUSAL, pricingRuleLabel, roundCents, type PricingRuleName } from '@nexus/shared/listing-price'
import {
  FOLLOWER_PRICE_HOLD_MS, HELD_PRICE_ROWS, computeListingPrice, followerPricePayload, heldPriceCode, heldPriceRowData, heldPriceSentence,
  hasEnded, heldSentence, holdsCascadedPrice, listingMarketCurrency, listingSendPrice, logMasterCurrencyRefusals, masterCurrencyRefusal, priceRowsReplacedBy, type MasterCurrencyRefusal,
} from './follower-price.js'
import { struckNotThereYet } from './newest-price.js'
import { masterCurrency } from '../fx-rate.service.js'
import { boundsApply, priceBoundsOf, storedPriceReason, zeroPriceReason } from '../price-bounds.service.js'
import type { MarketCurrencyRow } from './market-currency.js'
import { MATRIX_COPY } from '@nexus/shared/matrix-contract'
import { noDiscount, notLowerPart } from '../pricing/prices/lowest-price.js'
import { runningShopSales } from '../pricing/sales/running-shop-sale.js'
import { announceListingValues, type ListingValueField } from '../listing-values-events.js'
import { readAmazonOfferFacts } from '../amazon/offer-facts.js'
import { amazonSellerBoundsRefusal } from '../amazon/offer-attributes.js'
import { amazonOfferKeysOf, amazonOfferLeafRefusal, amazonOfferLivePath, type AmazonOfferLeaf } from '../amazon/offer-fields.js'
import { amazonOfferValuesEqual } from '../amazon/offer-draft.js'
import { storedAmazonLiveLeaf, withAmazonLiveLeaves } from './amazon-fulfilment-settings.service.js'

// ETSY since 2026-09-30: `syncToEtsy` sends a PRICE_UPDATE (P4.6e). It was left off while Etsy was read-only (D6,
// overridden 2026-09-21), so an Etsy price was saved here and never queued.
const VALID_SYNC_TARGETS = new Set(['AMAZON', 'EBAY', 'SHOPIFY', 'WOOCOMMERCE', 'ETSY'])
/** The same operator grace window the FOLLOW/PIN primitives and the master-price cascade use: 30 s to undo before the push leaves. */
const PRICE_HOLD_MS = FOLLOWER_PRICE_HOLD_MS
const SALE_LOOKED_AT: ReadonlySet<string> = new Set<PriceWriteUnguardedReason>(['price-sale', 'price-undo', 'publish-accepted'])

/**
 * 🔴 PLAN Step 2.2 — the reasons a price write may run with NO version guard.
 *
 * A closed set, never free text. `expectedVersion` used to be optional, so a caller that had no
 * version simply omitted it and the compare-and-set quietly did nothing — three surfaces, one
 * column, and one version check between them.
 *
 * The step rejected *"defaulting `expectedVersion` to the row's current version"* because **that is
 * a compare-and-set that always succeeds. It looks safe and is not.** Reading the row moments
 * before writing it is the same thing wearing a number. So a caller with no operator-seen version
 * does not get to invent one: it NAMES why it has none, the name reaches the outcome and the
 * timeline, and adding a new one is a decision somebody makes on purpose.
 */
export type PriceWriteUnguardedReason =
  /** `pricing.routes.ts` bulk override: a run over price SNAPSHOTS. No per-row version was shown to anyone. */
  | 'bulk-override-snapshot'
  /** `POST /api/listings/bulk-action` (set price, pricing rule, follow / unfollow master): a SELECTION of listings, no version per row. */
  | 'listings-bulk-action'
  /** `PATCH /api/listings/:id` from a caller that sends no version (the flat files' and OverrideBadge's reset buttons). */
  | 'listing-patch-unversioned'
  /** `PATCH /api/products/:id/channel-follows` — the master sheet's "price follows" cell names a coordinate, not a version. */
  | 'channel-follows'
  /** `POST /api/products/:id/channel-listing/:clId/reset` — a reset to the master names a field, not a version. */
  | 'channel-listing-reset'
  /** The FF2 flat-file import's apply: a diff of a FILE, no version per row was shown to anyone. */
  | 'flat-file-import'
  /** `POST /api/dashboard/stock-drift/:id/resync` — the drift panel's Resync names a listing, not a version. */
  | 'dashboard-drift-resync'
  /** The repricing engine's apply and the snapshot repricer: a machine decision from market data, no version seen. */
  | 'repricer'
  /** `POST /api/pricing/push` (`/pricing`'s "Push price"): send the price a named listing carries, no version shown. */
  | 'pricing-push'
  /** The promotion scheduler and the promotion delete: an event's sale, set and ended by the calendar, no version seen. */
  | 'promotion'
  /** A rule of Products › Automation ("Sync price to marketplaces"): a machine step a person switched on, no version seen. */
  | 'automation'
  /** `POST /api/listings/cascade`: "copy this price to the other sizes" names a product, not the version of each size. */
  | 'copy-to-sizes'
  /** Undo of a price change or a sale of Pricing: it checked that the listing still holds what that change made. */
  | 'price-undo'
  /** Pricing › Sales and offers (`pricing/sales`): the first and the last day of a sale, no version seen. */
  | 'price-sale'
  /** `sendHeldPrices`: a price change kept in Nexus while the listing was paused or a draft, sent on resume or publish. */
  | 'held-price'
  /**
   * Publish's promotion (Amazon sheet gaps): Amazon ACCEPTED the published price / sale / offer, so Nexus records it as
   * live with no bounds re-check (Amazon took it), cancels the price rows waiting for the listing (a follower price
   * queued meanwhile would overwrite it) and queues ONE re-send of the live values.
   */
  | 'publish-accepted'

/**
 * CFI-6 (R-CFI-1 Q2, BUILD.md D2) — the reasons a price may be RECORDED without being sent. A closed set, like
 * `PriceWriteUnguardedReason`: the price came FROM the channel (its own file), so the channel already holds it.
 * Same column writes, compare-and-set, `ChannelListingOverride` audit and `PriceChangeEvent` timeline — but no
 * `PRICE_UPDATE` row, no cancel of pending rows, no fire, and the listing's sync state is left alone (nothing is waiting).
 * A listing with a PENDING `PRICE_UPDATE`, or a change held while it is paused or a draft (round 5), is refused: an
 * operator's unsent price change is never silently overtaken.
 */
export type PriceWriteRecordOnlyReason =
  | 'channel-file-import'
  /** Products › "Read from the shop": the price that a live read found there, ticked by a person (`products-tabs/read-live-price.ts`). */
  | 'channel-read'

interface PriceWriteFields {
  listingId: string
  /** With a named reason: write only while the listing is at this version. Another one = somebody took the price in between, and nothing is written. */
  onlyAtVersion?: number
  /** `undefined` = untouched; a number sets it here; `null` clears it back to the master price. */
  price?: number | null
  /** `undefined` = untouched; `{ value: null }` clears the sale. */
  sale?: { value: number | null; start: string | null; end: string | null }
  /**
   * NCF D2 A — Shopify's compare-at price (the struck-through one). `undefined` = untouched; `null` = Shopify holds none.
   * Recorded from Shopify's own file, or — with the reason `price-sale` only — SENT together with the price: Shopify knows
   * no sale, so a sale there is a lower price beside the old one, and its end is the old price without one.
   */
  compareAt?: number | null
  /**
   * Follower mode — the pricing rule (any case; stored upper case) and/or the adjustment percent (2 decimals, above
   * -100, at most 999.99), written in this compare-and-set; a following listing's price is recomputed with them.
   */
  rule?: { pricingRule?: string; priceAdjustmentPercent?: number }
  /**
   * Follower mode — `true` hands the listing back to the master (the same as `price: null`): its price is recomputed
   * by its rule and sent. `false` stops following and keeps the price the listing carries: flags only, nothing sent.
   */
  follow?: boolean
  /**
   * SEND mode (2026-10-01, `/pricing`'s "Push price") — send the price the listing carries NOW, changing nothing else:
   * a following listing's rule price (recomputed and stored if it moved; Match Amazon and a market in another currency
   * send the price they hold), a pinned listing's own price. Queued even when nothing changed. A paused listing or a
   * still-draft is refused (nothing is sent to it), as is a price of 0 or one outside the floor/ceiling (master currency).
   */
  resend?: true
  /**
   * MACHINE mode (2026-10-01, the repricer's Match Amazon) — a price a machine sets on a listing that FOLLOWS the master
   * under MATCH_AMAZON (Amazon-driven, so no price comes from the master). It stays following; the price is stored and
   * queued, with every gate: above 0, inside the floor/ceiling in the master currency only (a machine price is in the
   * market's own currency, never a converted master), and a paused listing or a still-draft keeps it in Nexus.
   */
  machinePrice?: number
  /**
   * Amazon sheet gaps — Amazon's own offer settings, kept at `platformAttributes.amazonOffer.*` (`amazonOfferLivePath`).
   * `undefined` = untouched; `null` = removed on Amazon. Amazon only (refused by name elsewhere).
   */
  offer?: AmazonOfferWrite
}

/** The offer leaves the price door writes, in the shapes Amazon's schema takes (prices in the market currency, incl. tax). */
export interface AmazonOfferWrite {
  minimum_seller_allowed_price?: number | null
  maximum_seller_allowed_price?: number | null
  map_price?: number | null
  /** YYYY-MM-DD or a date-time. */
  offer_start_at?: string | null
  offer_end_at?: string | null
  /** The Seller Central Automate Pricing rule id (at most 100 characters). */
  automated_pricing_rule_id?: string | null
}
const OFFER_LEAVES = ['minimum_seller_allowed_price', 'maximum_seller_allowed_price', 'map_price', 'offer_start_at', 'offer_end_at', 'automated_pricing_rule_id'] as const
type OfferDoorLeaf = typeof OFFER_LEAVES[number]
const OFFER_WORDS: Readonly<Record<OfferDoorLeaf, string>> = {
  minimum_seller_allowed_price: 'minimum price', maximum_seller_allowed_price: 'maximum price', map_price: 'MAP price',
  offer_start_at: 'offer start', offer_end_at: 'offer end', automated_pricing_rule_id: 'Automate Pricing rule',
}
const ONLY_AMAZON_OFFER = 'Only an Amazon listing has a minimum, maximum or MAP price, an offer window or an Automate Pricing rule'

/**
 * 🔴 R5 — make the wrong thing impossible to compile. One of the two is required, never neither
 * and never both: a version to check against, or a named reason there is none.
 */
export type PriceWriteTarget =
  | (PriceWriteFields & { expectedVersion: number; expectedPrice?: number | null; unguardedReason?: never })
  | (PriceWriteFields & { expectedVersion?: never; expectedPrice?: never; unguardedReason: PriceWriteUnguardedReason })

/*
 * 🔴 A-17 (R-12) — `expectedPrice`: the listing's own price the caller SAW (a number = pinned at it;
 * `null` = following the master). A version conflict alone cannot tell "someone changed this price"
 * from "a quantity write bumped the same version". When the stored price is still the one the caller
 * saw, nobody touched the price, and the write goes ahead ONCE on the current version, reported
 * `retried: true`. When it is not, the conflict stands. Never re-read-and-overwrite: 15.5 (b) as
 * first written was a lost update by design. Only on a guarded target (the type refuses it on an
 * unguarded one) and only for a price-only write — a sale change is never retried.
 */

export interface PriceWriteOutcome {
  listingId: string
  productId: string | null
  channel: string | null
  marketplace: string | null
  outcome: 'applied' | 'refused' | 'noop' | 'conflict'
  reason?: string
  version: number
  /**
   * 🔴 Step 2.2 — was this write compare-and-set checked? `false` means the caller named a reason
   * it had no version. An unguarded write is a real risk of a lost update, so it is REPORTED
   * rather than being indistinguishable from a guarded one.
   */
  guarded: boolean
  /** A-17 — the version had moved, but the price was the one the caller saw; the write went ahead once. */
  retried?: true
  /** The PRICE_UPDATE queue row id when one was enqueued (null on a channel with no outbound lane). */
  queueId: string | null
  /** The price the queued PRICE_UPDATE row carries, when one was queued. */
  sentPrice?: number
  /**
   * The currency of `sentPrice`: the listing market's own (the currency the channel is sent the price in), `null` when
   * that market has no currency configured. Set with `sentPrice`.
   */
  sentCurrency?: string | null
  /**
   * Follower mode — the change was written, but no price was sent, and why: the market sells in another currency
   * (the cascade's refusal sentence), the listing is paused or a draft (the price is kept in Nexus), the rule takes
   * no price from the master, or the listing does not follow the master.
   */
  notSent?: string
  /** Refused because a sale of Nexus holds this price: the sale, so that the page can lead there. */
  saleId?: string
  /** Not written, but it may be: the question in one sentence. The same request with `yes: ['LOW']` writes it. Who cannot ask reads `reason`. */
  ask?: string
  /** Refused because the database said no in the middle: nothing was changed on this listing, and the same change can be tried again. */
  broken?: true
}
/** The sentence on a price that the database did not take (`broken`). */
export const BROKEN_PRICE = 'This price could not be saved. Try it again on its own.'
/** After so many broken prices in a row the database is away: the rest is named, not tried one by one. */
/** Nothing goes to a listing that is paused, a draft or ended: the price is kept in Nexus, and the answer says so. */
const keepsPrice = (listing: Parameters<typeof holdsCascadedPrice>[0]) => holdsCascadedPrice(listing) || hasEnded(listing)
const BROKEN_IN_A_ROW = 5

export interface PriceWriteResult { results: PriceWriteOutcome[]; applied: number; refused: number; noop: number; conflict: number }

/** The one cents rounding (`@nexus/shared/listing-price`): the cascade, the agent tools and the screens use it too. */
const round2 = roundCents

const LISTING_SELECT = {
  id: true, productId: true, channel: true, marketplace: true, region: true, externalListingId: true, price: true, priceOverride: true,
  overrideData: true, salePrice: true, followMasterPrice: true, version: true, fulfillmentMethod: true,
  product: { select: { sku: true, basePrice: true, minPrice: true, maxPrice: true } },
  platformAttributes: true,
  // Follower mode: the rule, the master snapshot and the facts that hold a price in Nexus (`holdsCascadedPrice`).
  pricingRule: true, priceAdjustmentPercent: true, masterPrice: true, syncPaused: true, listingStatus: true, isPublished: true,
} satisfies Prisma.ChannelListingSelect

/** A-18 — the storage contract's historical `overrideData` keys that still carry this channel's price. */
function legacyPriceKeys(channel: string): string[] {
  return [...new Set(['price', ...Object.keys(CHANNEL_FIELD_MAP)
    .filter(field => CHANNEL_FIELD_MAP[field] === 'price' && field.startsWith(`${channel.toLowerCase()}_`))
    .flatMap(channelOverrideKeys),
    // Amazon sheet gaps — the product sheet's old price cell saved here, and nothing ever sent it.
    ...(channel === 'AMAZON' ? amazonOfferKeysOf('our_price') : [])])]
}

/** A-17 — is the stored own price exactly the one the caller saw? Anything ambiguous answers no. */
function priceAsSeen(t: PriceWriteTarget, row: { channel: string; price: unknown; priceOverride: unknown; followMasterPrice: boolean | null; overrideData: unknown }): boolean {
  // A compare-at write is never retried: its value lives in the platform bag another writer may have changed in the gap.
  // A rule or follow change is never retried either: it is not a price-only write.
  if (t.expectedPrice === undefined || t.sale !== undefined || t.compareAt !== undefined || t.offer !== undefined || t.rule !== undefined || t.follow !== undefined) return false
  const bag = row.overrideData && typeof row.overrideData === 'object' ? row.overrideData : {}
  // A legacy key is a price the columns do not show; the caller cannot have seen it.
  if (legacyPriceKeys(row.channel).some(key => Object.prototype.hasOwnProperty.call(bag, key))) return false
  const override = decimalToNumber(row.priceOverride)
  const own = row.followMasterPrice === false ? override ?? decimalToNumber(row.price) : override == null ? null : undefined
  if (own === undefined) return false
  return own === (t.expectedPrice === null ? null : round2(t.expectedPrice))
}
const money = (v: number | null, currency: string) => (v == null ? '—' : `${currency} ${v.toFixed(2)}`)

export async function writeChannelPrices(input: {
  targets: PriceWriteTarget[]
  actor: string
  source: PriceChangeSourceLiteral
  /** The timeline sentence prefix, e.g. `bulk-override SET_FIXED 89.99`; the service appends what changed. */
  reason?: string
  /** CFI-6 — record the channel's own price; nothing is sent (see `PriceWriteRecordOnlyReason`). */
  recordOnly?: PriceWriteRecordOnlyReason
  /** Run inside the caller's open transaction (every read and write), instead of one transaction per listing. */
  tx?: Prisma.TransactionClient
  /**
   * The questions a person said yes to. LOW: a typed price or sale that is under the floor of the product, or over its ceiling, in a
   * market with other money (`floor-today.ts`). A file, a rule or a job never says yes: there the price is not written.
   */
  yes?: readonly 'LOW'[]
  /** One price alone that breaks is named (`broken`) like one of many, and not thrown: for a caller that writes something down for it. */
  nameBroken?: true
}): Promise<PriceWriteResult> {
  const result: PriceWriteResult = { results: [], applied: 0, refused: 0, noop: 0, conflict: 0 }
  if (input.targets.length === 0) return result
  const db = (input.tx ?? prisma) as typeof prisma
  const inTransaction = <T,>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => input.tx ? work(input.tx) : prisma.$transaction(work)
  const ids = [...new Set(input.targets.map((t) => t.listingId))]
  /**
   * 🔴 PLAN 15.5 (a) — this was one `where: { id: { in: ids } }` with no limit. A 5,000-row price
   * edit is one enormous `IN` list, and the same list goes to `readSaleWindows`. Chunked so the
   * query stays a query whatever the edit's size; the service's own shape is unchanged, because
   * 15.5's point is that *"the bones are right; only the limits are missing."*
   */
  const READ_CHUNK = 500
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += READ_CHUNK) chunks.push(ids.slice(i, i + READ_CHUNK))
  const [listingChunks, windowChunks, hasWindow] = await Promise.all([
    Promise.all(chunks.map((chunk) => db.channelListing.findMany({
      where: { id: { in: chunk } },
      select: LISTING_SELECT,
    }))),
    Promise.all(chunks.map((chunk) => readSaleWindows(db as never, chunk))),
    saleWindowColumnsExist(db as never),
  ])
  const listings = listingChunks.flat()
  // 🔴 A MAP, not an object. `Object.assign` type-checks here and merges NOTHING — every sale
  // window would vanish, silently, and only on edits large enough to chunk. Caught by a test that
  // chunks; tsc was perfectly happy with it.
  const windows = new Map(windowChunks.flatMap((part) => [...part]))
  const byId = new Map(listings.map((l) => [l.id, l]))
  // Every market row of the channels involved: `listingMarketCurrency` reads a market the way the cascade does (GB is
  // UK, `EBAY_IT` is IT), and an unconfigured market is never the master currency.
  const channels = [...new Set(listings.map((l) => l.channel))]
  const currencyRows: MarketCurrencyRow[] = channels.length
    ? await db.marketplace.findMany({ where: { channel: { in: channels } }, select: { channel: true, code: true, currency: true } })
    : []
  const master = masterCurrency()
  const queued: Array<{ id: string; productId: string | null; syncType: string; holdUntil: Date | null }> = []
  const refusals: Array<{ productId: string | null; masterPrice: number; refusal: MasterCurrencyRefusal }> = []
  /** What each applied write changed that a person sees (`listing.values_changed`, after commit). */
  const announced: Array<{ listingId: string; fields: ListingValueField[] }> = []

  // A sale that is not lower than the 30 days before it is no discount (`pricing/prices/lowest-price.ts`). A sale of Pricing was
  // looked at there with the sale itself left out; Undo puts back what was there; what Amazon took already is only written down.
  // The same price from the same first day, only with another last day, was looked at when it began.
  const noSale = await noDiscount(input.recordOnly ? [] : input.targets.flatMap((t) => {
    if (t.sale?.value == null || !t.sale.start || SALE_LOOKED_AT.has(t.unguardedReason ?? '')) return []
    const same = decimalToNumber(byId.get(t.listingId)?.salePrice) === round2(Number(t.sale.value)) && windows.get(t.listingId)?.start === t.sale.start
    return same ? [] : [{ listingId: t.listingId, saleCents: Math.round(Number(t.sale.value) * 100), firstDay: t.sale.start }]
  }))
  // 04-2 — a Shopify listing in a running sale of Nexus holds the sale price as its price: another price ends the sale for the buyers.
  const inShopSale = await runningShopSales(db, input.recordOnly ? [] : input.targets.flatMap((t) =>
    byId.get(t.listingId)?.channel === 'SHOPIFY' && (t.price !== undefined || t.follow === true) && !SALE_LOOKED_AT.has(t.unguardedReason ?? '') ? [t.listingId] : []))

  // Read only when a new price or sale goes to a product with a typed floor or ceiling, in a market with other money.
  const limitsSay = !input.recordOnly && input.targets.some((t) => {
    const l = byId.get(t.listingId), currency = l && listingMarketCurrency(l, currencyRows)
    return !!currency && !boundsApply(currency, master) && (l.product?.minPrice != null || l.product?.maxPrice != null) && (typeof t.price === 'number' || t.machinePrice !== undefined || t.sale?.value != null)
  }) ? await limitsSayToday() : null

  // A press over many listings: each listing is its own unit. One that breaks changes nothing on itself, is named, and the others go
  // on. Inside a caller's transaction there is only one unit, and one price alone still throws: its caller knows that nothing was saved.
  const eachAlone = !input.tx && !activeDatabaseTransaction() && (input.targets.length > 1 || input.nameBroken === true)
  let brokenInARow = 0

  targets: for (const t of input.targets) {
    const found = byId.get(t.listingId)
    if (brokenInARow >= BROKEN_IN_A_ROW) {
      result.results.push({ listingId: t.listingId, productId: found?.productId ?? null, channel: found?.channel ?? null, marketplace: found?.marketplace ?? null, guarded: t.expectedVersion !== undefined, outcome: 'refused', reason: BROKEN_PRICE, broken: true, version: found?.version ?? 0, queueId: null })
      result.refused++
      continue
    }
    let retried = false
    // `guarded` is set HERE, from the target, so no outcome site can forget it and no unguarded
    // write can report itself as checked. `retried` likewise, so a retried write always says so.
    const push = (o: Omit<PriceWriteOutcome, 'listingId' | 'guarded'>) => {
      result.results.push({ listingId: t.listingId, guarded: t.expectedVersion !== undefined, ...(retried ? { retried: true as const } : {}), ...o })
      result[o.outcome]++
    }
    if (!found) { push({ productId: null, channel: null, marketplace: null, outcome: 'refused', reason: 'No listing with this id', version: 0, queueId: null }); continue }
    // 🔴 The compare-and-set. `undefined` here is only reachable when the caller NAMED an
    // `unguardedReason` — the type refuses it otherwise — and that write is reported `guarded:false`.
    if (t.expectedVersion !== undefined && t.expectedVersion !== found.version) {
      if (!priceAsSeen(t, found)) { push({ productId: found.productId, channel: found.channel, marketplace: found.marketplace, queueId: null, outcome: 'conflict', reason: MATRIX_COPY.changedElsewhere, version: found.version }); continue }
      retried = true
    }
    if (t.onlyAtVersion !== undefined && t.onlyAtVersion !== found.version) { push({ productId: found.productId, channel: found.channel, marketplace: found.marketplace, queueId: null, outcome: 'conflict', reason: MATRIX_COPY.changedElsewhere, version: found.version }); continue }
    let current = found
    // At most two attempts: the second exists only for a compare-and-set lost to a write that did
    // not touch the price (A-17). Every outcome inside leaves through `continue targets`.
    for (let attempt = 0; attempt < 2; attempt++) {
      const l = current
      const base = { productId: l.productId, channel: l.channel, marketplace: l.marketplace, queueId: null as string | null }
      const refuse = (reason: string) => push({ ...base, outcome: 'refused', reason, version: l.version })
      const machine = t.machinePrice !== undefined
      const publishAccepted = t.unguardedReason === 'publish-accepted'
      if (t.price === undefined && t.sale === undefined && t.compareAt === undefined && t.offer === undefined && t.rule === undefined && t.follow === undefined && !t.resend && !machine && !publishAccepted) { push({ ...base, outcome: 'noop', version: l.version }); continue targets }
      if ((t.resend || machine) && (t.price !== undefined || t.sale !== undefined || t.compareAt !== undefined || t.offer !== undefined || t.rule !== undefined || t.follow !== undefined || (t.resend && machine) || input.recordOnly)) {
        refuse('A send or a machine price changes nothing else: send it on its own.')
        continue targets
      }
      if (t.compareAt !== undefined && l.channel !== 'SHOPIFY') { refuse('Only a Shopify listing has a compare-at price'); continue targets }
      if (t.offer !== undefined && l.channel !== 'AMAZON') { refuse(ONLY_AMAZON_OFFER); continue targets }
      // A sale of Pricing on Shopify: the price and the struck-through price travel in one row, always (also when Nexus holds
      // them already: "put it back" sends them once more).
      const shopSale = t.compareAt !== undefined && !input.recordOnly && t.unguardedReason === 'price-sale'
      if (t.compareAt !== undefined && !input.recordOnly && !shopSale) { refuse('A compare-at price is recorded from Shopify’s own file only; change it in the Shopify tab.'); continue targets }
      if (input.recordOnly && (t.rule !== undefined || t.follow !== undefined)) { refuse('A price recorded from the channel’s own file carries no pricing rule or follow-master change.'); continue targets }
      if ((t.follow === true && typeof t.price === 'number') || (t.follow === false && t.price === null)) {
        refuse('A listing cannot follow the master and be pinned at its own price in the same change.')
        continue targets
      }
      const nextCompare = t.compareAt === undefined ? undefined : t.compareAt === null ? null : round2(Number(t.compareAt))
      if (nextCompare !== undefined && nextCompare !== null && (!Number.isFinite(nextCompare) || nextCompare < 0)) { refuse('A compare-at price is zero or more'); continue targets }
      const currentCompare = storedCompareAt(l.platformAttributes)
      const currency = listingMarketCurrency(l, currencyRows) ?? 'EUR'
      const currentPrice = decimalToNumber(l.price)
      const currentOverride = decimalToNumber(l.priceOverride)
      const nextPrice = t.price === undefined ? undefined : t.price == null ? null : round2(Number(t.price))
      if (nextPrice !== undefined && nextPrice !== null && (!Number.isFinite(nextPrice) || nextPrice < 0)) { refuse('A price is zero or more'); continue targets }
      // 2026-10-01 — a typed price (a pin) is above 0, as a follower price is. A price recorded from the channel's own
      // file is the channel's fact and keeps the old rule.
      const who = `${l.product?.sku ?? 'This listing'} on ${l.channel} ${l.marketplace}`
      const zero = nextPrice != null && !input.recordOnly ? zeroPriceReason(nextPrice) : null
      if (zero) { refuse(`${who} was not pinned: ${zero}. Nothing was changed.`); continue targets }
      // Product.minPrice / maxPrice are master-currency numbers: only a price in the master currency is held to them
      // (`boundsApply`). A GBP price is never compared with the bare number of a EUR ceiling.
      // In another currency they ask, with the rate of today: `floor-today.ts`, below.
      const boundsSpeak = boundsApply(listingMarketCurrency(l, currencyRows), master)
      const currentSale: { value: number | null } & SaleWindow = { value: decimalToNumber(l.salePrice), ...(windows.get(l.id) ?? { start: null, end: null }) }
      const nextSale = t.sale === undefined ? undefined : { value: t.sale.value == null ? null : round2(Number(t.sale.value)), start: t.sale.value == null ? null : t.sale.start, end: t.sale.value == null ? null : t.sale.end }
      if (nextSale) {
        const problem = validateSaleWindow(nextSale.value, nextSale)
        if (problem) { refuse(problem); continue targets }
        if (nextSale.value != null && !hasWindow) { refuse('This database has no sale-window columns yet — the sale cannot be scheduled'); continue targets }
      }

      // ── Amazon sheet gaps: Amazon's own offer settings (`offer`), checked one by one, and what they change ────────────
      // The live facts as the price job sends them (`offer-facts.ts`, job lane): Nexus's store, else Amazon's report.
      const offerFacts = l.channel === 'AMAZON' ? readAmazonOfferFacts({ ...l, saleWindow: windows.get(l.id) ?? null }, 'job') : null
      const offerWrites: Array<{ leaf: OfferDoorLeaf; value: number | string | null; previous: unknown }> = []
      if (t.offer !== undefined && offerFacts) {
        for (const [key, raw] of Object.entries(t.offer)) {
          if (!(OFFER_LEAVES as readonly string[]).includes(key)) { refuse(`${key} is not an Amazon offer setting (minimum, maximum or MAP price, offer start or end, Automate Pricing rule)`); continue targets }
          if (raw === undefined) continue
          const leaf = key as OfferDoorLeaf
          const value = typeof raw === 'number' ? round2(raw) : typeof raw === 'string' ? raw.trim() : raw
          const problem = amazonOfferLeafRefusal(leaf, value)
            ?? (leaf === 'automated_pricing_rule_id' && typeof value === 'string' && value.length > 100 ? 'An Automate Pricing rule id is at most 100 characters' : null)
          if (problem) { refuse(`${who}: ${problem}. Nothing was changed.`); continue targets }
          const stored = storedAmazonLiveLeaf(l.platformAttributes, leaf)
          // Nexus already holds exactly this value, or there is nothing to remove: no change.
          if (stored !== undefined ? amazonOfferValuesEqual(leaf, stored, value) : value === null && offerFacts.values[leaf] == null) continue
          offerWrites.push({ leaf, value: value as number | string | null, previous: stored !== undefined ? stored : offerFacts.values[leaf] })
        }
      }
      const offerChanges = offerWrites.length > 0
      /** A leaf's value after this change: the one written, else the live one. */
      const offerAfter = (leaf: OfferDoorLeaf): unknown => {
        const w = offerWrites.find((x) => x.leaf === leaf)
        return w ? w.value : offerFacts?.values[leaf] ?? null
      }
      if (offerWrites.some((w) => w.leaf === 'offer_start_at' || w.leaf === 'offer_end_at')) {
        const start = offerAfter('offer_start_at'), end = offerAfter('offer_end_at')
        if (typeof start === 'string' && typeof end === 'string' && Date.parse(end) < Date.parse(start)) { refuse(`${who}: the offer ends on or after the day it starts. Nothing was changed.`); continue targets }
      }

      // ── Follower mode: the rule columns, the follow flag, and the price they give ──────────────────────────────
      let nextRule: PricingRuleName | undefined
      if (t.rule?.pricingRule !== undefined) {
        const name = normalisePricingRule(t.rule.pricingRule)
        if (!name) { refuse(PRICING_RULE_REFUSAL); continue targets }
        nextRule = name
      }
      let nextAdj: number | undefined
      if (t.rule?.priceAdjustmentPercent !== undefined) {
        const problem = adjustmentPercentProblem(t.rule.priceAdjustmentPercent)
        if (problem) { refuse(problem); continue targets }
        nextAdj = round2(Number(t.rule.priceAdjustmentPercent))
      }
      const basePrice = decimalToNumber(l.product?.basePrice)
      const wasFollowing = l.followMasterPrice !== false
      const currentRule = (l.pricingRule ?? 'FIXED') as string
      const currentAdj = decimalToNumber(l.priceAdjustmentPercent)
      const ruleAfter = nextRule ?? currentRule
      const adjAfter = nextAdj !== undefined ? nextAdj : currentAdj
      const handBack = t.price === null || t.follow === true
      const pin = typeof nextPrice === 'number'
      const unfollow = t.follow === false && t.price === undefined
      const followAfter = handBack ? true : pin || unfollow ? false : wasFollowing
      const shopSaleNow = inShopSale.get(l.id)
      // The sale's own price typed once more changes nothing, so it is no refusal.
      if (shopSaleNow && (handBack || (pin && nextPrice !== (currentOverride ?? currentPrice)))) {
        push({ ...base, outcome: 'refused', reason: shopSaleNow.words, saleId: shopSaleNow.saleId, version: l.version })
        continue targets
      }
      const ruleColumns: { pricingRule?: PricingRuleName; priceAdjustmentPercent?: number } = {}
      if (nextRule !== undefined && nextRule !== currentRule) ruleColumns.pricingRule = nextRule
      if (nextAdj !== undefined && nextAdj !== currentAdj) ruleColumns.priceAdjustmentPercent = nextAdj
      const ruleChanges = Object.keys(ruleColumns).length > 0

      // A-18: the storage contract owns the historical keys. A dirty reset is a write even
      // when the explicit columns already follow master; the resolver still reads the JSON bag.
      const priceKeys = legacyPriceKeys(l.channel)
      const dirtyPrice = priceKeys.some(key => Object.prototype.hasOwnProperty.call(l.overrideData ?? {}, key))
      const followColumns: { followMasterPrice?: boolean; priceOverride?: null } = {}
      if (handBack && (!wasFollowing || currentOverride != null)) Object.assign(followColumns, { followMasterPrice: true, priceOverride: null })
      if (unfollow && wasFollowing) followColumns.followMasterPrice = false
      const clearLegacy = (handBack || pin) && dirtyPrice

      // The price a following listing carries under its (new) rule — the cascade's rules, from the one module.
      let follower: { next: number; store: boolean; send: boolean } | null = null
      let notSent: string | undefined
      // Recorded only once the change is written (a lost compare-and-set records nothing).
      let currencyRefusal: MasterCurrencyRefusal | null = null
      // A resend recomputes a following listing's price as the follower mode does (and stores it if it moved).
      const followerMode = !pin && (handBack || t.rule !== undefined || t.follow !== undefined || (t.resend === true && wasFollowing))
      if (machine) {
        // MACHINE mode — only a FOLLOWING listing under MATCH_AMAZON takes a machine price (its rule takes none from
        // the master); any other listing's price is decided by its own rule or its pin.
        if (!wasFollowing || currentRule !== 'MATCH_AMAZON') { refuse(`${who} does not follow Match Amazon, so a machine price is not set on it: its own rule or its pin decides its price.`); continue targets }
        const v = round2(Number(t.machinePrice))
        if (!Number.isFinite(v)) { refuse(`${who}: Match Amazon's price ${String(t.machinePrice)} is not a number. Nothing was changed.`); continue targets }
        const why = boundsSpeak ? storedPriceReason(v, priceBoundsOf(l.product ?? {})) : zeroPriceReason(v)
        if (why) { refuse(`${who} was not set by Match Amazon: ${why}. Nothing was changed.`); continue targets }
        if (v === currentPrice) { push({ ...base, outcome: 'noop', version: l.version }); continue targets }
        const held = keepsPrice(l)
        follower = { next: v, store: true, send: !held }
        if (held) notSent = heldPriceSentence(l, v)
      } else if (followerMode && followAfter) {
        const next = basePrice == null ? null : computeListingPrice(basePrice, ruleAfter, true, adjAfter)
        if (next === null) {
          notSent = basePrice == null
            ? 'This product has no master price, so no price was sent.'
            : 'Match Amazon takes this listing’s price from Amazon’s pricing, not from the master, so no price was sent.'
        } else {
          const marketCur = listingMarketCurrency(l, currencyRows)
          if (marketCur !== master) {
            // Refuse, don't convert — exactly as the cascade: the price stays, nothing is queued, and it is recorded.
            currencyRefusal = { listingId: l.id, channel: l.channel, marketplace: l.marketplace, currency: marketCur, masterCurrency: master }
            notSent = masterCurrencyRefusal(currencyRefusal, basePrice!)
          } else {
            // Here the market sells in the master currency, so the floor and ceiling apply (`boundsSpeak` is true). The
            // same verdict the cascade, the master-price write and the bulk PRICING_UPDATE ask (`storedPriceReason`).
            const outside = storedPriceReason(next, priceBoundsOf(l.product ?? {}))
            if (outside && !publishAccepted) { refuse(`${who} would follow ${pricingRuleLabel(ruleAfter, adjAfter)} at ${next.toFixed(2)}, but ${outside}. Change the rule, or the floor or ceiling on the product. Nothing was changed.`); continue targets }
            const held = keepsPrice(l)
            const moves = next !== currentPrice
            follower = { next, store: moves, send: !held && (moves || !wasFollowing) }
            if (held && moves) notSent = heldPriceSentence(l, next)
          }
        }
      } else if (ruleChanges && !followAfter && !pin) {
        notSent = `This listing keeps its own price ${money(currentPrice, currency)}: it does not follow the master. The rule applies once it follows the master again.`
      }

      // SEND mode — the price the listing carries is sent, whatever else is true; what cannot be sent is refused.
      let resendPrice: number | null = null
      if (t.resend) {
        if (keepsPrice(l)) {
          refuse(hasEnded(l) ? `${who}: nothing was sent — this listing has ended. List it again to send its price.` : l.syncPaused ? `${who}: nothing was sent — this listing's sync is paused. Resume it to send its price.` : `${who}: nothing was sent — this listing is a draft that has not been published; Publish sends it.`)
          continue targets
        }
        // Match Amazon and a market in another currency send the price they hold; that is not a refusal here.
        currencyRefusal = null
        notSent = undefined
        // Round 6 — THE send price (`listingSendPrice`), the one every publisher and sender asks: a pin's own price, a
        // follower's rule price in the master currency (the same number `follower.next` holds here), else what it holds.
        const send = listingSendPrice(l, { masterPrice: basePrice, marketCurrency: listingMarketCurrency(l, currencyRows), masterCurrency: master, where: `${l.channel} ${l.marketplace}` })
        resendPrice = send.price
        if (resendPrice == null) { refuse(`${who}: nothing was sent — ${send.reason}`); continue targets }
        if (zeroPriceReason(resendPrice)) { refuse(`${who}: nothing was sent — it holds ${resendPrice.toFixed(2)}, and a price must be above 0.`); continue targets }
        const outside = boundsSpeak ? storedPriceReason(resendPrice, priceBoundsOf(l.product ?? {})) : null
        if (outside) { refuse(`${who}: nothing was sent — ${outside}. Change the price, or the floor or ceiling on the product.`); continue targets }
      }

      const priceChanges = pin && (dirtyPrice || !(currentPrice === nextPrice && currentOverride === nextPrice && l.followMasterPrice === false))
      // A typed price outside the product's own floor or ceiling is refused at the edit, as a follower price is: the push
      // would refuse it anyway, and by then Nexus would hold a price the channel never gets. Master currency only.
      if (priceChanges && !input.recordOnly && boundsSpeak && !publishAccepted) {
        const outside = storedPriceReason(nextPrice!, priceBoundsOf(l.product ?? {}))
        if (outside) { refuse(`${who} cannot be pinned at ${nextPrice!.toFixed(2)}: ${outside}. Change the price, or the floor or ceiling on the product. Nothing was changed.`); continue targets }
      }
      const saleChanges = nextSale !== undefined && (nextSale.value !== currentSale.value || nextSale.start !== currentSale.start || nextSale.end !== currentSale.end)
      const compareChanges = nextCompare !== undefined && (currentCompare.state !== 'stored' || currentCompare.value !== nextCompare)
      const followChanges = Object.keys(followColumns).length > 0
      const followerWrites = !!follower?.store || !!follower?.send || followChanges || ruleChanges || (handBack && clearLegacy) || t.resend === true || shopSale
      // Nothing to write — but a follower whose price cannot be sent (another currency, Match Amazon, no master price) still
      // says why: "nothing to send" alone would read as "already in step".
      if (!priceChanges && !saleChanges && !compareChanges && !offerChanges && !followerWrites && !publishAccepted) { push({ ...base, outcome: 'noop', version: l.version, ...(notSent ? { notSent } : {}) }); continue targets }

      // A typed price or a sale on a paused listing or a still-draft is kept in Nexus and not queued, as a follower price
      // is (`holdsCascadedPrice`): nothing is sent to a listing that is paused or not yet published.
      // So is the end of a Shopify sale, also when Nexus holds the old price already ("put it back" after the store refused it).
      const held = !input.recordOnly && keepsPrice(l) && (priceChanges || saleChanges || offerChanges || publishAccepted || shopSale)
      if (held && priceChanges) notSent = heldSentence(l, `The price ${nextPrice!.toFixed(2)}`)
      else if (held && saleChanges && !notSent) notSent = heldSentence(l, nextSale!.value == null ? 'The removal of the sale' : `The sale ${nextSale!.value.toFixed(2)}`)
      else if (held && offerChanges && !notSent) notSent = heldSentence(l, 'The offer change')
      else if (held && shopSale && !notSent) notSent = heldSentence(l, 'The price')
      // Push price on a pinned listing whose stored price is not its own pinned price (rows from older writers): the
      // pinned price is what is sent, so it is what Nexus stores, in the same write.
      const resendStores = t.resend === true && !follower && !wasFollowing && currentOverride != null && currentOverride !== currentPrice

      const sendsPrice = priceChanges || !!follower?.send || t.resend === true || (shopSale && !keepsPrice(l))
      // The price a row carries beside a sale: the listing's own, or — only in the master currency — the rule's price
      // from the master. Never a master-currency number as another market's price (refuse, don't convert).
      const marketIsMaster = listingMarketCurrency(l, currencyRows) === master
      const effectivePrice = priceChanges ? nextPrice! : resendPrice != null ? resendPrice : follower?.store || follower?.send ? follower.next
        : (currentPrice ?? (wasFollowing && basePrice != null && marketIsMaster ? computeListingPrice(basePrice, currentRule, true, currentAdj) : currentOverride))
      const effectiveSale = saleChanges ? nextSale! : currentSale
      // A change that queues nothing (recorded from the channel's file, or held) sends nothing; one that queues needs a price.
      const queues = !input.recordOnly && (sendsPrice || saleChanges || offerChanges || publishAccepted) && !held
      // Round 5 — a change kept in Nexus by the hold is written as a held row, sent once on resume or publish.
      const heldCode = input.recordOnly || queues || t.resend ? null
        : heldPriceCode(l, { pin: priceChanges, sale: saleChanges || offerChanges || shopSale, followerPrice: follower?.store ? follower.next : null })
      if (queues && saleChanges && effectivePrice == null) {
        // Amazon replaces the offer with what the row carries: a sale sent with no price would drop the sale (and the price).
        refuse(`${who}: the sale was not set — a sale is sent with the listing's price, and this listing holds none${marketIsMaster ? '' : ` in ${listingMarketCurrency(l, currencyRows) ?? 'its market currency'} (the master price is in ${master}; Nexus does not convert it)`}. Set the listing's own price first. Nothing was changed.`)
        continue targets
      }
      if (queues && offerChanges && effectivePrice == null && !publishAccepted) {
        // The offer settings ride the price push, and Amazon's builder never sends an offer without a price.
        refuse(`${who}: the offer was not set — Amazon's offer settings are sent with the listing's price, and this listing holds none. Set the listing's own price first. Nothing was changed.`)
        continue targets
      }
      // A typed sale is held to the rules of a price, as a promotion's sale already is (`promotion-scheduler`): above 0,
      // inside the product's floor and ceiling (master currency only), and below the price it takes off. A sale of 4990
      // on a price of 54.90 — a lost decimal comma — was stored and sent.
      if (saleChanges && nextSale!.value != null && !input.recordOnly && !publishAccepted) {
        const outside = boundsSpeak ? storedPriceReason(nextSale!.value, priceBoundsOf(l.product ?? {})) : zeroPriceReason(nextSale!.value)
        if (outside) { refuse(`${who}: the sale was not set — ${outside}. Change the sale price, or the floor or ceiling on the product. Nothing was changed.`); continue targets }
        if (effectivePrice != null && nextSale!.value >= effectivePrice) { refuse(`${who}: the sale was not set — ${nextSale!.value.toFixed(2)} is not below the price ${effectivePrice.toFixed(2)}. Nothing was changed.`); continue targets }
        const lowest = noSale.get(l.id)
        if (lowest !== undefined) { refuse(`${who}: the sale was not set — ${notLowerPart(lowest, currency)}. By the EU rule it is no discount. Nothing was changed.`); continue targets }
      }
      // Amazon deactivates an offer priced outside the seller's own minimum and maximum, and the price job refuses it: the
      // price this change sends (or keeps sending) is checked against the bounds after the change. Publish's promotion is
      // not re-checked — Amazon took those values.
      if (offerFacts && !publishAccepted && !input.recordOnly && (priceChanges || saleChanges || offerChanges || sendsPrice)) {
        const saleSent = effectiveSale.value != null && effectiveSale.start && effectiveSale.end ? effectiveSale.value : null
        const outside = amazonSellerBoundsRefusal({
          price: effectivePrice ?? null, salePrice: saleSent,
          min: offerAfter('minimum_seller_allowed_price') as number | null, max: offerAfter('maximum_seller_allowed_price') as number | null,
        })
        if (outside) { refuse(`${who}: ${outside} Nothing was changed.`); continue targets }
      }
      // In other money than the master's the typed floor and ceiling are a question, not a wall. It comes last: nothing else stands in the
      // way. Only for a price or a sale that is new here: a resend, an Undo and a sale of Pricing were answered when they were typed.
      const asks = limitsSay && !publishAccepted && !SALE_LOOKED_AT.has(t.unguardedReason ?? '')
        ? [priceChanges && nextPrice !== currentPrice ? nextPrice! : machine ? follower!.next : null, saleChanges && nextSale!.value !== currentSale.value ? nextSale!.value : null].flatMap((price) => (price === null ? [] : limitsSay!(price, priceBoundsOf(l.product ?? {}), listingMarketCurrency(l, currencyRows)) ?? [])) : []
      if (asks.length && !input.yes?.includes('LOW')) {
        push({ ...base, outcome: 'refused', reason: `${who}: ${asks.join(' ')} Nothing was changed.`, ask: `${asks.join(' ')} ${WRITE_IT}`, version: l.version })
        continue targets
      }
      const sentences: string[] = []
      if (priceChanges) sentences.push(`price ${money(currentPrice, currency)} → ${money(nextPrice!, currency)}`)
      if (ruleChanges) {
        if (ruleColumns.pricingRule) sentences.push(`pricing rule ${currentRule} → ${ruleColumns.pricingRule}`)
        if (ruleColumns.priceAdjustmentPercent !== undefined) sentences.push(`adjustment ${currentAdj == null ? '—' : `${currentAdj}%`} → ${ruleColumns.priceAdjustmentPercent}%`)
      }
      if (handBack) sentences.push(follower?.store ? `price ${money(currentPrice, currency)} → ${money(follower.next, currency)} — follows ${pricingRuleLabel(ruleAfter, adjAfter)}` : `follows ${pricingRuleLabel(ruleAfter, adjAfter)} (price ${money(currentPrice, currency)} kept)`)
      else if (machine && follower?.store) sentences.push(`price ${money(currentPrice, currency)} → ${money(follower.next, currency)} — set by Match Amazon`)
      else if (follower?.store) sentences.push(`price ${money(currentPrice, currency)} → ${money(follower.next, currency)} — follows ${pricingRuleLabel(ruleAfter, adjAfter)}`)
      if (resendStores) sentences.push(`price ${money(currentPrice, currency)} → ${money(currentOverride, currency)} — its own pinned price`)
      if (t.resend) sentences.push(`sent again at ${money(resendPrice, currency)}`)
      if (unfollow && followChanges) sentences.push(`stops following the master (keeps ${money(currentPrice, currency)})`)
      if (saleChanges) sentences.push(nextSale!.value == null ? `sale cleared (was ${money(currentSale.value, currency)})` : `sale ${money(nextSale!.value, currency)} ${nextSale!.start} → ${nextSale!.end}`)
      if (compareChanges) sentences.push(`compare-at ${money(currentCompare.value, currency)} → ${money(nextCompare!, currency)}`)
      const offerWord = (v: unknown) => (typeof v === 'number' ? money(v, currency) : v == null ? '—' : String(v))
      for (const w of offerWrites) sentences.push(`${OFFER_WORDS[w.leaf]} ${offerWord(w.previous)} → ${offerWord(w.value)}`)
      if (publishAccepted) sentences.push('accepted by Amazon (Publish)')
      if (asks.length) sentences.push(`with a yes to: ${asks.join(' ')}`)
      if (notSent) sentences.push(`not sent: ${notSent}`)
      const reason = [input.reason, sentences.join(' · ')].filter(Boolean).join(': ')
      // Round 5 — a change held while the listing is paused is an unsent change too: never silently overtaken.
      // So is one that failed and waits for its retry: the retry would write Nexus's older price over the one just imported.
      if (input.recordOnly && await db.outboundSyncQueue.count({ where: priceRowsReplacedBy([l.id]) })) {
        refuse(`A price change is waiting to be sent to ${l.channel}. Send or cancel it before importing the channel's price.`)
        continue targets
      }
      // A follower change that sends nothing (a rule on a pinned listing, a refused currency, a held listing, MATCH_AMAZON)
      // leaves the sync state alone: nothing is waiting to be sent (`queues`, above).

      const written = await inTransaction(async (tx): Promise<{ version: number; queueId: string | null } | 'product-moved' | 'broken' | null> => {
        // The product row FOR SHARE, first: the master price, floor and ceiling this change was decided with must still be
        // the product's. MasterPriceService locks the row while its cascade runs, so a change computed from a master price
        // that moved since is re-done with the new one (a snapshot-only cascade write does not bump the listing's version,
        // so the compare-and-set alone would not see it).
        if (l.productId && l.product) {
          const was = l.product
          const [now] = await tx.$queryRaw<Array<{ basePrice: unknown; minPrice: unknown; maxPrice: unknown }>>`
            SELECT "basePrice", "minPrice", "maxPrice" FROM "Product" WHERE id = ${l.productId} FOR SHARE`
          if (now && (decimalToNumber(now.basePrice) !== decimalToNumber(was.basePrice) || decimalToNumber(now.minPrice) !== decimalToNumber(was.minPrice) || decimalToNumber(now.maxPrice) !== decimalToNumber(was.maxPrice))) return 'product-moved'
        }
        // A recorded channel price leaves the sync state alone: nothing is queued, so nothing is pending.
        const data: Prisma.ChannelListingUpdateManyMutationInput = queues ? { syncStatus: 'PENDING', lastSyncStatus: 'PENDING', version: { increment: 1 } } : { version: { increment: 1 } }
        if (priceChanges) Object.assign(data, { price: nextPrice, priceOverride: nextPrice, followMasterPrice: false, lastOverrideAt: new Date(), lastOverrideBy: input.actor })
        if (resendStores) data.price = currentOverride
        if (follower?.store) Object.assign(data, { price: follower.next, masterPrice: basePrice })
        if (followChanges || ruleChanges) Object.assign(data, followColumns, ruleColumns, { lastOverrideAt: new Date(), lastOverrideBy: input.actor })
        if (saleChanges) data.salePrice = effectiveSale.value
        // The bag as read with this version: the compare-and-set below proves nobody changed it since.
        if (compareChanges || offerChanges) {
          let bag: unknown = l.platformAttributes
          if (compareChanges) bag = withCompareAt(bag, nextCompare!)
          // EXACTLY `amazonOfferLivePath(leaf)`: the price job reads Nexus's offer settings there.
          if (offerChanges) bag = withAmazonLiveLeaves(bag, offerWrites)
          data.platformAttributes = bag as Prisma.InputJsonValue
        }
        const guarded = await tx.channelListing.updateMany({ where: { id: l.id, version: l.version }, data })
        if (guarded.count !== 1) return null
        if (clearLegacy) await tx.$executeRaw`
          UPDATE "ChannelListing" SET "overrideData" = COALESCE("overrideData", '{}'::jsonb) - ${priceKeys}::text[]
          WHERE id = ${l.id}
        `
        // The product sheet's old values of the offer leaves written here (in `overrideData`, never sent) go too.
        const oldBag = l.overrideData && typeof l.overrideData === 'object' ? l.overrideData as Record<string, unknown> : {}
        const staleOfferKeys = l.channel !== 'AMAZON' ? [] : [...offerWrites.map((w) => w.leaf as AmazonOfferLeaf), ...(saleChanges ? ['sale' as const] : [])]
          .flatMap(amazonOfferKeysOf).filter((key) => Object.prototype.hasOwnProperty.call(oldBag, key))
        if (staleOfferKeys.length) await tx.$executeRaw`
          UPDATE "ChannelListing" SET "overrideData" = COALESCE("overrideData", '{}'::jsonb) - ${staleOfferKeys}::text[]
          WHERE id = ${l.id}
        `
        if (saleChanges) await writeSaleWindow(tx, l.id, { start: effectiveSale.start, end: effectiveSale.end })
        const previousOwn = currentOverride == null ? (currentPrice == null ? null : String(currentPrice)) : String(currentOverride)
        if (priceChanges) {
          await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: 'price', previousValue: previousOwn, newValue: String(nextPrice), reason, changedBy: input.actor } })
        } else if (handBack || follower?.store) {
          // A hand-back, or a follower price that moved: the listing's own price is gone, the rule's price is what it carries.
          await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: 'price', previousValue: previousOwn, newValue: follower?.store ? String(follower.next) : null, reason, changedBy: input.actor } })
        } else if (t.resend) {
          // A send of the price the listing holds: who sent which price, and why, is on record (and, when the stored price
          // was not its pinned price, that it now is).
          await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: 'price', previousValue: resendStores ? (currentPrice == null ? null : String(currentPrice)) : previousOwn, newValue: String(resendPrice), reason, changedBy: input.actor } })
        }
        if (ruleColumns.pricingRule) await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: 'pricingRule', previousValue: currentRule, newValue: ruleColumns.pricingRule, reason, changedBy: input.actor } })
        if (ruleColumns.priceAdjustmentPercent !== undefined) await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: 'priceAdjustmentPercent', previousValue: currentAdj == null ? null : String(currentAdj), newValue: String(ruleColumns.priceAdjustmentPercent), reason, changedBy: input.actor } })
        if (unfollow && followChanges) await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: 'followMasterPrice', previousValue: 'true', newValue: 'false', reason, changedBy: input.actor } })
        if (priceChanges || follower?.store || resendStores) {
          const newPrice = priceChanges ? nextPrice! : follower?.store ? follower.next : currentOverride!
          await tx.priceChangeEvent.create({ data: priceChangeData({ productId: l.productId, sku: l.product?.sku ?? '', channel: l.channel, marketplace: l.marketplace, fulfillmentMethod: l.fulfillmentMethod ?? null, oldPrice: currentPrice, newPrice, currency, source: input.source, reason, actor: input.actor }) })
        }
        if (compareChanges) {
          await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: 'compareAtPrice', previousValue: currentCompare.value == null ? null : String(currentCompare.value), newValue: nextCompare == null ? null : String(nextCompare), reason, changedBy: input.actor } })
        }
        for (const w of offerWrites) {
          await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: amazonOfferLivePath(w.leaf)!.join('.'), previousValue: w.previous == null ? null : String(w.previous), newValue: w.value == null ? null : String(w.value), reason, changedBy: input.actor } })
        }
        if (saleChanges) {
          await tx.channelListingOverride.create({ data: { channelListingId: l.id, fieldName: 'salePrice', previousValue: currentSale.value == null ? null : `${currentSale.value} ${currentSale.start ?? ''}→${currentSale.end ?? ''}`.trim(), newValue: effectiveSale.value == null ? null : `${effectiveSale.value} ${effectiveSale.start}→${effectiveSale.end}`, reason, changedBy: input.actor } })
        }
        let queueId: string | null = null
        // The rows a new price change of this listing replaces: the one waiting in its hold, a held change (round 5), and one
        // that failed and waits for its retry — its retry came after the newer price, and buyers saw the older one.
        const replaceable: Prisma.OutboundSyncQueueWhereInput = priceRowsReplacedBy([l.id])
        // Amazon — a price push leaves the sale Amazon holds alone (a merge, `amazon/purchasable-offer.ts`), so a person
        // REMOVING Nexus's own sale (a value with both dates: the only sale Nexus sends) must say so on the row, and keep
        // saying so when a later write in the grace window cancels that row for this one — or when the removal was held
        // while the listing was paused. Other channels: unchanged.
        const saleRemovedNow = async () => l.channel === 'AMAZON' && effectiveSale.value == null && (
          (saleChanges && currentSale.value != null && !!currentSale.start && !!currentSale.end)
          || !!(await tx.outboundSyncQueue.findFirst({ where: { ...replaceable, payload: { path: ['saleRemoved'], equals: true } }, select: { id: true } })))
        // A struck-through price that the store has not got yet goes with the row that takes the place of its own (`struckNotThereYet`).
        const struck = shopSale ? nextCompare! : l.channel !== 'SHOPIFY' ? undefined : (await struckNotThereYet(tx, [l.id])).get(l.id)
        const rowPayload = (saleRemoved: boolean) => {
          const sale = {
            salePrice: effectiveSale.value, salePriceStart: effectiveSale.start, salePriceEnd: effectiveSale.end,
            ...(saleRemoved ? { saleRemoved: true } : {}),
            ...(struck !== undefined ? { compareAtPrice: struck } : {}),
          }
          // A follower price is queued with the cascade's payload fields (`followerPricePayload`), so a row from the
          // cascade and a row from this door say the same things; a pin keeps this door's own payload.
          return (follower?.send || (heldCode && follower?.store)) && !priceChanges && !machine && basePrice != null
            ? {
                ...followerPricePayload({
                  source: 'CHANNEL_PRICE_WRITE', productId: l.productId, productSku: l.product?.sku ?? null, channel: l.channel,
                  marketplace: l.marketplace, price: follower.next, oldPrice: currentPrice, masterPrice: basePrice!,
                  oldMasterPrice: decimalToNumber(l.masterPrice), pricingRule: ruleAfter, priceAdjustmentPercent: adjAfter,
                  reason, idempotencyKey: null,
                }),
                actor: input.actor, ...sale,
              }
            : {
                source: 'CHANNEL_PRICE_WRITE', marketplace: l.marketplace, actor: input.actor,
                productSku: l.product?.sku ?? null,
                price: effectivePrice ?? undefined,
                ...(machine ? { pricingRule: 'MATCH_AMAZON', machinePrice: true } : {}),
                ...(t.resend ? { resend: true } : {}),
                ...sale,
              }
        }
        if (queues && VALID_SYNC_TARGETS.has(l.channel)) {
          const saleRemoved = await saleRemovedNow()
          await tx.outboundSyncQueue.updateMany({ where: replaceable, data: { syncStatus: 'CANCELLED', errorMessage: 'Replaced by a newer price change for this listing' } })
          const holdUntil = new Date(Date.now() + PRICE_HOLD_MS)
          const payload = rowPayload(saleRemoved)
          const row = await createOutboundRow(tx, {
            data: {
              productId: l.productId, channelListingId: l.id, targetChannel: l.channel as never, targetRegion: l.region,
              syncStatus: 'PENDING' as never, syncType: 'PRICE_UPDATE', holdUntil, externalListingId: l.externalListingId, maxRetries: 3,
              payload: payload as Prisma.InputJsonValue,
            },
            select: { id: true, productId: true, syncType: true, holdUntil: true },
          })
          queueId = row.id
          queued.push(row)
        } else if (heldCode && VALID_SYNC_TARGETS.has(l.channel)) {
          // Round 5 — the change is kept in Nexus (paused, or a draft whose Publish does not carry it): ONE held row, never
          // dispatched, replacing any earlier one; `sendHeldPrices` sends it once the listing can be sent to.
          const saleRemoved = await saleRemovedNow()
          await tx.outboundSyncQueue.updateMany({ where: replaceable, data: { syncStatus: 'CANCELLED', errorMessage: 'Replaced by a newer price change for this listing' } })
          await createOutboundRow(tx, { data: heldPriceRowData(l, heldCode, rowPayload(saleRemoved)), select: { id: true } })
        }
        return { version: l.version + 1, queueId }
      }).catch((error: unknown) => {
        if (!eachAlone) throw error
        logger.error('channel-price-write: one price could not be written, the others go on', { listingId: l.id, error: error instanceof Error ? error.message : String(error) })
        return 'broken' as const
      })
      if (written === 'broken') {
        brokenInARow++
        push({ ...base, outcome: 'refused', reason: BROKEN_PRICE, broken: true, version: l.version })
        continue targets
      }
      brokenInARow = 0
      if (written === null || written === 'product-moved') {
        const freshRead = db.channelListing.findUnique({ where: { id: l.id }, select: LISTING_SELECT })
        const fresh = await (eachAlone ? freshRead.catch(() => null) : freshRead)
        // A-17 — lost the compare-and-set to a write in the gap. Retry once, only if the price is still
        // the one the caller saw; the re-read row (and its sale window) is what the second attempt uses.
        // The product's master price, floor or ceiling moved instead: the same change, decided again with the new ones —
        // when the listing itself is as the caller saw it (same version), or its price is.
        const again = written === 'product-moved' ? fresh?.version === l.version || (fresh != null && priceAsSeen(t, fresh)) : fresh != null && priceAsSeen(t, fresh)
        if (attempt === 0 && fresh && again) {
          const window = (await readSaleWindows(db as never, [fresh.id])).get(fresh.id)
          if (window) windows.set(fresh.id, window); else windows.delete(fresh.id)
          current = fresh
          retried = true
          continue
        }
        push({ ...base, outcome: 'conflict', reason: MATRIX_COPY.changedElsewhere, version: fresh?.version ?? l.version })
        continue targets
      }
      if (currencyRefusal) refusals.push({ productId: l.productId, masterPrice: basePrice!, refusal: currencyRefusal })
      push({ ...base, outcome: 'applied', version: written.version, queueId: written.queueId, ...(written.queueId ? { sentPrice: effectivePrice ?? undefined, sentCurrency: listingMarketCurrency(l, currencyRows) } : {}), ...(notSent ? { notSent } : {}) })
      const fields: ListingValueField[] = []
      if (priceChanges || follower?.store || resendStores || followChanges || ruleChanges) fields.push('price')
      if (saleChanges) fields.push('salePrice')
      if (offerChanges) fields.push('offer')
      if (fields.length) announced.push({ listingId: l.id, fields })
      continue targets
    }
  }
  // Post-commit: the instant lane honours each row's own holdUntil; the drain cron is the fallback (never hangs).
  if (queued.length) await afterDatabaseCommit(`channel-prices:${queued.map(row => row.id).join(',')}`,
    () => fireOutboundJobs(queued, { source: 'CHANNEL_PRICE_WRITE' }))
  // The cascade's currency refusals, recorded the same way once the change is committed. Best effort.
  if (refusals.length) await afterDatabaseCommit(`channel-price-currency:${refusals.map(r => r.refusal.listingId).join(',')}`,
    async () => { for (const r of refusals) await logMasterCurrencyRefusals(r.productId, r.masterPrice, [r.refusal]) })
  // Open sheets and Matrix tabs re-read these rows. Each listing's own transaction has committed here; inside a caller's
  // transaction the hint waits for ITS commit (`announceListingValues`).
  const byFields = new Map<string, { fields: ListingValueField[]; ids: string[] }>()
  for (const a of announced) {
    const key = a.fields.join(',')
    byFields.set(key, { fields: a.fields, ids: [...(byFields.get(key)?.ids ?? []), a.listingId] })
  }
  for (const { fields, ids: changed } of byFields.values()) announceListingValues(changed, fields, 'price')
  logger.info('channel-price-write: applied', { actor: input.actor, source: input.source, ...(input.recordOnly ? { recordOnly: input.recordOnly } : {}), applied: result.applied, refused: result.refused, noop: result.noop, conflict: result.conflict })
  return result
}

export interface HeldPriceSendResult {
  /** Listings whose held change was sent now: ONE PRICE_UPDATE each, through this door's SEND mode. */
  sent: string[]
  /** Listings still paused, still a draft, or locked (a closed offer, an ended listing): their held change keeps waiting. */
  stillHeld: string[]
  /** Listings whose held change a later price row had already replaced: closed, nothing sent. */
  superseded: string[]
  /** Listings whose held price this door refuses to send now (no price, 0, outside the floor/ceiling), with why. */
  refused: Array<{ listingId: string; reason: string }>
}

/**
 * ROUND 5 (2026-10-01) — send, ONCE, each price change kept in Nexus while its listing could not be sent to (the held
 * rows of `follower-price.ts`): on resume (Sync Control's Resume, the Matrix's resume and a pause's end time, all of
 * which run `recascadeAfterSyncControlChange`, and the stock import's FOLLOW/PINNED column) and when a draft goes live
 * (Publish's acceptance, and — round 6 — every caller of the live-listing recorder: `sendHeldPricesAfterGoLive`).
 * Before, nothing did: the changes stayed in Nexus until some unrelated change pushed a price.
 *
 * Exactly once, and never stale:
 *   - only a listing that holds a held row AND is no longer held (`holdsCascadedPrice`) is sent; one still paused or
 *     still a draft keeps waiting;
 *   - what is sent is the price the listing carries NOW, through this door's SEND mode (`resend`): a following listing's
 *     rule price recomputed from the current master (and stored if it moved), a pinned listing's own price, and the sale
 *     with its window — never the number the held row recorded;
 *   - the SEND replaces the held rows in its own transaction (and carries an Amazon sale removal they recorded), under
 *     the listing's compare-and-set: a second run, or one racing this one, finds nothing left to send;
 *   - a held row a later price row already replaced (a change sent after it) is closed without a send.
 * Best effort for the caller: a failure is logged, never thrown.
 */
export async function sendHeldPrices(input: { listingIds?: string[]; productIds?: string[]; actor: string; cause: 'resume' | 'publish' }): Promise<HeldPriceSendResult> {
  const result = await sendHeldPriceRows(input)
  // Amazon Business — a business price kept in Nexus while the listing could not be sent to goes now (never fails this).
  const { queueHeldBusinessSends } = await import('./business-price-write.service.js')
  await queueHeldBusinessSends({ listingIds: input.listingIds, productIds: input.productIds, actor: input.actor, cause: input.cause })
  return result
}

async function sendHeldPriceRows(input: { listingIds?: string[]; productIds?: string[]; actor: string; cause: 'resume' | 'publish' }): Promise<HeldPriceSendResult> {
  const result: HeldPriceSendResult = { sent: [], stillHeld: [], superseded: [], refused: [] }
  const scope: Prisma.OutboundSyncQueueWhereInput | null = input.listingIds?.length ? { channelListingId: { in: input.listingIds } }
    : input.productIds?.length ? { channelListing: { productId: { in: input.productIds } } } : null
  if (!scope) return result
  try {
    const held = await prisma.outboundSyncQueue.findMany({ where: { ...HELD_PRICE_ROWS, ...scope }, select: { id: true, channelListingId: true, createdAt: true } })
    const newestByListing = new Map<string, Date>()
    for (const row of held) {
      if (!row.channelListingId) continue
      const newest = newestByListing.get(row.channelListingId)
      if (!newest || row.createdAt > newest) newestByListing.set(row.channelListingId, row.createdAt)
    }
    if (!newestByListing.size) return result
    const listings = await prisma.channelListing.findMany({
      where: { id: { in: [...newestByListing.keys()] } },
      select: { id: true, syncPaused: true, listingStatus: true, isPublished: true, externalListingId: true, offerClosedAt: true },
    })
    const close = (listingId: string, errorMessage: string) => prisma.outboundSyncQueue.updateMany({
      where: { ...HELD_PRICE_ROWS, channelListingId: listingId }, data: { syncStatus: 'CANCELLED', errorMessage },
    })
    for (const l of listings) {
      // Paused, a draft, or locked another way (a closed offer, an ended listing): the dispatcher would skip the send
      // (and its row would not be a held row any more), so the change keeps waiting until the lock lifts.
      if (holdsCascadedPrice(l) || assertPushAllowed({ ...l, syncPaused: false })) { result.stillHeld.push(l.id); continue }
      // A price row that left after the newest held change carried a newer price: the held change is spent.
      const later = await prisma.outboundSyncQueue.findFirst({
        where: { channelListingId: l.id, syncType: 'PRICE_UPDATE', syncStatus: { in: ['PENDING', 'IN_PROGRESS', 'SUCCESS', 'FAILED'] }, createdAt: { gt: newestByListing.get(l.id)! } },
        select: { id: true },
      })
      // One that says nothing of a crossed-out price the store has not got leaves the change of the sale unsaid: then it is sent once more, whole.
      if (later && !(await struckNotThereYet(prisma, [l.id])).has(l.id)) { await close(l.id, 'Replaced by a newer price change for this listing'); result.superseded.push(l.id); continue }
      const written = await writeChannelPrices({
        targets: [{ listingId: l.id, resend: true, unguardedReason: 'held-price' }],
        actor: input.actor, source: 'MANUAL_OVERRIDE',
        reason: input.cause === 'resume' ? 'Held price sent: the listing resumed' : 'Held price sent: the listing was published',
      })
      const outcome = written.results[0]
      if (outcome?.outcome === 'applied') { result.sent.push(l.id); continue }
      // A conflict: another write moved the listing in the gap — its own row replaces the held one, or the next run sends it.
      if (outcome?.outcome !== 'refused') continue
      // Paused or a draft again in the gap: it keeps waiting. Otherwise the price it holds cannot be sent: closed, said.
      const now = await prisma.channelListing.findUnique({ where: { id: l.id }, select: { syncPaused: true, listingStatus: true, isPublished: true, externalListingId: true } })
      if (now && keepsPrice(now)) { result.stillHeld.push(l.id); continue }
      const reason = outcome.reason ?? 'The held price was not sent.'
      await close(l.id, `Not sent: ${reason}`)
      result.refused.push({ listingId: l.id, reason })
      logger.warn('held price not sent', { listingId: l.id, cause: input.cause, reason })
    }
  } catch (error) {
    logger.warn('held prices: send failed; they keep waiting for the next run', { cause: input.cause, error: error instanceof Error ? error.message : String(error) })
  }
  if (result.sent.length || result.superseded.length || result.refused.length) {
    logger.info('held prices sent', { cause: input.cause, actor: input.actor, sent: result.sent.length, superseded: result.superseded.length, refused: result.refused.length, stillHeld: result.stillHeld.length })
  }
  return result
}
