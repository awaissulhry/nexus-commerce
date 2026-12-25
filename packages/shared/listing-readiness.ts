import type { SellingState } from './listing-actions.js'
import { channelLabel, channelPlace } from './channel-label.js'

/** Local preparation checks. These results never authorize or confirm a live submission. */
export interface ListingReadinessIssue {
  field: string
  label: string
  kind: 'missing' | 'invalid' | 'translation' | 'schema' | 'account' | 'check' | 'warning'
  message: string
}
export interface ListingReadinessRow {
  id: string
  productId: string
  sku: string
  name: string | null
  channel: string
  marketplace: string
  accountId: string | null
  accountName: string
  aliasKey: string
  locale: string
  // LX.F F2 / R-LX-9 — the fifth member: a coordinate with no ReadinessIndex row
  // reads `notComputed`, which the service can now return (its allowlist derives
  // from `SCOPE_STATES`).
  state: 'ready' | 'warn' | 'blocked' | 'absent' | 'notComputed'
  pct: number | null
  computedAt: string | null
  /**
   * P2 (docs/attributes/PLAN.md §4.7) — set while this row waits for its rebuild after a bulk edit. `state` and `pct`
   * are then the PREVIOUS answer: show "checking…", never the old state as current. Absent = the row is current.
   */
  pendingSince?: string
  familyId: string | null
  issues: ListingReadinessIssue[]
  editorHref: string
}
export interface ListingReadinessPage {
  computedAt: string | null
  page: number
  pageSize: number
  total: number
  productCount: number
  rows: ListingReadinessRow[]
}

/*
 * ── What a dot says (24 December 2026) ──────────────────────────────────────────────────────────────────────────────
 * The studio's dot gives the same answer as Publish and says how many, why and where. The API writes the words
 * (`scopeVerdict`, readiness-verdict.ts); the web only draws them.
 */

/**
 * Where one product stands on one destination, by the rules Publish sends with (`listingStandings`, API). Only a `listed`
 * product (a started draft included) can block a dot; the others are not part of what goes out:
 *  - `notListed`  nothing is listed here yet: the dot is hollow and names what is still to fill;
 *  - `leftOut`    the family is listed here, this variant is not in that listing;
 *  - `ended`      the listing is ended: Publish skips it until it is listed again.
 */
export type ListingStanding = 'listed' | 'notListed' | 'leftOut' | 'ended'

/**
 * `absent` on a channel, where many products or many listings share one word (a chip, a tile, a list): nothing is listed
 * there — not yet, not any more, or this variant was left out. The one product's own dot says which of the three.
 */
export const NOT_LISTED_LABEL = 'Not listed'

/** One product and one field of it, with the reason, as the card shows it. */
export interface ReadinessVerdictItem {
  productId: string
  sku: string
  /** The field key ('' when the check names none). */
  field: string
  label: string
  /** "Brand is empty. eBay Italy requires it." */
  text: string
  imageUrl: string | null
}

/** What one dot says about one destination in one language. */
export interface ReadinessVerdict {
  /** On the button and the menu row: "1 of 21 products blocked: Brand is required by eBay Italy". */
  summary: string
  /** The card's bold sentence: "1 of 21 products cannot go out." */
  headline: string
  /** More to say, one sentence each: "The other 20 have no blocking problem.", what is still to fill, which category to choose. */
  details: string[]
  /** The first few products with their reason. */
  items: ReadinessVerdictItem[]
  /** Products with a reason that `items` leaves out. */
  more: number
  /** The rows "Show the row" opens, and their fields; null when there is no row to show. */
  show: { aliasId: string | null; rows: Array<{ productId: string; fields: string[] }> } | null
}

const REGION_CODE: Record<string, string> = { UK: 'GB', EL: 'GR' }
/** A channel and its market in full words: "eBay Italy", "Amazon Germany"; a channel that sells everywhere: "Shopify". */
export function placeName(channel: string, market?: string | null): string {
  const name = channelLabel(channel)
  const code = String(market ?? '').trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return name
  const region = REGION_CODE[code] ?? code
  const country = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' }).of(region)
  return country ? `${name} ${country}` : `${name} ${code}`
}

/** The missing-rules keys the sheet reports (`meta.schemaMissing`, sheet-columns.service.ts) that are a choice not made. */
export const FAMILY_UNSET_KEY = 'MASTER:product family not selected'
export const AMAZON_TYPE_UNSET_KEY = 'AMAZON:category not selected'
export const SHOPIFY_FIELDS_UNREAD_KEY = 'SHOPIFY:*'

/**
 * One missing-rules key, as a sentence. One verb for a choice not made — "is chosen" — and never the raw key. The one home
 * of these words: the sheet's notice and Requirements window (web) and the dot (API) say the same.
 */
export function missingRuleSentence(channel: string, market: string, key: string): string {
  const where = channelPlace(channel, market)
  if (key === FAMILY_UNSET_KEY) return 'No product family is chosen. The shared fields come from it.'
  if (key === SHOPIFY_FIELDS_UNREAD_KEY) return 'The Shopify store fields are still loading.'
  if (key === AMAZON_TYPE_UNSET_KEY) return 'No Amazon product type is chosen. Choose one to load its fields.'
  if (key === 'ETSY:*') return 'No Etsy category is chosen. Choose one to load its fields.'
  if (key === 'EBAY:*') return `No eBay category is chosen for ${where}. Choose one in Categories.`
  const scoped = /^(EBAY|ETSY):(.+)$/.exec(key)
  if (scoped) return `${scoped[1] === 'EBAY' ? 'eBay' : 'Etsy'}'s rules for category ${scoped[2]} are not downloaded yet.`
  return `Amazon's rules for ${key} on ${where} are not downloaded yet, so only the fixed columns show.`
}

/*
 * ── Family view (rebuild, 23 October 2026 — docs/listings/READINESS-REBUILD-2026-10-23.md, layout A) ──────────────
 * One top-level row per product family (the root: `parentId ?? id`), like the Products page. A row carries one chip per
 * destination. A "listing" here is one product on one destination; its languages fold into one verdict, the worst wins
 * (the order of `SCOPE_STATES`: blocked → warn → notComputed → absent → ready).
 */

/** A readiness state, the scope vocabulary (`readinessMeta(state, 'scope')` owns its label and tone). */
export type ReadinessScopeState = ListingReadinessRow['state']

/** The tile filter: one scope state, or `notChecked` (= `absent` + `notComputed`). */
export type ReadinessStateFilter = ReadinessScopeState | 'notChecked'

/** Listings by folded state. */
export interface ReadinessStateCounts { blocked: number; warn: number; notComputed: number; absent: number; ready: number }

/** One destination. Shared (the master content) is channel `SHARED`, marketplace ''. */
export interface ReadinessDestination {
  /** The index coordinate key, `JSON.stringify([channel, market, accountId, aliasId])` (`readinessCoordinateKey`). */
  key: string
  channel: string
  marketplace: string
  accountId: string | null
  aliasKey: string
  /** Short words for the chip: "Shared", "Amazon IT", "eBay IT", "Shopify"; plus the store or alias when one market has more than one. */
  label: string
  /**
   * Live layer (step 3): set on a destination Nexus does not check readiness for — it only holds a listing that matches
   * no readiness destination (no account recorded, an account or market outside the business's footprint, an archived
   * listing customization, no market recorded). Why, in words. Absent on every readiness destination.
   */
  note?: string
}

/** One chip: the verdict of a row (family or product) on one destination. */
export interface ReadinessChip {
  destinationKey: string
  state: ReadinessScopeState
  /** Listings of this row on this destination by state (a product row: one listing). */
  counts: ReadinessStateCounts
  /** Distinct problems (field) on this destination, over the row's listings and languages. */
  issueCount: number
  /** A rebuild is waiting: `state` is the previous answer. */
  pending: boolean
  /** The oldest check on this destination. */
  computedAt: string | null
  /**
   * What the channel shows for this row's listings here (step 3 of the live layer). `null` on Shared, and for a caller
   * without `listings.view`; absent from an older API.
   */
  live?: ReadinessLiveSummary | null
  /** A member row's own listing on this destination (null = not listed there). Family rows carry `live` only. */
  listing?: ReadinessLive | null
}

/** Why a problem is a problem, in the page's words. */
export type ReadinessProblemKind = 'required' | 'translation' | 'setup' | 'rule' | 'check'

/** The most urgent problem of a row. */
export interface ReadinessNextStep {
  destinationKey: string
  field: string | null
  label: string
  message: string
  kind: ReadinessProblemKind
  /** Listings of the row this problem touches on that destination. */
  affected: number
  /** The product and language the link opens. */
  productId: string
  locale: string
  /** Bare studio path to the exact field (the web adds the business prefix). */
  href: string
}

/** Fields both row kinds share. */
export interface ReadinessRowBase {
  id: string
  sku: string
  name: string | null
  imageUrl: string | null
  photoCount: number
  state: ReadinessScopeState
  chips: ReadinessChip[]
  nextStep: ReadinessNextStep | null
  /** The oldest check in the row. */
  computedAt: string | null
  pending: boolean
  /** Bare studio path for the product. */
  editorHref: string
}

/** A top-level row: a family root (parent) or a single product. */
export interface ReadinessFamilyRow extends ReadinessRowBase {
  isParent: boolean
  /** Variants in the whole family (0 for a single product). */
  variantCount: number
  /** Members (the parent's own listing counts) that match the current search and filters. */
  matchingCount: number
}

/** A row inside an open family. */
export interface ReadinessMemberRow extends ReadinessRowBase {
  parentId: string | null
  /** The parent product's own listing ("Parent listing"), shown first. */
  isParentListing: boolean
  /** The variation's own words ("Black · L"): the names of one family start the same. Absent from an older API. */
  variant?: string | null
}

/** GET /api/catalog-transfer/readiness/families */
export interface ReadinessFamiliesPage {
  page: number
  /** 50, 100 or 200. */
  pageSize: number
  /** Top-level rows after search, filters and the state filter. The pager counts these. */
  total: number
  /** Listings after search and filters, before the state filter. */
  listingCount: number
  /** Products (parents and variants) with at least one listing after search and filters, before the state filter. */
  productCount: number
  /** The tiles: listings by state after search and filters, before the state filter. `all` is their sum. */
  stats: ReadinessStateCounts & { all: number }
  /** Every destination in the result, in chip order: Shared, then channel, market, store, alias. */
  destinations: ReadinessDestination[]
  /** The oldest check in the result. */
  computedAt: string | null
  /**
   * The header's "checked …" (2026-10-25): `latest` = the newest check in the result; `olderThanDay` = listings whose
   * last check (the oldest of their languages) is more than a day old. A filled ("not computed") listing has no check.
   */
  checked: { latest: string | null; olderThanDay: number }
  /** Families waiting for a rebuild. */
  pendingCount: number
  /** The live tiles (step 3). `null` for a caller without `listings.view`; absent from an older API. */
  liveStats?: ReadinessLiveCounts | null
  /** Listings in the result's scope that match no readiness destination (each shows as an extra chip). */
  unmatchedListings?: number
  /** A search with several terms (pasted SKUs, ASINs, Item IDs): how many, and the ones that matched nothing. */
  search?: { tokens: number; unmatched: string[] }
  rows: ReadinessFamilyRow[]
}

/** GET /api/catalog-transfer/readiness/families/:rootId/members — the open family, at most `limit` (default 10) rows. */
export interface ReadinessMembersPage {
  rootId: string
  shown: number
  /** Members that match the current search and filters. */
  total: number
  /** Variants in the whole family. */
  variantCount: number
  /** The places in the family with their words, as on the families page: they name the store where two share a market. */
  destinations?: ReadinessDestination[]
  rows: ReadinessMemberRow[]
}

/** One problem in the Fix window. */
export interface ReadinessProblem {
  field: string | null
  label: string
  kind: ReadinessProblemKind
  message: string
  /** Who requires the field here (a channel rule, a category schema…), when known. */
  requiredBy: string[]
  languages: string[]
  /** The listings it touches, at most 50; `productCount` is the full number. */
  products: Array<{ id: string; sku: string; name: string | null }>
  productCount: number
  /** Bare studio path to the field on the first product; null when no field is named. */
  href: string | null
}

/** GET /api/catalog-transfer/readiness/detail?productId=&family=1|0&destination= — the Fix window. */
export interface ReadinessDetail {
  productId: string
  family: boolean
  destination: ReadinessDestination
  state: ReadinessScopeState
  counts: ReadinessStateCounts
  computedAt: string | null
  pending: boolean
  /** The verdict per language (worst over the listings). */
  languages: Array<{ locale: string; state: ReadinessScopeState }>
  /** Required-and-empty first, then translations, setup, rules, other checks; then by listings touched. */
  problems: ReadinessProblem[]
  /** Notes of rows that could not be checked ("Not set up" reasons), distinct. */
  notes: string[]
  editorHref: string
  /** What the channel says (step 5). `null` on Shared and without `listings.view`; absent from an older API. */
  channel?: ReadinessChannelSection | null
}

/** The live event: one family's readiness changed. */
export interface ReadinessUpdatedPayload { rootProductId: string }

/*
 * ── Old eBay listing shells (25 October 2026 — docs/listings/READINESS-LISTING-SHELLS-2026-10-25.md) ─────────────────
 * The old eBay flat-file import made a product of its own for each extra eBay listing (`AIREON-ALT1`, …): a placeholder
 * that holds one eBay listing of another product. It is not a product to sell anywhere else. So it is checked, and may
 * get a listing, only on Shared and where it holds its own listing. Every other product: every destination.
 * The readiness rebuild, the index's minute check and draft listings all ask `readinessDestinationAllowed`.
 */

/** The product type of an old eBay listing shell. */
export const LISTING_SHELL_TYPE = 'EBAY_LISTING_SHELL'

export function isListingShell(productType: string | null | undefined): boolean {
  return productType === LISTING_SHELL_TYPE
}

/** A destination, or one of the product's own listings. Shared (the master content) has no channel. */
export interface ListingPlace { channel: string | null; market: string | null; accountId: string | null }

// The readiness index says UK where a listing may say GB.
const marketCode = (code: string | null) => {
  const upper = (code ?? '').toUpperCase()
  return upper === 'GB' ? 'UK' : upper
}

/**
 * May this product be checked on (or get a listing on) this destination? Shared: yes. A product that is not a shell:
 * yes. A shell: only where it holds one of its own listings: same channel, same market, and the same account when both
 * name one.
 */
export function readinessDestinationAllowed(
  product: { productType: string | null | undefined; ownListings: readonly ListingPlace[] },
  destination: ListingPlace,
): boolean {
  if (!destination.channel || !isListingShell(product.productType)) return true
  return product.ownListings.some(listing => listing.channel === destination.channel
    && marketCode(listing.market) === marketCode(destination.market)
    && (!listing.accountId || !destination.accountId || listing.accountId === destination.accountId))
}

/*
 * ── The live layer (25 October 2026 — docs/listings/LISTINGS-LIVE-LAYER-PLAN-2026-10-25.md, steps 3–6) ───────────────
 * Readiness says whether Nexus's saved data is good enough; the live layer says what the channel shows NOW, as far as
 * Nexus knows: the `ChannelListing` row (what Nexus last sent or read), its open `ListingIssue`s and Amazon
 * suppressions, and its drift. Never a fresh channel read. A listing belongs to a readiness destination when product,
 * channel, market (GB = UK), account and alias agree. The words are the product sheet's (`SellingState`, Owner
 * 2026-10-04: Active · Inactive · Not listed · Ended · Mixed).
 */

/** Why a listing differs from what Nexus holds. */
export type ReadinessOutOfSync = 'channel-differs' | 'push-failed'

/** One listing (a `ChannelListing` row) on its channel. */
export interface ReadinessLive {
  listingId: string
  state: SellingState
  /** Why the state is what it is, in words, when there is more to say ("Ended on eBay", "Old Nexus-only mark"). */
  reason: string | null
  /** ASIN, eBay Item ID, Shopify product id … */
  externalId: string | null
  /** Amazon: the parent ASIN of a variation. */
  externalParentId: string | null
  /** The live listing on the channel, when it has a page. */
  url: string | null
  price: number | null
  salePrice: number | null
  currency: string | null
  /** The quantity Nexus last sent or read. Amazon EU shares one number across its markets. */
  quantity: number | null
  /** Step 4: the price follows the master price (false = pinned on this listing). Absent from an older API. */
  followsMasterPrice?: boolean
  fulfillment: 'FBA' | 'FBM' | null
  /** The last push, as stored (`SYNCED`, `PENDING`, `FAILED`, …). */
  syncStatus: string | null
  lastSyncedAt: string | null
  lastSyncError: string | null
  /** Open channel messages: errors (suppressions included) and warnings. */
  channelErrorCount: number
  channelWarningCount: number
  suppressed: boolean
  outOfSync: ReadinessOutOfSync[]
  /** Nexus holds the sync for this listing (paused / held). */
  held: boolean
}

/** A row's listings on one destination, summed: the chip's live mark and the "On the channel" words. */
export interface ReadinessLiveSummary {
  /** `mixed` when the listings differ. */
  state: SellingState
  /** Products of the row with a listing here, and without. */
  listed: number
  notListed: number
  byState: Partial<Record<SellingState, number>>
  /** The parent's (or the single product's) channel id and link. */
  externalId: string | null
  url: string | null
  /** Over the listings here — one destination, so one currency. */
  priceMin: number | null
  priceMax: number | null
  currency: string | null
  quantity: number | null
  fulfillment: 'FBA' | 'FBM' | 'mixed' | null
  channelErrorCount: number
  suppressedCount: number
  outOfSyncCount: number
  syncFailedCount: number
  /** The oldest sync of the listings here. */
  lastSyncedAt: string | null
  /** More than one listing for one product here (GB and UK twins): reported, never picked. */
  duplicates: number
  /**
   * Step 4 — open channel WARNINGS of the listings here (`channelErrorCount` holds the errors): the Channel messages
   * column says both. Absent from an older API.
   */
  channelWarningCount?: number
  /** Step 4 — the counted listings whose price is pinned on the listing (not following the master price). */
  pricePinnedCount?: number
  /** Step 4 — the counted listings with a price (the denominator of `pricePinnedCount`). */
  pricedCount?: number
  /** Step 4 — the listings here by their last push (`ReadinessLive.syncStatus`): the worst, and how many of each. */
  push?: ReadinessPushSummary
}

/**
 * A listing's last push in four words (step 4): `failed` (the push failed), `waiting` (sent or queued, no answer yet),
 * `done` (the channel took it), `other` (a stored status Nexus has no word for). A listing never pushed has none.
 */
export type ReadinessPushState = 'failed' | 'waiting' | 'done' | 'other'
export interface ReadinessPushSummary {
  /** failed > waiting > other > done; null = no listing here was ever pushed. */
  worst: ReadinessPushState | null
  failed: number
  waiting: number
  done: number
  other: number
}

/* ── Step 4: sorting, column filters, export ─────────────────────────────────────────────────────────────────────────── */

/**
 * The server's row orders (`sort` on the families and members endpoints), each `asc` or `desc`; ties always fall to the
 * name, then the SKU, then the id (ascending, bytewise):
 *   state    the readiness state, worst first (the default)
 *   name     the product name, case-insensitive
 *   problems the distinct readiness problems (field × destination) plus the open channel errors (live only)
 *   checked  the oldest check first
 *   price    the lowest price on the one destination      ┐
 *   stock    the summed quantity on the one destination    │ live only (`listings.view`), and only when the request
 *   status   the share of Active listings on it            │ fixes ONE channel and market (and the store when the
 *   synced   the oldest sync on it                         ┘ market has more than one); else 400
 * Price, stock, status and synced read the main listing (no alias); a value nobody has sorts last either way.
 */
export const READINESS_SORTS = ['state', 'name', 'problems', 'checked', 'price', 'stock', 'status', 'synced'] as const
export type ReadinessSort = (typeof READINESS_SORTS)[number]
export type ReadinessSortDir = 'asc' | 'desc'
/** The sorts that need one destination (and live data). */
export const READINESS_DESTINATION_SORTS: readonly ReadinessSort[] = ['price', 'stock', 'status', 'synced']
export const ONE_MARKET_TO_SORT = 'Choose one market to sort by price, stock, status or last sync'

/**
 * The market page's column filters (step 4), applied on the one destination; ignored elsewhere and without
 * `listings.view`. Like the live filters they keep or drop whole families: a family stays when one of its main listings
 * there has a price in range, when its summed quantity is in range, and when one of its channel ids contains the text.
 */
export const READINESS_COLUMN_FILTER_KEYS = ['priceMin', 'priceMax', 'qtyMin', 'qtyMax', 'channelId'] as const
export type ReadinessColumnFilterKey = (typeof READINESS_COLUMN_FILTER_KEYS)[number]

/** GET /api/catalog-transfer/readiness/export — at most this many rows. */
export const READINESS_EXPORT_MAX_ROWS = 50_000
export type ReadinessExportFormat = 'csv' | 'xlsx'
/** `listing`: one row per product × destination; `family`: one row per family (live columns only on one destination). */
export type ReadinessExportLevel = 'listing' | 'family'

/** The live filter: a listing's state on its channel. `not_listed` = products with no listing on a destination. */
export type ReadinessLiveState = 'active' | 'paused' | 'draft' | 'not_listed' | 'ended' | 'unknown'
export const READINESS_LIVE_STATES: readonly ReadinessLiveState[] = ['active', 'paused', 'draft', 'not_listed', 'ended', 'unknown']

/**
 * The live flags. `error` = an open channel error, a failed last push, or a listing in error; `outOfSync` = the
 * channel differs from Nexus, or the last push failed; `lowStock` = active with quantity at or under the product's
 * low-stock threshold.
 */
export type ReadinessLiveFlag = 'error' | 'suppressed' | 'outOfSync' | 'lowStock'
export const READINESS_LIVE_FLAGS: readonly ReadinessLiveFlag[] = ['error', 'suppressed', 'outOfSync', 'lowStock']

/** The live tiles. Listings are `ChannelListing` rows (the menu badge's unit); `notListed` counts product × destination. */
export interface ReadinessLiveCounts {
  listings: number
  active: number
  paused: number
  draft: number
  ended: number
  unknown: number
  notListed: number
  error: number
  suppressed: number
  outOfSync: number
  lowStock: number
}

/** A channel message, word for word. */
export interface ReadinessChannelMessage {
  code: string | null
  severity: 'error' | 'warning' | 'info'
  message: string
  attributeNames: string[]
  /** Where it came from: the channel's answer to a push, a report, Nexus's own record. */
  source: string
  firstSeenAt: string | null
  lastSeenAt: string | null
}

export interface ReadinessSuppression {
  /** The `AmazonSuppression` row (step 5's "Mark resolved in Nexus" addresses it). */
  id: string
  reasonCode: string | null
  reasonText: string
  severity: string | null
  source: string
  suppressedAt: string | null
}

/** A field where the channel differs from Nexus. */
export interface ReadinessDiffer { field: string; nexus: string | null; channel: string | null; foundAt: string | null }

export interface ReadinessChannelListing {
  productId: string
  sku: string
  live: ReadinessLive
  messages: ReadinessChannelMessage[]
  suppressions: ReadinessSuppression[]
  differs: ReadinessDiffer[]
  /** The listing's last publish or selling change, as `readPublicationStatus` reads it; null = none recorded here. */
  lastPublish: { at: string; outcome: ReadinessPublishOutcome; message: string | null } | null
  /** The newest sync attempts of this listing (at most 10, newest first); absent from an older API. */
  syncAttempts?: ReadinessSyncAttempt[]
}

/**
 * This listing's own result in its last publish (`readPublicationStatus`, `StudioRowLastPublish.outcome`): SUBMITTED =
 * sent, the channel has not answered; ACCEPTED = the channel took it; VERIFIED = Nexus read it back as sent; FAILED = the
 * channel refused it (`message` says why); UNKNOWN = Nexus does not know this row's own result.
 */
export type ReadinessPublishOutcome = 'SUBMITTED' | 'ACCEPTED' | 'VERIFIED' | 'FAILED' | 'UNKNOWN'

/** One sync attempt of a listing (`SyncAttempt`), as stored. */
export interface ReadinessSyncAttempt { at: string; status: string; source: string; durationMs: number | null; error: string | null }

/** The Listing window's "On the channel" tab: the row's listings on one destination. */
export interface ReadinessChannelSection {
  summary: ReadinessLiveSummary
  listings: ReadinessChannelListing[]
  /** When Nexus read these rows. */
  readAt: string
}

/*
 * ── The Problems view (25 October 2026 — docs/listings/LISTINGS-LIVE-LAYER-PLAN-2026-10-25.md, step 7) ───────────────
 * Fix by problem, not product by product: one row per problem × destination, over the same result as the page (its
 * filters, search, tiles). Three sources: readiness (a field an index row names in `missing[]`), the channel's own
 * messages word for word (open `ListingIssue`s) and "Ready, not listed". The last two need `listings.view`.
 * "Products" counts the page's rows (family roots and single products), "Listings" what the problem touches there:
 * readiness listings (one product on one destination) for readiness and Ready-not-listed, listings on the channel for
 * channel messages. Show products filters the page by the row's `id` (`problem=<id>` on the families endpoint).
 */

export type ReadinessProblemSource = 'readiness' | 'channel' | 'notListed'

/** One row of the Problems view. */
export interface ReadinessProblemRow {
  /** Stable token: `r:<destinationKey>:<field>`, `c:<destinationKey>:<md5 of the message>:<code>`, `n:<destinationKey>`. */
  id: string
  source: ReadinessProblemSource
  /** The field's label (readiness), "Message from Amazon" (channel), "Ready, not listed". */
  label: string
  /** Readiness: the worst state of the listings it is on. Null for the other sources. */
  state: 'blocked' | 'warn' | null
  /** Readiness: why it is a problem (its most urgent entry's kind). */
  kind: ReadinessProblemKind | null
  /** Readiness: the field key ('' when the check names none). */
  field: string | null
  /** Channel: the channel's own code ('' when it sent none). */
  code: string | null
  /** Channel: the worst severity the message carries. */
  severity: 'error' | 'warning' | 'info' | null
  /** Word for word: the stored readiness sentence (its first listing's), or the channel's message. */
  message: string
  /** Where: the store and market, in the chips' words. */
  destination: ReadinessDestination
  products: number
  listings: number
}

/** GET /api/catalog-transfer/readiness/problems */
export interface ReadinessProblemsPage {
  /** Blocked before warnings before channel messages before Ready-not-listed; then most products first. */
  rows: ReadinessProblemRow[]
  /** Problem rows before the cap; more than `rows.length` when the list was cut. */
  total: number
  /** The cap (500). */
  limit: number
  /** Channel messages and Ready-not-listed are in (the caller has `listings.view`). */
  live: boolean
}

/* ── The check's sentences in words a person reads: the page and its files say the same (25 December 2026) ── */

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
