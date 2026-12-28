/**
 * DA-RT.1 — Central revenue-computation helper.
 *
 * Single source of truth for "what is this order worth?". Before
 * today 31 callsites (insights, dashboard, fiscal, customers,
 * analytics, replenishment, financial events) each re-implemented
 * the same `SUM(totalPrice)` / `SUM(price * qty)` / estimate-fallback
 * pattern with subtle drift. The GS-RT engagement found that several
 * of them returned 0 for orders Amazon withholds OrderTotal on, while
 * others applied partial estimates and a third group used different
 * status semantics. Result: the same operator could see three
 * different revenue numbers on three different pages.
 *
 * This helper closes the gap by exposing one canonical waterfall:
 *
 *   Tier 1 (PRIMARY)   Order.totalPrice                if > 0
 *   Tier 2 (FALLBACK)  the value of its lines (@nexus/shared/order-lines) if all items have price > 0
 *   Tier 3 (ESTIMATE)  ChannelListing.price            (per productId + marketplace)
 *                      → Product.basePrice             (fallback within tier 3)
 *   Tier 4 (NONE)      0                               + awaitingPrice flag
 *
 * Returns the computed cents, the source of the number, and two
 * trust flags (`estimated`, `awaitingPrice`) so callers can render
 * the same `*` annotation the snapshot widget uses + decide whether
 * to count the row toward "needs operator review".
 *
 * Scope of THIS commit (DA-RT.1)
 * ------------------------------
 * Helper + types + buildPriceLookup batch fetcher + unit tests only.
 * Migrating the 31 callsites to use this helper lands in DA-RT.2+
 * one surface at a time so each migration is reviewable + revertible.
 */

import prisma from '../../db.js'
import { getFxRate } from '../fx-rate.service.js'
import { lineValues } from '@nexus/shared/order-lines'

// ── Types ────────────────────────────────────────────────────────────

/** Where the revenue number came from — used for `*` annotations + telemetry. */
export type RevenueSource =
  | 'order_total'       // Order.totalPrice (canonical)
  | 'item_sum'          // the value of the lines — items have real prices
  | 'channel_listing'   // ChannelListing.price × quantity (estimate)
  | 'base_price'        // Product.basePrice × quantity (estimate, weaker)
  | 'mixed_estimate'    // some items from channel_listing, some from base_price
  | 'none'              // no path produced a positive amount

/**
 * Decimal-ish — accepts a Prisma Decimal (has toString()) or any
 * number/string/null. Centralises the "Prisma serialisation" wart so
 * callers don't have to cast. The Decimal class has .toString() so
 * Number(x) gives a useful value.
 */
export type DecimalLike = number | string | null | undefined | { toString(): string }

/**
 * Shape of the inputs the helper needs. Designed to accept a Prisma
 * findMany result loosely typed — caller doesn't need to wrap.
 */
export interface OrderForRevenue {
  /** Order.totalPrice. Accepts Prisma Decimal or any numeric form. */
  totalPrice: DecimalLike
  /** ISO currency code; defaults to 'EUR' for IT/DE/FR/ES markets. */
  currencyCode?: string | null
  /** AMAZON, EBAY …: what `price` of a line means (@nexus/shared/order-lines). Left out: the price of one piece. */
  channel?: string | null
  /** Amazon marketplace code ('IT', 'DE', etc.) — keys the ChannelListing lookup. */
  marketplace?: string | null
  /** Order line items (must be included by the caller's findMany select). */
  items?: Array<{
    productId?: string | null
    quantity: number
    price?: DecimalLike
  }>
}

export interface PriceLookup {
  /** `${productId}|${marketplace}` → unit price (in original currency, NOT cents). */
  byChannelListing: Map<string, number>
  /** `productId` → Product.basePrice (in original currency). */
  byProduct: Map<string, number>
}

/**
 * DA-RT.8 — currency code → "how many EUR cents per 100 source-currency
 * cents" multiplier. EUR → 1.0. Other → from FxRate cache (refreshed
 * daily by pricing-fx-refresh cron). When a currency is missing from
 * the map the helper treats it as "no FX available" and emits the
 * native cents under the `nativeCents` field WITHOUT folding into
 * the EUR total — operator sees the gap explicitly.
 */
export interface FxLookup {
  /** Map<currencyCode, EUR-per-unit rate>. EUR is implicit 1.0. */
  rates: Map<string, number>
  /** Date used for the lookup; surfaced in telemetry. */
  asOf: Date
}

export interface RevenueComputation {
  /** Final cents amount the caller should use for display + aggregation.
   *  In NATIVE currency (matches order.currencyCode) by default.
   *  When FxLookup is provided, this is the EUR-equivalent cents. */
  cents: number
  /** DA-RT.8 — when FxLookup applied, this carries the original
   *  native-currency cents so the UI can render a chip beside the
   *  EUR total ("Also: £100"). Equal to `cents` when no conversion
   *  was needed (EUR orders OR FxLookup absent). */
  nativeCents: number
  /** Original currency code (e.g. 'EUR', 'GBP'). */
  currency: string
  /** Which waterfall tier produced the number. */
  source: RevenueSource
  /** True when the number is not Order.totalPrice (downstream tiers). */
  estimated: boolean
  /** True when we couldn't get any positive amount — operator may need to
   *  manually override or wait for Amazon to release OrderTotal. */
  awaitingPrice: boolean
  /** True when FX conversion was requested but the rate was missing
   *  for the order's currency. cents stays native; UI should flag. */
  fxMissing: boolean
}

// ── Helpers ──────────────────────────────────────────────────────────

function toNumber(v: DecimalLike): number {
  if (v == null) return 0
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  // Handles string AND Decimal (Decimal has toString that returns a
  // numeric string). Number(decimal) → numeric value via valueOf or
  // toString fallback.
  const n = Number(v as string)
  return Number.isFinite(n) ? n : 0
}

const ZERO: RevenueComputation = {
  cents: 0,
  nativeCents: 0,
  currency: 'EUR',
  source: 'none',
  estimated: false,
  awaitingPrice: true,
  fxMissing: false,
}

/**
 * DA-RT.8 — convert native cents into EUR cents using the FxLookup
 * map. Returns { cents, fxMissing } so the caller knows whether
 * the result is real EUR or fallback native.
 */
function applyFx(
  nativeCents: number,
  currency: string,
  fx?: FxLookup,
): { cents: number; fxMissing: boolean } {
  if (!fx) return { cents: nativeCents, fxMissing: false }
  if (currency === 'EUR') return { cents: nativeCents, fxMissing: false }
  const rate = fx.rates.get(currency)
  if (rate == null || !Number.isFinite(rate) || rate <= 0) {
    return { cents: nativeCents, fxMissing: true }
  }
  // rates map is "EUR per 1 unit of source-currency"
  return { cents: Math.round(nativeCents * rate), fxMissing: false }
}

// ── Single-order computation ─────────────────────────────────────────

/**
 * Compute revenue for a single order through the 3-tier waterfall.
 * Pure function — pass priceLookup pre-fetched by buildPriceLookup
 * when you need the estimate tier (omit it and you'll only get tiers
 * 1–2).
 */
export function computeOrderRevenue(
  order: OrderForRevenue,
  priceLookup?: PriceLookup,
  fxLookup?: FxLookup,
): RevenueComputation {
  const currency = (order.currencyCode ?? 'EUR') as string

  // ── Tier 1: Order.totalPrice ─────────────────────────────────
  const direct = toNumber(order.totalPrice)
  if (direct > 0) {
    const nativeCents = Math.round(direct * 100)
    const { cents, fxMissing } = applyFx(nativeCents, currency, fxLookup)
    return {
      cents,
      nativeCents,
      currency,
      source: 'order_total',
      estimated: false,
      awaitingPrice: false,
      fxMissing,
    }
  }

  // ── Tier 2: the value of the lines ─────────────────────────────
  // Requires ALL items to have a positive price — partial item data
  // would silently under-report. Falls through to tier 3 if any item
  // is missing a price.
  const items = order.items ?? []
  if (items.length > 0) {
    const allHavePrice = items.every((it) => toNumber(it.price) > 0)
    const itemSumCents = lineValues(order.channel ?? '', 0, items.map((it) => ({ pieces: it.quantity ?? 0, priceCents: Math.round(toNumber(it.price) * 100) }))).reduce((a, b) => a + b, 0)
    if (allHavePrice && itemSumCents > 0) {
      const { cents, fxMissing } = applyFx(itemSumCents, currency, fxLookup)
      return {
        cents,
        nativeCents: itemSumCents,
        currency,
        source: 'item_sum',
        estimated: false,
        awaitingPrice: false,
        fxMissing,
      }
    }
  }

  // ── Tier 3: ChannelListing.price → Product.basePrice estimate ──
  // Needs the priceLookup. If caller didn't pass one, skip to tier 4.
  if (priceLookup && items.length > 0) {
    let estCents = 0
    let perItemSources: Array<'channel_listing' | 'base_price' | 'none'> = []
    for (const it of items) {
      if (!it.productId) {
        perItemSources.push('none')
        continue
      }
      const pairKey = `${it.productId}|${order.marketplace ?? 'DEFAULT'}`
      const listingPrice = priceLookup.byChannelListing.get(pairKey)
      if (listingPrice != null && listingPrice > 0) {
        estCents += Math.round(listingPrice * 100) * (it.quantity ?? 0)
        perItemSources.push('channel_listing')
        continue
      }
      const basePrice = priceLookup.byProduct.get(it.productId)
      if (basePrice != null && basePrice > 0) {
        estCents += Math.round(basePrice * 100) * (it.quantity ?? 0)
        perItemSources.push('base_price')
        continue
      }
      perItemSources.push('none')
    }
    if (estCents > 0) {
      // Tag the dominant source — useful for UI tooltips that explain
      // which fallback fired. Mixed when both channel + base prices
      // contributed; otherwise the homogeneous source name.
      const hasListing = perItemSources.includes('channel_listing')
      const hasBase = perItemSources.includes('base_price')
      const source: RevenueSource = hasListing && hasBase
        ? 'mixed_estimate'
        : hasListing
        ? 'channel_listing'
        : 'base_price'
      const { cents, fxMissing } = applyFx(estCents, currency, fxLookup)
      return {
        cents,
        nativeCents: estCents,
        currency,
        source,
        estimated: true,
        // Estimate exists but we still don't know the real Amazon-side
        // value → keep `awaitingPrice` so reconciliation banners +
        // alerts can flag for operator review.
        awaitingPrice: true,
        fxMissing,
      }
    }
  }

  // ── Tier 4: nothing worked ───────────────────────────────────
  return ZERO
}

// ── Batch helpers ────────────────────────────────────────────────────

/**
 * Pre-fetch the price lookup for a set of productIds + channel. Use
 * this once per aggregate query, then pass the result to
 * computeOrderRevenue for every order in the batch — keeps the DB
 * roundtrips O(1) per batch instead of O(N).
 */
export async function buildPriceLookup(
  productIds: string[],
  channel: 'AMAZON' | 'EBAY' | 'SHOPIFY' = 'AMAZON',
): Promise<PriceLookup> {
  const byChannelListing = new Map<string, number>()
  const byProduct = new Map<string, number>()
  if (productIds.length === 0) return { byChannelListing, byProduct }

  const [listings, products] = await Promise.all([
    prisma.channelListing.findMany({
      where: {
        productId: { in: productIds },
        channel,
      },
      select: { productId: true, marketplace: true, price: true, salePrice: true },
    }),
    prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, basePrice: true },
    }),
  ])

  for (const l of listings) {
    // salePrice wins over list price when both present.
    const eff =
      l.salePrice != null
        ? Number(l.salePrice)
        : l.price != null
        ? Number(l.price)
        : null
    if (eff != null && Number.isFinite(eff) && eff > 0) {
      byChannelListing.set(`${l.productId}|${l.marketplace}`, eff)
    }
  }
  for (const p of products) {
    const bp = Number(p.basePrice)
    if (Number.isFinite(bp) && bp > 0) {
      byProduct.set(p.id, bp)
    }
  }
  return { byChannelListing, byProduct }
}

/**
 * DA-RT.8 — Pre-fetch FX rates for a set of currencies. Looks up
 * EUR → other-currency rates from FxRate (refreshed daily by the
 * pricing-fx-refresh cron). Returns a map keyed by currency code
 * with the inverse rate (EUR per 1 unit of source-currency) so
 * applyFx in computeOrderRevenue can multiply native cents
 * directly without per-order math.
 */
export async function buildFxLookup(
  currencies: string[],
  asOf: Date = new Date(),
): Promise<FxLookup> {
  const rates = new Map<string, number>()
  const distinct = Array.from(new Set(currencies)).filter((c) => c && c !== 'EUR')
  for (const c of distinct) {
    // getFxRate('EUR', X) returns "1 EUR = X units of source" — invert
    // for "EUR per 1 unit of source" so the helper can multiply
    // native cents to get EUR cents.
    const rate = await getFxRate(prisma, 'EUR', c, asOf)
    if (rate != null && Number.isFinite(rate) && rate > 0) {
      rates.set(c, 1 / rate)
    }
  }
  return { rates, asOf }
}

/**
 * Compute revenue for an array of orders in a single batch. Builds
 * the price lookup + (optionally) the FX lookup once, then runs
 * computeOrderRevenue per order. Returns the inputs with the
 * computation attached so callers don't need a separate merge step.
 */
export async function computeOrdersRevenue<T extends OrderForRevenue & { id?: string }>(
  orders: T[],
  options: {
    channel?: 'AMAZON' | 'EBAY' | 'SHOPIFY'
    // DA-RT.8 — opt into EUR conversion. When true, the cents field
    // in each result is EUR-equivalent; nativeCents holds the
    // original. Omit / false → all orders return native cents,
    // nativeCents == cents.
    convertToEur?: boolean
  } = {},
): Promise<Array<T & { revenue: RevenueComputation }>> {
  const channel = options.channel ?? 'AMAZON'

  // Collect distinct productIds across all items in the batch.
  const productIds = Array.from(
    new Set(
      orders.flatMap((o) =>
        (o.items ?? [])
          .map((i) => i.productId)
          .filter((p): p is string => !!p),
      ),
    ),
  )

  // Only fetch the lookup if at least one order has totalPrice === 0
  // (the only case we'd consult tiers 2–3 for). Saves a roundtrip on
  // typical "all orders priced" batches.
  const needsLookup = orders.some((o) => toNumber(o.totalPrice) <= 0)
  const lookup = needsLookup
    ? await buildPriceLookup(productIds, channel)
    : { byChannelListing: new Map(), byProduct: new Map() }

  // DA-RT.8 — only fetch FX when the operator wants EUR rollup AND
  // there's at least one non-EUR order in the batch. EUR-homogenous
  // batches skip the FX query entirely.
  let fxLookup: FxLookup | undefined
  if (options.convertToEur) {
    const distinctCurrencies = Array.from(
      new Set(
        orders.map((o) => (o.currencyCode ?? 'EUR') as string).filter((c) => c !== 'EUR'),
      ),
    )
    if (distinctCurrencies.length > 0) {
      fxLookup = await buildFxLookup(distinctCurrencies)
    }
  }

  return orders.map((o) => ({
    ...o,
    revenue: computeOrderRevenue(o, lookup, fxLookup),
  }))
}

// ── Aggregation helpers ──────────────────────────────────────────────

export interface RevenueRollup {
  /** Cents from Order.totalPrice + item_sum tiers (real numbers). */
  confirmedCents: number
  /** Cents from channel_listing + base_price + mixed_estimate tiers. */
  estimatedCents: number
  /** confirmed + estimated. */
  totalCents: number
  /** Count of orders contributing to estimatedCents. */
  awaitingPriceCount: number
  /** Count of orders that produced 0 (no estimate either). */
  zeroCount: number
  /** DA-RT.8 — count of orders where FX conversion was requested
   *  but the rate was missing. Their cents stayed native; rollup
   *  totals exclude their contribution to keep "EUR equivalent"
   *  honest. UI should flag the count. */
  fxMissingCount: number
}

/**
 * Roll up an array of revenue computations into a single set of
 * counters. Use for "Sales total" tile + per-marketplace rows.
 */
export function rollupRevenue(
  results: Array<{ revenue: RevenueComputation }>,
): RevenueRollup {
  const out: RevenueRollup = {
    confirmedCents: 0,
    estimatedCents: 0,
    totalCents: 0,
    awaitingPriceCount: 0,
    zeroCount: 0,
    fxMissingCount: 0,
  }
  for (const r of results) {
    const c = r.revenue
    // DA-RT.8 — exclude fxMissing orders from the EUR-rollup so
    // operator doesn't see a misleadingly-low total that secretly
    // mixes native currencies. UI can show a separate "+ N orders
    // awaiting FX" annotation.
    if (c.fxMissing) {
      out.fxMissingCount += 1
      continue
    }
    if (c.source === 'order_total' || c.source === 'item_sum') {
      out.confirmedCents += c.cents
    } else if (
      c.source === 'channel_listing' ||
      c.source === 'base_price' ||
      c.source === 'mixed_estimate'
    ) {
      out.estimatedCents += c.cents
    }
    if (c.awaitingPrice) {
      if (c.cents > 0) out.awaitingPriceCount += 1
      else out.zeroCount += 1
    }
    out.totalCents += c.cents
  }
  return out
}
