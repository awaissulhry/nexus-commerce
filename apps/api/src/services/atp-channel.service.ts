/**
 * R.2 — Channel-to-location resolution.
 *
 * Given a product's per-location stock breakdown (from
 * atp.service.ts) plus a (channel, marketplace) pair, returns the
 * specific stock available for selling on that channel-marketplace.
 *
 * Resolution rules (in order, first match wins):
 *   1. AMAZON + FBA fulfillment: AMAZON_FBA locations whose
 *      servesMarketplaces includes the marketplace (or 'GLOBAL'
 *      wildcard).
 *   2. AMAZON + FBM, OR any non-Amazon channel: WAREHOUSE locations
 *      whose servesMarketplaces includes the marketplace (or
 *      'GLOBAL' wildcard).
 *   3. Fallback: the default warehouse (StockLocation with
 *      code='IT-MAIN', else the first active WAREHOUSE).
 *   4. Otherwise: source='NO_LOCATION', available=0.
 *
 * When multiple locations match, sum their available — Amazon's
 * pan-EU FBA pool is an example: a single AMAZON-EU-FBA location
 * with servesMarketplaces=['IT','DE','FR','ES','NL','PL','SE'].
 *
 * GLOBAL wildcard: a location with servesMarketplaces=['GLOBAL']
 * matches any marketplace, but is preferred AFTER exact-marketplace
 * matches. So a warehouse explicitly serving IT wins over a generic
 * GLOBAL warehouse if both exist.
 */

export type ChannelLocationSource =
  | 'EXACT_MATCH'
  | 'WAREHOUSE_DEFAULT'
  | 'NO_LOCATION'
  /** Shared stock: the listing follows another business's lent warehouses (plan step 5). */
  | 'SHARED_POOL'
  /** The drawer: an FBA listing, whose number Amazon owns (read-only). */
  | 'AMAZON_FBA'

export interface ChannelStockResult {
  locationId: string | null
  locationCode: string | null
  available: number
  source: ChannelLocationSource
}

export interface AtpLocationRow {
  locationId: string
  locationCode: string
  locationName: string
  locationType: 'WAREHOUSE' | 'AMAZON_FBA' | 'CHANNEL_RESERVED' | 'SHOPIFY_LOCATION'
  servesMarketplaces: string[]
  quantity: number
  reserved: number
  available: number
}

export interface ResolveStockForChannelArgs {
  byLocation: AtpLocationRow[]
  channel: string
  marketplace: string
  fulfillmentMethod?: 'FBA' | 'FBM' | null
}

/**
 * Pick rows whose servesMarketplaces matches the marketplace exactly
 * OR contains the GLOBAL wildcard. Exact matches sort first.
 */
function pickByMarketplace(
  rows: AtpLocationRow[],
  marketplace: string,
): { exact: AtpLocationRow[]; global: AtpLocationRow[] } {
  const exact: AtpLocationRow[] = []
  const global: AtpLocationRow[] = []
  for (const row of rows) {
    if (row.servesMarketplaces.includes(marketplace)) {
      exact.push(row)
    } else if (row.servesMarketplaces.includes('GLOBAL')) {
      global.push(row)
    }
  }
  return { exact, global }
}

function summarize(rows: AtpLocationRow[]): { available: number; locationId: string | null; locationCode: string | null } {
  if (rows.length === 0) return { available: 0, locationId: null, locationCode: null }
  if (rows.length === 1) {
    return { available: rows[0].available, locationId: rows[0].locationId, locationCode: rows[0].locationCode }
  }
  // Multiple rows (e.g. pan-EU FBA pool with several entries) → sum.
  const available = rows.reduce((s, r) => s + r.available, 0)
  return { available, locationId: null, locationCode: rows.map((r) => r.locationCode).join('+') }
}

// S.26 — per-channel quantity for the drawer (`atpPerChannel` of GET /api/stock/product/:id).
//
// W1-7 (breach #6): each listing's line is the SAME verdict the push sends (`listingQuantityVerdict`, the Matrix
// and the cascade's rule): the routed ledger rows (own WAREHOUSE, or the pool the product sells from), already net
// of HARD holds (`StockLevel.available`), less the buffer; pinned, paused, closed and FBA listings as the push sees
// them. Before, the drawer subtracted every open order hold a second time (any kind, any location) and read every
// Amazon listing as FBA.

import prisma from '../db.js'
import { listingQuantityVerdict } from './pim/listing-quantity-verdict.js'
import { loadSyncLedgers } from './stock-pool/sync-ledgers.js'
import { loadChannelPolicies, policyFor } from './sync-control-policy.service.js'
import type { IntendedResolution } from './sync-control-core.js'

export interface ChannelAtpRow {
  channelListingId: string
  channel: string
  marketplace: string
  fulfillmentMethod: string | null
  externalListingId: string | null
  listingStatus: string
  stockBuffer: number
  followMasterQuantity: boolean
  resolvedLocationCode: string | null
  source: ChannelLocationSource
  /** The lending business, when `source` is SHARED_POOL. */
  poolLenderName?: string
  /** The verdict's kind: FOLLOW, PINNED, PAUSED, CLOSED, UNCOUNTED or FBA_EXCLUDED (Amazon owns the number). */
  state: IntendedResolution['kind']
  /** Available at the routed location(s), already net of HARD holds (FBA: this business's FBA units). */
  onHand: number
  /** Always 0: holds are already out of `onHand` (kept in the shape for the current page; drop in the redesign). */
  reservedForChannel: number
  /** What the push sends: the verdict's quantity (0 when nothing is sent; FBA: Amazon's units, read-only). */
  available: number
  // Drift signal: what the listing currently reports vs. what we'd push.
  channelQuantity: number | null
  /** null when Nexus sends nothing for this listing (FBA, paused, closed, uncounted). */
  drift: number | null
}

/**
 * Per-product, per-listing quantity for the drawer, from the verdict the push uses. The inputs are built as the
 * Matrix builds them: the product's sync ledger (`loadSyncLedgers`: own WAREHOUSE rows or the pool), its FBA bucket,
 * the listings with an active FBA offer and the channel policies.
 */
export async function resolveAtpAcrossChannels(args: {
  productId: string
  /** The pool this product sells from (loadPoolSources), or null: only its lender's name is read here. */
  pool?: { lenderName: string } | null
}): Promise<ChannelAtpRow[]> {
  const listings = await prisma.channelListing.findMany({
    where: { productId: args.productId },
    select: {
      id: true,
      channel: true,
      marketplace: true,
      externalListingId: true,
      listingStatus: true,
      stockBuffer: true,
      followMasterQuantity: true,
      quantity: true,
      // The verdict's inputs (MATRIX_LISTING_SELECT's quantity columns).
      fulfillmentMethod: true,
      platformAttributes: true,
      offerClosedAt: true,
      syncPaused: true,
      sourceLocationCodes: true,
      channelConnectionId: true,
    },
    orderBy: [{ channel: 'asc' }, { marketplace: 'asc' }],
  })
  if (listings.length === 0) return []

  const [product, ledgers, policies, fbaOffers] = await Promise.all([
    prisma.product.findUnique({ where: { id: args.productId }, select: { fulfillmentMethod: true } }),
    loadSyncLedgers(prisma, [args.productId]),
    loadChannelPolicies(),
    prisma.offer.findMany({
      where: { channelListingId: { in: listings.map((l) => l.id) }, fulfillmentMethod: 'FBA', isActive: true },
      select: { channelListingId: true },
    }),
  ])
  const ledger = ledgers.get(args.productId)
  const fbaBucket = ledger?.fbaBucket ?? 0
  const fbaOfferOn = new Set(fbaOffers.map((o) => o.channelListingId))
  const pooled = ledger?.source.kind === 'pool'

  return listings.map((l) => {
    const verdict = listingQuantityVerdict({
      listing: l,
      productFulfillmentMethod: product?.fulfillmentMethod ?? null,
      ledger,
      fbaStockQty: fbaBucket,
      hasActiveFbaOffer: fbaOfferOn.has(l.id),
      channelPolicy: policyFor(policies, l.channel, l.marketplace, l.channelConnectionId),
    })
    const r = verdict.resolution
    const buffer = l.stockBuffer ?? 0
    const isAmazon = String(l.channel).toUpperCase() === 'AMAZON'
    const routedCodes = verdict.routed.map((row) => row.locationCode)
    const base = {
      channelListingId: l.id,
      channel: l.channel,
      marketplace: l.marketplace,
      fulfillmentMethod: verdict.isFba ? 'FBA' : isAmazon ? 'FBM' : null,
      externalListingId: l.externalListingId,
      listingStatus: l.listingStatus,
      stockBuffer: buffer,
      followMasterQuantity: l.followMasterQuantity,
      state: r.kind,
      reservedForChannel: 0,
      channelQuantity: l.quantity,
    }
    // FBA: Amazon owns the number. Shown read-only (this business's FBA units); Nexus sends nothing, so no drift.
    if (r.kind === 'FBA_EXCLUDED') {
      return { ...base, resolvedLocationCode: null, source: 'AMAZON_FBA' as const, onHand: fbaBucket, available: fbaBucket, drift: null }
    }
    const source: ChannelLocationSource = pooled ? 'SHARED_POOL' : routedCodes.length > 0 ? 'EXACT_MATCH' : 'NO_LOCATION'
    const where = {
      resolvedLocationCode: routedCodes.length > 0 ? routedCodes.join('+') : null,
      source,
      ...(pooled ? { poolLenderName: args.pool?.lenderName ?? 'another business' } : {}),
      onHand: verdict.warehouseAvailable,
    }
    if (r.kind === 'FOLLOW') {
      return { ...base, ...where, available: r.quantity, drift: l.quantity == null ? null : r.quantity - l.quantity }
    }
    if (r.kind === 'PINNED') {
      // A fixed number: what the listing holds is what is sent.
      return { ...base, ...where, available: r.quantity ?? 0, drift: l.quantity == null ? null : 0 }
    }
    // PAUSED, CLOSED, UNCOUNTED: nothing is sent.
    return { ...base, ...where, available: 0, drift: null }
  })
}

export function resolveStockForChannel(args: ResolveStockForChannelArgs): ChannelStockResult {
  const isAmazonFba =
    args.channel === 'AMAZON' && args.fulfillmentMethod === 'FBA'

  // Step 1 — channel-specific candidates
  const candidatePool = args.byLocation.filter((r) =>
    isAmazonFba
      ? r.locationType === 'AMAZON_FBA'
      : r.locationType === 'WAREHOUSE',
  )
  const { exact, global } = pickByMarketplace(candidatePool, args.marketplace)

  if (exact.length > 0) {
    const s = summarize(exact)
    return { ...s, source: 'EXACT_MATCH' }
  }
  if (global.length > 0) {
    const s = summarize(global)
    return { ...s, source: 'EXACT_MATCH' }
  }

  // Step 2 — fallback to default warehouse (regardless of marketplace)
  const warehouseRows = args.byLocation.filter((r) => r.locationType === 'WAREHOUSE')
  // Prefer IT-MAIN (Xavia convention); else first warehouse.
  const itMain = warehouseRows.find((r) => r.locationCode === 'IT-MAIN')
  const fallback = itMain ?? warehouseRows[0]
  if (fallback) {
    return {
      locationId: fallback.locationId,
      locationCode: fallback.locationCode,
      available: fallback.available,
      source: 'WAREHOUSE_DEFAULT',
    }
  }

  // Step 3 — no locations at all
  return { locationId: null, locationCode: null, available: 0, source: 'NO_LOCATION' }
}
