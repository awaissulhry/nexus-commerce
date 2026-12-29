import { runWithTraceId } from '../utils/request-context.js'
import { buildAmazonContentAttributes, type AmazonContentInput } from './pim/amazon-content-payload.js'
import { amazonContentRefusal, isAmazonContentPatchSet } from './amazon/validate-before-send.js'
import { noDestinationSentence, resolveDestinations, type Destination } from './outbound-destination.js';
import { syncShopifyLinkedListing, type LinkedListingWork } from './shopify/listing-write.service.js';
import { carriedQuantity, createOutboundRow, NO_QUANTITY_CODE, noQuantitySentence, quantityRowTarget, unnamedQuantitySentence, unnamedRowKind } from './outbound-rows.js'
import { ebaySend } from './gateway/ebay.js';
import { isFbaCoordinate as isFbaListing } from "../lib/amazon-fulfillment.js";
import { assertPushAllowed, type PushLockListing } from '@nexus/shared/push-lock'
import { readSaleWindows } from './pim/sale-window.js' // MX.1 (D-MX4) — the stored sale window a price push must carry
import { assertListingContentReviewed, PUBLISH_CONTENT_FIELDS } from './pim/publish-review-gate.js'
import { marketLanguages, languageTag } from './pim/market-languages.js'
import { assertInformationLocale } from './pim/information-locale.js'
import { getAmazonSellerId } from '../lib/amazon-sp-client.js'
import { assertWriteAccount, isWrongAccountWriteError } from './write-account-guard.js'
import prisma from "../db.js";
import { DELIST_OPERATOR_COPY } from './delist-error-codes.js';
import { logger } from "../utils/logger.js";
import { amazonSpApiClient } from "../clients/amazon-sp-api.client.js";
import {
  acquireAmazonPublishToken,
  checkAmazonCircuit,
  getAmazonPublishMode,
  recordAmazonOutcome,
} from "./amazon-publish-gate.service.js";
import {
  acquireEbayPublishToken,
  checkEbayCircuit,
  getEbayApiBaseForMode,
  getEbayPublishMode,
  recordEbayOutcome,
} from "./ebay-publish-gate.service.js";
import { getShopifyPublishMode } from "./shopify-publish-gate.service.js";
import { getEtsyPublishMode } from "./etsy-publish-gate.service.js";
import {
  digestPayload,
  writeAttemptLog,
} from "./channel-publish-audit.service.js";
import { ebayAuthService } from "./ebay-auth.service.js";
import { listingPublishService } from "./listing-publish.service.js";
import { priceRefusalFor } from "./price-bounds.service.js";
import { confirmEbayOfferPrice, ebayFixedPriceOfferOf, ebayMarketplaceIdOf, offerPriceOf, pickEbayPriceOffer } from "./ebay-price-readback.service.js";
import { AMAZON_EU_SHARED_MARKETS } from "./amazon-eu-quantity-guard.js";
import { resolveMembershipIntended } from "./sync-control-core.js";
import { marketCurrency } from './pim/market-currency.js';
import { ledgerInputs, loadSyncLedgers } from "./stock-pool/sync-ledgers.js";
import { loadChannelPolicies, policyFor } from "./sync-control-policy.service.js";
import { publishOrderEvent } from "./order-events.service.js";
import { productEventService } from "./product-event.service.js";
import { recordListingSyncOutcome } from "./listing-sync-outcome.js";
import { newerPriceThan, PRICE_REPLACED_CODE, priceToSend } from './pim/newest-price.js'
import { TEXT_REPLACED_CODE, textToSend } from './pim/newest-text.js'
import { PERSON_STOCK_SOURCES } from "./stock-push-sources.js";
import {
  buildReviseInventoryStatusXml,
  callTradingApi,
  EBAY_INVENTORY_MANAGED_CODE,
  ebaySiteMarket,
  isEbayInventoryManagedRefusal,
  reviseInventoryStatus as ebayReviseInventoryStatus,
  reviseInventoryStatusBatch as ebayReviseInventoryStatusBatch,
  REVISE_INVENTORY_STATUS_MAX_ENTRIES,
  siteIdForMarket,
  tradingErrorBlocks,
  type TradingCallResult,
} from "./ebay-trading-api.service.js";
import { ebayTradingCodeClass } from './gateway/vocabulary.js'
import { usesEbayInventory } from './pim/ebay-listing-model.js'
import { ebayListingLanguage } from './gateway/channels.js';
import { tryResolveConnection } from './connection-resolver.service.js'
import { syncNativeShopifyOffer } from './shopify/offer-sync.service.js'
import { amazonOfferReadFailure, amazonPriceOfferPlan, readAmazonOfferLive } from './amazon/purchasable-offer.js'
import { BUSINESS_PRICE_SYNC_TYPE, businessNormalPrice, storedBusinessSetting } from './amazon/business-offer.js'
import { sendAmazonBusinessOffer, type BusinessSendOutcome } from './amazon/business-offer-send.js'
import { readAmazonOfferFacts, type AmazonOfferFacts } from './amazon/offer-facts.js'
import { AMAZON_PRICE_OUTSIDE_SELLER_BOUNDS, amazonFulfillmentAvailability, amazonPurchasableOffer, amazonSellerBoundsRefusal } from './amazon/offer-attributes.js'
import { PURCHASABLE_OFFER_LEAVES } from './amazon/offer-fields.js'
import { amazonSendQuantity, readEuIntentRows, routedSendCeiling } from './amazon/send-quantity.js'
import { CHANNEL_SKU_UNRESOLVED, listingSendSku } from './listings/listing-send-sku.js'
import type { OfferingChange } from './etsy/inventory.js'
import { AD_SYNC_TYPES as AD_SYNC_TYPE_LIST } from './ads-core/ad-mutation-state.js'

// Phase 3 — test seam for the Trading-API network call.
// Overridable in unit tests; defaults to the real Phase-1 fn.
export const __ebayTrading = {
  reviseInventoryStatus: ebayReviseInventoryStatus,
  reviseInventoryStatusBatch: ebayReviseInventoryStatusBatch,
}

// RT.2 — per-item revise pacing. eBay hard-caps ~250 revises per listing per
// CALENDAR DAY (each ReviseInventoryStatus CALL counts once, hence the ≤4-SKU
// batching). The debounce spaces successive revises of one ItemID; a debounced
// row re-arms via the deferral disposition WITHOUT consuming retry budget, and
// coalescing usually replaces it with a fresher row before it re-fires.
const EBAY_REVISE_MIN_INTERVAL_MS = Number(process.env.NEXUS_EBAY_REVISE_MIN_INTERVAL_MS ?? 15_000);
const EBAY_REVISE_DAILY_WARN = Number(process.env.NEXUS_EBAY_REVISE_DAILY_WARN ?? 150);
const _reviseDayCounts = new Map<string, { day: string; count: number }>();

/** Count a Trading revise call for an item; returns today's total (UTC day). */
export function countEbayReviseCall(itemId: string, now: number = Date.now()): number {
  const day = new Date(now).toISOString().slice(0, 10);
  const cur = _reviseDayCounts.get(itemId);
  if (!cur || cur.day !== day) {
    _reviseDayCounts.set(itemId, { day, count: 1 });
    return 1;
  }
  cur.count += 1;
  return cur.count;
}

// Advertising mutations (bids/budgets/state) ride the same OutboundSyncQueue
// table but are owned exclusively by the dedicated ads-sync worker
// (ads-sync.worker.ts → dispatchToAmazon, gated by checkAdsWriteGate). This
// generic listings processor must NOT pick them up — routing an AD_BID_UPDATE
// through syncToAmazon (the listings PATCH path) fails it at the listings
// publish gate and starves the real ads dispatcher. Exclude them from both the
// pending and retry selections.
// 1a (CM-4) — the shared list: this copy lacked rename, portfolio-move and portfolio rows, so this processor claimed
// them and sent them down the listings path, which cannot deliver an ads write.
const AD_SYNC_TYPES = AD_SYNC_TYPE_LIST;

/** What the cron's dispatch reads with each row (P1.4 — the Shopify native lane reads the listing's mapping). */
const TICK_ROW_INCLUDE = { product: true, channelListing: true } as const

/**
 * SAFE-3 (Bulk Operations) — the rows one cron tick sends, stock first.
 *
 * Every row a bulk save queues for a master price or a shared text (and its stock edits) leaves through this tick, not
 * through BullMQ (inside a caller's transaction the cascades add no job). The tick took the OLDEST rows, so a 2,000-row
 * price change filled the next ten ticks and a sale's stock row made after it waited behind it: overselling on FBM and
 * eBay. Now each tick takes the ready QUANTITY_UPDATE rows first (oldest first), then the rest oldest first.
 *
 * Rule (lead, 2026-12-08): a quantity row never goes ahead of an OLDER ready row of the SAME listing — a create, a
 * publish, a full sync or a price queued before it is sent first (a quantity push to a listing that is not there yet
 * fails). Such a quantity row keeps its place in the oldest-first part. "Ready" is what the tick could send now:
 * PENDING, not an ads row, hold passed.
 */
export async function pendingRowsForTick(now: Date, take: number) {
  const ready = {
    syncStatus: 'PENDING' as const,
    syncType: { notIn: [...AD_SYNC_TYPES] },
    OR: [{ holdUntil: null }, { holdUntil: { lte: now } }],
  };
  const isQuantity = (row: { syncType: string }) => row.syncType === 'QUANTITY_UPDATE';
  const at = (date: Date | null | undefined) => (date instanceof Date ? date.getTime() : 0);
  // 1. The oldest ready rows, as before. Every row older than one of them is among them.
  const window = await prisma.outboundSyncQueue.findMany({ where: ready, include: TICK_ROW_INCLUDE, orderBy: { createdAt: 'asc' }, take });
  // 2. A full window may leave newer ready stock rows out: they are read too. (A window that is not full holds every
  //    ready row already.) Each read is narrowed again here, so it keeps only what it asked for.
  const inWindow = new Set(window.map((row) => row.id));
  const extra = window.length < take ? [] : (await prisma.outboundSyncQueue.findMany({
    where: { ...ready, syncType: 'QUANTITY_UPDATE', id: { notIn: [...inWindow] } },
    include: TICK_ROW_INCLUDE,
    orderBy: { createdAt: 'asc' },
    take,
  })).filter((row) => isQuantity(row) && !inWindow.has(row.id));
  // 3. The oldest other ready row of each listing: from the window, and (for a stock row read in step 2) from the table.
  const oldestOther = new Map<string, number>();
  const noteOther = (row: { channelListingId: string | null; syncType: string; createdAt: Date }) => {
    if (!row.channelListingId || isQuantity(row) || AD_SYNC_TYPES.includes(row.syncType as never)) return;
    const seen = oldestOther.get(row.channelListingId);
    if (seen === undefined || at(row.createdAt) < seen) oldestOther.set(row.channelListingId, at(row.createdAt));
  };
  for (const row of window) noteOther(row);
  const extraListings = [...new Set(extra.flatMap((row) => (row.channelListingId ? [row.channelListingId] : [])))];
  if (extraListings.length) {
    const others = await prisma.outboundSyncQueue.findMany({
      where: { ...ready, syncType: { notIn: [...AD_SYNC_TYPES, 'QUANTITY_UPDATE'] }, channelListingId: { in: extraListings } },
      select: { channelListingId: true, syncType: true, createdAt: true },
    });
    for (const row of others) noteOther(row);
  }
  // 4. Stock rows first, oldest first — but not one with an older other row of its listing (a same-moment one counts as
  //    older: the old order between the two was not defined). Then the window's other rows, oldest first.
  const first = [...window, ...extra].filter((row) => {
    if (!isQuantity(row)) return false;
    const older = row.channelListingId ? oldestOther.get(row.channelListingId) : undefined;
    return older === undefined || older > at(row.createdAt);
  }).sort((a, b) => at(a.createdAt) - at(b.createdAt));
  const sentFirst = new Set(first.map((row) => row.id));
  return [...first, ...window.filter((row) => !sentFirst.has(row.id))].slice(0, take);
}

// ── RT.0 — failure disposition (cron drain path) ────────────────────────────
// The old handleSyncFailure burned the 3-attempt budget in 2s/4s/8s — inside a
// single 10-minute circuit-open episode every attempt fails and the row goes
// terminally FAILED (invisible: no isDead). New semantics:
//   • circuit-open / rate-limited failures are DEFERRALS: retryCount is NOT
//     consumed, the row re-arms after the episode should have passed.
//   • genuinely retryable failures back off 30s / 2m / 10m (+ jitter ≤20%).
//   • non-retryable (validation-class) failures are terminal immediately.
//   • every terminal row is dead-lettered (isDead + diedAt + SYNC_DEAD event)
//     for parity with the BullMQ worker path (P3.2).

const RETRY_BACKOFF_MS = [30_000, 120_000, 600_000] as const;
const CIRCUIT_DEFER_MS = 5 * 60_000;
const RATE_LIMIT_DEFER_MS = 60_000;
// AS.1 — auth-class outages (revoked token / missing authorization role) are
// account-level episodes: no retry can succeed until the credential is fixed,
// so burning the 3-attempt budget just converts the whole queue into
// MAX_RETRIES_EXCEEDED dead-letters (812 measured during the 2026-07-20 403
// incident). Defer longer than a circuit episode; the latency-watchdog
// tripwire (CHANNEL_AUTH_FAILURE) owns making the outage visible.
const AUTH_DEFER_MS = 15 * 60_000;
// Matches the P0b-era honest client messages ("HTTP 403 — Unauthorized:
// Access to requested resource is denied.") and LWA refresh failures.
// Deliberately narrow: eBay transient 401s ("Invalid access token") keep
// their existing transient/circuit classification and self-heal via token
// refresh.
const AUTH_CLASS_RE = /Unauthorized|invalid_grant|Access to requested resource is denied|writes are paused until the operator reconnects|Held, nothing sent:.*(?:needs to be reconnected|no .* token for this account)/i;
const AUTH_HOLD_CODES = new Set(['AUTH_REQUIRED', 'ACCOUNT_NEEDS_SIGNIN', 'CONNECTION_NEEDS_REAUTH', 'TOKEN_UNAVAILABLE']);
// 2026-09-30 — another change to the same Etsy listing holds its inventory lock (etsy/listing-lock.ts). Nothing was
// sent; the row waits its turn and spends no retry.
const LISTING_BUSY_DEFER_MS = 30_000;

export function withJitter(ms: number): number {
  return Math.round(ms * (1 + Math.random() * 0.2));
}

export type FailureDisposition =
  | { kind: "deferral"; nextRetryAt: Date; errorCode: "CIRCUIT_OPEN_DEFERRED" | "AUTH_REQUIRED" | "ETSY_LISTING_BUSY" }
  | { kind: "terminal"; errorCode: string }
  | { kind: "retry"; nextRetryAt: Date; errorCode: "RETRY_SCHEDULED" };

export function computeFailureDisposition(
  queueItem: { retryCount: number; maxRetries?: number | null },
  errorMessage: string,
  opts?: { errorCode?: string; retryable?: boolean },
  now: number = Date.now(),
): FailureDisposition {
  if (opts?.errorCode === "ETSY_LISTING_BUSY") {
    return { kind: "deferral", nextRetryAt: new Date(now + withJitter(LISTING_BUSY_DEFER_MS)), errorCode: "ETSY_LISTING_BUSY" };
  }
  const isCircuitOpen =
    opts?.errorCode === "EBAY_CIRCUIT_OPEN" || /circuit open/i.test(errorMessage);
  const isRateLimited =
    opts?.errorCode === "EBAY_RATE_LIMITED" || /rate limit/i.test(errorMessage);
  // RT.2 — a debounced revise is episode-style too: re-arm shortly, no budget.
  // SC.5-fix — ALSO match the message: any path that drops the errorCode
  // (measured 2026-07-20: 20 debounce dead-letters) must still defer.
  const isDebounced =
    opts?.errorCode === "EBAY_REVISE_DEBOUNCED" || /debounced:/i.test(errorMessage);
  // A structural colour sync can take longer than the normal stock retry window. Its lease is a wait, not a failure.
  const isColourSyncBusy = opts?.errorCode === "SHOPIFY_COLOUR_SYNC_BUSY";
  if (isCircuitOpen || isRateLimited || isDebounced || isColourSyncBusy) {
    const defer = isCircuitOpen ? CIRCUIT_DEFER_MS : RATE_LIMIT_DEFER_MS;
    return {
      kind: "deferral",
      nextRetryAt: new Date(now + withJitter(defer)),
      errorCode: "CIRCUIT_OPEN_DEFERRED",
    };
  }
  if (AUTH_HOLD_CODES.has(opts?.errorCode ?? '') || AUTH_CLASS_RE.test(errorMessage)) {
    return {
      kind: "deferral",
      nextRetryAt: new Date(now + withJitter(AUTH_DEFER_MS)),
      errorCode: "AUTH_REQUIRED",
    };
  }
  if (opts?.retryable === false) {
    return { kind: "terminal", errorCode: opts?.errorCode ?? "NON_RETRYABLE" };
  }
  const newRetryCount = queueItem.retryCount + 1;
  const maxRetries = queueItem.maxRetries || 3;
  if (newRetryCount >= maxRetries) {
    return { kind: "terminal", errorCode: "MAX_RETRIES_EXCEEDED" };
  }
  const backoff =
    RETRY_BACKOFF_MS[Math.min(newRetryCount - 1, RETRY_BACKOFF_MS.length - 1)];
  return {
    kind: "retry",
    nextRetryAt: new Date(now + withJitter(backoff)),
    errorCode: "RETRY_SCHEDULED",
  };
}

// ── RT.0 — eBay "listing ended" auto-heal ───────────────────────────────────
// Trading-API failures arrive as Ack=Failure with an error code in the thrown
// message, e.g.: `eBay ReviseInventoryStatus Failure: Non puoi modificare
// un'inserzione scaduta "256552369326". (code 21916750)`. A dead listing is a
// PER-LISTING terminal condition: pushing at it can never succeed, and letting
// it record circuit outcomes froze the whole marketplace lane for ~10 minutes
// per episode (measured incident, 2026-07-19). Fail-closed: only the codes
// below auto-end a membership; everything else keeps the existing behavior.
const EBAY_ENDED_LISTING_CODES = new Set(
  (process.env.NEXUS_EBAY_ENDED_CODES ?? "21916750")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

export function matchEbayEndedListingCode(message: string): string | null {
  for (const m of message.matchAll(/\(code (\d+)\)/g)) {
    if (EBAY_ENDED_LISTING_CODES.has(m[1])) return m[1];
  }
  return null;
}

/**
 * 2026-10-06 (Trading stock sync, review S2) — what eBay's refusal of a Trading listing's ReviseInventoryStatus means for
 * its row, from eBay's own error blocks (`tradingErrorBlocks`: ErrorCode + ErrorClassification) read through the ONE
 * Trading code table (`ebayTradingCodeClass`, the gateway's):
 *   - 'signin'    — a token error (931 / 932 / 16110 / 17470 / 21917053): nothing helps until the account signs in again;
 *   - 'transient' — eBay's own trouble: a code the table calls transient or rate-limited (10007 system error, 518 call
 *     limit, …), or an answer whose every error block is classified SystemError;
 *   - 'refused'   — anything else: eBay's refusal of this item or SKU.
 * Before, every one of them was a terminal refusal: one expired token or one call-limit day dead-lettered every Trading
 * stock row. An answer with no error blocks (a thrown failure that kept only its sentence) is read from `codes`.
 */
export function tradingRowRefusalKind(raw: string | null | undefined, codes: readonly string[]): "signin" | "transient" | "refused" {
  const blocks = tradingErrorBlocks(String(raw ?? ""));
  const classes = (blocks.length > 0 ? blocks.map((b) => b.code) : [...codes]).filter(Boolean).map((code) => ebayTradingCodeClass(code));
  if (classes.some((c) => c === "auth_revoked" || c === "auth_expired")) return "signin";
  if (classes.some((c) => c === "transient" || c === "rate_limited")) return "transient";
  if (blocks.length > 0 && blocks.every((b) => b.classification.trim() === "SystemError")) return "transient";
  return "refused";
}

/** 2026-10-06 — a shared listing membership of one SKU on one eBay item, as the Trading listing lane reads it. */
type SharedMemberFacts = {
  id: string;
  marketplace: string;
  productId: string | null;
  followPool: boolean;
  pinnedQuantity: number | null;
  stockBuffer: number;
  channelConnectionId: string | null;
};

// ── eBay payload helpers (Phase 0.1) ───────────────────────────────────────
// On eBay, price lives on the OFFER and quantity on the inventory_item — two
// different endpoints — and createOrReplaceInventoryItem REPLACES the whole
// item, so we GET-merge-PUT to avoid wiping listing content. The prior single
// inventory_item PUT put price on the item, used the wrong qty key, and
// hardcoded USD, so master price/stock changes silently never reached eBay.

/**
 * P4.4a — from the `Marketplace` row, not `EBAY_GB ? GBP : EUR`.
 *
 * The old form was wrong for every eBay market whose currency is neither of
 * those, and it refused nothing: an unconfigured market silently priced in EUR.
 * `marketCurrency` refuses instead, because a wrong currency is a money defect
 * the channel reports as success.
 */
export async function ebayCurrencyForMarket(marketplaceId: string | undefined): Promise<string> {
  return marketCurrency('EBAY', marketplaceId ?? 'EBAY_IT');
}

/** eBay Inventory API requires BOTH language headers set to the marketplace
 *  locale, plus the marketplace id, on every call (error 25709 otherwise). */
export async function ebayInventoryHeaders(token: string, marketplaceId: string): Promise<Record<string, string>> {
  const mp2 = (marketplaceId ?? "EBAY_IT").replace(/^EBAY_/, "");
  const lang = await ebayListingLanguage(mp2);
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    "Content-Language": lang,
    "Accept-Language": lang,
    "X-EBAY-C-MARKETPLACE-ID": marketplaceId ?? "EBAY_IT",
  };
}

/** Merge quantity/content into an existing inventory_item so the createOrReplace
 *  PUT doesn't drop the rest of the listing. */
export function mergeEbayInventoryItem(
  existing: Record<string, any>,
  payload: { quantity?: number; title?: string; description?: string; images?: string[]; mappingAspects?: Record<string, string[] | null> },
): Record<string, any> {
  const merged: Record<string, any> = { ...existing };
  if (payload.quantity !== undefined) {
    merged.availability = {
      ...(existing.availability ?? {}),
      shipToLocationAvailability: { quantity: payload.quantity },
    };
  }
  if (payload.title || payload.description || (payload.images && payload.images.length > 0)) {
    merged.product = { ...(existing.product ?? {}) };
    if (payload.title) merged.product.title = payload.title;
    if (payload.description) merged.product.description = payload.description;
    if (payload.images && payload.images.length > 0) merged.product.imageUrls = payload.images;
  }
  if (payload.mappingAspects) {
    merged.product = { ...(merged.product ?? {}) };
    const aspects = { ...(merged.product.aspects ?? {}) };
    for (const [name, value] of Object.entries(payload.mappingAspects)) {
      if (value === null) delete aspects[name];
      else aspects[name] = value;
    }
    merged.product.aspects = aspects;
  }
  return merged;
}

/** Update an existing offer's price, preserving its other fields. */
export function buildEbayOfferUpdate(
  existingOffer: Record<string, any>,
  price: number,
  currency: string,
): Record<string, any> {
  return {
    ...existingOffer,
    pricingSummary: { price: { value: price.toFixed(2), currency } },
  };
}

// Amazon EU marketplace IDs (Phase 0.2). The price PATCH was hardcoded to the
// US marketplace (ATVPDKIKX0DER) for an Amazon-IT seller; resolve the listing's
// real marketplace, defaulting to IT (the primary market) — never US.
const AMAZON_MARKETPLACE_IDS: Record<string, string> = {
  IT: "APJ6JRA9NG5V4", DE: "A1PA6795UKMFR9", FR: "A13V1IB3VIYZZH", ES: "A1RKKUPIHCS9HS",
  NL: "A1805IZSGTT6HS", SE: "A2NODRKZP88ZB9", PL: "A1C3SOZRARQ6R3", BE: "AMEN7PMS3EDWL",
  IE: "A28R8C7NBKEWEA", UK: "A1F83G8C2ARO7P", GB: "A1F83G8C2ARO7P", US: "ATVPDKIKX0DER",
};

/** A-24 (R-20) — the id for a known market code (or a full id), or null. Never a default market. */
export function amazonMarketplaceIdOrNull(mp: string | null | undefined): string | null {
  if (!mp) return null;
  if (/^A[A-Z0-9]{9,}$/.test(mp)) return mp;
  return AMAZON_MARKETPLACE_IDS[mp.toUpperCase()] ?? null;
}

export function resolveAmazonMarketplaceId(mp: string | undefined): string {
  if (!mp) return AMAZON_MARKETPLACE_IDS.IT;
  if (/^A[A-Z0-9]{9,}$/.test(mp)) return mp; // already a full Amazon marketplace id
  return AMAZON_MARKETPLACE_IDS[mp.toUpperCase()] ?? AMAZON_MARKETPLACE_IDS.IT;
}

/** The offer facts the jobs send (`offer-facts.ts`, `job` lane), with what the queue row itself carries on top. */
type JobOfferFacts = Pick<AmazonOfferFacts, 'values' | 'source' | 'fulfilmentCodes' | 'fbaByCode'>

/**
 * Amazon sheet gaps — the facts a price or stock push sends: the listing's LIVE facts (never a draft), with the row's
 * own price (the send price it was queued with) and, when the row names one, its sale. No facts = only what the row
 * carries (a caller with no listing).
 */
export function amazonJobOfferFacts(
  payload: { price?: number | null; salePrice?: unknown; salePriceStart?: string | null; salePriceEnd?: string | null },
  marketplaceCode: string,
  listingFacts?: JobOfferFacts,
): JobOfferFacts {
  const base = listingFacts ?? readAmazonOfferFacts({ marketplace: marketplaceCode, platformAttributes: {} }, 'job')
  const values = { ...base.values }
  const source = { ...base.source }
  if (payload.price !== undefined) {
    values.our_price = { mode: values.our_price.mode, price: payload.price ?? null }
    if (payload.price != null) source.our_price = 'live'
  }
  if (payload.salePrice !== undefined) {
    values.sale = payload.salePrice == null ? null : { price: Number(payload.salePrice), start: payload.salePriceStart ?? null, end: payload.salePriceEnd ?? null }
    source.sale = 'live'
  }
  return { values, source, fulfilmentCodes: base.fulfilmentCodes, fbaByCode: base.fbaByCode }
}

/**
 * A4.0 — build a CORRECT Amazon Listings Items PATCH body. The old
 * constructAmazonPayload emitted non-schema attribute names (`title`, `price`,
 * `fulfillmentAvailability`) inside a bare `{attributes}` object — Amazon's PATCH
 * needs `{ productType, patches: [{op,path:/attributes/<name>,value}] }` with the
 * real schema names (item_name / product_description / bullet_point /
 * purchasable_offer / fulfillment_availability) and value shapes. Mirrors the
 * proven buildJsonFeedBody attribute shapes; same serializer semantics everywhere.
 *
 * Amazon sheet gaps (bug 2) — both offer roots come from THE send builder (`amazon/offer-attributes.ts`) over the
 * listing's live facts (`offer`), because a `replace` sets the WHOLE root: a stock push used to send `[{DEFAULT,
 * quantity}]` and wipe the handling time and restock date; a price push wiped the min/max seller price, MAP price, offer
 * dates and Automate Pricing rule. Now each root keeps every leaf Nexus knows (its own store, else Amazon's report).
 */
export async function buildAmazonListingPatch(
  payload: SyncPayload,
  marketplaceCode: string,
  productType: string,
  fulfillmentMethod?: string | null,
  content?: Omit<AmazonContentInput, 'marketplace' | 'marketplaceId'>,
  offer?: { facts?: JobOfferFacts; isParent?: boolean; today?: string },
): Promise<Record<string, any>> {
  const rawCode = (marketplaceCode || "IT").toUpperCase();
  const code = Object.entries(AMAZON_MARKETPLACE_IDS).find(([, id]) => id === rawCode)?.[0] ?? rawCode;
  const marketplaceId = resolveAmazonMarketplaceId(code);
  const hasContent = !!(payload.title || payload.description || payload.bulletPoints?.length);
  const languages = hasContent && !content ? await marketLanguages('AMAZON', code) : [];
  const language = payload.language ?? languages[0];
  if (hasContent && !content) assertInformationLocale('AMAZON', language, languages);
  const language_tag = hasContent && !content ? languageTag(language, code) : undefined;
  const isFba = String(fulfillmentMethod ?? "").toUpperCase() === "FBA";
  const attrs: Record<string, any> = {};

  if (content) Object.assign(attrs, await buildAmazonContentAttributes({ ...content, marketplace: code, marketplaceId }));
  else {
  if (payload.title) {
    attrs.item_name = [{ value: String(payload.title), marketplace_id: marketplaceId, language_tag }];
  }
  if (payload.description) {
    attrs.product_description = [{ value: String(payload.description), marketplace_id: marketplaceId, language_tag }];
  }
  const bullets = (payload as any).bulletPoints;
  if (Array.isArray(bullets) && bullets.length > 0) {
    attrs.bullet_point = bullets.filter(Boolean).map((b: any) => ({ value: String(b), marketplace_id: marketplaceId, language_tag }));
  }
  }
  const facts = payload.price !== undefined || payload.quantity !== undefined ? amazonJobOfferFacts(payload, code, offer?.facts) : null;
  if (payload.price !== undefined) {
    // P4.4a — from the Marketplace row, not a UK/GB ternary. Resolved HERE rather
    // than at the top of the builder so a CONTENT-only push to a market with no
    // currency configured is not refused for a price it is not sending.
    const currency = await marketCurrency('AMAZON', code);
    // MX.1 (D-MX4) — the sale rides the SAME purchasable_offer instance as our_price, so the one `op:replace` this
    // builder emits carries both and a price push never wipes the sale (report 19 §5.9); a sale without both dates is
    // never emitted (`amazon/discounted-price.ts`). The other offer leaves Nexus knows ride it too (gaps 1–3).
    // `syncToAmazon` turns this replace into a MERGE on the live offer instance at send time
    // (amazon/purchasable-offer.ts); the replace goes out as built only for a first offer.
    // No price, or a parent (no offer of its own): no root at all, never one that clears Amazon's price.
    const purchasableOffer = amazonPurchasableOffer({ marketplaceId, currency, facts: facts!, sendPrice: payload.price, isParent: offer?.isParent });
    if (purchasableOffer) attrs.purchasable_offer = purchasableOffer;
  }
  // B2 — FBA stock is owned by Amazon. Pushing a merchant fulfillment_availability
  // (DEFAULT channel) for an FBA SKU flips the offer to FBM and overwrites Amazon's
  // managed quantity. So only emit a merchant quantity for FBM (or unknown — the
  // common, safe default). For FBA we leave fulfillment untouched (handled upstream).
  if (payload.quantity !== undefined && !isFba) {
    // P0b — canonical schema shape: channel-scoped entries (the marketplace comes from the ?marketplaceIds query
    // param), `[{DEFAULT, quantity, handling time, restock date (future only), always available}]`. The builder also
    // refuses an AMAZON_* code in the listing's facts (FBA, Remote Fulfilment, VCS) and an unreadable one: no root.
    const fulfilment = amazonFulfillmentAvailability({ facts: facts!, fba: isFba, live: true, quantity: payload.quantity, isParent: offer?.isParent, today: offer?.today });
    if (fulfilment) attrs.fulfillment_availability = fulfilment;
  }

  return {
    productType,
    patches: [...Object.entries(attrs).map(([k, v]) => ({ op: "replace", path: `/attributes/${k}`, value: v })), ...(payload.source === 'FM_CATALOG_CASCADE' ? payload.mappingAttributePatches ?? [] : [])],
  };
}

/**
 * B2 / FBA-flip fix — is this Amazon listing FBA (Amazon-fulfilled)? Returns true
 * (⇒ caller must NOT push a merchant DEFAULT quantity) on ANY FBA signal:
 *   • the listing's explicit FBA method, or a persisted AMAZON_* channel code;
 *   • Product.fulfillmentMethod === 'FBA' — STANDALONE, no longer gated on the
 *     listing method being null. A stale/wrong listing 'FBM' must not authorize a
 *     flip: that gate is exactly what let real FBA offers get flipped to FBM;
 *   • positive FBA evidence the caller resolved (FBA stock on hand / active FBA offer).
 * Fail-closed: when fulfillment is ambiguous we treat it as FBA and SKIP the qty
 * push. Cost = a missed merchant-qty sync for a genuinely-FBM listing of an
 * FBA-default product (benign, recoverable); avoided cost = flipping an FBA offer to
 * "Venduto e spedito da …" (catastrophic). Pure + testable.
 */
export { isFbaCoordinate as isFbaListing } from "../lib/amazon-fulfillment.js";

/**
 * B3 — map a master CONTENT_UPDATE payload to a Shopify Admin API product
 * update body. Title is pushed only when non-empty (Shopify rejects an empty
 * product title); description → body_html (an explicit '' clears the body).
 * Returns null when there's no Shopify-supported field to push (e.g. a
 * bullets-only change) OR the product id is unusable — caller skips the PUT.
 * Pure + testable. (bulletPoints → body_html merge = follow-up B3.1.)
 */
export function buildShopifyProductUpdate(
  shopifyProductId: string | number | null | undefined,
  payload: { title?: string | null; description?: string | null },
): { product: Record<string, unknown> } | null {
  const numId = typeof shopifyProductId === "string" ? parseInt(shopifyProductId, 10) : shopifyProductId;
  if (!numId || Number.isNaN(numId)) return null;
  const product: Record<string, unknown> = { id: numId };
  let has = false;
  if (payload.title != null && String(payload.title).trim() !== "") {
    product.title = String(payload.title);
    has = true;
  }
  if (payload.description !== undefined) {
    product.body_html = payload.description == null ? "" : String(payload.description);
    has = true;
  }
  return has ? { product } : null;
}

/**
 * Phase 1 — at dispatch time, the freshest committed quantity is the current
 * ChannelListing.quantity (the cascade always updates it transactionally to the
 * latest value). Pushing that instead of the payload snapshot prevents a stale
 * in-flight job from overwriting a newer value (last-writer-wins). `0` is a real
 * value (out of stock) and must not be treated as falsy.
 */
export function resolveDispatchQuantity(
  currentListingQty: number | null | undefined,
  payloadQty: number | null | undefined,
): number | undefined {
  if (typeof currentListingQty === 'number') return currentListingQty
  return payloadQty ?? undefined
}

/**
 * Phase 2 — hard oversell guard. Clamp a requested dispatch quantity to what
 * the backing pool can actually ship. `clamped` flags an overshoot so the
 * caller can emit a sync.oversell.clamped event (never silent). Pure.
 */
export function applyOversellClamp(
  requested: number,
  available: number,
): { quantity: number; clamped: boolean } {
  if (requested > available) return { quantity: available, clamped: true }
  return { quantity: requested, clamped: false }
}

// ── Data Structures ──────────────────────────────────────────────────────

interface SyncPayload {
  price?: number;
  quantity?: number;
  categoryAttributes?: Record<string, any>;
  title?: string;
  description?: string;
  images?: string[];
  [key: string]: any;
}

interface QueueResult {
  success: boolean;
  queueId?: string;
  message: string;
}

interface SyncResult {
  success: boolean;
  queueId: string;
  channel: string;
  status: string;
  message: string;
  error?: string;
  /** Stable error classifier (e.g. EBAY_VALIDATION, EBAY_TRANSIENT). Copied
   *  by the BullMQ worker onto OutboundSyncQueue.errorCode so the operator
   *  sees the real cause instead of the downstream circuit-open message. */
  errorCode?: string;
  retryable?: boolean;
  /** PD.3 — true when the "success" was a dry-run/sandbox no-op (nothing actually
   *  published). The worker marks these SKIPPED, not SUCCESS, so the grid doesn't
   *  show false green. */
  dryRun?: boolean;
  /** CX (review 2026-09-26) — report-only work to start AFTER the row is written (`startAfterAnswer`). */
  afterAnswer?: () => Promise<unknown>;
  /** What really went, when it is not what the row held at its claim: an older price row with the newer price, a text row without its old texts. */
  sentPayload?: Record<string, unknown>;
}

interface ProcessingStats {
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  errors: Array<{ queueId: string; error: string }>;
}

/** W1.9: a completed attempt may have sent nothing. All queue writers agree. */
export function completedSyncQueueData(result: Pick<SyncResult, 'status' | 'dryRun' | 'message' | 'errorCode'>) {
  const skipped = result.dryRun === true || result.status === 'SKIPPED' || result.status === 'NOT_SENT';
  return {
    syncStatus: skipped ? 'SKIPPED' as const : 'SUCCESS' as const,
    syncedAt: skipped ? null : new Date(),
    errorCode: skipped ? result.errorCode ?? (result.dryRun ? 'DELIST_DRY_RUN' : 'OUTBOUND_NOT_SENT') : null,
    errorMessage: skipped ? result.message || DELIST_OPERATOR_COPY.OUTBOUND_NOT_SENT : null,
    nextRetryAt: null,
  };
}

/**
 * 2026-10-06 (Trading stock sync) — the skips that END a listing's wait (`recordListingSyncOutcome` 'skipped'): nothing
 * will ever send the row, and what it carried is another lane's (an eBay Trading item's quantity its shared stock sends, a
 * variant Excluded from the shared stock) or Publish's (a Trading listing's content; a family parent, which has no stock of
 * its own). Every other skip records nothing on the listing, as before.
 */
export const LISTING_SETTLING_SKIP_CODES: ReadonlySet<string> = new Set([
  "EBAY_SHARED_LISTING_OWNS_SKU",
  "EBAY_SHARED_VARIANT_EXCLUDED",
  "EBAY_TRADING_CONTENT_VIA_PUBLISH",
  "EBAY_TRADING_PARENT_NO_STOCK",
]);

/** What a completed row tells its listing: a real send → 'sent'; a settling skip → 'skipped' with its reason; else nothing. */
export function listingOutcomeOfCompletion(
  completion: Pick<ReturnType<typeof completedSyncQueueData>, "syncStatus" | "errorCode" | "errorMessage">,
): { outcome: "sent" } | { outcome: "skipped"; error: string } | null {
  if (completion.syncStatus === "SUCCESS") return { outcome: "sent" };
  if (completion.syncStatus === "SKIPPED" && completion.errorCode && LISTING_SETTLING_SKIP_CODES.has(completion.errorCode)) {
    return { outcome: "skipped", error: `${completion.errorCode}: ${completion.errorMessage ?? "Nothing was sent."}` };
  }
  return null;
}

// ── E2 (D5) — the Etsy lane's one inventory write per listing ────────────

/** One Etsy row after the lane's checks (`etsyRowFacts`): what its change and its answer need. */
interface EtsyRowFacts {
  queueId: string;
  product: any;
  payload: any;
  channelListing: any;
  connectionId: string;
  listingId: string;
  /** The SKU the row names (attempt log, floor and ceiling, dispatch quantity). */
  sku: string;
  /** The SKU of the Etsy offering the change is for. */
  offeringSku: string | null;
  isContent: boolean;
  isPrice: boolean;
  t0: number;
  /** The row's FAILED answer, with its attempt log: the lane's one failure shape. */
  failed: (message: string, errorCode?: string, retryable?: boolean) => SyncResult;
}

/** A stock or price row ready to join its listing's one inventory write (`etsyRowChange`). */
interface EtsyReadyRow {
  ok: true;
  row: any;
  facts: EtsyRowFacts;
  change: OfferingChange;
  kind: "price" | "quantity";
  listingId: string;
  connectionId: string;
  sku: string;
  priceCurrency?: string;
  listing: any;
}
type EtsyRowChange = EtsyReadyRow | { ok: false; result: SyncResult };

/**
 * E2 review n2 — at most this many waiting rows join one lead. The lead's whole run (every sibling's checks, the listing
 * lock wait, one write and its read-back, and — after a pre-PUT refusal — one write per row) shares the lead's dispatch
 * timeout (DISPATCH_TIMEOUT_MS). Rows past the cap stay PENDING for the next write. Should the timeout still fire, nothing
 * is lost: every claimed sibling is finished by this run (compare-and-swap), and the lead's retry re-sends values Etsy
 * already holds, which the writer does not send again.
 */
const ETSY_MAX_SIBLINGS = 20;

/** When a queue row was written (ms); a row without one sorts first. */
function etsyRowTime(row: any): number {
  const time = new Date(row?.createdAt ?? 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

/**
 * E2 (D5) — may this waiting row join another row's Etsy write? Not when a shared dispatch check would treat it
 * differently than the Etsy lane alone does: a mapping cascade (rebuilt at dispatch), text that needs its review,
 * no named listing, a listing the worker skips as unpublished, or one suppressed under NEXUS_RESPECT_OFFER_ACTIVE.
 * Such a row is not claimed: its own dispatch answers it, with every check.
 */
function etsyJoinable(row: any): boolean {
  const payload = row?.payload ?? {};
  if (payload.source === "FM_CATALOG_CASCADE") return false;
  if (PUBLISH_CONTENT_FIELDS.some((field) => payload[field] !== undefined)) return false;
  if (quantityRowTarget(row) === "UNNAMED") return false;
  if (row?.channelListing?.isPublished === false) return false;
  if (process.env.NEXUS_RESPECT_OFFER_ACTIVE === "1" && row?.channelListing?.offerActive === false) return false;
  return true;
}

// ── Outbound Sync Service ────────────────────────────────────────────────

/**
 * Classify an eBay API failure by HTTP status so the operator sees a stable
 * code on the queue row rather than the downstream "circuit open" message.
 *
 * 400/404/409/422 = the listing or payload is wrong; retrying won't help and
 * must NOT back off the whole marketplace (EBAY_VALIDATION).
 * Everything else (401/403/429/5xx, network/null) is transient/connection-level:
 * retry + trip the circuit (EBAY_TRANSIENT).
 *
 * retryable / tripsCircuit are wired into the circuit-breaker in Task 3;
 * only `code` is consumed in Task 2.
 */
export function classifyEbayFailure(httpStatus: number | null): {
  code: 'EBAY_VALIDATION' | 'EBAY_TRANSIENT';
  retryable: boolean;
  tripsCircuit: boolean;
} {
  const listingFatal = httpStatus != null && [400, 404, 409, 422].includes(httpStatus);
  return listingFatal
    ? { code: 'EBAY_VALIDATION', retryable: false, tripsCircuit: false }
    : { code: 'EBAY_TRANSIENT', retryable: true, tripsCircuit: true };
}

/**
 * Task 3 — pure decision helper for `ebayFail`.
 *
 * Determines, for a given failure, whether the marketplace circuit breaker
 * should be tripped and whether the queue row should be retried.
 *
 * Kill-switch: `NEXUS_EBAY_FAILURE_ISOLATION`
 *   - default (absent or any value ≠ '0'): isolation ON — validation errors
 *     do NOT trip the circuit and are marked non-retryable (terminal FAILED).
 *   - '0': isolation OFF — preserve pre-Task-3 behavior (always record toward
 *     the circuit; retryable left for the worker's default true logic).
 *
 * Exported so it can be unit-tested as a pure function without mocking.
 */
export function ebayFailureDecision(
  httpStatus: number | null | undefined,
  isolationEnabled: boolean,
): { record: boolean; retryable: boolean; code: 'EBAY_VALIDATION' | 'EBAY_TRANSIENT' } {
  const c = classifyEbayFailure(httpStatus ?? null);
  if (!isolationEnabled) {
    // Kill-switch '0': always record toward circuit, retryable stays true
    return { record: true, retryable: true, code: c.code };
  }
  return { record: c.tripsCircuit, retryable: c.retryable, code: c.code };
}

/**
 * PD-Q — bound a promise so one hung downstream call (SP-API / Redis) can never
 * wedge the sync loop. On timeout it rejects; the caller's per-item catch marks
 * the row FAILED-retryable and moves on.
 */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms),
    ),
  ]);
}

/** Per-item dispatch ceiling for the backstop loop (env-overridable). */
const DISPATCH_TIMEOUT_MS = Math.max(5_000, Number(process.env.NEXUS_SYNC_DISPATCH_TIMEOUT_MS ?? '45000') || 45_000);

/**
 * CX (review 2026-09-26) — start a result's report-only follow-up (the eBay price read-back) once its queue row is
 * WRITTEN. Called by every completion writer after the row's update: the follow-up never spends the row's dispatch
 * budget, never delays its answer, and can never change it. Not awaited; it never throws into the caller.
 */
export function startAfterAnswer(result: { afterAnswer?: () => Promise<unknown> } | null | undefined): void {
  const run = result?.afterAnswer
  if (!run) return
  void Promise.resolve().then(run).catch((err) => {
    logger.warn('outbound-sync: after-answer work failed (report-only; the row keeps its answer)', { error: err instanceof Error ? err.message : String(err) })
  })
}

export class OutboundSyncService {
  private stats = {
    queued: 0,
    processed: 0,
    succeeded: 0,
    failed: 0,
  };

  /**
   * Queue a product update for outbound sync to a specific channel
   */
  async queueProductUpdate(
    productId: string,
    targetChannel: "AMAZON" | "EBAY" | "SHOPIFY" | "WOOCOMMERCE" | "ETSY",
    syncType: "PRICE_UPDATE" | "QUANTITY_UPDATE" | "ATTRIBUTE_UPDATE" | "FULL_SYNC",
    payload: SyncPayload
  ): Promise<QueueResult> {
    try {
      // Verify product exists
      const product = await prisma.product.findUnique({
        where: { id: productId },
      });

      if (!product) {
        return {
          success: false,
          message: `Product ${productId} not found`,
        };
      }

      // Create queue entry
      const queueEntry = await createOutboundRow(prisma, {
        data: {
          productId,
          targetChannel,
          syncStatus: "PENDING",
          syncType,
          payload,
          retryCount: 0,
          maxRetries: 3,
          externalListingId: this.getExternalListingId(product, targetChannel),
        },
      });

      // RT.2 — instant lane (covers every queueProductUpdate caller at once);
      // dynamic import avoids a static cycle, addJobSafely never hangs.
      void import("./outbound-enqueue.js")
        .then(({ fireOutboundJobs }) =>
          fireOutboundJobs(
            [{ id: queueEntry.id, productId, syncType, holdUntil: null }],
            { source: "QUEUE_PRODUCT_UPDATE" },
          ),
        )
        .catch(() => {});

      this.stats.queued++;

      return {
        success: true,
        queueId: queueEntry.id,
        message: `Product queued for ${targetChannel} sync`,
      };
    } catch (error) {
      console.error("Error queuing product update:", error);
      return {
        success: false,
        message: `Failed to queue product: ${error instanceof Error ? error.message : "Unknown error"}`,
      };
    }
  }

  /** A2.1 — route one queue item to the right channel sync method. */
  /**
   * P4.3d — the ceiling of the send-time oversell clamp, ROUTED the same way the
   * intended quantity is.
   *
   * Before this, all three lanes summed `sellableAvailable` — every warehouse row
   * the product holds, routed or not — and subtracted the buffer. The quantity a
   * listing may promise was routed (`resolveIntendedQuantity`); the cap on it was
   * not. Two derivations of one number, and the cap was the WIDER one, so it
   * caught nothing a routed push could do wrong: a pinned quantity, a stale row
   * or a legacy producer could promise units held in a warehouse that does not
   * serve that market at all.
   *
   * `routed: false` — no location is routed here — is returned, never turned into
   * a ceiling of 0. For a pooled product that means "we do not know" (the
   * resolver answers UNCOUNTED and pushes nothing), and capping an unknown to
   * zero and sending it is the scoped-Zero incident. The caller decides.
   */
  async routedCeiling(args: {
    productId: string
    channel: string
    channelLabel: string
    marketplace: string
    sourceLocationCodes: string[]
    stockBuffer: number
  }): Promise<{ available: number; routedAvailable: number; locationCodes: string[]; refusal: string | null }> {
    // Amazon sheet gaps — ONE ceiling rule (`amazon/send-quantity.ts` `routedSendCeiling`): the Amazon lane and Publish
    // reach it through `amazonSendQuantity`, eBay / Shopify / Etsy through here. The listing's buffer is applied on top.
    const productLedger = (await loadSyncLedgers(prisma, [args.productId])).get(args.productId);
    return routedSendCeiling(productLedger, args);
  }

  /**
   * S5 (per-channel SKU) — the listing as the queue loaded it (every column) plus its extra listing's own SKU, the one
   * store of the channel-SKU rules (`listingSendSku`) a column read does not carry, where that store counts as what the
   * channel holds (Etsy). Read only for an extra listing.
   */
  private async channelSkuFacts(channelListing: any): Promise<any> {
    const alias = channelListing?.aliasKey && channelListing?.aliasId
      ? await prisma.productListingAlias.findUnique({ where: { id: channelListing.aliasId }, select: { sku: true, productId: true } })
      : null;
    return { ...channelListing, alias };
  }

  private async pushLockListings(queueItem: any, channel: string): Promise<PushLockListing[]> {
    if (queueItem.channelListingId) {
      const listing = await prisma.channelListing.findUnique({ where: { id: queueItem.channelListingId } });
      return listing ? [listing] : [];
    }
    const productId = queueItem.productId ?? queueItem.product?.id ?? queueItem.payload?.productId;
    const itemId = channel === 'EBAY' && queueItem.payload?.pushVia === 'TRADING'
      ? queueItem.payload?.itemId ?? queueItem.externalListingId : null;
    if (!productId && !itemId) return [];
    const region = queueItem.targetRegion ?? queueItem.payload?.market ?? queueItem.payload?.marketplace;
    const markets = region === 'GB' || region === 'UK' ? ['GB', 'UK'] : region ? [region] : null;
    const listings = await prisma.channelListing.findMany({ where: {
      channel,
      ...(itemId ? { externalListingId: itemId } : { productId }),
      ...(markets ? { marketplace: { in: markets } } : {}),
      ...(queueItem.payload?.channelConnectionId ? { channelConnectionId: queueItem.payload.channelConnectionId } : {}),
      // A shared ItemID writes every member: any held coordinate must hold it.
      ...(!itemId && queueItem.payload?.aliasKey !== undefined ? { aliasKey: queueItem.payload.aliasKey } : {}),
    } });
    // 2026-10-12 (alias stock) — a sync hold is one row's, as the Matrix holds one product × coordinate and the row lane
    // reads only its own listing. On a shared ItemID another row's sync hold — the family's parent row included, which
    // no Matrix cell shows — does not hold this product's quantity (found: two alias parent rows left held by the link
    // kept red and yellow at 10 on eBay while the pool held 0). Every other lock (selling paused, an intent, ended)
    // still holds the whole item.
    if (!itemId || !productId) return listings;
    return listings.map((listing) => listing.productId === productId ? listing : { ...listing, syncPaused: false });
  }

  /**
   * P1.3 — the channel account this row goes to: the one written with it (services/outbound-rows.ts),
   * else — a row from before P1.3 — resolved by the same rule. `connectionId: null` = refuse the row.
   */
  private async destinationOf(queueItem: any): Promise<Destination> {
    if (queueItem.channelConnectionId) return { connectionId: queueItem.channelConnectionId, reason: "NAMED" };
    const [destination] = await resolveDestinations(prisma as never, [queueItem]);
    return destination;
  }

  private async dispatchSync(row: any): Promise<SyncResult> {
    // The newest price and the newest text only (24 December 2026). Every lane passes here: the job of one row, the drain, the
    // retry after a failure or a sign-in, a row the janitor put back.
    const isPrice = row.syncType === 'PRICE_UPDATE';
    const now = isPrice ? await priceToSend(row) : await textToSend(row);
    if ('replaced' in now) {
      return { success: true, queueId: row.id, channel: row.targetChannel, status: "SKIPPED", message: now.replaced, errorCode: isPrice ? PRICE_REPLACED_CODE : TEXT_REPLACED_CODE };
    }
    const result = await this.dispatchRow(now.row);
    return now.row === row ? result : { ...result, sentPayload: now.row.payload };
  }

  private async dispatchRow(item: any): Promise<SyncResult> {
    // Presence W1.2 / D10 / SHOP-P4: the legacy dispatcher has no lifecycle
    // implementation. Refuse before content preparation or any update path.
    if (item.syncType === 'UNPUBLISH_LISTING' || item.syncType === 'DELETE_LISTING') {
      const { DELIST_OPERATOR_COPY } = await import('./delist-error-codes.js');
      const error = DELIST_OPERATOR_COPY.LIFECYCLE_DISPATCH_REFUSED;
      return { success: false, queueId: item.id, channel: item.targetChannel,
        status: 'FAILED', message: error, error, errorCode: 'LIFECYCLE_DISPATCH_REFUSED', retryable: false };
    }

    if (item.payload?.source === 'FM_CATALOG_CASCADE') {
      const { prepareMappingDispatch } = await import('./pim/mapping/prepare-dispatch.js');
      item = await prepareMappingDispatch(item);
    }
    // D7 / R-LX-7 — the ONE review verdict, at the point every channel
    // converges. Only the Amazon branch consulted it before, so an unreviewed
    // machine draft that reached this queue published live on eBay, Shopify and
    // Woo. A text-free payload (price/quantity/image) is untouched, and the
    // refusal is terminal (retryable: false) because a retry cannot review copy.
    const contentFields = PUBLISH_CONTENT_FIELDS.filter(field => item.payload?.[field] !== undefined);
    if (contentFields.length) {
      try {
        await assertListingContentReviewed({ productId: item.productId, channel: item.targetChannel, listingId: item.channelListingId, fields: contentFields });
      } catch (error: any) {
        if (error?.code !== 'content_review_required') throw error;
        return { success: false, queueId: item.id, channel: item.targetChannel, status: "FAILED", message: error.message, error: error.message, errorCode: "CONTENT_REVIEW_REQUIRED", retryable: false };
      }
    }
    // P4.3c — a quantity row that names no listing is not sent. Rows born after
    // P4.3c cannot be in this state (services/outbound-rows.ts refuses them at
    // creation), so this arm exists for rows ALREADY in the queue — the catalog
    // PATCH's product-level gross-stock rows among them.
    //
    // Placed LAST of the shared refusals on purpose: the lifecycle refusal and the
    // content-review verdict above both still answer first, so neither is masked.
    // It sits before the channel switch rather than inside each channel because
    // every channel resolves its listing from `channelListingId` alone and every
    // one of them loses its re-read without it.
    if (quantityRowTarget(item) === 'UNNAMED') {
      const error = unnamedQuantitySentence(String(item.targetChannel), unnamedRowKind(item));
      return { success: false, queueId: item.id, channel: item.targetChannel, status: "FAILED",
        message: error, error, errorCode: "UNNAMED_QUANTITY_ROW", retryable: false };
    }
    switch (item.targetChannel) {
      case "AMAZON": return this.syncToAmazon(item);
      case "EBAY": return this.syncToEbay(item);
      case "SHOPIFY": return this.syncToShopify(item);
      case "WOOCOMMERCE": return this.syncToWoocommerce(item);
      case "ETSY": return this.syncToEtsy(item);
      default: throw new Error(`Unknown channel: ${item.targetChannel}`);
    }
  }

  /**
   * A2.1 — process exactly ONE queue row (the row a BullMQ job owns) instead of
   * draining the whole table. Guards (PENDING / not CANCELLED / past holdUntil),
   * marks IN_PROGRESS, dispatches, and returns the result. The caller owns the
   * final status write (the BullMQ worker's per-job update), so this never
   * touches any other row.
   */
  /**
   * P3.6 — the hop the trace used to die at.
   *
   * The row was created by an operator's click and carries that change's `traceId`.
   * The worker, though, runs inside its own cron tick, so without this every channel
   * call it makes is stamped with the TICK's id — and a tick id is shared by up to
   * 1,243 calls. Binding the row's trace first means "show me everything my change
   * did" is one indexed lookup.
   */
  async processSingle(queueId: string): Promise<SyncResult> {
    const item = await prisma.outboundSyncQueue.findUnique({
      where: { id: queueId },
      // P1.4 — the listing too: the Shopify native lane reads its mapping (it was never reached).
      include: { product: true, channelListing: true },
    });
    // P3.6 — bind the CHANGE's trace before anything else happens.
    //
    // The row was created by an operator's click and carries that change's `traceId`.
    // Without this the worker runs inside its own cron tick and every channel call it
    // makes is stamped with the TICK's id — and one tick id covers up to 1,243 calls.
    //
    // The row is read ONCE and handed down. A first draft read `traceId` in its own
    // query before delegating, which doubled the per-row reads — the same waste the
    // P1.3 follow-up was about, and a P1.4 test caught it by asserting on the first
    // query's shape.
    return runWithTraceId(item?.traceId ?? null, () => this.processSingleInner(queueId, item))
  }

  private async processSingleInner(
    queueId: string,
    item: Awaited<ReturnType<typeof prisma.outboundSyncQueue.findUnique>> & { product?: unknown; channelListing?: unknown } | null,
  ): Promise<SyncResult> {
    if (!item) {
      return { success: false, queueId, channel: "UNKNOWN", status: "FAILED", message: `Queue row ${queueId} not found`, error: "queue-row-not-found" };
    }
    if ((item.syncStatus as any) === "CANCELLED") {
      return { success: false, queueId, channel: item.targetChannel, status: "SKIPPED", message: "Cancelled during grace period", error: "cancelled" };
    }
    if (item.syncStatus !== "PENDING") {
      return { success: false, queueId, channel: item.targetChannel, status: "SKIPPED", message: `Not PENDING (${item.syncStatus})`, error: "not-pending" };
    }
    if (item.holdUntil && item.holdUntil > new Date()) {
      return { success: false, queueId, channel: item.targetChannel, status: "SKIPPED", message: "Still within grace window", error: "held" };
    }
    // P7 B2 — respect the offerActive suppress flag. OPT-IN (default OFF): only
    // when NEXUS_RESPECT_OFFER_ACTIVE=1 do we skip pushing to a suppressed offer.
    // Default-off so existing offerActive=false rows are unaffected until enabled.
    if (process.env.NEXUS_RESPECT_OFFER_ACTIVE === '1' && item.channelListingId) {
      const cl = await prisma.channelListing.findUnique({
        where: { id: item.channelListingId },
        select: { offerActive: true },
      }).catch(() => null)
      if (cl && cl.offerActive === false) {
        return { success: false, queueId, channel: item.targetChannel, status: "SKIPPED", message: "Offer suppressed (offerActive=false)", error: "offer-suppressed" }
      }
    }
    // AS.5 — atomic claim (compare-and-swap on status). The 60s cron backstop
    // and this BullMQ path can race the same row: buildBullMQSkip is TOCTOU
    // and fails open on Redis timeouts. Whoever loses the CAS walks away
    // instead of double-dispatching a duplicate marketplace write.
    const claimed = await prisma.outboundSyncQueue.updateMany({
      where: { id: item.id, syncStatus: "PENDING" },
      data: { syncStatus: "IN_PROGRESS" },
    });
    if (claimed.count === 0) {
      return { success: false, queueId, channel: item.targetChannel, status: "SKIPPED", message: "Lost dispatch claim (already being processed)", error: "claim-lost" };
    }
    try {
      return await withTimeout(this.dispatchSync(item), DISPATCH_TIMEOUT_MS, `dispatchSync(${item.targetChannel}/${item.id})`);
    } catch (err) {
      // dispatch threw (e.g. unknown channel) — don't leave the row stuck IN_PROGRESS.
      await prisma.outboundSyncQueue.update({ where: { id: item.id }, data: { syncStatus: "PENDING" } }).catch(() => {});
      throw err;
    }
  }

  /**
   * Process all pending syncs in the queue.
   * A2.3 — `opts.skip` lets the cron act as a BACKSTOP when BullMQ is enabled: it
   * skips rows that already have a live BullMQ job, so the cron only sweeps
   * orphans (rows written without a job, or jobs that died).
   */
  async processPendingSyncs(opts?: { skip?: (queueId: string) => Promise<boolean> }): Promise<ProcessingStats> {
    const stats: ProcessingStats = {
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      errors: [],
    };

    try {
      // Get all pending syncs that have either passed their grace
      // window or never had one. TECH_DEBT #49 — without the holdUntil
      // filter, any caller that wrote an OutboundSyncQueue row without
      // ALSO adding a BullMQ job (legacy paths, raw imports, manual
      // SQL) bypassed the 5-minute undo window because BullMQ's job
      // delay was the only thing deferring processing. This filter
      // mirrors outbound-sync-phase9.service.ts:332's getReadyItems().
      const now = new Date();
      // P1.3 — the 1-minute backup loop takes N rows per tick (it read every pending row, which after an outage or a
      // bulk edit could be tens of thousands in one tick). SAFE-3 — stock rows first (`pendingRowsForTick`).
      const pendingItems = await pendingRowsForTick(now, Math.max(1, Number(process.env.NEXUS_OUTBOUND_BACKUP_BATCH) || 200));

      console.log(`Processing ${pendingItems.length} pending syncs`);

      for (const item of pendingItems) {
        if (opts?.skip && (await opts.skip(item.id))) {
          stats.skipped++;
          continue;
        }
        try {
          // AS.5 — atomic claim (see processSingle): only proceed if this
          // loop wins the PENDING→IN_PROGRESS compare-and-swap.
          const claimed = await prisma.outboundSyncQueue.updateMany({
            where: { id: item.id, syncStatus: "PENDING" },
            data: { syncStatus: "IN_PROGRESS" },
          });
          if (claimed.count === 0) {
            stats.skipped++;
            continue;
          }

          // PD-Q — a hung SP-API/Redis call must not deadlock the whole loop.
          const result = await withTimeout(
            this.dispatchSync(item),
            DISPATCH_TIMEOUT_MS,
            `dispatchSync(${item.targetChannel}/${item.id})`,
          );

          if (result.success) {
            const completion = completedSyncQueueData(result);
            await prisma.outboundSyncQueue.update({
              where: { id: item.id },
              data: completion,
            });
            // 2026-10-01 — the listing's own status follows the send (it stayed "Pending" after a successful send).
            // 2026-10-06 — and a skip that ends its wait (`listingOutcomeOfCompletion`).
            const settled = listingOutcomeOfCompletion(completion);
            if (settled) await recordListingSyncOutcome(prisma, { channelListingId: item.channelListingId, productId: item.productId, ...settled });
            startAfterAnswer(result);
            if (completion.syncStatus === 'SKIPPED') stats.skipped++;
            else stats.succeeded++;
          } else {
            // Handle retry logic
            const outcome = await this.handleSyncFailure(item, result.error || "Unknown error", {
              errorCode: result.errorCode,
              retryable: result.retryable,
            });
            if (outcome === 'UNKNOWN') stats.skipped++;
            else stats.failed++;
            stats.errors.push({
              queueId: item.id,
              error: result.error || "Unknown error",
            });
          }

          stats.processed++;
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : "Unknown error";
          await this.handleSyncFailure(item, errorMessage, {
            errorCode: typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined,
          });
          stats.failed++;
          stats.errors.push({
            queueId: item.id,
            error: errorMessage,
          });
          stats.processed++;
        }
      }

      // Get retry items
      const retryItems = await prisma.outboundSyncQueue.findMany({
        where: {
          syncStatus: "FAILED",
          syncType: { notIn: [...AD_SYNC_TYPES] },
          nextRetryAt: {
            lte: new Date(),
          },
          isDead: false,
          OR: [{ retryCount: { lt: 3 } }, { errorCode: 'AUTH_REQUIRED' }],
        },
        include: {
          product: true,
          channelListing: true,
        },
        take: 200,
        orderBy: { nextRetryAt: 'asc' },
      });

      console.log(`Processing ${retryItems.length} retry items`);

      for (const item of retryItems) {
        if (opts?.skip && (await opts.skip(item.id))) {
          stats.skipped++;
          continue;
        }
        try {
          // AS.5 — atomic claim from FAILED (retry lane); mirrors the
          // PENDING-lane compare-and-swap above.
          const claimed = await prisma.outboundSyncQueue.updateMany({
            where: { id: item.id, syncStatus: "FAILED" },
            data: { syncStatus: "IN_PROGRESS" },
          });
          if (claimed.count === 0) {
            stats.skipped++;
            continue;
          }

          // PD-Q — a hung SP-API/Redis call must not deadlock the whole loop.
          const result = await withTimeout(
            this.dispatchSync(item),
            DISPATCH_TIMEOUT_MS,
            `dispatchSync(${item.targetChannel}/${item.id})`,
          );

          if (result.success) {
            const completion = completedSyncQueueData(result);
            await prisma.outboundSyncQueue.update({
              where: { id: item.id },
              data: completion,
            });
            // 2026-10-01 — the listing's own status follows the send (it stayed "Pending" after a successful send).
            // 2026-10-06 — and a skip that ends its wait (`listingOutcomeOfCompletion`).
            const settled = listingOutcomeOfCompletion(completion);
            if (settled) await recordListingSyncOutcome(prisma, { channelListingId: item.channelListingId, productId: item.productId, ...settled });
            startAfterAnswer(result);
            if (completion.syncStatus === 'SKIPPED') stats.skipped++;
            else stats.succeeded++;
          } else {
            const outcome = await this.handleSyncFailure(item, result.error || "Unknown error", {
              errorCode: result.errorCode,
              retryable: result.retryable,
            });
            if (outcome === 'UNKNOWN') stats.skipped++;
            else stats.failed++;
            stats.errors.push({
              queueId: item.id,
              error: result.error || "Unknown error",
            });
          }

          stats.processed++;
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : "Unknown error";
          await this.handleSyncFailure(item, errorMessage, {
            errorCode: typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined,
          });
          stats.failed++;
          stats.errors.push({
            queueId: item.id,
            error: errorMessage,
          });
          stats.processed++;
        }
      }

      return stats;
    } catch (error) {
      console.error("Error processing pending syncs:", error);
      throw error;
    }
  }

  /**
   * Sync product to Amazon using SP-API.
   * PATCH /listings/2021-08-01/items/{sellerId}/{sku}
   *
   * C.8 — replaced the Math.random demo simulator with a real PATCH
   * call routed through amazonSpApiClient.submitListingPayload, gated
   * by the same NEXUS_ENABLE_AMAZON_PUBLISH flag + AMAZON_PUBLISH_MODE
   * resolver as the wizard publish path (C.6). Default state: gated
   * outcome, queue row fails honestly. Set the flag + mode on Railway
   * to enable real updates.
   */
  private async syncToAmazon(queueItem: any): Promise<SyncResult> {
    const pushRefusal = (await this.pushLockListings(queueItem, 'AMAZON'))
      .map(listing => assertPushAllowed(listing)).find(Boolean);
    if (pushRefusal) return { success: false, queueId: queueItem.id, channel: 'AMAZON',
      status: 'SKIPPED', message: pushRefusal.sentence, error: pushRefusal.sentence,
      errorCode: pushRefusal.code, retryable: false };

    const { product, payload, id: queueId } = queueItem;
    // S3 (per-channel SKU) — what this lane named before; the listing's own seller SKU replaces it below.
    let sku = product?.sku ?? queueItem.externalListingId ?? "(unknown sku)";
    // P1.3 — the seller of the account this row was created for (never the default seller).
    const destination = await this.destinationOf(queueItem);
    if (!destination.connectionId) {
      const error = noDestinationSentence("Amazon", destination.reason);
      return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: error, error, errorCode: "NO_DESTINATION_ACCOUNT", retryable: false };
    }
    const sellerId =
      (await getAmazonSellerId(destination.connectionId));

    // A4.0 — resolve the Amazon product type (required by the Listings PATCH) and
    // build the CORRECT patch body (schema attribute names + value shapes),
    // replacing the malformed constructAmazonPayload.
    let productType = String((payload as any).productType ?? '').toUpperCase();
    // B2 — load the listing ONCE for both productType and fulfillment method.
    let cl: any = null;
    if (queueItem.channelListingId) {
      cl = await prisma.channelListing
        .findUnique({
          where: { id: queueItem.channelListingId },
          // The offer facts' reader (`readAmazonOfferFacts`, job lane) reads the price columns and the platform bag; the
          // send quantity reads the stock columns. Never `overrideData`: a value saved there was never sent. S3 — the
          // seller-SKU facts (`listingSendSku`): the two SKU columns, the draft facts, the offers and the flat-file mirror.
          select: {
            platformAttributes: true, fulfillmentMethod: true, quantity: true, stockBuffer: true, marketplace: true, syncPaused: true, offerClosedAt: true,
            salePrice: true, sourceLocationCodes: true, price: true, priceOverride: true, followMasterPrice: true, followMasterQuantity: true,
            pricingRule: true, priceAdjustmentPercent: true,
            productId: true, aliasKey: true, channelSku: true, liveChannelSku: true, listingStatus: true, isPublished: true, externalListingId: true,
            flatFileSnapshot: true, offers: { select: { sku: true, isActive: true, fulfillmentMethod: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
            // Amazon Business step 4 — the business setting the push sends (read at send time, never from the row).
            businessPriceRule: true, businessPricePercent: true, businessPrice: true, businessTiers: true, version: true,
          },
        })
        .catch(() => null);
    }
    // 🔴 A-24 (R-20) — the row's own LISTING decides the market. This was
    // `payload.marketplaceId ?? AMAZON_DEFAULT_MARKETPLACE ?? "IT"`: no producer but the mapping cascade
    // sets `marketplaceId`, and the variable is defined nowhere, so every other row — price, content,
    // stock — was built and submitted for ITALY. Never a default market: refuse, and say why.
    const listingMarket: string | null = cl?.marketplace ?? null;
    const requestedMarket: string | null = payload?.marketplaceId ?? null;
    const marketplaceId: string = listingMarket ?? requestedMarket ?? "";
    const marketRefusal = !marketplaceId
      ? "This row names no Amazon market and has no listing to take one from, so nothing was sent."
      : !amazonMarketplaceIdOrNull(marketplaceId)
        ? `Amazon · ${marketplaceId} has no marketplace id in the push, so nothing was sent.`
        : listingMarket && requestedMarket && amazonMarketplaceIdOrNull(requestedMarket) !== amazonMarketplaceIdOrNull(listingMarket)
          ? `This row asks for ${requestedMarket}, but its listing is on ${listingMarket}, so nothing was sent.`
          : null;
    if (marketRefusal) return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: marketRefusal, error: marketRefusal, errorCode: "AMAZON_MARKET_UNRESOLVED", retryable: false };
    // S3 (per-channel SKU) — every call below names the seller SKU Amazon holds for THIS listing (`listingSendSku`): the
    // product SKU for a listing with none of its own (as before), its own SKU otherwise. A row with no listing, or a
    // still-draft listing, names what it named before. Two SKUs on record: nothing is sent (never a guess).
    if (cl) {
      const held = listingSendSku({ ...cl, channel: "AMAZON" }, product?.sku, sku);
      if (held.sku === null) return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: held.refusal, error: held.refusal, errorCode: CHANNEL_SKU_UNRESOLVED, retryable: false };
      sku = held.sku;
    }
    // MX.1 (D-MX4) — a PRICE push that carries no sale (a legacy producer) takes the listing's STORED sale + window, so
    // `buildAmazonListingPatch`'s `op:replace` on purchasable_offer re-emits it instead of wiping it (report 19 §5.9).
    // A business row too: a first business offer's replace carries Nexus's normal offer, its sale with its dates.
    let saleWindow: { start: string | null; end: string | null } | null = null;
    if ((payload.price !== undefined || queueItem.syncType === BUSINESS_PRICE_SYNC_TYPE) && payload.salePrice === undefined && cl && queueItem.channelListingId && cl.salePrice != null) {
      try {
        const window = (await readSaleWindows(prisma as never, [queueItem.channelListingId])).get(queueItem.channelListingId);
        saleWindow = window ?? null;
        if (window?.start && window?.end) { payload.salePrice = Number(cl.salePrice); payload.salePriceStart = window.start; payload.salePriceEnd = window.end; }
      } catch { /* a database without the window columns pushes the price alone — the sale cannot be scheduled there */ }
    }
    // Amazon sheet gaps — the listing's LIVE offer facts (job lane: never a draft, never `overrideData`), so a price or
    // stock push re-sends every leaf of the root it replaces instead of wiping it.
    const offerFacts = amazonJobOfferFacts(payload, marketplaceId, readAmazonOfferFacts({ ...(cl ?? {}), marketplace: cl?.marketplace ?? marketplaceId, saleWindow }, 'job'));
    try {
      const scp = policyFor(await loadChannelPolicies(), 'AMAZON', cl?.marketplace ?? marketplaceId, destination.connectionId);
      if (scp?.pushesPaused) {
        return { success: false, queueId, channel: "AMAZON", status: "SKIPPED", message: "Channel-market pushes PAUSED (Sync Control policy)", error: "sync-paused-policy" };
      }
    } catch { /* fail-open: policy unreadable = not paused */ }
    if (!productType) productType = String((cl?.platformAttributes as any)?.productType ?? '').toUpperCase();
    if (!productType) productType = String((product as any)?.productType ?? '').toUpperCase();

    // B2 / FBA-flip fix — FBA SKUs must not receive a merchant quantity push (it
    // flips the offer to FBM). The listing's own fulfillmentMethod marker proved
    // unreliable (stale 'FBM' on real FBA listings), so for a quantity push we also
    // resolve positive FBA evidence — FBA stock on hand + an active FBA offer — and
    // fail closed. buildAmazonListingPatch then drops the qty attribute for FBA.
    let fbaStockQty: number | null = null;
    let hasActiveFbaOffer = false;
    if (payload.quantity !== undefined && product?.id) {
      const [fbaAgg, fbaOffer] = await Promise.all([
        prisma.stockLevel
          .aggregate({
            where: { productId: product.id, location: { code: "AMAZON-EU-FBA" } },
            _sum: { quantity: true },
          })
          .catch(() => null),
        queueItem.channelListingId
          ? prisma.offer
              .findFirst({
                where: { channelListingId: queueItem.channelListingId, fulfillmentMethod: "FBA", isActive: true },
                select: { id: true },
              })
              .catch(() => null)
          : Promise.resolve(null),
      ]);
      fbaStockQty = fbaAgg?._sum.quantity ?? null;
      hasActiveFbaOffer = !!fbaOffer;
    }
    let isFba = isFbaListing(cl, product, { fbaStockQty, hasActiveFbaOffer });
    // Amazon sheet gaps (bug 3) — THE send quantity (`amazon/send-quantity.ts`), the one studio Publish sends too, with
    // the steps this lane has always run, in its order and with its sentences: P1 the latest committed quantity, not the
    // enqueue-time snapshot (kill-switch NEXUS_SYNC_ORDERING_V2=0); P2/P4.3d the oversell clamp to the stock routed to
    // this market minus the buffer, refused (never capped to 0) when nothing is routed (NEXUS_OVERSELL_CLAMP=0); SCT.4
    // the Amazon EU shared-quantity guard, fail closed (D9) (NEXUS_EU_SHARED_QTY_GUARD=0). FBA is never clamped or
    // guarded: Amazon owns the quantity, and the builder drops it. This lane reads the inputs and keeps its events.
    if (payload.quantity !== undefined && !isFba) {
      const requested = typeof payload.quantity === 'number' ? payload.quantity : typeof cl?.quantity === 'number' ? cl.quantity : undefined;
      if (requested === undefined) payload.quantity = undefined;
      else {
        const euGuardRuns = process.env.NEXUS_EU_SHARED_QTY_GUARD !== '0' && !!product?.id && AMAZON_EU_SHARED_MARKETS.has(String(cl?.marketplace ?? '').toUpperCase());
        // #11 — the EU guard needs the ledger too: it works out the number each EU sibling would send (buffer included).
        const ledger = (process.env.NEXUS_OVERSELL_CLAMP !== '0' || euGuardRuns) && product?.id ? (await loadSyncLedgers(prisma, [product.id])).get(product.id) : undefined;
        let euRows: Awaited<ReturnType<typeof readEuIntentRows>> | null = null;
        let euRowsError: string | null = null;
        if (euGuardRuns) {
          try { euRows = await readEuIntentRows(prisma, product.id, sku); } catch (guardErr) { euRowsError = guardErr instanceof Error ? guardErr.message : String(guardErr); }
        }
        const sent = amazonSendQuantity({
          sku, listing: cl, product: { id: product?.id ?? null, fulfillmentMethod: product?.fulfillmentMethod ?? null }, ledger,
          evidence: { fbaStockQty, hasActiveFbaOffer }, requested, marketplace: marketplaceId, euRows, euRowsError,
        });
        // The clamp is never silent (`sync.oversell.clamped`), even when the EU guard then refuses the push.
        if (sent.available != null && sent.requested != null && sent.requested > sent.available) {
          try {
            publishOrderEvent({ type: 'sync.oversell.clamped', sku, channel: 'AMAZON', marketplace: marketplaceId, requested: sent.requested, clampedTo: sent.available, available: sent.available, ts: Date.now() });
          } catch { /* observability must never break the sync */ }
        }
        const attemptedQuantity = sent.available != null && sent.requested != null ? Math.min(sent.requested, sent.available) : sent.requested;
        if (sent.code === 'NO_ROUTED_LOCATION') {
          return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: sent.refusal, error: sent.refusal, errorCode: "NO_ROUTED_LOCATION", retryable: false };
        }
        if (sent.code === 'EU_SHARED_QTY_CONFLICT') {
          // Amazon keeps ONE merchant quantity per SKU across the EU markets (2026-07-26: 302 market-scoped Zero&Pins
          // blanked the whole IT storefront): siblings that disagree are refused and logged, never overwritten.
          try {
            const { syncHealthService } = await import('./sync-health.service.js');
            await syncHealthService.logConflict({
              channel: 'AMAZON', conflictType: 'EU_SHARED_QTY_CONFLICT', message: sent.refusal, productId: product.id,
              localData: { rows: sent.euConflict?.rows ?? euRows }, remoteData: { attemptedQuantity, marketplace: cl?.marketplace ?? marketplaceId },
            });
          } catch { /* observability best-effort */ }
          return { success: false, queueId, channel: "AMAZON", status: "SKIPPED", message: sent.refusal, error: "eu-shared-qty-conflict" };
        }
        if (sent.code === 'EU_SHARED_QTY_GUARD_UNAVAILABLE') {
          // P4.3b / D9 — FAIL CLOSED: "we could not check" is not "there is no conflict". The row stays queued and the next
          // attempt runs the guard again; sending blind is not reversible. Its own conflict type, so the screen tells the
          // two facts apart.
          logger.warn('[outbound-sync] EU shared-qty guard check failed (push HELD)', { sku, error: euRowsError });
          try {
            const { syncHealthService } = await import('./sync-health.service.js');
            await syncHealthService.logConflict({
              channel: 'AMAZON', conflictType: 'EU_SHARED_QTY_GUARD_UNAVAILABLE', message: sent.refusal, productId: product.id,
              localData: { guardError: euRowsError }, remoteData: { attemptedQuantity, marketplace: cl?.marketplace ?? marketplaceId },
            });
          } catch { /* observability best-effort — it must not decide the push */ }
          return { success: false, queueId, channel: "AMAZON", status: "SKIPPED", message: sent.refusal, error: "eu-shared-qty-guard-unavailable" };
        }
        if (sent.refusal) return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: sent.refusal, error: sent.refusal, errorCode: sent.code ?? 'NO_QUANTITY', retryable: false };
        if (sent.euAligned) {
          // #11 — the EU markets would have sent different numbers (buffers); the lowest is sent for all of them. The
          // push goes on (never refused: the number is safe in every market), and the disagreement is logged so a person
          // can line the buffers up.
          logger.warn('[outbound-sync] EU markets disagree on the one quantity; the lowest is sent', { sku, detail: sent.euAligned.detail });
          try {
            const { syncHealthService } = await import('./sync-health.service.js');
            await syncHealthService.logConflict({
              channel: 'AMAZON', conflictType: 'EU_SHARED_QTY_ALIGNED', message: sent.euAligned.detail, productId: product.id,
              localData: { numbers: sent.euAligned.numbers }, remoteData: { sentQuantity: sent.quantity, marketplace: cl?.marketplace ?? marketplaceId },
            });
          } catch { /* observability best-effort — it must not decide the push */ }
        }
        // Fail closed: the shared function's FBA verdict wins too.
        if (sent.fba) isFba = true;
        else payload.quantity = sent.quantity ?? undefined;
      }
    }
    const hasContent = payload.title !== undefined || payload.description !== undefined || payload.bulletPoints !== undefined || payload.keywords !== undefined;
    let content: Omit<AmazonContentInput, 'marketplace' | 'marketplaceId'> | undefined;
    if (hasContent) {
      const owner = await prisma.product.findUniqueOrThrow({ where: { id: product.id }, include: { translations: true, parent: { include: { translations: true } } } });
      const listing = queueItem.channelListingId
        ? await prisma.channelListing.findUniqueOrThrow({ where: { id: queueItem.channelListingId }, include: { translations: true } }) : null;
      if (!listing) throw new Error('Content sync needs an exact listing coordinate before publishing.');
      content = { product: owner as any, parent: owner.parent as any, listing,
        fields: ['title', 'description', 'bulletPoints', 'keywords'].filter(field => payload[field] !== undefined) };
    }
    // P4.4c — the operator's own pricing floor and ceiling (Product.minPrice /
    // maxPrice). Placed HERE, beside the quantity guards and AFTER the push lock
    // and the pause checks, so a paused or locked listing still reports that
    // rather than a price complaint. It REFUSES rather than clamping: a price is
    // a number a person typed, and sending a different one quietly is worse than
    // not sending it.
    {
      // Only a price in the master currency is held to the master-currency floor and ceiling (refuse, don't convert).
      const refusal = await priceRefusalFor({ price: payload.price, productId: product?.id, channel: 'Amazon', sku, market: { channel: 'AMAZON', marketplace: cl?.marketplace ?? marketplaceId } });
      if (refusal) return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: refusal, error: refusal, errorCode: "PRICE_OUT_OF_BOUNDS", retryable: false };
    }
    // Amazon sheet gaps — Amazon deactivates an offer priced outside the seller's own minimum and maximum price, so a
    // price (or a sale the push carries) outside them is refused here, before anything is sent. A person has to change
    // the price or the bounds: not retryable.
    if (payload.price !== undefined) {
      const v = offerFacts.values;
      const refusal = amazonSellerBoundsRefusal({
        price: payload.price ?? null, salePrice: v.sale?.start && v.sale?.end ? v.sale.price : null,
        min: v.minimum_seller_allowed_price, max: v.maximum_seller_allowed_price, sku,
      });
      if (refusal) return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: refusal, error: refusal, errorCode: AMAZON_PRICE_OUTSIDE_SELLER_BOUNDS, retryable: false };
    }
    // Amazon Business step 4 — the business offer rides this push: a business row (`BUSINESS_PRICE_UPDATE`, queued by the
    // business price door) sends it alone, and a normal price push re-sends a percent-off business price, which follows
    // the normal price. Never on a family parent (no offer of its own). Sent after the normal price, in live mode only.
    const businessRow = queueItem.syncType === BUSINESS_PRICE_SYNC_TYPE;
    const businessSetting = cl ? storedBusinessSetting(cl) : null;
    const sendsBusiness = product?.isParent !== true && cl != null
      && (businessRow || (payload.price !== undefined && businessSetting?.rule === 'PERCENT_OFF'));
    let businessOutcome: BusinessSendOutcome | null = null;
    // The instances the normal push read just before it sent (its merge leaves the business instance alone).
    let preLive: Array<Record<string, unknown>> | undefined;
    let preLiveType: string | null = null;
    const sendBusiness = async (sid: string, normalPrice: number | null, lane: 'row' | 'follow', normalRefusal: string | null = null) => {
      let currency: string;
      try { currency = await marketCurrency('AMAZON', cl.marketplace); } catch (err) {
        return { ok: false, itemLevel: true, status: 'REFUSED', line: `The business price was not sent: ${err instanceof Error ? err.message : String(err)}` } as BusinessSendOutcome;
      }
      return sendAmazonBusinessOffer({
        lane, listingId: queueItem.channelListingId ?? null, sellerId: sid, sku, marketplaceId: resolveAmazonMarketplaceId(marketplaceId), productType, currency,
        setting: businessSetting, normalPrice, facts: offerFacts, normalRefusal,
        ...(lane === 'follow' ? { live: preLive, liveProductType: preLiveType } : {
          // A first business offer's replace carries the normal offer: only while the listing is as this job read it.
          unchanged: async () => (await prisma.channelListing.findUnique({ where: { id: queueItem.channelListingId }, select: { version: true } }))?.version === cl.version,
          // Any business send: only while the setting is the one this job read — a newer write sends the newer one (its own row).
          settingUnchanged: async () => {
            const now = await prisma.channelListing.findUnique({ where: { id: queueItem.channelListingId }, select: { businessPriceRule: true, businessPricePercent: true, businessPrice: true, businessTiers: true } });
            return !!now && JSON.stringify(storedBusinessSetting(now)) === JSON.stringify(businessSetting);
          },
        }),
      });
    };
    if (businessRow) {
      if (!sendsBusiness) {
        const error = product?.isParent === true ? 'A family parent has no offer of its own, so no business price was sent.' : 'This row has no Amazon listing to send a business price for, so nothing was sent.';
        return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: error, error, errorCode: 'AMAZON_BUSINESS_PRICE_NOT_SENT', retryable: false };
      }
      if (sellerId) {
        try {
          await assertWriteAccount("AMAZON", destination.connectionId, { listingIds: [queueItem.channelListingId] });
        } catch (err) {
          if (!isWrongAccountWriteError(err)) throw err;
          return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: err.message, error: err.message, errorCode: err.code, retryable: false };
        }
      }
      // The normal price a business price follows: the number a price push sends (`businessNormalPrice` — the one rule the
      // door, the Matrix and the nightly check use too; a following listing with an empty price column included).
      let heldCurrency: string | null = null;
      try { heldCurrency = await marketCurrency('AMAZON', cl.marketplace); } catch { heldCurrency = null; }
      const held = businessNormalPrice(cl, offerFacts.values.our_price.price, { masterPrice: product?.basePrice, marketCurrency: heldCurrency });
      // A first business offer's replace carries that normal price: held to the same floor/ceiling and Amazon bounds a
      // price push is (a merge or a removal does not send it).
      let normalRefusal: string | null = null;
      if (held != null) {
        const refusal = await priceRefusalFor({ price: held, productId: product?.id, channel: 'Amazon', sku, market: { channel: 'AMAZON', marketplace: cl?.marketplace ?? marketplaceId } });
        if (refusal) normalRefusal = refusal;
        else normalRefusal = amazonSellerBoundsRefusal({ price: held, salePrice: offerFacts.values.sale?.start && offerFacts.values.sale?.end ? offerFacts.values.sale.price : null,
          min: offerFacts.values.minimum_seller_allowed_price, max: offerFacts.values.maximum_seller_allowed_price, sku });
      }
      const r = await listingPublishService.publish({
        channel: "AMAZON", marketplaceId, sku, productId: product?.id ?? null,
        digest: digestPayload({ business: businessSetting, normalPrice: held }),
        gate: { getMode: getAmazonPublishMode, checkCircuit: checkAmazonCircuit, acquireToken: acquireAmazonPublishToken, recordOutcome: recordAmazonOutcome },
        resolveSeller: async () => sellerId ? { id: sellerId } : { error: "AMAZON_SELLER_ID is not configured. Set the env var before enabling outbound sync." },
        execute: async ({ sellerId: sid, mode }) => {
          if (mode !== 'live') return { ok: true };
          businessOutcome = await sendBusiness(sid, held, 'row', normalRefusal);
          // Nothing sent (deferred) or this listing's own data: never a failure of the market (the circuit).
          const itemOnly = businessOutcome.itemLevel || businessOutcome.status === 'DEFERRED';
          return { ok: businessOutcome.ok, ...(businessOutcome.ok ? {} : { error: businessOutcome.line }), ...(itemOnly ? { itemLevel: true } : {}) };
        },
      });
      const outcome = businessOutcome as BusinessSendOutcome | null;
      return {
        success: r.success, queueId, channel: "AMAZON", status: r.status, message: outcome?.line ?? r.message, error: r.error, dryRun: r.mode !== "live",
        ...(outcome && !outcome.ok ? { errorCode: outcome.retryable ? 'AMAZON_BUSINESS_PRICE_RETRY' : 'AMAZON_BUSINESS_PRICE_REFUSED', retryable: outcome.retryable === true } : {}),
      };
    }
    const amazonPayload = await buildAmazonListingPatch(payload, marketplaceId, productType, isFba ? "FBA" : "FBM", content, { facts: offerFacts, isParent: product?.isParent === true });

    // B2 — an FBA quantity-only update yields zero patches (we never touch Amazon's
    // FBA stock). Don't submit an empty patch — return a terminal, no-retry skip.
    if (!Array.isArray(amazonPayload.patches) || amazonPayload.patches.length === 0) {
      return {
        success: true,
        queueId,
        channel: "AMAZON",
        status: "SKIPPED",
        errorCode: 'AMAZON_EMPTY_PATCH_NOT_SENT',
        retryable: false,
        message: isFba
          ? "Amazon manages the FBA quantity. Nothing was sent to the channel."
          : DELIST_OPERATOR_COPY.AMAZON_EMPTY_PATCH_NOT_SENT,
      };
    }

    // The price goes as a MERGE into the live offer instance it prices (amazon/purchasable-offer.ts), so a price push
    // changes our_price — and the sale only as far as Nexus owns it — and leaves the rest of Amazon's offer as it is: a
    // Seller Central sale, map_price, the min/max seller-allowed prices, the offer dates, the B2B instance. The builder's
    // replace stands only for a first offer. Read INSIDE `execute` and only in live mode, i.e. only when a real write
    // follows (gated, dry-run and sandbox stay exactly as they were), right before the write; a failed read sends nothing.
    const offerPatchAt = payload.price !== undefined
      ? amazonPayload.patches.findIndex((p: { op?: string; path?: string }) => p?.op === 'replace' && p?.path === '/attributes/purchasable_offer')
      : -1;
    let offerFailure: { errorCode: string; retryable: boolean } | null = null;
    let itemFailure: { errorCode: string; retryable: boolean } | null = null;

    // P0.7 → P1.3 — the row goes to its own account; this stays as a consistency check (the listing or
    // SKU must belong to that account), refused and terminal if not.
    if (sellerId) {
      try {
        await assertWriteAccount("AMAZON", destination.connectionId, queueItem.channelListingId ? { listingIds: [queueItem.channelListingId] } : { skus: [sku], marketplace: marketplaceId });
      } catch (err) {
        if (!isWrongAccountWriteError(err)) throw err;
        return { success: false, queueId, channel: "AMAZON", status: "FAILED", message: err.message, error: err.message, errorCode: err.code, retryable: false };
      }
    }

    // A1.3 — delegate the gate→circuit→rate-limit→dry-run→audit chain to the
    // shared ListingPublishService; inject Amazon's gate functions + the actual
    // SP-API call. (Behavior-preserving extraction of the former inline chain.)
    const r = await listingPublishService.publish({
      channel: "AMAZON",
      marketplaceId,
      sku,
      productId: product?.id ?? null,
      digest: digestPayload(amazonPayload),
      gate: {
        getMode: getAmazonPublishMode,
        checkCircuit: checkAmazonCircuit,
        acquireToken: acquireAmazonPublishToken,
        recordOutcome: recordAmazonOutcome,
      },
      resolveSeller: async () =>
        sellerId
          ? { id: sellerId }
          : { error: "AMAZON_SELLER_ID is not configured. Set the env var before enabling outbound sync." },
      execute: async ({ sellerId: sid, mode }) => {
        // The Listings PATCH needs a product type; without one Amazon refuses it (4000003). Said here, without a call:
        // this listing's data is the problem, so nothing counts against the market's circuit and it is not retried.
        if (!productType) {
          itemFailure = { errorCode: 'NO_AMAZON_PRODUCT_TYPE', retryable: false };
          return { ok: false, itemLevel: true, error: `Nothing was sent to Amazon: ${sku} has no Amazon product type (on this listing or its product). Set the listing's product type, then retry.` };
        }
        if (offerPatchAt >= 0 && mode === 'live') {
          const offerMarketplaceId = resolveAmazonMarketplaceId(marketplaceId);
          const live = await readAmazonOfferLive({ sellerId: sid, sku, marketplaceId: offerMarketplaceId });
          if (live.read === 'ok') { preLive = live.instances; preLiveType = live.productType; }
          if (live.read === 'failed') {
            // Never the blind replace: without the live offer it could clear the sale and every part Nexus does not set.
            offerFailure = { errorCode: 'AMAZON_OFFER_READ_FAILED', retryable: true };
            return { ok: false, error: `${amazonOfferReadFailure(sku, live.error)} It will be retried.` };
          }
          const plan = amazonPriceOfferPlan({
            built: amazonPayload.patches[offerPatchAt].value[0],
            live: live.instances,
            marketplaceId: offerMarketplaceId,
            saleRemoved: payload.saleRemoved === true,
            // The leaves Nexus's own store holds (min/max, MAP, offer window, Automate Pricing rule); Amazon keeps the rest.
            held: { facts: offerFacts, leaves: PURCHASABLE_OFFER_LEAVES.filter((leaf) => offerFacts.source[leaf] === 'live') },
          });
          if (plan.kind === 'refused') {
            offerFailure = { errorCode: 'AMAZON_OFFER_NOT_MATCHED', retryable: false };
            return { ok: false, itemLevel: true, error: plan.reason };
          }
          if (plan.kind === 'merge') amazonPayload.patches[offerPatchAt] = plan.patch;
        }
        // P1.7 — Amazon's own dry run before any CONTENT write (it was run for the mapping source only).
        // A price- or stock-only patch set needs no preview; anything else does.
        if (payload.source === 'FM_CATALOG_CASCADE' || isAmazonContentPatchSet(amazonPayload.patches)) {
          const refusal = await amazonContentRefusal({ sellerId: sid, sku, marketplaceId: resolveAmazonMarketplaceId(marketplaceId), productType, patches: amazonPayload.patches });
          if (refusal) return { ok: false, itemLevel: true, error: refusal };
        }
        const res = await amazonSpApiClient.submitListingPayload({
          sellerId: sid,
          sku,
          payload: amazonPayload,
          // P0b — REQUIRED patchListingsItem query param; per-market row targets its own market.
          marketplaceId: resolveAmazonMarketplaceId(marketplaceId),
        });
        // Amazon Business step 4 — a percent-off business price follows the normal price this push just sent. The normal
        // price push stands either way; the business outcome is kept on the listing (`platformAttributes.amazonBusinessSend`).
        // What may pass later (no answer, throttled, a first business offer) goes to its own business row, which retries.
        if (res.success && sendsBusiness && mode === 'live') {
          try {
            businessOutcome = await sendBusiness(sid, typeof payload.price === 'number' ? payload.price : null, 'follow');
          } catch (err) {
            businessOutcome = { ok: false, retryable: true, status: 'FAILED', line: `The business price was not sent (${err instanceof Error ? err.message : String(err)}).` };
          }
          if (!businessOutcome.ok) {
            logger.warn('[outbound-sync] Amazon business price not sent with the price push', { sku, marketplaceId, line: businessOutcome.line });
            if (businessOutcome.retryable && queueItem.channelListingId) {
              try {
                const { queueBusinessSends } = await import('./pim/business-price-write.service.js');
                await queueBusinessSends({ listingIds: [queueItem.channelListingId], actor: 'price-push', source: 'BUSINESS_PRICE_FOLLOW', holdMs: 120_000 });
              } catch (err) {
                logger.warn('[outbound-sync] business row not queued after the price push', { sku, error: err instanceof Error ? err.message : String(err) });
              }
            }
          }
        }
        return { ok: res.success, error: res.error, ...(res.itemLevel ? { itemLevel: true } : {}) };
      },
    });

    const businessLine = (businessOutcome as BusinessSendOutcome | null)?.line;
    return {
      success: r.success,
      queueId,
      channel: "AMAZON",
      status: r.status,
      message: r.success && businessLine ? [r.message, businessLine].filter(Boolean).join(' ') : r.message,
      error: r.error,
      dryRun: r.mode !== "live", // PD.3 — a non-live "success" published nothing.
      // Amazon refused THIS listing's data: retrying the same data cannot succeed. It fails once, with Amazon's words;
      // Retry in the Matrix, the next stock change or the daily read-back sends it again once the data is fixed.
      ...(offerFailure ?? itemFailure ?? (r.itemLevel ? { errorCode: 'AMAZON_LISTING_REFUSED', retryable: false } : {})),
    };
  }

  /**
   * Sync product to eBay using Inventory API.
   * PUT /sell/inventory/v1/inventory_item/{sku}
   *
   * C.8 — replaced the Math.random demo simulator with a real PUT
   * call gated by NEXUS_ENABLE_EBAY_PUBLISH + EBAY_PUBLISH_MODE
   * (same flags as the wizard publish path, C.7).
   */
  private async syncToEbay(queueItem: any): Promise<SyncResult> {
    const pushRefusal = (await this.pushLockListings(queueItem, 'EBAY'))
      .map(listing => assertPushAllowed(listing)).find(Boolean);
    if (pushRefusal) return { success: false, queueId: queueItem.id, channel: 'EBAY',
      status: 'SKIPPED', message: pushRefusal.sentence, error: pushRefusal.sentence,
      errorCode: pushRefusal.code, retryable: false };

    // Phase 3 — shared-SKU Trading-API quantity fan-out. These rows have no
    // ChannelListing and must use ReviseInventoryStatus (multi-listing shared
    // SKU), NOT the Inventory-API GET-merge-PUT path below.
    if (queueItem?.payload?.pushVia === 'TRADING') {
      return this.syncSharedTradingQuantity(queueItem);
    }

    const { product, payload, id: queueId } = queueItem;
    // S4 (per-channel SKU) — what this lane named before; the SKU eBay holds for the listing replaces it below.
    let sku = product?.sku ?? queueItem.externalListingId ?? "(unknown sku)";

    // FCF.2 / 1.4 — defensive pool cap (defence-in-depth). The cascade now
    // queues reserved-adjusted available, but a stale/pre-fix or manually
    // inserted queue row could carry a quantity above what the warehouse can
    // ship. Clamp FBM eBay quantity to the own-warehouse pool (available −
    // buffer) so the auto-sync path can never oversell — same pool maths as the
    // flat-file manual push (capToFbm). Only triggers on overshoot; FBA-backed
    // (MCF) eBay listings draw the Amazon pool, so they're left to the MCF path.
    // MX.1 / Add 4(c) — the pause gates run for EVERY payload, BEFORE the quantity branch. They sat inside
    // `if (payload.quantity !== undefined …)`, so a content FULL_SYNC (no quantity) on a PAUSED eBay listing passed
    // both gates and reached the mode gate (report 28 §5.2) — the Amazon lane checks all of its gates unconditionally
    // and is the shape this now mirrors. Pinned by `outbound-sync.ebay-pause-gate.vitest.test.ts`.
    const cl = queueItem.channelListingId
      ? await prisma.channelListing
          .findUnique({
            where: { id: queueItem.channelListingId },
            // S4 — plus the channel-SKU facts (`listingSendSku`): the two SKU columns and the draft facts.
            select: { stockBuffer: true, fulfillmentMethod: true, quantity: true, marketplace: true, syncPaused: true, sourceLocationCodes: true, channelConnectionId: true,
              productId: true, aliasKey: true, channelSku: true, liveChannelSku: true, listingStatus: true, isPublished: true, externalListingId: true,
              // 2026-10-06 — the Inventory offer ids (`__offerIds` / `offerId`): which eBay API holds this listing's item.
              platformAttributes: true },
          })
          .catch(() => null)
      : null;
    // 2026-10-06 (Trading stock sync) — the eBay API that holds this listing's item, decided ONCE here and acted on at
    // step 5 (after every guard below). An item the studio created with AddFixedPriceItem is a Trading item: it has no
    // Inventory offer, and eBay answered every Inventory quantity/price call for its SKU with 25604 "SKU not found" (a
    // 400, so terminal) — the listing never received a stock or price change. The ONE model rule (`usesEbayInventory`)
    // over the item's whole family (every listing of this ItemID on this account); no listing or no ItemID → the
    // Inventory path, exactly as before.
    const tradingItemId = await this.ebayTradingItemOf(cl);
    // CX (review 2026-09-26) — ONE market per row, resolved once. eBay's Inventory API offers a SKU on one
    // marketplace ("the same SKU value can not be offered across multiple eBay marketplaces" — getOffers), so the
    // row's quantity, content and price all go to the same market. This defaulted to EBAY_IT, so a DE listing's
    // quantity went to EBAY_IT beside a price sent to EBAY_DE. As on Amazon (A-24): the row's own LISTING decides;
    // a row without one uses the market it names; a row that names another market than its listing, or none at
    // all, is refused — nothing sent, the reason on the row.
    const listingMarket = ebayMarketplaceIdOf((cl as { marketplace?: string } | null)?.marketplace);
    const requestedMarkets = [payload?.marketplaceId, payload?.marketplace].map((m) => ebayMarketplaceIdOf(m)).filter((m): m is string => !!m);
    const marketplaceId = listingMarket ?? requestedMarkets[0] ?? null;
    const conflicting = requestedMarkets.find((m) => m !== marketplaceId);
    const marketRefusal = !marketplaceId
      ? "This eBay row names no eBay market and has no listing to take one from, so nothing was sent."
      : conflicting
        ? (listingMarket
          ? `This eBay row asks for ${conflicting}, but its listing is on ${marketplaceId}, so nothing was sent.`
          : `This eBay row names two markets (${marketplaceId} and ${conflicting}), so nothing was sent.`)
        : null;
    if (marketRefusal || !marketplaceId) {
      const refusal = marketRefusal ?? "This eBay row names no eBay market, so nothing was sent.";
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: refusal, error: refusal, errorCode: "EBAY_MARKET_UNRESOLVED", retryable: false };
    }
    // S4 (per-channel SKU) — every Inventory API call below (inventory_item/{sku}, offer?sku=, the bulk quantity update)
    // names the SKU eBay HOLDS for THIS listing (`listingSendSku`): the product SKU for a listing with none of its own (as
    // before), its own confirmed SKU otherwise. eBay never received an extra listing's alias SKU, so it is not named here
    // (it is the wanted SKU, Publish's to send). A row with no listing, or a still-draft listing, names what it named before.
    if (cl) {
      const held = listingSendSku({ ...cl, channel: "EBAY" }, product?.sku, sku);
      if (held.sku === null) return { success: false, queueId, channel: "EBAY", status: "FAILED", message: held.refusal, error: held.refusal, errorCode: CHANNEL_SKU_UNRESOLVED, retryable: false };
      sku = held.sku;
    }
    // SC.1 — pause guard (listing + channel-market policy), re-checked at
    // dispatch time like the Amazon lane.
    try {
      const scp = policyFor(await loadChannelPolicies(), 'EBAY', (cl as { marketplace?: string } | null)?.marketplace ?? marketplaceId, queueItem.channelConnectionId ?? cl?.channelConnectionId ?? null);
      if (scp?.pushesPaused) {
        return { success: false, queueId, channel: "EBAY", status: "SKIPPED", message: "Channel-market pushes PAUSED (Sync Control policy)", error: "sync-paused-policy" };
      }
    } catch { /* fail-open */ }
    // A stock row with no number (none at all, or `null`): the listing's committed number, else refused. `null` used to
    // pass `!== undefined` below and reach eBay as the quantity.
    if (carriedQuantity(payload.quantity) === undefined && (payload.quantity !== undefined || queueItem.syncType === "QUANTITY_UPDATE")) {
      const held = process.env.NEXUS_SYNC_ORDERING_V2 !== "0" ? carriedQuantity(cl?.quantity) : undefined;
      if (held !== undefined) payload.quantity = held;
      else if (queueItem.syncType === "QUANTITY_UPDATE") {
        const error = noQuantitySentence("eBay", sku);
        return { success: false, queueId, channel: "EBAY", status: "FAILED", message: error, error, errorCode: NO_QUANTITY_CODE, retryable: false };
      } else delete payload.quantity;
    }
    if (payload.quantity !== undefined && product?.id) {
      // P1 — base the eBay push on the CURRENT listing quantity, then apply the
      // routed cap below. Kill-switch: NEXUS_SYNC_ORDERING_V2=0.
      if (process.env.NEXUS_SYNC_ORDERING_V2 !== '0' && cl && payload.quantity !== undefined) {
        payload.quantity = resolveDispatchQuantity(cl.quantity, payload.quantity);
      }
      if (cl?.fulfillmentMethod !== "FBA") {
        // P4.3d — the same routed ceiling as the Amazon lane. It used to sum every
        // warehouse row the product held, routed to this market or not.
        const ceiling = await this.routedCeiling({
          productId: product.id,
          channel: 'EBAY',
          channelLabel: 'eBay',
          marketplace: String((cl as { marketplace?: string } | null)?.marketplace ?? marketplaceId),
          sourceLocationCodes: ((cl as { sourceLocationCodes?: string[] } | null)?.sourceLocationCodes) ?? [],
          stockBuffer: cl?.stockBuffer ?? 0,
        });
        if (ceiling.refusal) {
          return { success: false, queueId, channel: "EBAY", status: "FAILED", message: ceiling.refusal, error: ceiling.refusal, errorCode: "NO_ROUTED_LOCATION", retryable: false };
        }
        const warehouseAvailable = ceiling.routedAvailable;
        const cap = ceiling.available;
        const requested = payload.quantity
        const { quantity: clampedQty, clamped } = applyOversellClamp(requested, cap)
        if (clamped) {
          console.warn(
            `[EBAY] capping ${sku} quantity ${requested} -> ${clampedQty} (warehouse available ${warehouseAvailable}, buffer ${cl?.stockBuffer ?? 0})`,
          );
          payload.quantity = clampedQty;
          try {
            publishOrderEvent({
              type: 'sync.oversell.clamped',
              sku,
              channel: 'EBAY',
              marketplace: marketplaceId,
              requested,
              clampedTo: clampedQty,
              available: cap,
              ts: Date.now(),
            })
          } catch { /* observability must never break the sync */ }
        }
      }
    }

    // P4.4c — the operator's own pricing floor and ceiling (Product.minPrice /
    // maxPrice). Placed HERE, beside the quantity guards and AFTER the push lock
    // and the pause checks, so a paused or locked listing still reports that
    // rather than a price complaint. It REFUSES rather than clamping: a price is
    // a number a person typed, and sending a different one quietly is worse than
    // not sending it.
    {
      // Only a price in the master currency is held to the master-currency floor and ceiling (refuse, don't convert).
      const refusal = await priceRefusalFor({ price: payload.price, productId: product?.id, channel: 'eBay', sku, market: { channel: 'EBAY', marketplace: marketplaceId } });
      if (refusal) return { success: false, queueId, channel: "EBAY", status: "FAILED", message: refusal, error: refusal, errorCode: "PRICE_OUT_OF_BOUNDS", retryable: false };
    }
    const digest = digestPayload({
      price: payload.price,
      quantity: payload.quantity,
      content: !!(payload.title || payload.description || (payload.images && payload.images.length > 0)),
    });

    const fail = (
      outcome: "gated" | "rate-limited" | "circuit-open" | "failed" | "timeout",
      mode: "gated" | "dry-run" | "sandbox" | "live",
      sellerId: string,
      message: string,
      durationMs?: number,
    ): SyncResult => {
      writeAttemptLog({
        channel: "EBAY",
        marketplace: marketplaceId,
        sellerId,
        sku,
        productId: product?.id ?? null,
        mode,
        outcome,
        payloadDigest: digest,
        errorMessage: message,
        durationMs: durationMs ?? null,
      });
      return {
        success: false,
        queueId,
        channel: "EBAY",
        status: "FAILED",
        message: `Failed to sync to eBay`,
        error: message,
      };
    };

    // 1. Feature flag
    const mode = getEbayPublishMode();
    if (mode === "gated") {
      return fail(
        "gated",
        "gated",
        marketplaceId, // pre-connection-lookup placeholder
        "NEXUS_ENABLE_EBAY_PUBLISH=false — set true to enable eBay outbound sync.",
      );
    }

    // 2. Connection lookup (post-gate so a gated attempt is side-effect-free)
    // MAP.3 — DECLARED. 🔴 MAP.6/7: an outbound push SHOULD derive its account
    // from the listing it is pushing; that needs the product→account intent this
    // programme calls labels.
    // P1.3 — the account this row was created for (never "the primary"): the one written with the row,
    // else resolved the same way for rows from before P1.3; none → refused, terminal.
    const destination = await this.destinationOf(queueItem);
    if (!destination.connectionId) {
      return { ...fail("failed", mode, "(no-destination)", noDestinationSentence("eBay", destination.reason)), errorCode: "NO_DESTINATION_ACCOUNT", retryable: false };
    }
    const connection = await tryResolveConnection({ accountId: destination.connectionId });
    if (!connection) {
      return fail(
        "failed",
        mode,
        "(no-connection)",
        "No active eBay connection — link an eBay account in Settings first.",
      );
    }
    // P0.7 → P1.3 — the row now goes to its own account; this stays as a consistency check (the listing
    // or SKU must belong to that account), refused and terminal if not.
    try {
      // S4 — a row with a listing is checked by that listing (its own SKU included); a row without one names the product
      // SKU, the only SKU it can send (no listing → no own SKU).
      await assertWriteAccount("EBAY", connection.id, queueItem.channelListingId ? { listingIds: [queueItem.channelListingId] } : { skus: [product?.sku], marketplace: marketplaceId });
    } catch (err) {
      if (!isWrongAccountWriteError(err)) throw err;
      return { ...fail("failed", mode, connection.id, err.message), errorCode: err.code, retryable: false };
    }

    // 3. Circuit breaker
    const circuit = checkEbayCircuit(connection.id, marketplaceId);
    if (!circuit.ok) {
      return fail(
        "circuit-open",
        mode,
        connection.id,
        circuit.error ?? "Circuit open",
      );
    }

    // 4. Rate limiter
    const t0 = Date.now();
    const acquired = await acquireEbayPublishToken(connection.id, marketplaceId);
    if (!acquired.ok) {
      return fail(
        "rate-limited",
        mode,
        connection.id,
        acquired.error ?? "Rate limited",
        Date.now() - t0,
      );
    }

    // 4b. 2026-10-06 — a Trading item: its quantity/price goes out with ReviseInventoryStatus (its own ItemID + SKU),
    // never through the Inventory calls below. Every guard above has run (push lock, market, SKU, pause policy, pool
    // clamp, price bounds, publish mode, account, circuit, rate token).
    if (tradingItemId) {
      const traded = await this.syncTradingListingRow({
        queueItem, itemId: tradingItemId, sku, marketplaceId, productId: product?.id ?? null, isParent: product?.isParent === true,
        connectionId: connection.id, mode, digest, t0,
      });
      // null: eBay answered that its Inventory API holds this item (21919474). Nothing changed on eBay; the offer id is
      // stored when eBay names this item's offer, and the row goes on to the Inventory calls below, as before this lane.
      if (traded) return traded;
    }

    // 5. Dry-run short-circuit
    if (mode === "dry-run") {
      console.log(`[EBAY] Dry-run sync for ${sku}:`, { price: payload.price, quantity: payload.quantity });
      recordEbayOutcome(connection.id, marketplaceId, true);
      writeAttemptLog({
        channel: "EBAY",
        marketplace: marketplaceId,
        sellerId: connection.id,
        sku,
        productId: product?.id ?? null,
        mode: "dry-run",
        outcome: "success",
        payloadDigest: digest,
        durationMs: Date.now() - t0,
      });
      return {
        success: true,
        queueId,
        channel: "EBAY",
        status: "SUCCESS",
        message: `Product ${sku} dry-run synced to eBay`,
      };
    }

    // 6. Auth (token fetch has a side effect — lastUsedAt update — so
    // it lives after the dry-run short-circuit)
    let token: string;
    try {
      token = await ebayAuthService.getValidToken(connection.id);
    } catch (err) {
      const message = `Could not obtain eBay token: ${
        err instanceof Error ? err.message : String(err)
      }`;
      recordEbayOutcome(connection.id, marketplaceId, false);
      return fail("failed", mode, connection.id, message, Date.now() - t0);
    }

    // 7. Apply the update. Quantity/content → inventory_item (GET-merge-PUT so
    // the full-replace never wipes existing content); price → the OFFER
    // (different endpoint). Either or both may run depending on the payload.
    const apiBase = getEbayApiBaseForMode(mode);
    const headers = await ebayInventoryHeaders(token, marketplaceId);

    // Task 3: gate the new per-listing isolation behind an env flag (default ON).
    // Set NEXUS_EBAY_FAILURE_ISOLATION=0 to fall back to pre-Task-3 behavior.
    const failureIsolationEnabled = process.env.NEXUS_EBAY_FAILURE_ISOLATION !== '0';
    // B1 — the price read-back, handed to the caller to start once the row has its answer.
    let priceReadback: (() => Promise<unknown>) | undefined;
    // P4.4 (CX) — whether 7a already sent quantity/content (a later price refusal says so).
    let itemWritten = false;

    const ebayFail = (
      message: string,
      outcome: "failed" | "timeout" = "failed",
      httpStatus?: number | null,
    ): SyncResult => {
      const decision = ebayFailureDecision(httpStatus, failureIsolationEnabled);
      // Only record toward the marketplace circuit breaker when the failure is
      // transient/connection-level (EBAY_TRANSIENT). A per-listing validation
      // error (EBAY_VALIDATION) must NOT trip the whole marketplace circuit.
      if (decision.record) {
        recordEbayOutcome(connection.id, marketplaceId, false);
      }
      writeAttemptLog({
        channel: "EBAY",
        marketplace: marketplaceId,
        sellerId: connection.id,
        sku,
        productId: product?.id ?? null,
        mode,
        outcome,
        payloadDigest: digest,
        errorMessage: message.slice(0, 500),
        durationMs: Date.now() - t0,
      });
      return {
        success: false,
        queueId,
        channel: "EBAY",
        status: "FAILED",
        message: `Failed to sync to eBay`,
        error: message,
        errorCode: decision.code,
        // When isolation is ON, propagate retryable so the worker routes EBAY_VALIDATION
        // to terminal FAILED (retryable:false) instead of re-queuing forever.
        // When isolation is OFF (kill-switch), leave retryable unset to preserve
        // pre-Task-3 byte-compat (worker defaults to retryable=true).
        ...(failureIsolationEnabled ? { retryable: decision.retryable } : {}),
      };
    };

    try {
      // 7a. Quantity (+ any content) → inventory_item.
      const touchesItem =
        payload.quantity !== undefined || !!payload.mappingAspects ||
        !!payload.title ||
        !!payload.description ||
        !!(payload.images && payload.images.length > 0);
      // ── THE IMAGE REVERTER, FOUND 2026-07-26 ─────────────────────────────
      // A QUANTITY-ONLY sync used GET-merge-PUT: it round-tripped the ENTIRE
      // inventory_item through eBay's EVENTUALLY-CONSISTENT read to change one
      // number. When it ran seconds after an image publish (which it always
      // did — the publish itself triggers the stock fan-out), the GET returned
      // the PRE-publish item (old Amazon-CDN images) and the PUT wrote that
      // stale snapshot back, silently reinstating the old images. Every image
      // publish scheduled its own destruction; the operator watched curated
      // photos "revert" within minutes, with zero errors anywhere.
      //
      // Quantity-only updates now use eBay's DEDICATED endpoint,
      // bulk_update_price_quantity: it changes quantity (and the offer floor)
      // WITHOUT replacing the item — no GET, no merge, no stale replay. A
      // quantity sync is now STRUCTURALLY INCAPABLE of touching images. The
      // offer's availableQuantity rides the same call, which retires the 25004
      // parked-offer deadlock for this path too.
      const contentTouched =
        !!payload.mappingAspects || !!payload.title || !!payload.description || !!(payload.images && payload.images.length > 0);
      if (payload.quantity !== undefined && !contentTouched) {
        // Offer id (read of the OFFER, never the item — zero image risk). CX — the FIXED_PRICE offer of this market;
        // none or several → item-level quantity only (the auction offer eBay may list first is never raised).
        let offerId: string | null = null;
        try {
          const bySku = await ebaySend(connection.id,
            `${apiBase}/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${marketplaceId}`,
            { headers },
          );
          if (bySku.ok) offerId = ebayFixedPriceOfferOf(((await bySku.json().catch(() => ({}))) as { offers?: unknown }).offers, marketplaceId)?.offerId ?? null;
        } catch { /* unpublished listing — item-level quantity alone is fine */ }
        const bulkBody = {
          requests: [{
            sku,
            shipToLocationAvailability: { quantity: payload.quantity },
            ...(offerId ? { offers: [{ offerId, availableQuantity: payload.quantity }] } : {}),
          }],
        };
        const bulkRes = await ebaySend(connection.id, `${apiBase}/sell/inventory/v1/bulk_update_price_quantity`, {
          method: "POST", headers, body: JSON.stringify(bulkBody),
        });
        const bulkJson = bulkRes.ok
          ? ((await bulkRes.json().catch(() => ({}))) as { responses?: Array<{ statusCode?: number; errors?: Array<{ message?: string }> }> })
          : null;
        const rowStatus = bulkJson?.responses?.[0]?.statusCode ?? (bulkRes.ok ? 200 : bulkRes.status);
        if (!bulkRes.ok || rowStatus >= 300) {
          const detail = bulkJson?.responses?.[0]?.errors?.map((e) => e.message).join(" | ")
            ?? (await bulkRes.text().catch(() => "")).slice(0, 300);
          return ebayFail(`bulk_update_price_quantity ${rowStatus}: ${detail}`, "failed", rowStatus);
        }
        itemWritten = true;
        // fall through to 7b (price/offer handling) below — item untouched.
      } else if (touchesItem) {
        const itemUrl = `${apiBase}/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`;
        let existing: Record<string, any> = {};
        const getRes = await ebaySend(connection.id, itemUrl, { method: "GET", headers });
        if (getRes.ok) existing = (await getRes.json().catch(() => ({}))) as Record<string, any>;
        // WIPE GUARD: createOrReplace REPLACES the whole item. If the GET
        // failed (rate-limit, blip) `existing` is {}, and a content PUT built
        // from it would DELETE the listing's product data (images included).
        // Never write a full replacement assembled from an empty read.
        if (!existing.product && !(payload.title && payload.description)) {
          return ebayFail(
            `inventory_item GET ${getRes.status} — refusing content PUT built from an empty read (would wipe product data)`,
            "failed", getRes.status,
          );
        }
        const itemBodyJson = JSON.stringify(mergeEbayInventoryItem(existing, payload));
        const putRes = await ebaySend(connection.id, itemUrl, { method: "PUT", headers, body: itemBodyJson });
        if (!(putRes.ok || putRes.status === 204)) {
          const errBody = (await putRes.text().catch(() => "")).slice(0, 500);
          // RT.4 — 25004 self-heal, ported from the manual flat-file push
          // (ebay-variation-push.service.ts): eBay computes live qty as
          // min(inventory_item.quantity, offer.availableQuantity); a PUBLISHED
          // offer parked at availableQuantity:0 floors that min and rejects our
          // quantity>0 PUT with 25004 — a deadlock, since the offer update
          // that would raise it only runs on price changes. Break it: raise
          // the existing offer to the SAME dispatch quantity (pool-capped
          // upstream — never more than available) and retry the PUT once.
          if (errBody.includes('"errorId":25004') && payload.quantity !== undefined) {
            try {
              const bySku = await ebaySend(connection.id,
                `${apiBase}/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${marketplaceId}`,
                { headers },
              );
              // CX — the parked FIXED_PRICE offer of this market, never `offers[0]` (possibly the auction).
              const offerId = bySku.ok
                ? ebayFixedPriceOfferOf(((await bySku.json().catch(() => ({}))) as { offers?: unknown }).offers, marketplaceId)?.offerId ?? null
                : null;
              if (offerId) {
                const getFull = await ebaySend(connection.id, `${apiBase}/sell/inventory/v1/offer/${offerId}`, { headers });
                if (getFull.ok) {
                  const fullOffer = (await getFull.json().catch(() => ({}))) as Record<string, unknown>;
                  const raised = await ebaySend(connection.id, `${apiBase}/sell/inventory/v1/offer/${offerId}`, {
                    method: "PUT",
                    headers,
                    body: JSON.stringify({ ...fullOffer, availableQuantity: payload.quantity }),
                  });
                  if (raised.ok || raised.status === 204) {
                    const retryItem = await ebaySend(connection.id, itemUrl, { method: "PUT", headers, body: itemBodyJson });
                    if (retryItem.ok || retryItem.status === 204) {
                      logger.info("syncToEbay: recovered from 25004 — raised parked offer + retried", {
                        sku, offerId, quantity: payload.quantity,
                      });
                    } else {
                      return ebayFail(`inventory_item PUT retry after 25004 heal ${retryItem.status}: ${(await retryItem.text().catch(() => "")).slice(0, 300)}`, "failed", retryItem.status);
                    }
                  } else {
                    return ebayFail(`25004 heal offer PUT ${raised.status}: ${(await raised.text().catch(() => "")).slice(0, 300)}`, "failed", raised.status);
                  }
                } else {
                  return ebayFail(`inventory_item PUT ${putRes.status} (25004; offer GET ${getFull.status} blocked heal): ${errBody.slice(0, 200)}`, "failed", putRes.status);
                }
              } else {
                return ebayFail(`inventory_item PUT ${putRes.status}: ${errBody.slice(0, 300)}`, "failed", putRes.status);
              }
            } catch (healErr) {
              return ebayFail(`inventory_item PUT ${putRes.status} (25004 heal threw: ${healErr instanceof Error ? healErr.message : String(healErr)})`, "failed", putRes.status);
            }
          } else {
            return ebayFail(`inventory_item PUT ${putRes.status}: ${errBody.slice(0, 300)}`, "failed", putRes.status);
          }
        }
        itemWritten = true;
      }

      // 7b. Price → the FIXED_PRICE offer of this row's market, priced in that market's currency, then a read-back.
      if (payload.price !== undefined) {
        // A refusal names what it did NOT send, and what 7a already did.
        const sentNote = () => (itemWritten ? " The quantity/content in this row were already sent." : "");
        const priceFail = (message: string, httpStatus?: number | null) => ebayFail(`${message}${sentNote()}`, "failed", httpStatus);
        // Resolved here, not for every row: a quantity row on a market with no configured currency still goes out.
        let priceCurrency: string;
        try {
          priceCurrency = await ebayCurrencyForMarket(marketplaceId);
        } catch (err) {
          return priceFail(`${err instanceof Error ? err.message : String(err)} The price was not written.`, 400);
        }
        // Stays AFTER 7a on purpose: 7a can raise the offer's availableQuantity (bulk update, 25004
        // heal), and the PUT below sends the whole offer — read earlier, it would put the old one back.
        const offersRes = await ebaySend(connection.id,
          `${apiBase}/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${encodeURIComponent(marketplaceId)}`,
          { method: "GET", headers },
        );
        if (!offersRes.ok) {
          return priceFail(`get offers ${offersRes.status}: ${(await offersRes.text().catch(() => "")).slice(0, 300)} The price was not written.`, offersRes.status);
        }
        const offersData = (await offersRes.json().catch(() => ({}))) as { offers?: unknown };
        // Exactly one FIXED_PRICE offer of this marketplace; none or several → refused before the PUT
        // (404 / 409 → EBAY_VALIDATION: terminal, does not trip the marketplace circuit).
        const pick = pickEbayPriceOffer(offersData.offers, marketplaceId, sku);
        if (!pick.offer) return priceFail(pick.reason, pick.status);
        const offerId = String(pick.offer.offerId);
        const offerUrl = `${apiBase}/sell/inventory/v1/offer/${encodeURIComponent(offerId)}`;
        const offerRes = await ebaySend(connection.id, offerUrl, {
          method: "PUT",
          headers,
          body: JSON.stringify(buildEbayOfferUpdate(pick.offer, payload.price, priceCurrency)),
        });
        if (!offerRes.ok) {
          return priceFail(`offer PUT ${offerRes.status}: ${(await offerRes.text().catch(() => "")).slice(0, 300)}`, offerRes.status);
        }
        // The write happened (200 or 204). B1 reads the offer back ONCE — but only AFTER the row has its answer
        // (`afterAnswer`, started by the completion writer): a read inside the dispatch budget could hold the row
        // past its timer, which resets it and sends the PUT again. Report-only: the row stays SUCCESS whatever it
        // finds, and nothing is re-sent — an automatic price correction is a money write the Owner has not ruled on.
        const expected = { price: Number(payload.price), currency: priceCurrency };
        const previous = offerPriceOf(pick.offer);
        priceReadback = () => confirmEbayOfferPrice({ connectionId: connection.id, offerUrl, headers, expected, previous,
          sku, marketplaceId, offerId, productId: product?.id ?? null, queueId });
      }
    } catch (err) {
      // Once 7a has written, a throw can only come from the price step.
      const note = itemWritten && payload.price !== undefined ? " The quantity/content in this row were already sent." : "";
      return ebayFail(`${err instanceof Error ? err.message : String(err)}${note}`, "timeout");
    }

    recordEbayOutcome(connection.id, marketplaceId, true);
    writeAttemptLog({
      channel: "EBAY",
      marketplace: marketplaceId,
      sellerId: connection.id,
      sku,
      productId: product?.id ?? null,
      mode,
      outcome: "success",
      payloadDigest: digest,
      durationMs: Date.now() - t0,
    });
    return {
      success: true,
      queueId,
      channel: "EBAY",
      status: "SUCCESS",
      message: `Product ${sku} synced to eBay`,
      ...(priceReadback ? { afterAnswer: priceReadback } : {}),
    };
  }

  /**
   * 2026-10-06 (Trading stock sync) — the ItemID of this listing when eBay holds its item through the Trading API, else
   * null (the Inventory path). The ONE model rule (`usesEbayInventory`): an Inventory offer id (`__offerIds` / `offerId`)
   * on this listing or on any listing of the same ItemID on the same account (or with no account recorded — a family whose
   * rows mix the two is still one item) means Inventory; none means Trading first. Trading first is not a verdict: eBay's
   * own "this is an Inventory item" (21919474) sends the row on to the Inventory path and stores the offer id
   * (`learnEbayInventoryOffer`). A listing with no ItemID (a draft, a row with no listing) is not decided here: it keeps the
   * Inventory path. The family read failing keeps it too — the path every row took before this lane existed.
   */
  private async ebayTradingItemOf(cl: { externalListingId?: string | null; channelConnectionId?: string | null; platformAttributes?: unknown } | null): Promise<string | null> {
    const itemId = cl?.externalListingId?.trim();
    if (!cl || !itemId || !/^\d+$/.test(itemId)) return null;
    if (usesEbayInventory({ listings: [{ platformAttributes: cl.platformAttributes }] })) return null;
    try {
      const family = await prisma.channelListing.findMany({
        where: {
          channel: "EBAY", externalListingId: itemId,
          ...(cl.channelConnectionId ? { OR: [{ channelConnectionId: cl.channelConnectionId }, { channelConnectionId: null }] } : {}),
        },
        select: { platformAttributes: true },
      });
      return usesEbayInventory({ listings: family }) ? null : itemId;
    } catch (err) {
      logger.warn("syncToEbay: the item's family could not be read — the Inventory path, as before", {
        itemId, error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  /**
   * 2026-10-06 (Trading stock sync) — one quantity/price row of a listing whose eBay item is (as far as Nexus knows) a
   * Trading item. Returns the row's result, or null when eBay answered that the Inventory API holds the item (21919474):
   * nothing changed on eBay, and the caller goes on to the Inventory calls for this same row.
   *
   * Reached from `syncToEbay` step 4b, after every guard of the Inventory path has run: push lock, market and SKU
   * (`listingSendSku`), pause policy, the dispatch quantity and its routed pool ceiling, price bounds, publish mode, the
   * row's own account (`assertWriteAccount`), circuit and rate token. One ReviseInventoryStatus, through the channel
   * gateway (`callTradingApi`), naming THIS listing's ItemID and the SKU eBay holds for it: a main listing and each of its
   * aliases (one ItemID each, the same SKUs) are each revised on their own row. No ItemID debounce: every variant of an
   * item has its own row, and deferring one would leave its stock behind.
   *
   * Not sent from here:
   *   - a family parent's row (no stock or price of its own on a variation item; its variations' rows carry theirs);
   *   - content (title, description, photos, aspects): a Trading listing's content goes through Publish, as for a linked
   *     Shopify product (D2) — a row that also carries a quantity or a price sends those and says the content waits;
   *   - the QUANTITY of a SKU an active shared listing membership holds on this item, when the shared fan-out really sends
   *     it (`sharedLaneQuantityHold`, the fan-out's own selection) or the variant is Excluded from the shared stock. The
   *     price is always sent. An explicit push (Matrix / MCP "Push now") is sent whatever the membership, and every quantity
   *     this lane sends stamps the membership (lastQtyPushed / lastPushedAt), so the two lanes agree on what eBay holds.
   * Dry-run and sandbox are dry runs (as the shared lane: `callTradingApi` has its own switch and would answer a fake
   * success); a `DRYRUN-` answer is one too. eBay's Ack decides: Success or Warning is sent; 21919474 → the Inventory path
   * (above); an ended item is EBAY_LISTING_ENDED; a sign-in error waits for the account (AUTH_REQUIRED); a system error or
   * the call limit is transient (retried, counts toward the circuit); any other refusal is terminal (EBAY_VALIDATION, the
   * marketplace circuit untouched); no answer is transient.
   */
  private async syncTradingListingRow(args: {
    queueItem: any;
    itemId: string;
    sku: string;
    marketplaceId: string;
    productId: string | null;
    isParent: boolean;
    connectionId: string;
    mode: "gated" | "dry-run" | "sandbox" | "live";
    digest: string;
    t0: number;
  }): Promise<SyncResult | null> {
    const { queueItem, itemId, sku, marketplaceId, productId, isParent, connectionId, mode, digest, t0 } = args;
    const queueId = queueItem.id;
    const payload = queueItem.payload ?? {};
    const log = (outcome: "success" | "failed" | "timeout" | "gated", logMode: "dry-run" | "sandbox" | "live", errorMessage?: string) =>
      writeAttemptLog({
        channel: "EBAY", marketplace: marketplaceId, sellerId: connectionId, sku, productId, mode: logMode, outcome,
        payloadDigest: digest, ...(errorMessage ? { errorMessage: errorMessage.slice(0, 500) } : {}), durationMs: Date.now() - t0,
      });
    // Nothing to do on this lane — recorded as SKIPPED with the reason, never green and never a dead letter.
    const skip = (message: string, errorCode: string): SyncResult => ({
      success: true, queueId, channel: "EBAY", status: "SKIPPED", message, error: message, errorCode, retryable: false,
    });
    // Refused before anything was sent: the circuit untouched.
    const refuse = (message: string, errorCode: string, retryable = false): SyncResult => ({
      success: false, queueId, channel: "EBAY", status: "FAILED", message, error: message, errorCode, retryable,
    });

    // a. A family parent: on a variation item the parent SKU has no stock or price of its own (eBay refuses it).
    if (isParent) {
      return skip(`${sku} is the parent of a variation family on eBay item ${itemId}: it has no stock or price of its own there, and each variation's row sends its own. Nothing was sent.`, "EBAY_TRADING_PARENT_NO_STOCK");
    }

    // b. What the row carries. Content goes through Publish (D2, as for a linked Shopify product).
    const contentTouched = !!payload.mappingAspects || !!payload.title || !!payload.description || !!(payload.images && payload.images.length > 0);
    let quantity = payload.quantity === undefined || payload.quantity === null ? undefined : Math.max(0, Math.trunc(Number(payload.quantity)));
    const price = payload.price === undefined || payload.price === null ? undefined : Number(payload.price);
    if (quantity === undefined && price === undefined) {
      return contentTouched
        ? skip("Content for an eBay Trading listing goes through Publish; nothing was sent.", "EBAY_TRADING_CONTENT_VIA_PUBLISH")
        : skip("This eBay row carries no quantity and no price, so nothing was sent.", "OUTBOUND_NOT_SENT");
    }
    if (quantity !== undefined && !Number.isFinite(quantity)) {
      return refuse(`The quantity of this eBay row is not a number (${payload.quantity}), so nothing was sent.`, "EBAY_VALIDATION");
    }
    if (price !== undefined && !(Number.isFinite(price) && price > 0)) {
      return refuse(`The price of this eBay row is not a positive number (${payload.price}), so nothing was sent.`, "EBAY_VALIDATION");
    }
    const contentNote = contentTouched ? " Its content (title, description, photos, aspects) goes through Publish and was not sent." : "";

    // c. The market's eBay site, and the price's currency (the market's own; an unconfigured market is refused).
    const marketCode = marketplaceId.replace(/^EBAY_/, "");
    let siteId: string;
    try {
      siteId = siteIdForMarket(marketCode);
    } catch {
      return refuse(`eBay has no Trading site for ${marketplaceId}, so nothing was sent.`, "EBAY_MARKET_UNRESOLVED");
    }
    let currency: string | undefined;
    if (price !== undefined) {
      try {
        currency = await ebayCurrencyForMarket(marketplaceId);
      } catch (err) {
        return refuse(`${err instanceof Error ? err.message : String(err)} Nothing was sent.`, "EBAY_VALIDATION");
      }
    }

    // d. The quantity of a SKU an active shared listing holds on this item (review B1, S1, S3). The price is always sent.
    const explicitPush = payload.source === "MATRIX_PUSH_NOW";
    let members: SharedMemberFacts[] = [];
    let quantityNote = "";
    if (quantity !== undefined) {
      try {
        members = await prisma.sharedListingMembership.findMany({
          where: { marketplace: { in: [...new Set([marketCode, ebaySiteMarket(marketCode)])] }, itemId, sku, status: "ACTIVE" },
          select: { id: true, marketplace: true, productId: true, followPool: true, pinnedQuantity: true, stockBuffer: true, channelConnectionId: true },
        });
      } catch (err) {
        // The database, not eBay: nothing sent, no circuit outcome, retried.
        return refuse(`The shared listing of ${sku} on eBay item ${itemId} could not be read (${err instanceof Error ? err.message : String(err)}), so nothing was sent.`, "EBAY_TRANSIENT", true);
      }
      if (members.length > 0 && !explicitPush) {
        const hold = await this.sharedLaneQuantityHold(members, { productId, connectionId, itemId, sku });
        if (hold.kind === "unread") {
          return refuse(`The shared stock of ${sku} on eBay item ${itemId} could not be read (${hold.error}), so nothing was sent.`, "EBAY_TRANSIENT", true);
        }
        // "Push now" on the Stock page and "Send again": the shared stock's own number, asked for by a person, goes from this
        // row. A SKU left out of the shared stock stays held for them too.
        if (hold.kind === "held" && !(hold.code === "EBAY_SHARED_LISTING_OWNS_SKU" && PERSON_STOCK_SOURCES.has(payload.source))) {
          if (price === undefined) return skip(`${hold.sentence} Nothing was sent from this row.${contentNote}`, hold.code);
          quantity = undefined;
          quantityNote = ` ${hold.sentence}`;
        }
      }
    }

    // e. Dry-run and sandbox: nothing is sent (see the doc comment).
    const dryRun = (logMode: "dry-run" | "sandbox"): SyncResult => {
      recordEbayOutcome(connectionId, marketplaceId, true);
      log("success", logMode);
      return {
        success: true, queueId, channel: "EBAY", status: "SUCCESS", dryRun: true,
        message: `${sku}@${itemId} ${logMode} (ReviseInventoryStatus): nothing was sent`,
      };
    };
    if (mode === "dry-run" || mode === "sandbox") return dryRun(mode);

    // f. Auth (after the dry-run, as in the Inventory path: the token read has a side effect).
    let token: string;
    try {
      token = await ebayAuthService.getValidToken(connectionId);
    } catch (err) {
      const message = `Could not obtain eBay token: ${err instanceof Error ? err.message : String(err)}`;
      recordEbayOutcome(connectionId, marketplaceId, false);
      log("failed", "live", message);
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: "Failed to sync to eBay", error: message };
    }

    // g. The call, and what eBay's refusal means for this row.
    const xml = buildReviseInventoryStatusXml({ itemId, sku, ...(quantity !== undefined ? { quantity } : {}), ...(price !== undefined ? { price, currency } : {}) });
    const ended = (message: string): SyncResult => {
      // A dead item: per-listing and terminal; never a circuit outcome (the 2026-07-19 lane freeze).
      log("failed", "live", message);
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: "eBay listing ended — nothing more is sent to it", error: message, errorCode: "EBAY_LISTING_ENDED", retryable: false };
    };
    const refusedByEbay = async (message: string, codes: string[], raw: string | undefined): Promise<SyncResult | null> => {
      if (matchEbayEndedListingCode(message)) return ended(message);
      if (isEbayInventoryManagedRefusal(codes, message)) {
        // eBay holds this item in the Inventory API: nothing changed there, no circuit outcome and no failure logged. The
        // offer id is learned and stored, and the row goes on to the Inventory calls (the caller).
        await this.learnEbayInventoryOffer({ connectionId, token, mode, sku, marketplaceId, itemId, listingId: queueItem.channelListingId ?? null });
        return null;
      }
      log("failed", "live", message);
      switch (tradingRowRefusalKind(raw, codes)) {
        case "signin":
          // The account's token (931 / 932 / 16110 / 17470 …): no retry helps until it signs in again — the auth hold.
          return { success: false, queueId, channel: "EBAY", status: "FAILED", message: "eBay asks for the account to sign in again", error: message, errorCode: "AUTH_REQUIRED", retryable: true };
        case "transient":
          // eBay's own system error or the call limit (SystemError, 10007, 518): retried, and it counts toward the circuit.
          recordEbayOutcome(connectionId, marketplaceId, false);
          return { success: false, queueId, channel: "EBAY", status: "FAILED", message: "Failed to sync to eBay (Trading)", error: message, errorCode: "EBAY_TRANSIENT", retryable: true };
        default:
          // eBay's own refusal of this item or SKU: terminal, and it says nothing about the marketplace.
          return { success: false, queueId, channel: "EBAY", status: "FAILED", message: "eBay refused the change", error: message, errorCode: "EBAY_VALIDATION", retryable: false };
      }
    };
    let answer: TradingCallResult;
    try {
      // The gateway-backed call itself, so the row reads eBay's Ack (Success / Warning / PartialFailure) — the
      // `reviseInventoryStatus` wrapper drops it.
      answer = await callTradingApi('ReviseInventoryStatus', xml, {
        oauthToken: token, siteId, connectionId, market: marketCode, listingId: queueItem.channelListingId ?? null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const name = (err as { name?: string } | null)?.name;
      if (name === "TradingApiFailure") {
        const failure = err as { channelErrors?: Array<{ code: string }>; raw?: string };
        const codes = (failure.channelErrors ?? []).map((e) => String(e.code));
        return refusedByEbay(message, codes.length ? codes : [...message.matchAll(/\(code (\d+)\)/g)].map((m) => m[1]), failure.raw);
      }
      if (matchEbayEndedListingCode(message)) return ended(message);
      if (name === "EbayWriteRefusedError") {
        log("gated", "live", message);
        return refuse(message, "EBAY_WRITE_REFUSED");
      }
      if (name === "GatewayRefusal") {
        // The gateway held it (account sign-in, local rate limit, market lookup): nothing was sent, no circuit outcome.
        const status = Number((err as { statusCode?: number }).statusCode ?? 0);
        log("failed", "live", message);
        return refuse(message, String((err as { code?: string }).code ?? "GATEWAY_REFUSED"), (err as { outcome?: string }).outcome === "held" || status === 429 || status >= 500);
      }
      // No answer (network, timeout, an HTTP error): the change may or may not have landed. ReviseInventoryStatus sets
      // absolute values, so a retry is safe.
      recordEbayOutcome(connectionId, marketplaceId, false);
      log(name === "GatewayNoAnswer" && /timeout/i.test(message) ? "timeout" : "failed", "live", message);
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: "Failed to sync to eBay (Trading)", error: message, errorCode: "EBAY_TRANSIENT", retryable: true };
    }
    if (answer.itemId?.startsWith("DRYRUN-")) return dryRun("dry-run");
    if (answer.ack !== "Success" && answer.ack !== "Warning") {
      const codes = [...(answer.raw ?? "").matchAll(/<ErrorCode>([^<]+)<\/ErrorCode>/g)].map((m) => m[1].trim());
      const message = `eBay ReviseInventoryStatus ${answer.ack}: ${answer.errors.slice(0, 2).join(" | ") || "no message"}${codes.length ? ` (code ${codes[0]})` : ""}`;
      if (answer.ack === "PartialFailure" || answer.ack === "Failure") return refusedByEbay(message, codes, answer.raw);
      if (matchEbayEndedListingCode(message)) return ended(message);
      // An answer with no readable Ack: unknown, retried like a lost answer.
      recordEbayOutcome(connectionId, marketplaceId, false);
      log("failed", "live", message);
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: "Failed to sync to eBay (Trading)", error: message, errorCode: "EBAY_TRANSIENT", retryable: true };
    }

    // h. Sent. Each CALL counts toward eBay's ~250 revises per item per day.
    const dayCount = countEbayReviseCall(itemId);
    if (dayCount === EBAY_REVISE_DAILY_WARN) {
      logger.warn("syncTradingListingRow: item nearing eBay's ~250 revises/day cap", { itemId, marketplaceId, revisesToday: dayCount });
    }
    recordEbayOutcome(connectionId, marketplaceId, true);
    log("success", "live");
    if (quantity !== undefined && members.length > 0) {
      // eBay holds this quantity now: the shared lane's stamp says so too (its no-op check and its revise debounce read it).
      await prisma.sharedListingMembership.updateMany({
        where: { id: { in: members.map((mem) => mem.id) } },
        data: { lastQtyPushed: quantity, lastPushedAt: new Date(), lastError: null },
      }).catch((err: unknown) => logger.warn("syncTradingListingRow: the shared listing stamp was not written", {
        itemId, sku, error: err instanceof Error ? err.message : String(err),
      }));
    }
    const sent = [quantity !== undefined ? `quantity ${quantity}` : null, price !== undefined ? `price ${price.toFixed(2)} ${currency}` : null].filter(Boolean).join(", ");
    const warning = answer.ack === "Warning" && answer.errors.length ? ` eBay warned: ${answer.errors.slice(0, 2).join(" | ")}` : "";
    return {
      success: true, queueId, channel: "EBAY", status: "SUCCESS",
      message: `Product ${sku} synced to eBay item ${itemId} (ReviseInventoryStatus: ${sent}).${quantityNote}${contentNote}${warning}`,
    };
  }

  /**
   * 2026-10-06 (Trading stock sync, review B1/S1) — whether this row leaves its QUANTITY to the shared stock. The shared
   * fan-out (`enqueueSharedTradingFanout`) sends a membership only when it is ACTIVE, its product is the changed product,
   * and `resolveMembershipIntended` says FOLLOW or a fixed number (PINNED) — the same call with the same inputs here, the
   * ledger and the channel policy as its dispatcher reads them (`syncSharedTradingQuantity`). Such a quantity is the fan-out's
   * ('held', EBAY_SHARED_LISTING_OWNS_SKU). A variant the operator Excluded from the shared stock (followPool off, or its
   * channel-market paused) gets no quantity from either lane ('held', EBAY_SHARED_VARIANT_EXCLUDED). Any other membership
   * — another product's or none, or a follow with no counted stock — is never sent by the fan-out, so this row sends it.
   */
  private async sharedLaneQuantityHold(
    members: SharedMemberFacts[],
    ctx: { productId: string | null; connectionId: string; itemId: string; sku: string },
  ): Promise<{ kind: "send" } | { kind: "held"; code: string; sentence: string } | { kind: "unread"; error: string }> {
    const own = members.filter((mem) => !!ctx.productId && mem.productId === ctx.productId);
    if (own.length === 0) return { kind: "send" };
    try {
      const productLedger = (await loadSyncLedgers(prisma, [ctx.productId as string])).get(ctx.productId as string);
      const ledger = ledgerInputs(productLedger).ledger;
      const policies = await loadChannelPolicies();
      const kinds = own.map((mem) => resolveMembershipIntended({
        marketplace: mem.marketplace,
        followPool: mem.followPool ?? true,
        pinnedQuantity: mem.pinnedQuantity ?? null,
        stockBuffer: mem.stockBuffer ?? 0,
        channelPolicy: policyFor(policies, "EBAY", mem.marketplace, mem.channelConnectionId ?? ctx.connectionId),
        ledger,
        uncountedIsZero: productLedger?.uncountedIsZero ?? false,
      }));
      if (kinds.some((k) => k.kind === "FOLLOW" || (k.kind === "PINNED" && k.quantity != null))) {
        return { kind: "held", code: "EBAY_SHARED_LISTING_OWNS_SKU", sentence: `eBay item ${ctx.itemId} is a shared listing: its shared stock sends the quantity of ${ctx.sku}.` };
      }
      if (kinds.some((k) => k.kind === "PAUSED")) {
        return { kind: "held", code: "EBAY_SHARED_VARIANT_EXCLUDED", sentence: `${ctx.sku} on eBay item ${ctx.itemId} is excluded from the shared stock, so its quantity is not sent (Push now still sends it).` };
      }
      return { kind: "send" };
    } catch (err) {
      return { kind: "unread", error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * 2026-10-06 (Trading stock sync) — eBay answered that the Inventory API holds this item (21919474): learn its offer and
   * store it. `GET offer?sku=&marketplace_id=` (as the Inventory quantity path reads it), keeping only the fixed-price offer
   * whose listing IS this ItemID — an offer of another item with the same SKU (an alias's main) is not this item's. Found →
   * merged into THIS listing's `__offerIds` (every other key kept; by listing id, version-guarded), so the next row of the
   * item resolves Inventory by the one rule (`usesEbayInventory`) without a Trading call. Not found → nothing stored; the
   * row still goes on to the Inventory path (eBay said Inventory). The refusal `callTradingApi` filed on the listing was
   * Nexus's routing, not the listing's: it is closed. Every step is best effort: none of it fails the row.
   */
  private async learnEbayInventoryOffer(args: {
    connectionId: string; token: string; mode: "gated" | "dry-run" | "sandbox" | "live"; sku: string; marketplaceId: string; itemId: string; listingId: string | null;
  }): Promise<void> {
    const { connectionId, token, mode, sku, marketplaceId, itemId, listingId } = args;
    if (listingId) {
      await prisma.listingIssue.updateMany({
        where: { listingId, source: "ebay-write", code: EBAY_INVENTORY_MANAGED_CODE, resolvedAt: null },
        data: { resolvedAt: new Date() },
      }).catch(() => undefined);
    }
    let offerId: string | null = null;
    try {
      const res = await ebaySend(connectionId,
        `${getEbayApiBaseForMode(mode)}/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${marketplaceId}`,
        { headers: await ebayInventoryHeaders(token, marketplaceId) },
      );
      if (res.ok) {
        const offers = ((await res.json().catch(() => ({}))) as { offers?: unknown }).offers;
        const ofThisItem = (Array.isArray(offers) ? offers : []).filter((o) => String((o as { listing?: { listingId?: unknown } } | null)?.listing?.listingId ?? "") === itemId);
        offerId = ebayFixedPriceOfferOf(ofThisItem, marketplaceId)?.offerId ?? null;
      }
    } catch (err) {
      logger.warn("syncToEbay: the Inventory offer of an Inventory item could not be read", { itemId, sku, marketplaceId, error: err instanceof Error ? err.message : String(err) });
    }
    if (!offerId || !listingId) {
      logger.warn("syncToEbay: eBay holds this item in the Inventory API but names no offer of it for this SKU — nothing stored", { itemId, sku, marketplaceId });
      return;
    }
    try {
      const row = await prisma.channelListing.findUnique({ where: { id: listingId }, select: { version: true, platformAttributes: true } });
      if (!row) return;
      const attributes = row.platformAttributes && typeof row.platformAttributes === "object" && !Array.isArray(row.platformAttributes)
        ? (row.platformAttributes as Record<string, unknown>) : {};
      const stored = attributes.__offerIds && typeof attributes.__offerIds === "object" && !Array.isArray(attributes.__offerIds)
        ? (attributes.__offerIds as Record<string, unknown>) : {};
      if (stored[marketplaceId] === offerId) return;
      await prisma.channelListing.updateMany({
        where: { id: listingId, version: row.version },
        data: { version: { increment: 1 }, platformAttributes: { ...attributes, __offerIds: { ...stored, [marketplaceId]: String(offerId) } } as never },
      });
    } catch (err) {
      logger.warn("syncToEbay: the Inventory offer id was not stored", { itemId, listingId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * Phase 3 — shared-SKU quantity fan-out via Trading API ReviseInventoryStatus.
   * These OutboundSyncQueue rows carry payload.pushVia:'TRADING' and have no
   * ChannelListing; the SKU lives in MANY listings (one membership per ItemID),
   * which the multi-variation shared listing model needs (the Inventory API
   * forces unique SKUs and can't address a shared SKU). Reuses the eBay gate +
   * connection + circuit + rate-limit + dry-run scaffolding from syncToEbay.
   */
  private async syncSharedTradingQuantity(queueItem: any): Promise<SyncResult> {
    const pushRefusal = (await this.pushLockListings(queueItem, 'EBAY'))
      .map(listing => assertPushAllowed(listing)).find(Boolean);
    if (pushRefusal) return { success: false, queueId: queueItem.id, channel: 'EBAY',
      status: 'SKIPPED', message: pushRefusal.sentence, error: pushRefusal.sentence,
      errorCode: pushRefusal.code, retryable: false };

    const { payload, id: queueId } = queueItem;
    const itemId: string = payload?.itemId ?? queueItem.externalListingId ?? "";
    const market: string = payload?.market ?? "IT";
    const marketplaceId: string = payload?.marketplaceId ?? `EBAY_${market}`;

    // RT.2 — batched payloads carry ALL changed SKUs for the item in
    // `updates[]`; legacy rows (pre-deploy PENDING) carry a single
    // sku/quantity pair. Normalize both to one updates list.
    // A SKU with no number stays `null` until the pool is read below; it is never read as 0 (sold out).
    const numberOf = (value: unknown): number | null => {
      const n = carriedQuantity(value);
      return n === undefined ? null : Math.max(0, Math.trunc(n));
    };
    const updates: Array<{ sku: string; quantity: number | null }> = Array.isArray(payload?.updates)
      ? payload.updates
          .map((u: { sku?: unknown; quantity?: unknown }) => ({ sku: String(u.sku ?? ""), quantity: numberOf(u.quantity) }))
          .filter((u: { sku: string }) => u.sku.length > 0)
      : [{ sku: String(payload?.sku ?? "(unknown sku)"), quantity: numberOf(payload?.quantity) }];
    const sku: string = updates[0]?.sku ?? "(unknown sku)";
    const digest = digestPayload({ updates });

    const writeMembership = async (data: Record<string, unknown>, skuScope?: string) => {
      try {
        await prisma.sharedListingMembership.updateMany({
          where: skuScope
            ? { marketplace: market, itemId, sku: skuScope }
            : { marketplace: market, itemId, sku: { in: updates.map((u) => u.sku) } },
          data,
        });
      } catch { /* writeback is best-effort */ }
    };

    // RT.4 — re-read the pool at dispatch. The row's quantities were computed
    // at enqueue; the pool may have moved since (order mid-flight, superseded
    // row that outran coalescing). Recompute available−buffer NOW, and drop
    // SKUs already sitting at that value — a fully-no-op row returns success
    // WITHOUT spending a revise against the item's ~250/day budget.
    let poolUnread = false;
    if (process.env.NEXUS_SYNC_ORDERING_V2 !== "0" && payload?.productId) {
      try {
        // SC.1 — per-membership derivation at dispatch: routing + followPool
        // + per-membership buffer + channel policy. PAUSED/UNCOUNTED members
        // are dropped here exactly like at enqueue (controls can change
        // between the two — dispatch re-checks, never trusts the row).
        // Shared stock — the ledger comes from loadSyncLedgers, as at enqueue: a pooled product is
        // re-read from the pool, never from this business's own rows.
        const productLedger = (await loadSyncLedgers(prisma, [payload.productId])).get(payload.productId);
        const scLedger = ledgerInputs(productLedger).ledger;
        const scPolicies = await loadChannelPolicies();
        const mems = await prisma.sharedListingMembership.findMany({
          where: { marketplace: market, itemId, sku: { in: updates.map((u) => u.sku) } },
          select: { sku: true, lastQtyPushed: true, followPool: true, stockBuffer: true, pinnedQuantity: true, channelConnectionId: true },
        });
        const memBySku = new Map(
          mems.map((m: { sku: string; lastQtyPushed: number | null; followPool?: boolean; stockBuffer?: number; pinnedQuantity?: number | null; channelConnectionId?: string | null }) => [m.sku, m]),
        );
        const effective: typeof updates = [];
        for (const u of updates) {
          const m = memBySku.get(u.sku);
          const r = resolveMembershipIntended({
            marketplace: market,
            followPool: m?.followPool ?? true,
            pinnedQuantity: m?.pinnedQuantity ?? null,
            stockBuffer: m?.stockBuffer ?? 0,
            channelPolicy: policyFor(scPolicies, 'EBAY', market, m?.channelConnectionId ?? queueItem.channelConnectionId ?? null),
            ledger: scLedger,
            uncountedIsZero: productLedger?.uncountedIsZero ?? false,
          });
          // Follow → the pool's number; a fixed number (shared stock step 3) → exactly that number;
          // paused/uncounted member — never push.
          const wanted = r.kind === 'FOLLOW' ? r.quantity : r.kind === 'PINNED' ? r.quantity : null;
          if (wanted == null) continue;
          u.quantity = wanted;
          if (m?.lastQtyPushed !== wanted) effective.push(u);
        }
        if (effective.length === 0) {
          return {
            success: true, queueId, channel: "EBAY", status: "SUCCESS",
            message: `Shared ${itemId}: pool unchanged/controlled since last push — no revise spent`,
          };
        }
        updates.length = 0;
        updates.push(...effective);
      } catch (err) {
        // Re-read is an accuracy upgrade, not a gate — fall back to the
        // enqueue-time quantities on any read failure.
        logger.warn("syncSharedTradingQuantity: dispatch re-read failed — using enqueue-time quantities", {
          itemId, error: err instanceof Error ? err.message : String(err),
        });
        poolUnread = true;
      }
    }

    // A number that is still missing was neither in the row nor in the stock: refused, whole row, before any call. When
    // the stock could not be read just now the row is tried again.
    const unknown = updates.filter((u) => u.quantity === null).map((u) => u.sku);
    if (unknown.length > 0) {
      const error = noQuantitySentence("eBay", unknown.slice(0, 5).join(", "));
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: error, error, errorCode: NO_QUANTITY_CODE, retryable: poolUnread };
    }

    // 1. Feature flag
    const mode = getEbayPublishMode();
    if (mode === "gated") {
      return {
        success: false, queueId, channel: "EBAY", status: "FAILED",
        message: "eBay outbound sync gated",
        error: "NEXUS_ENABLE_EBAY_PUBLISH=false — set true to enable eBay outbound sync.",
      };
    }

    // 2. P1.3 — the account this row was created for (never "the primary").
    const destination = await this.destinationOf(queueItem);
    if (!destination.connectionId) {
      const error = noDestinationSentence("eBay", destination.reason);
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: error, error, errorCode: "NO_DESTINATION_ACCOUNT", retryable: false };
    }
    const connection = await tryResolveConnection({ accountId: destination.connectionId });
    if (!connection) {
      return {
        success: false, queueId, channel: "EBAY", status: "FAILED",
        message: "No active eBay connection",
        error: "No active eBay connection — link an eBay account in Settings first.",
      };
    }
    // P0.7 — the shared listing (ItemID) must belong to the account this row is about to use.
    try {
      await assertWriteAccount("EBAY", connection.id, { itemIds: [itemId] });
    } catch (err) {
      if (!isWrongAccountWriteError(err)) throw err;
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: err.message, error: err.message, errorCode: err.code, retryable: false };
    }

    // 3. Circuit breaker
    const circuit = checkEbayCircuit(connection.id, marketplaceId);
    if (!circuit.ok) {
      return {
        success: false, queueId, channel: "EBAY", status: "FAILED",
        message: "Circuit open", error: circuit.error ?? "Circuit open",
        errorCode: "EBAY_CIRCUIT_OPEN",
      };
    }

    // 3b. RT.2 — per-item revise debounce (250/day cap defense). A row that
    // fires within the min interval of the item's last revise re-arms via the
    // deferral disposition (no retry budget consumed); coalescing usually
    // replaces it with a fresher row before it re-fires.
    if (EBAY_REVISE_MIN_INTERVAL_MS > 0) {
      const last = await prisma.sharedListingMembership.aggregate({
        where: { marketplace: market, itemId },
        _max: { lastPushedAt: true },
      });
      const lastAt = last._max.lastPushedAt?.getTime() ?? 0;
      if (lastAt && Date.now() - lastAt < EBAY_REVISE_MIN_INTERVAL_MS) {
        return {
          success: false, queueId, channel: "EBAY", status: "FAILED",
          message: "Revise debounced (item revised moments ago)",
          error: `debounced: last revise ${Math.round((Date.now() - lastAt) / 1000)}s ago (< ${Math.round(EBAY_REVISE_MIN_INTERVAL_MS / 1000)}s min interval)`,
          errorCode: "EBAY_REVISE_DEBOUNCED",
        };
      }
    }

    // 4. Rate limiter
    const t0 = Date.now();
    const acquired = await acquireEbayPublishToken(connection.id, marketplaceId);
    if (!acquired.ok) {
      return {
        success: false, queueId, channel: "EBAY", status: "FAILED",
        message: "Rate limited", error: acquired.error ?? "Rate limited",
        errorCode: "EBAY_RATE_LIMITED",
      };
    }

    // 5. Dry-run short-circuit.
    //    INTENTIONAL divergence from the Inventory-API sibling (syncToEbay):
    //    we treat `sandbox` the same as `dry-run` here because `callTradingApi`
    //    (Phase 1) has its own NEXUS_EBAY_REAL_API / EBAY_SANDBOX gate and would
    //    otherwise return a fake "DRYRUN-" success that we'd mis-mark as a real
    //    push.  Collapsing both modes here avoids that false-green.
    if (mode === "dry-run" || mode === "sandbox") {
      recordEbayOutcome(connection.id, marketplaceId, true);
      writeAttemptLog({
        channel: "EBAY", marketplace: marketplaceId, sellerId: connection.id, sku,
        productId: payload?.productId ?? null, mode, outcome: "success",
        payloadDigest: digest, durationMs: Date.now() - t0,
      });
      return {
        success: true, queueId, channel: "EBAY", status: "SUCCESS",
        message: `Shared ${sku}@${itemId} ${mode} (ReviseInventoryStatus)`, dryRun: true,
      };
    }

    // 6. Auth
    let token: string;
    try {
      token = await ebayAuthService.getValidToken(connection.id);
    } catch (err) {
      const message = `Could not obtain eBay token: ${err instanceof Error ? err.message : String(err)}`;
      recordEbayOutcome(connection.id, marketplaceId, false);
      await writeMembership({ lastError: message });
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message: "eBay auth failed", error: message };
    }

    // 7. Guard: never call ReviseInventoryStatus with an empty ItemID
    if (!itemId) {
      const message = `shared Trading row missing itemId (sku ${sku})`;
      await writeMembership({ lastError: message });
      return { success: false, queueId, channel: "EBAY", status: "FAILED", message, error: message };
    }

    // 8. The Trading-API call — RT.2: ≤4 SKUs per call (each CALL counts once
    //    against the item's ~250/day revise budget), per-chunk membership
    //    writeback so a mid-loop failure only re-pushes unfinished SKUs on
    //    retry (revise is absolute-qty idempotent regardless).
    try {
      for (let i = 0; i < updates.length; i += REVISE_INVENTORY_STATUS_MAX_ENTRIES) {
        const chunk = updates.slice(i, i + REVISE_INVENTORY_STATUS_MAX_ENTRIES);
        await __ebayTrading.reviseInventoryStatusBatch(
          { itemId, entries: chunk },
          { oauthToken: token, market, connectionId: connection.id },
        );
        const dayCount = countEbayReviseCall(itemId);
        if (dayCount === EBAY_REVISE_DAILY_WARN) {
          logger.warn("syncSharedTradingQuantity: item nearing eBay's ~250 revises/day cap", {
            itemId, market, revisesToday: dayCount,
          });
        }
        for (const u of chunk) {
          await writeMembership(
            { lastQtyPushed: u.quantity, lastPushedAt: new Date(), lastError: null },
            u.sku,
          );
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);

      // RT.0 auto-heal — the listing no longer exists on eBay (ended/expired).
      // This is a PER-LISTING terminal condition: end every membership riding
      // this ItemID so the fan-out stops producing rows for it, and do NOT
      // record a circuit outcome (a dead listing must never freeze the whole
      // marketplace lane — that was the measured 2026-07-19 incident).
      const endedCode = matchEbayEndedListingCode(message);
      if (endedCode) {
        try {
          const ended = await prisma.sharedListingMembership.updateMany({
            where: { marketplace: market, itemId, status: "ACTIVE" },
            data: {
              status: "ENDED",
              lastError: `auto-ended (eBay code ${endedCode}): ${message.slice(0, 300)}`,
            },
          });
          logger.warn("syncSharedTradingQuantity: listing ended on eBay — memberships auto-ENDED", {
            itemId, market, sku, endedCode, membershipsEnded: ended.count,
          });
        } catch (healErr) {
          logger.error("syncSharedTradingQuantity: membership auto-end failed", {
            itemId, market,
            error: healErr instanceof Error ? healErr.message : String(healErr),
          });
        }
        writeAttemptLog({
          channel: "EBAY", marketplace: marketplaceId, sellerId: connection.id, sku,
          productId: payload?.productId ?? null, mode, outcome: "failed",
          payloadDigest: digest, errorMessage: message.slice(0, 500), durationMs: Date.now() - t0,
        });
        return {
          success: false, queueId, channel: "EBAY", status: "FAILED",
          message: "eBay listing ended — memberships auto-ENDED, push permanently stopped",
          error: message,
          errorCode: "EBAY_LISTING_ENDED",
          retryable: false,
        };
      }

      recordEbayOutcome(connection.id, marketplaceId, false);
      writeAttemptLog({
        channel: "EBAY", marketplace: marketplaceId, sellerId: connection.id, sku,
        productId: payload?.productId ?? null, mode, outcome: "failed",
        payloadDigest: digest, errorMessage: message.slice(0, 500), durationMs: Date.now() - t0,
      });
      await writeMembership({ lastError: message.slice(0, 500) });
      return {
        success: false, queueId, channel: "EBAY", status: "FAILED",
        message: "Failed to sync to eBay (Trading)", error: message,
      };
    }

    // 9. Success — record outcome + log (membership writeback already done
    //    per-chunk inside the loop).
    recordEbayOutcome(connection.id, marketplaceId, true);
    writeAttemptLog({
      channel: "EBAY", marketplace: marketplaceId, sellerId: connection.id, sku,
      productId: payload?.productId ?? null, mode, outcome: "success",
      payloadDigest: digest, durationMs: Date.now() - t0,
    });
    return {
      success: true, queueId, channel: "EBAY", status: "SUCCESS",
      message: `Shared ${updates.length} SKU(s) pushed to ItemID ${itemId} (${market}) in ${Math.ceil(updates.length / REVISE_INVENTORY_STATUS_MAX_ENTRIES)} call(s)`,
    };
  }

  /**
   * Sync one queued change to Shopify. A native family goes to `syncNativeShopifyOffer`; a linked listing
   * goes to `syncShopifyLinkedListing` (P1.4: the 2026-07 GraphQL client with the row's own account).
   */
  private async syncToShopify(queueItem: any): Promise<SyncResult> {
    const pushRefusal = (await this.pushLockListings(queueItem, 'SHOPIFY'))
      .map(listing => assertPushAllowed(listing)).find(Boolean);
    if (pushRefusal) return { success: false, queueId: queueItem.id, channel: 'SHOPIFY',
      status: 'SKIPPED', message: pushRefusal.sentence, error: pushRefusal.sentence,
      errorCode: pushRefusal.code, retryable: false };

    const { product, payload, channelListing, id: queueId, syncType } = queueItem;
    // S5 (per-channel SKU) — what this lane named before; the SKU Shopify holds for the listing replaces it below.
    let sku = product?.sku ?? queueItem.externalListingId ?? "(unknown sku)";

    // PD.4 — Shopify publish-mode gate. Shopify used to write live the instant
    // creds existed (no mode switch — accidental-live risk). Only 'live' writes;
    // anything else is a dry-run no-op (marked SKIPPED, not green SUCCESS).
    const shopifyMode = getShopifyPublishMode();
    if (shopifyMode !== "live") {
      return { success: true, queueId, channel: "SHOPIFY", status: "SKIPPED",
        message: `Shopify ${shopifyMode} — not published (set NEXUS_ENABLE_SHOPIFY_PUBLISH=true + SHOPIFY_PUBLISH_MODE=live)`,
        dryRun: true };
    }

    if ((channelListing?.platformAttributes as Record<string, unknown> | null)?.nexusFamilyId) {
      try {
        const message = await syncNativeShopifyOffer(queueItem);
        return { success: true, queueId, channel: "SHOPIFY", status: "SUCCESS", message };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, queueId, channel: "SHOPIFY", status: "FAILED", message, error: message,
          errorCode: typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined };
      }
    }

    // PE P4.0 — Owner D2 (2026-09-26): content for a LINKED store product goes only through Publish, where the
    // Owner sees the exact change first. An automatic content row wrote a child row's title over the shared product.
    if (syncType === "CONTENT_UPDATE") {
      const message = "Content for a linked Shopify product is sent only through Publish (changes only). Nothing was sent.";
      return { success: true, queueId, channel: "SHOPIFY", status: "SKIPPED", message, retryable: false };
    }

    // P1.3 / P1.4 — the row's own Shopify account, on the 2026-07 GraphQL client (services/shopify/
    // listing-write.service.ts). The REST 2024-01 path with env credentials is gone: it picked "the first"
    // variant for a SKU and "the first" shop location, and wrote with a token of no named account.
    const destination = await this.destinationOf(queueItem);
    if (!destination.connectionId) {
      const error = noDestinationSentence("Shopify", destination.reason);
      return { success: false, queueId, channel: "SHOPIFY", status: "FAILED", message: error, error, errorCode: "NO_DESTINATION_ACCOUNT", retryable: false };
    }
    // The consistency check (as P0.7 for eBay / Amazon): a row may not name one shop for a listing of another.
    // Its stored ids — or its SKU — would then be looked up in the wrong shop.
    const listingAccount: string | null = channelListing?.channelConnectionId ?? null;
    if (listingAccount && listingAccount !== destination.connectionId) {
      const error = `This Shopify listing belongs to another Shopify account than the one this change was queued for. Nothing was sent.`;
      return { success: false, queueId, channel: "SHOPIFY", status: "FAILED", message: error, error, errorCode: "WRONG_ACCOUNT_WRITE", retryable: false };
    }
    // S5 (per-channel SKU) — the variant is found by its stored ids; its SKU (the identity read-back, and the lookup when
    // no ids are stored) is the one Shopify holds for THIS listing (`listingSendSku`): its confirmed `liveChannelSku`, else
    // the product SKU (as before). A Shopify sheet SKU not yet sent (the native SKU column, the override bag) is never
    // named. No listing, or a still-draft: what this lane named before. No SKU at all: nothing is sent.
    if (channelListing) {
      const held = listingSendSku({ ...channelListing, channel: "SHOPIFY" }, product?.sku, sku);
      if (held.sku === null) return { success: false, queueId, channel: "SHOPIFY", status: "FAILED", message: held.refusal, error: held.refusal, errorCode: CHANNEL_SKU_UNRESOLVED, retryable: false };
      sku = held.sku;
    }
    const work: LinkedListingWork = {};
    if (syncType === "PRICE_UPDATE" || payload?.price != null) {
    // P4.4c — the operator's own pricing floor and ceiling (Product.minPrice /
    // maxPrice). Placed HERE, beside the quantity guards and AFTER the push lock
    // and the pause checks, so a paused or locked listing still reports that
    // rather than a price complaint. It REFUSES rather than clamping: a price is
    // a number a person typed, and sending a different one quietly is worse than
    // not sending it.
      // Only a price in the master currency is held to the master-currency floor and ceiling (refuse, don't convert).
      const refusal = await priceRefusalFor({ price: payload?.price, productId: product?.id, channel: 'Shopify', sku, market: { channel: 'SHOPIFY', marketplace: channelListing?.marketplace ?? 'GLOBAL' } });
      if (refusal) return { success: false, queueId, channel: "SHOPIFY", status: "FAILED", message: refusal, error: refusal, errorCode: "PRICE_OUT_OF_BOUNDS", retryable: false };
      work.price = payload?.price ?? null;
      if (payload && 'compareAtPrice' in payload) work.compareAtPrice = payload.compareAtPrice;
    } else {
      const dispatchQuantity = await this.linkedDispatchQuantity(queueItem, sku, 'SHOPIFY', 'Shopify');
      if (dispatchQuantity.refusal) {
        return { success: false, queueId, channel: "SHOPIFY", status: "FAILED", message: dispatchQuantity.refusal, error: dispatchQuantity.refusal, errorCode: dispatchQuantity.code, retryable: false };
      }
      work.quantity = dispatchQuantity.quantity;
    }
    const t0 = Date.now();
    try {
      const message = await syncShopifyLinkedListing(channelListing ? { ...queueItem, sku } : queueItem, destination.connectionId, work);
      writeAttemptLog({ channel: "SHOPIFY", marketplace: "GLOBAL", sellerId: destination.connectionId, sku, productId: product?.id ?? null, mode: "live", outcome: "success", payloadDigest: digestPayload(payload), errorMessage: null, durationMs: Date.now() - t0 });
      return { success: true, queueId, channel: "SHOPIFY", status: "SUCCESS", message };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      writeAttemptLog({ channel: "SHOPIFY", marketplace: "GLOBAL", sellerId: destination.connectionId, sku, productId: product?.id ?? null, mode: "live", outcome: "failed", payloadDigest: digestPayload(payload), errorMessage: message.slice(0, 300), durationMs: Date.now() - t0 });
      return { success: false, queueId, channel: "SHOPIFY", status: "FAILED", message, error: message,
        errorCode: typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined };
    }
  }

  /**
   * RT.4 — parity with Amazon/eBay: re-read the live committed quantity at dispatch (a stale payload from
   * a superseded-but-undelivered row must not overwrite a fresher value) and clamp to the warehouse pool
   * so Shopify can never advertise units the pool doesn't have. (Moved unchanged from the REST path.)
   *
   * 2026-12-24 — a row with no number and no listing number to read is REFUSED (`NO_QUANTITY`). It started at
   * `payload?.quantity ?? 0`, so a row that named no listing and carried nothing set the shop's stock to 0. A real 0
   * (the row's, or the listing's committed one) is sent as before.
   */
  private async linkedDispatchQuantity(
    queueItem: any,
    sku: string,
    // P4.6e — was `shopifyDispatchQuantity`, hardcoded to SHOPIFY. The Etsy lane needs the same
    // three steps (re-read the committed quantity, apply the routed ceiling, clamp), and a second
    // copy of them is the banked "two builders drift" trap: the drift would be a silent oversell
    // on whichever channel was not updated. One builder, the channel as a parameter.
    channel: 'SHOPIFY' | 'ETSY',
    channelLabel: string,
  ): Promise<{ quantity: number | null; refusal: string | null; code?: string }> {
    const { product, payload, channelListing } = queueItem;
    const carried = carriedQuantity(payload?.quantity);
    let newQty = carried;
    if (process.env.NEXUS_SYNC_ORDERING_V2 !== "0") {
      const cl = channelListing?.id
        ? await prisma.channelListing.findUnique({
            where: { id: channelListing.id },
            select: { quantity: true, stockBuffer: true, fulfillmentMethod: true, marketplace: true, sourceLocationCodes: true },
          })
        : null;
      newQty = resolveDispatchQuantity(cl?.quantity, carried);
      if (newQty === undefined) return { quantity: null, refusal: noQuantitySentence(channelLabel, sku), code: NO_QUANTITY_CODE };
      if (
        process.env.NEXUS_OVERSELL_CLAMP !== "0" &&
        product?.id &&
        cl?.fulfillmentMethod !== "FBA"
      ) {
        // P4.3d — the same routed ceiling as the Amazon and eBay lanes. It used to
        // sum every warehouse row the product held, routed to this market or not.
        const ceiling = await this.routedCeiling({
          productId: product.id,
          channel,
          channelLabel,
          marketplace: String((cl as { marketplace?: string } | null)?.marketplace ?? 'GLOBAL'),
          sourceLocationCodes: ((cl as { sourceLocationCodes?: string[] } | null)?.sourceLocationCodes) ?? [],
          stockBuffer: cl?.stockBuffer ?? 0,
        });
        if (ceiling.refusal) return { quantity: null, refusal: ceiling.refusal, code: "NO_ROUTED_LOCATION" };
        const available = ceiling.available;
        const clamp = applyOversellClamp(newQty, available);
        if (clamp.clamped) {
          try {
            publishOrderEvent({
              type: "sync.oversell.clamped",
              sku,
              channel,
              marketplace: "GLOBAL",
              requested: newQty,
              clampedTo: clamp.quantity,
              available,
              ts: Date.now(),
            } as never);
          } catch { /* observability must never break the sync */ }
          newQty = clamp.quantity;
        }
      }
    }

    if (newQty === undefined) return { quantity: null, refusal: noQuantitySentence(channelLabel, sku), code: NO_QUANTITY_CODE };
    return { quantity: newQty, refusal: null };
  }

  /**
   * P4.6e — the Etsy lane.
   *
   * Same order as the Shopify lane, because the order is the safety: push lock, publish mode,
   * destination account, wrong-account guard, then the change itself. What differs is Etsy's own
   * shape, and all of it lives in services/etsy/:
   *
   * - **Stock and price are one endpoint** (`PUT /listings/{id}/inventory`), and it is a full
   *   replace. `writeEtsyInventory` reads, changes only the offering named, sends, and reads back.
   * - **Content is a different body format** (form-encoded, and partial), so it is a different
   *   call rather than a field on the same one.
   * - **The listing id is Etsy's**, and the offering inside it is found by SKU.
   * - **A price** (2026-09-30, when the price door started queueing Etsy): only that offering's price changes, in
   *   the listing market's currency checked against the one Etsy states; every quantity goes back exactly as Etsy
   *   stated it in the read made just before the PUT. A price Etsy cannot hold for one SKU alone is refused.
   *
   * The quantity comes from `linkedDispatchQuantity` — the same three steps as Shopify and, through
   * `routedCeiling`, the same routed ceiling as Amazon and eBay. Etsy never gets a raw payload
   * number: P4.3a is the reason (`syncInventoryFromEtsy` wrote Etsy's quantities straight into
   * `ProductVariation.stock`, past the resolver and the pool), and the same rule binds the other way.
   *
   * E2 (D5, Owner 2026-10-05) — ONE inventory write per Etsy listing. Every stock or price change is the same full
   * replace of the listing's inventory, so a stock row that names its listing takes the listing's other waiting stock
   * and price rows with it (`claimEtsySiblings`) and sends them all in one locked read → PUT → read-back. Each row
   * still passes every check of its own (`etsyRowChange`) and gets its own answer, recorded exactly once: the lead's
   * is returned to the caller (the worker or the cron loop writes it, as for every row), each sibling's is written
   * here. A content row keeps its own call.
   */
  private async syncToEtsy(queueItem: any): Promise<SyncResult> {
    // (`=== false`: this tsconfig is not strict, and only an equality check narrows these unions.)
    const checked = await this.etsyRowFacts(queueItem);
    if (checked.ok === false) return checked.result;
    const facts = checked.facts;
    if (facts.isContent) return this.etsyContentWrite(facts);

    const lead = await this.etsyRowChange(queueItem, facts);
    if (lead.ok === false) return lead.result;

    // E2 (D5) — only a stock or price row that names its listing gathers the others. Reached only once the lead passed
    // every check, the publish gate first: nothing is claimed while sending to Etsy is off.
    const gathers = (queueItem.syncType === "QUANTITY_UPDATE" || queueItem.syncType === "PRICE_UPDATE") && !!queueItem.channelListingId;
    const siblings = gathers ? await this.claimEtsySiblings(queueItem, lead) : [];
    if (!siblings.length) return (await this.etsyInventoryWrite([lead], lead))[0];

    // From here every claimed sibling is ours until it is finished. Anything unexpected puts the unfinished ones
    // back to PENDING before it is rethrown, so no row is left IN_PROGRESS by this run.
    const unfinished = new Set<string>(siblings.map((row) => row.id));
    const finish = async (row: any, result: SyncResult) => {
      await this.finishEtsySibling(row, result);
      unfinished.delete(row.id);
    };
    try {
      const ready: EtsyReadyRow[] = [lead];
      for (const sibling of siblings) {
        const change = await this.etsyRowChange(sibling);
        // A sibling with a refusal of its own (its push lock — a hidden variation —, its floor, no SKU…) is answered
        // at once, exactly as it would have been on its own; the others join.
        if (change.ok === false) await finish(sibling, change.result);
        else ready.push(change);
      }

      // One change per SKU and kind: the newest row (createdAt) wins; an older one sends nothing (answered below).
      const keyOf = (row: EtsyReadyRow) => `${row.change.sku ?? ""}|${row.kind}`;
      const newest = new Map<string, EtsyReadyRow>();
      const superseded: EtsyReadyRow[] = [];
      for (const row of ready) {
        const held = newest.get(keyOf(row));
        if (!held) newest.set(keyOf(row), row);
        else if (etsyRowTime(row.row) > etsyRowTime(held.row)) { superseded.push(held); newest.set(keyOf(row), row); }
        else superseded.push(row);
      }

      // Each row's answer, by queue row id; recorded once, below.
      const answers = new Map<string, SyncResult>();
      // Prices in two currencies cannot share one write, and Nexus never guesses which one Etsy's prices are in.
      let joined = [...newest.values()];
      const prices = joined.filter((row) => row.kind === "price");
      const currencies = [...new Set(prices.map((row) => row.priceCurrency ?? ""))];
      if (currencies.length > 1) {
        const named = currencies.map((code) => code || "none").join(", ");
        for (const row of prices) {
          answers.set(row.row.id, row.facts.failed(`The price changes waiting for this Etsy listing are in different currencies (${named}); Nexus does not guess which one Etsy's prices are in, so no price was sent.`, "ETSY_PRICE_CURRENCY_CONFLICT", false));
        }
        joined = joined.filter((row) => row.kind !== "price");
      }

      const results = joined.length ? await this.etsyInventoryWrite(joined, lead) : [];
      joined.forEach((row, index) => answers.set(row.row.id, results[index]));
      // An older duplicate is never sent (a retry would put an older value over the newer one); its sentence says
      // what happened to the newer change, which is known only now.
      for (const row of superseded) {
        const newer = answers.get(newest.get(keyOf(row))!.row.id);
        // E2 review m5 — the newer change refused for good means nothing is sent for this SKU: said, with its reason.
        const message = newer?.success === true ? "A newer change to this SKU went to Etsy in the same write."
          : newer && newer.retryable === false ? `A newer change to this SKU replaced this one, and that newer change was not sent: ${newer.message.replace(/\.?\s*$/, ".")}`
            : "A newer change to this SKU replaces this one; Nexus sends only the newer one.";
        answers.set(row.row.id, { success: true, queueId: row.facts.queueId, channel: "ETSY", status: "SKIPPED", errorCode: "ETSY_SUPERSEDED", message });
      }

      for (const row of ready) {
        if (row.row.id !== queueItem.id) await finish(row.row, answers.get(row.row.id)!);
      }
      const leadResult = answers.get(queueItem.id);
      if (!leadResult) throw new Error(`The Etsy write gave no answer for queue row ${queueItem.id}.`);
      return leadResult;
    } catch (error) {
      await this.releaseEtsySiblings([...unfinished]);
      throw error;
    }
  }

  /**
   * The checks every Etsy row passes before anything is sent, in the lane's order: push lock, publish gate,
   * destination account, wrong-account guard, listing id, the SKU Etsy holds, Etsy order import for a stock row, the
   * Sync Control pause. A refusal comes back as the row's result; each sentence and code is the lane's own.
   */
  private async etsyRowFacts(queueItem: any): Promise<{ ok: true; facts: EtsyRowFacts } | { ok: false; result: SyncResult }> {
    const pushRefusal = (await this.pushLockListings(queueItem, 'ETSY'))
      .map(listing => assertPushAllowed(listing)).find(Boolean);
    if (pushRefusal) return { ok: false, result: { success: false, queueId: queueItem.id, channel: 'ETSY',
      status: 'SKIPPED', message: pushRefusal.sentence, error: pushRefusal.sentence,
      errorCode: pushRefusal.code, retryable: false } };

    const { product, payload, channelListing, id: queueId, syncType } = queueItem;
    // S5 (per-channel SKU) — what this lane named before (it read `channelListing.sku`, a field the listing does not
    // have, so it always named the product SKU); the SKU Etsy holds for the listing replaces it below.
    let sku = product?.sku ?? queueItem.externalListingId ?? "(unknown sku)";

    // P4.6a — the Etsy publish gate. The channel gateway applies it too; this reports it as a
    // SKIPPED row with the switch names rather than as a failure, which is what the Shopify lane
    // does and what an operator reading the queue needs.
    const etsyMode = getEtsyPublishMode();
    if (etsyMode !== "live") {
      return { ok: false, result: { success: true, queueId, channel: "ETSY", status: "SKIPPED",
        message: `Etsy ${etsyMode} — not published (set NEXUS_ENABLE_ETSY_PUBLISH=true + ETSY_PUBLISH_MODE=live)`,
        dryRun: true } };
    }

    // What this row writes, decided once: the branch below follows the same three answers.
    const isContent = syncType === "CONTENT_UPDATE";
    const isPrice = !isContent && (syncType === "PRICE_UPDATE" || payload?.price != null);

    const destination = await this.destinationOf(queueItem);
    if (!destination.connectionId) {
      const error = noDestinationSentence("Etsy", destination.reason);
      return { ok: false, result: { success: false, queueId, channel: "ETSY", status: "FAILED", message: error, error, errorCode: "NO_DESTINATION_ACCOUNT", retryable: false } };
    }
    const connectionId: string = destination.connectionId;
    // As P0.7 for eBay / Amazon and P1.4 for Shopify: a row may not name one shop for a listing of
    // another. Etsy listing ids are per shop, so the same number is a different listing elsewhere.
    const listingAccount: string | null = channelListing?.channelConnectionId ?? null;
    if (listingAccount && listingAccount !== connectionId) {
      const error = `This Etsy listing belongs to another Etsy account than the one this change was queued for. Nothing was sent.`;
      return { ok: false, result: { success: false, queueId, channel: "ETSY", status: "FAILED", message: error, error, errorCode: "WRONG_ACCOUNT_WRITE", retryable: false } };
    }

    const listingId = channelListing?.externalListingId ?? this.getExternalListingId(product ?? {}, "ETSY");
    if (!listingId) {
      const error = "This product has no Etsy listing id, so there is nothing on Etsy to change. Nothing was sent.";
      return { ok: false, result: { success: false, queueId, channel: "ETSY", status: "FAILED", message: error, error, errorCode: "NO_EXTERNAL_LISTING", retryable: false } };
    }

    // S5 (per-channel SKU) — the Etsy offering is found by SKU: the one Etsy holds for THIS listing (`listingSendSku`),
    // the product SKU for a listing with none of its own (exactly as before), its own SKU otherwise. No listing, or a
    // still-draft: what this lane named before. Two SKUs on record: no stock or price is sent (never a guess).
    let offeringSku: string | null = product?.etsySku ?? product?.sku ?? null;
    if (channelListing) {
      const held = listingSendSku({ ...await this.channelSkuFacts(channelListing), channel: "ETSY" }, product?.sku, sku);
      if (held.sku === null) {
        if (!isContent) return { ok: false, result: { success: false, queueId, channel: "ETSY", status: "FAILED", message: held.refusal, error: held.refusal, errorCode: CHANNEL_SKU_UNRESOLVED, retryable: false } };
      } else if (held.source !== "product" && held.source !== "fallback") {
        sku = held.sku;
        offeringSku = held.sku;
      }
    }

    // 2026-10-01 (Owner) — a STOCK row also needs Etsy order import: the switch on AND this account activated. Without
    // either, Etsy's sales never reach Nexus stock, and the number sent would put back units Etsy has already sold.
    // SKIPPED, naming what is missing, before any Etsy call; not retried (both are deliberate steps, not passing faults).
    if (!isContent && !isPrice) {
      const { etsyStockWriteRefusal } = await import("./etsy/order-ingest-switch.js");
      let refusal: Awaited<ReturnType<typeof etsyStockWriteRefusal>>;
      try {
        refusal = await etsyStockWriteRefusal(connectionId);
      } catch (error) {
        const message = `Nexus could not read whether Etsy order import is activated for this account, so nothing was sent. (${error instanceof Error ? error.message : String(error)})`;
        return { ok: false, result: { success: false, queueId, channel: "ETSY", status: "FAILED", message, error: message, errorCode: "ETSY_ORDER_IMPORT_UNKNOWN", retryable: true } };
      }
      if (refusal) return { ok: false, result: { success: true, queueId, channel: "ETSY", status: "SKIPPED", message: refusal.sentence, errorCode: refusal.code, retryable: false } };
    }

    // SC.1 — the channel policy pause, re-checked at send time as the Amazon and eBay lanes do: a policy set after
    // the row was queued still holds it. Etsy's market is GLOBAL, so a policy for '*' or GLOBAL applies.
    try {
      const scp = policyFor(await loadChannelPolicies(), 'ETSY', String(channelListing?.marketplace ?? 'GLOBAL'), connectionId);
      if (scp?.pushesPaused) {
        // Not retried, as the listing pause above: a pause is the operator's state, not a passing fault.
        return { ok: false, result: { success: false, queueId, channel: "ETSY", status: "SKIPPED", message: "Channel-market pushes PAUSED (Sync Control policy)", error: "sync-paused-policy", errorCode: "SYNC_PAUSED_POLICY", retryable: false } };
      }
    } catch { /* fail-open: policy unreadable = not paused, as the other lanes */ }

    const t0 = Date.now();
    const failed = (message: string, errorCode?: string, retryable = true): SyncResult => {
      writeAttemptLog({ channel: "ETSY", marketplace: "GLOBAL", sellerId: connectionId, sku, productId: product?.id ?? null, mode: "live", outcome: "failed", payloadDigest: digestPayload(payload), errorMessage: message.slice(0, 300), durationMs: Date.now() - t0 });
      return { success: false, queueId, channel: "ETSY", status: "FAILED", message, error: message, ...(errorCode ? { errorCode } : {}), retryable };
    };
    return { ok: true, facts: { queueId, product, payload, channelListing, connectionId, listingId: String(listingId), sku, offeringSku, isContent, isPrice, t0, failed } };
  }

  /** A content row: its own form-encoded call (not the inventory), exactly as before E2. */
  private async etsyContentWrite(facts: EtsyRowFacts): Promise<SyncResult> {
    const { queueId, product, payload, channelListing, connectionId, listingId, sku, t0, failed } = facts;
    try {
      const { updateEtsyListingContent } = await import("./etsy/listing-write.service.js");
      await updateEtsyListingContent({
        accountId: connectionId, listingId, pushLock: channelListing ? [channelListing] : undefined,
        ledger: { productId: product?.id ?? null, listingId: channelListing?.id ?? null, triggeredBy: "api" },
        content: {
          title: payload?.title,
          ...(payload && "description" in payload ? { description: payload.description } : {}),
        },
      });
      const message = `Etsy listing ${listingId} content updated.`;
      writeAttemptLog({ channel: "ETSY", marketplace: "GLOBAL", sellerId: connectionId, sku, productId: product?.id ?? null, mode: "live", outcome: "success", payloadDigest: digestPayload(payload), errorMessage: null, durationMs: Date.now() - t0 });
      return { success: true, queueId, channel: "ETSY", status: "SUCCESS", message };
    } catch (error) {
      const { isEtsyInventoryRefusal } = await import("./etsy/inventory.js");
      return failed(error instanceof Error ? error.message : String(error),
        typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined,
        !isEtsyInventoryRefusal(error));
    }
  }

  /**
   * E2 (D5) — one stock or price row, made ready to join an inventory write: every check of `etsyRowFacts`, then its
   * own price (usable, inside the operator's floor and ceiling, in the listing market's currency) or its own stock
   * number (re-read at dispatch, routed ceiling, clamp). A refusal is the row's result, with the lane's own words.
   * Never called for a content row.
   */
  private async etsyRowChange(queueItem: any, known?: EtsyRowFacts): Promise<EtsyRowChange> {
    let facts = known;
    if (!facts) {
      const checked = await this.etsyRowFacts(queueItem);
      if (checked.ok === false) return checked;
      facts = checked.facts;
    }
    const { product, payload, channelListing, connectionId, listingId, sku, offeringSku, isPrice, failed } = facts;
    const ready = { ok: true as const, row: queueItem, facts, listingId, connectionId, sku, listing: channelListing ?? null };
    try {
      if (isPrice) {
        // 2026-09-30 — a price row with no usable price is refused by name. It used to reach the writer as "no
        // change" and come back SUCCESS: "Etsy already holds these values".
        const price = payload?.price == null || payload.price === "" ? Number.NaN : Number(payload.price);
        if (!Number.isFinite(price) || price <= 0) return { ok: false, result: failed("This price change carries no usable price, so nothing was sent to Etsy.", "NO_PRICE", false) };
        // P4.4c — the operator's own floor and ceiling, and it REFUSES rather than clamping,
        // because a price is a number a person typed.
        // Only a price in the master currency is held to the master-currency floor and ceiling (refuse, don't convert).
        const refusal = await priceRefusalFor({ price, productId: product?.id, channel: 'Etsy', sku, market: { channel: 'ETSY', marketplace: channelListing?.marketplace ?? 'GLOBAL' } });
        if (refusal) return { ok: false, result: failed(refusal, "PRICE_OUT_OF_BOUNDS", false) };
        // P4.4a, as the Amazon and eBay lanes: the currency is the listing market's Marketplace row, never guessed.
        // The writer compares it with the currency Etsy states for the listing, and a mismatch sends nothing.
        let priceCurrency: string;
        try {
          priceCurrency = await marketCurrency("ETSY", String(channelListing?.marketplace ?? "GLOBAL"));
        } catch (err) {
          return { ok: false, result: failed(`${err instanceof Error ? err.message : String(err)} The price was not written.`, "MARKET_CURRENCY_UNCONFIGURED", false) };
        }
        // Only the price: the writer sends every quantity back exactly as Etsy stated it in the read before the PUT.
        return { ...ready, kind: "price", change: { sku: offeringSku, price }, priceCurrency };
      }
      const dispatchQuantity = await this.linkedDispatchQuantity(queueItem, sku, 'ETSY', 'Etsy');
      if (dispatchQuantity.refusal) return { ok: false, result: failed(dispatchQuantity.refusal, dispatchQuantity.code, false) };
      return { ...ready, kind: "quantity", change: { sku: offeringSku, quantity: dispatchQuantity.quantity } };
    } catch (error) {
      // As the write itself: a refusal Etsy's inventory rules give again on a retry is not retried; anything else is.
      const { isEtsyInventoryRefusal } = await import("./etsy/inventory.js");
      return { ok: false, result: failed(error instanceof Error ? error.message : String(error),
        typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined,
        !isEtsyInventoryRefusal(error)) };
    }
  }

  /**
   * E2 (D5) — the ONE inventory write for these rows of one listing, and each row's answer (in the same order). The
   * writer's own guards still run on the whole set: Etsy order import for any quantity, the currency Etsy states for
   * any price, Etsy's price and quantity groups. The outcome is the same for every row, honestly: one write either
   * landed or did not. Alone, a row is sent exactly as before E2.
   */
  private async etsyInventoryWrite(joined: EtsyReadyRow[], lead: EtsyReadyRow): Promise<SyncResult[]> {
    const priceCurrency = joined.find((row) => row.kind === "price")?.priceCurrency;
    const locks = joined.map((row) => row.listing).filter(Boolean);
    try {
      const { writeEtsyInventory } = await import("./etsy/inventory-write.service.js");
      const result = await writeEtsyInventory({
        accountId: lead.connectionId, listingId: lead.listingId, changes: joined.map((row) => row.change),
        ...(priceCurrency ? { priceCurrency } : {}),
        pushLock: locks.length ? locks : undefined,
        ledger: { productId: lead.facts.product?.id ?? null, listingId: lead.listing?.id ?? null, triggeredBy: "api" },
      });
      // A read-back that did not match is NOT a failed write — the change was accepted. It is a
      // success with a warning the operator has already been alerted about (P4.6c), and saying
      // "FAILED" here would invite a retry, which on a full-replace endpoint is the one thing
      // that would make it worse.
      const sentence = !result.sent
        ? (result.reason ?? "Etsy already holds these values; nothing was sent.")
        : result.confirmed
          ? `Etsy listing ${lead.listingId} updated and confirmed.`
          : `Etsy listing ${lead.listingId} updated, but the read-back did not match. ${result.drift === null ? "Etsy could not be re-read." : `${result.drift.length} field(s) differ.`} An alert has been raised.`;
      // E2 review m6 — in a combined write each row reads back its OWN SKU: its drift, else confirmed; drift on a product
      // no joined row named (a price Etsy blanked, trap 3) is named on every row. Alone, the sentence is the one above.
      const named = new Set(joined.map((row) => row.change.sku).filter((sku): sku is string => sku != null));
      const sentenceOf = (row: EtsyReadyRow): string => {
        if (joined.length === 1 || !result.sent || result.confirmed || result.drift === null || row.change.sku == null) return sentence;
        const own = result.drift.filter((d) => d.product === row.change.sku);
        const others = result.drift.filter((d) => !named.has(d.product));
        if (own.length) return `Etsy listing ${lead.listingId} updated, but the read-back did not match. ${own.length} field(s) differ. An alert has been raised.`;
        if (others.length) return `Etsy listing ${lead.listingId} updated and this change confirmed, but the read-back shows ${others.length} other field(s) differ. An alert has been raised.`;
        return `Etsy listing ${lead.listingId} updated and confirmed.`;
      };
      return joined.map((row) => {
        const { queueId, product, payload, connectionId, sku, t0 } = row.facts;
        let message = sentenceOf(row);
        // 2026-10-01 — Etsy holds at most 999 of an item per offering; a higher stock number was sent as 999. Each
        // stock row names only its own SKU's.
        for (const clamp of result.clamped ?? []) {
          if (row.kind === "quantity" && (row.change.sku == null || clamp.sku === row.change.sku)) message += ` Etsy holds at most ${clamp.sent} of an item, so ${clamp.requested} was sent as ${clamp.sent}.`;
        }
        // Etsy has no sale price on a listing (its sales are shop promotions), so a Nexus sale is not in this write.
        if (row.kind === "price" && payload?.salePrice != null) message += " Etsy has no per-listing sale price, so the sale price stays in Nexus only.";
        writeAttemptLog({ channel: "ETSY", marketplace: "GLOBAL", sellerId: connectionId, sku, productId: product?.id ?? null, mode: "live", outcome: "success", payloadDigest: digestPayload(payload), errorMessage: null, durationMs: Date.now() - t0 });
        return { success: true, queueId, channel: "ETSY", status: "SUCCESS", message };
      });
    } catch (error) {
      // Etsy's inventory refusing the change (a SKU it does not have, a price it cannot take alone, another currency)
      // gives the same answer on a retry, so it is not retried. A failed read is not one of those: it stays retryable.
      // `EtsyListingBusy` keeps its code, so every row waits its turn without spending a retry.
      const { isEtsyInventoryRefusal } = await import("./etsy/inventory.js");
      // E2 review M1 — a COMBINED write refused before its PUT (each of these refusals is raised before it: nothing
      // reached Etsy) must not fail the other rows for one row's problem. Each row is sent alone instead — its own
      // write, every guard again — the lead first, so a valid stock row still goes and only the row at fault fails, with
      // its own reason. A failure at or after the PUT, or no answer, keeps one outcome for all: the write may have landed.
      if (joined.length > 1 && isEtsyInventoryRefusal(error)) {
        const order = [...joined.filter((row) => row === lead), ...joined.filter((row) => row !== lead)];
        const alone = new Map<EtsyReadyRow, SyncResult>();
        for (const row of order) alone.set(row, (await this.etsyInventoryWrite([row], row))[0]);
        return joined.map((row) => alone.get(row)!);
      }
      const message = error instanceof Error ? error.message : String(error);
      const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined;
      const retryable = !isEtsyInventoryRefusal(error);
      return joined.map((row) => row.facts.failed(message, code, retryable));
    }
  }

  /**
   * E2 (D5) — claim the listing's other waiting stock and price rows: same Etsy account, same Etsy listing, PENDING,
   * past their grace window, oldest first, at most ETSY_MAX_SIBLINGS. Each is claimed with the same compare-and-swap as a dispatch
   * (AS.5): a row someone else claimed first is not ours and is left alone. A row a shared dispatch check would treat
   * differently (a mapping cascade, text to review, no listing, an unpublished or suppressed listing) is not claimed;
   * it goes through its own dispatch. When the waiting rows cannot be read, the lead goes alone, as before E2.
   */
  private async claimEtsySiblings(queueItem: any, lead: EtsyReadyRow): Promise<any[]> {
    let candidates: any[];
    try {
      const now = new Date();
      candidates = await prisma.outboundSyncQueue.findMany({
        where: {
          id: { not: queueItem.id },
          targetChannel: "ETSY",
          syncStatus: "PENDING",
          syncType: { in: ["QUANTITY_UPDATE", "PRICE_UPDATE"] },
          channelConnectionId: lead.connectionId,
          channelListing: { externalListingId: lead.listingId, channelConnectionId: lead.connectionId },
          OR: [{ holdUntil: null }, { holdUntil: { lte: now } }],
        },
        include: { product: true, channelListing: true },
        orderBy: { createdAt: "asc" },
        take: ETSY_MAX_SIBLINGS,
      });
    } catch (error) {
      logger.warn("[etsy] the listing's other waiting changes could not be read; this change goes alone", { queueId: queueItem.id, listingId: lead.listingId, error: error instanceof Error ? error.message : String(error) });
      return [];
    }
    const claimed: any[] = [];
    try {
      for (const candidate of candidates ?? []) {
        if (!etsyJoinable(candidate)) continue;
        const won = await prisma.outboundSyncQueue.updateMany({
          where: { id: candidate.id, syncStatus: "PENDING" },
          data: { syncStatus: "IN_PROGRESS" },
        });
        if (won.count) claimed.push(candidate);
      }
      // Two prices of one SKU in this write: the lane decides (`syncToEtsy`). A price whose newer one is not in this write (it
      // went already, or still waits its 30 seconds) goes back and waits for its own turn, where it is skipped with words.
      const here = new Set([queueItem.id, ...claimed.map((row) => row.id)]);
      for (const row of [...claimed]) {
        const newer = await newerPriceThan(row);
        if (!newer || here.has(newer.id)) continue;
        await this.releaseEtsySiblings([row.id]);
        claimed.splice(claimed.indexOf(row), 1);
      }
    } catch (error) {
      await this.releaseEtsySiblings(claimed.map((row) => row.id));
      throw error;
    }
    return claimed;
  }

  /**
   * E2 (D5) — record a sibling's answer exactly once, as the cron loop records a row: a completion only on the row
   * this run still holds (compare-and-swap on IN_PROGRESS) and the listing's status after a real send; a failure
   * through the lane's own disposition (retry, deferral or dead letter).
   */
  private async finishEtsySibling(row: any, result: SyncResult): Promise<void> {
    if (result.success) {
      const completion = completedSyncQueueData(result);
      const saved = await prisma.outboundSyncQueue.updateMany({ where: { id: row.id, syncStatus: "IN_PROGRESS" }, data: completion });
      if (saved.count && completion.syncStatus === "SUCCESS") await recordListingSyncOutcome(prisma, { channelListingId: row.channelListingId, productId: row.productId, outcome: "sent" });
      return;
    }
    await this.handleSyncFailure(row, result.error || "Unknown error", { errorCode: result.errorCode, retryable: result.retryable });
  }

  /** E2 (D5) — put claimed siblings this run did not finish back to PENDING (only rows it still holds). */
  private async releaseEtsySiblings(ids: string[]): Promise<void> {
    if (!ids.length) return;
    try {
      await prisma.outboundSyncQueue.updateMany({ where: { id: { in: ids }, syncStatus: "IN_PROGRESS" }, data: { syncStatus: "PENDING" } });
    } catch (error) {
      // The janitor reclaims a row left IN_PROGRESS (jobs/outbound-queue-janitor.job.ts); the original error is what the caller sees.
      logger.warn("[etsy] claimed queue rows could not be put back to PENDING", { ids: ids.slice(0, 10), error: error instanceof Error ? error.message : String(error) });
    }
  }

  /**
   * Sync product to WooCommerce.
   *
   * C.8 — same shape as syncToShopify: honest NOT_IMPLEMENTED gate
   * until Wave 6 / C.19 wires the real REST adapter.
   */
  private async syncToWoocommerce(queueItem: any): Promise<SyncResult> {
    const pushRefusal = (await this.pushLockListings(queueItem, 'WOOCOMMERCE'))
      .map(listing => assertPushAllowed(listing)).find(Boolean);
    if (pushRefusal) return { success: false, queueId: queueItem.id, channel: 'WOOCOMMERCE',
      status: 'SKIPPED', message: pushRefusal.sentence, error: pushRefusal.sentence,
      errorCode: pushRefusal.code, retryable: false };

    const { product, payload, id: queueId } = queueItem;
    const sku = product?.sku ?? queueItem.externalListingId ?? "(unknown sku)";
    const wooPayload = this.constructWoocommercePayload(payload);
    writeAttemptLog({
      channel: "WOOCOMMERCE",
      marketplace: "GLOBAL",
      sellerId: process.env.WOOCOMMERCE_STORE_URL ?? "(unset)",
      sku,
      productId: product?.id ?? null,
      mode: "gated",
      outcome: "gated",
      payload: wooPayload,
      errorMessage:
        "WooCommerce outbound sync not yet wired — see roadmap C.19 (Wave 6 Path A).",
    });
    return {
      success: false,
      queueId,
      channel: "WOOCOMMERCE",
      status: "FAILED",
      message: `Failed to sync to WooCommerce`,
      error:
        "WooCommerce outbound sync not yet wired — see roadmap C.19 (Wave 6 Path A).",
    };
  }

  /**
   * Handle sync failure with retry logic (RT.0 semantics — see
   * computeFailureDisposition). Circuit-open/rate-limit episodes defer without
   * consuming retry budget; terminal rows are dead-lettered + emit SYNC_DEAD.
   */
  private async handleSyncFailure(
    queueItem: any,
    errorMessage: string,
    opts?: { errorCode?: string; retryable?: boolean },
  ): Promise<'UNKNOWN' | void> {
    if (opts?.errorCode === 'LIFECYCLE_DISPATCH_REFUSED'
      && ['UNPUBLISH_LISTING', 'DELETE_LISTING'].includes(queueItem.syncType)
      && queueItem.payload?.delistOutcome === 'UNKNOWN') {
      // This drain cannot attempt a lifecycle write. Its refusal cannot change
      // what an earlier channel attempt did, or consume another channel retry.
      await prisma.outboundSyncQueue.update({
        where: { id: queueItem.id },
        data: {
          syncStatus: 'SKIPPED', syncedAt: null, nextRetryAt: null,
          isDead: true, diedAt: new Date(),
          errorCode: queueItem.errorCode ?? 'LIFECYCLE_DISPATCH_REFUSED',
          errorMessage: `${queueItem.errorMessage ?? 'The outcome of the earlier channel attempt is unknown.'} ${errorMessage}`,
          payload: { ...queueItem.payload, delistDispatchErrorCode: opts.errorCode, delistDispatchError: errorMessage },
        },
      });
      return 'UNKNOWN';
    }
    const disposition = computeFailureDisposition(queueItem, errorMessage, opts);

    if (disposition.kind === "deferral") {
      await prisma.outboundSyncQueue.update({
        where: { id: queueItem.id },
        data: {
          syncStatus: "FAILED",
          errorMessage,
          errorCode: disposition.errorCode,
          // retryCount deliberately NOT incremented — the failure belongs to
          // the circuit/rate-limit episode, not to this row.
          nextRetryAt: disposition.nextRetryAt,
        },
      });
      return;
    }

    if (disposition.kind === "terminal") {
      await prisma.outboundSyncQueue.update({
        where: { id: queueItem.id },
        data: {
          syncStatus: "FAILED",
          errorMessage,
          errorCode: disposition.errorCode,
          retryCount: queueItem.retryCount + 1,
          isDead: true,
          diedAt: new Date(),
        },
      });
      await recordListingSyncOutcome(prisma, { channelListingId: queueItem.channelListingId, productId: queueItem.productId, outcome: 'failed', error: errorMessage });
      productEventService
        .emit({
          aggregateId: queueItem.productId ?? queueItem.id,
          aggregateType: "ChannelListing",
          eventType: "SYNC_DEAD",
          data: {
            queueId: queueItem.id,
            channel: queueItem.targetChannel,
            syncType: queueItem.syncType,
            error: errorMessage,
            retryCount: queueItem.retryCount + 1,
          },
          metadata: { source: "SYSTEM" },
        })
        .catch(() => {});
      return;
    }

    await prisma.outboundSyncQueue.update({
      where: { id: queueItem.id },
      data: {
        syncStatus: "FAILED",
        errorMessage,
        errorCode: disposition.errorCode,
        retryCount: queueItem.retryCount + 1,
        nextRetryAt: disposition.nextRetryAt,
      },
    });
  }

  /* A4.0 — constructAmazonPayload removed; replaced by the module-level
   * buildAmazonListingPatch (correct schema names + Listings PATCH shape). */

  /**
   * Construct WooCommerce payload
   */
  private constructWoocommercePayload(payload: SyncPayload): Record<string, any> {
    const wooPayload: Record<string, any> = {};

    if (payload.title) {
      wooPayload.name = payload.title;
    }

    if (payload.description) {
      wooPayload.description = payload.description;
    }

    if (payload.price !== undefined) {
      wooPayload.regular_price = payload.price.toString();
    }

    if (payload.quantity !== undefined) {
      wooPayload.stock_quantity = payload.quantity;
    }

    if (payload.images && payload.images.length > 0) {
      wooPayload.images = payload.images.map((url) => ({
        src: url,
      }));
    }

    return wooPayload;
  }

  /**
   * Get external listing ID from product based on channel
   */
  private getExternalListingId(
    product: any,
    channel: "AMAZON" | "EBAY" | "SHOPIFY" | "WOOCOMMERCE" | "ETSY"
  ): string | null {
    switch (channel) {
      case "AMAZON":
        return product.amazonAsin || null;
      case "EBAY":
        return product.ebayItemId || null;
      case "SHOPIFY":
        return product.shopifyProductId || null;
      case "WOOCOMMERCE":
        return product.woocommerceProductId || null;
      case "ETSY":
        // P4.6e — Product.etsyListingId (schema line 1381). Unlike the other three this is the
        // listing, not a product: on Etsy a listing IS the sellable thing, and its inventory
        // hangs off it.
        return product.etsyListingId || null;
      default:
        return null;
    }
  }

  /**
   * Get queue status
   */
  async getQueueStatus(
    filters?: {
      status?: string;
      channel?: string;
      productId?: string;
    }
  ): Promise<any[]> {
    const where: any = {};

    if (filters?.status) {
      where.syncStatus = filters.status;
    }

    if (filters?.channel) {
      where.targetChannel = filters.channel;
    }

    if (filters?.productId) {
      where.productId = filters.productId;
    }

    return prisma.outboundSyncQueue.findMany({
      where,
      include: {
        product: {
          select: {
            id: true,
            sku: true,
            name: true,
            basePrice: true,
            totalStock: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });
  }

  /**
   * Retry a specific queue item
   */
  async retryQueueItem(queueId: string): Promise<QueueResult> {
    try {
      const queueItem = await prisma.outboundSyncQueue.findUnique({
        where: { id: queueId },
      });

      if (!queueItem) {
        return {
          success: false,
          message: `Queue item ${queueId} not found`,
        };
      }

      // Reset for retry
      await prisma.outboundSyncQueue.update({
        where: { id: queueId },
        data: {
          syncStatus: "PENDING",
          retryCount: 0,
          errorMessage: null,
          errorCode: null,
          nextRetryAt: null,
        },
      });

      return {
        success: true,
        queueId,
        message: `Queue item reset for retry`,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to retry queue item: ${error instanceof Error ? error.message : "Unknown error"}`,
      };
    }
  }

  /**
   * Get sync statistics
   */
  getStats() {
    return this.stats;
  }

  /**
   * Reset statistics
   */
  resetStats() {
    this.stats = {
      queued: 0,
      processed: 0,
      succeeded: 0,
      failed: 0,
    };
  }
}

export default new OutboundSyncService();
