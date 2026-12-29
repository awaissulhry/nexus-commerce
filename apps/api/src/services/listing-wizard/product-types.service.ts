/**
 * The product types of a channel, for the pickers (`GET /api/listing-wizard/product-types`): a search-filtered list for one channel and market.
 * The bundled list is the floor; Amazon's live results and eBay's category suggestions enrich it when an account is connected. (The old list
 * wizard also ranked them with an AI; "AI fills the facts" does that now: `services/products-tabs/ai-facts.ts`.)
 */

import type { PrismaClient } from '@nexus/database'
import { AmazonService } from '../marketplaces/amazon.service.js'
import { CategorySchemaService } from '../categories/schema-sync.service.js'
import { amazonMarketplaceId } from '../categories/marketplace-ids.js'
import { EbayCategoryService } from '../ebay-category.service.js'
import { BUNDLED_AMAZON_PRODUCT_TYPES, type BundledProductType } from './product-types.constants.js'

export interface ProductTypeListItem {
  productType: string
  displayName: string
  /** TRUE when this row came from the bundled list rather than a live
   *  SP-API call. The UI can render a subtle "offline" badge if it
   *  cares; the wizard treats both sources interchangeably. */
  bundled: boolean
  /** Z.3 — confidence score 0..100 from eBay's get_category_suggestions.
   *  Absent for Amazon (its endpoint doesn't return one) and for
   *  bundled fallback. UI shows a coloured badge for high-confidence
   *  matches. */
  matchPercentage?: number
}

export class ProductTypesService {
  /** Y.1 — eBay category lookup, lazily instantiated. The service has
   *  no constructor args (auth via env), so a singleton inside the
   *  parent service is safe; created on first eBay request. */
  private ebayCategoryService: EbayCategoryService | null = null

  constructor(
    private readonly prisma: PrismaClient,
    private readonly amazon: AmazonService,
    private readonly schemas: CategorySchemaService,
  ) {}

  private getEbayCategoryService(): EbayCategoryService {
    if (!this.ebayCategoryService) {
      this.ebayCategoryService = new EbayCategoryService()
    }
    return this.ebayCategoryService
  }

  /** X.2 — in-memory cache of the FULL Amazon productType list per
   *  marketplace. The SP-API call is identical regardless of search
   *  term (we get the full list and filter client-side), so caching
   *  by `${marketplace}` collapses N keystrokes into one network hit
   *  for the lifetime of a TTL.
   *
   *  Cache misses trigger a fresh fetch; cache hits return the stored
   *  array and pay the filter cost in-process. `forceRefresh` from
   *  the route bypasses on demand (UI "Refresh" button).
   */
  private listCache = new Map<
    string,
    { items: ProductTypeListItem[]; expiresAt: number }
  >()
  private static readonly LIST_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours

  // ── 1. List ────────────────────────────────────────────────────

  async listProductTypes(opts: {
    channel: string
    marketplace: string | null
    search?: string
    /** X.2 — bypass the in-memory cache (UI manual-refresh path). */
    forceRefresh?: boolean
  }): Promise<ProductTypeListItem[]> {
    const channel = opts.channel.toUpperCase()

    // Y.1 — eBay branch. eBay's taxonomy is huge (tens of thousands
    // of categories), so the API is search-as-you-type rather than
    // fetch-the-whole-list. Returns up to 10 ranked candidates per
    // query; empty queries return [] (the picker shows a "type to
    // search" empty state).
    if (channel === 'EBAY') {
      const search = opts.search?.trim() ?? ''
      // HH — surface eBay errors instead of silently returning [].
      // The route catches the throw and returns a 502 with the eBay
      // error string; the picker renders it inline rather than
      // showing 'No matches' for a credentials problem.
      const items = await this.getEbayCategoryService().searchCategories(
        opts.marketplace,
        search,
        {
          forceRefresh: opts.forceRefresh,
          limit: 20,
          throwOnError: true,
        },
      )
      return items.map((i) => ({
        productType: i.productType,
        displayName: i.displayName,
        bundled: i.bundled,
        matchPercentage: i.matchPercentage,
      }))
    }

    if (channel !== 'AMAZON') {
      return []
    }

    const search = opts.search?.trim().toLowerCase() ?? ''
    const cacheKey = `AMAZON:${opts.marketplace ?? '*'}`

    // Cache hit — apply the search client-side and return.
    if (!opts.forceRefresh) {
      const cached = this.listCache.get(cacheKey)
      if (cached && cached.expiresAt > Date.now()) {
        return search
          ? cached.items.filter((i) => itemMatchesSearch(i, search))
          : cached.items
      }
    }

    // Cache miss / expired / forced — fetch the FULL list from SP-API
    // (no search keywords) and store. Live results are then filtered
    // for the request's search term, but the cache keeps the unfiltered
    // payload so subsequent searches don't re-fetch.
    const live = await this.fetchLiveAmazonProductTypes({
      marketplace: opts.marketplace,
      search: '',
    }).catch(() => null)

    if (live && live.length > 0) {
      this.listCache.set(cacheKey, {
        items: live,
        expiresAt: Date.now() + ProductTypesService.LIST_TTL_MS,
      })
      return search
        ? live.filter((i) => itemMatchesSearch(i, search))
        : live
    }

    // SP-API unavailable / unconfigured — bundled fallback. Don't
    // cache the bundled list (it's already in-memory) so a SP-API
    // recovery is picked up on the next call.
    return this.searchBundled(search)
  }

  private async fetchLiveAmazonProductTypes(opts: {
    marketplace: string | null
    search: string
  }): Promise<ProductTypeListItem[] | null> {
    if (!(await this.amazon.isConfigured())) return null

    const sp = await (this.amazon as unknown as {
      getClient: () => Promise<{ callAPI: (req: unknown) => Promise<unknown> }>
    }).getClient()
    const marketplaceId = amazonMarketplaceId(opts.marketplace)

    const res = (await sp.callAPI({
      operation: 'searchDefinitionsProductTypes',
      endpoint: 'productTypeDefinitions',
      version: '2020-09-01',
      query: {
        marketplaceIds: [marketplaceId],
        ...(opts.search ? { keywords: [opts.search] } : {}),
      },
    })) as {
      productTypes?: Array<{ name?: string; displayName?: string }>
    }

    const rows = res?.productTypes ?? []
    if (!Array.isArray(rows)) return null
    return rows
      .filter((r) => typeof r?.name === 'string' && r.name.length > 0)
      .map((r) => ({
        productType: r.name as string,
        displayName: r.displayName ?? humanise(r.name as string),
        bundled: false,
      }))
  }

  private searchBundled(search: string): ProductTypeListItem[] {
    if (!search) {
      return BUNDLED_AMAZON_PRODUCT_TYPES.map((b) => toListItem(b))
    }
    return BUNDLED_AMAZON_PRODUCT_TYPES.filter((b) =>
      matchesSearch(b, search),
    ).map((b) => toListItem(b))
  }
}

// ── helpers ─────────────────────────────────────────────────────

function toListItem(b: BundledProductType): ProductTypeListItem {
  return {
    productType: b.productType,
    displayName: b.displayName,
    bundled: true,
  }
}

function matchesSearch(b: BundledProductType, search: string): boolean {
  if (b.productType.toLowerCase().includes(search)) return true
  if (b.displayName.toLowerCase().includes(search)) return true
  return b.keywords.some((k) => k.toLowerCase().includes(search))
}

/** X.2 — filter a cached list of ProductTypeListItem by typed search.
 *  Mirrors matchesSearch's logic but operates on the (productType,
 *  displayName) pair we get back from SP-API. No keywords field, so
 *  this matches against just those two surfaces. */
function itemMatchesSearch(
  i: ProductTypeListItem,
  search: string,
): boolean {
  if (!search) return true
  const lower = search.toLowerCase()
  if (i.productType.toLowerCase().includes(lower)) return true
  if (i.displayName.toLowerCase().includes(lower)) return true
  return false
}

function humanise(productType: string): string {
  return productType
    .toLowerCase()
    .split(/[_\s]+/)
    .map((part) => (part.length > 0 ? part[0]!.toUpperCase() + part.slice(1) : ''))
    .join(' ')
}

