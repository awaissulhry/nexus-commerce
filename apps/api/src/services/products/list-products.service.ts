import { catalogLanguageValues, orderCatalogLanguage, restrictCatalogLanguage } from '../pim/catalog-language.js'
/**
 * The products list — ONE implementation behind two routes.
 *
 * `GET /api/products` (the querystring API every existing consumer calls) and
 * `POST /api/products/grid` (the grid's own request, verbatim) both end here. The body of this
 * function is the former route handler moved intact, so the two routes cannot drift: a filter,
 * a roll-up or a column exists for both or for neither.
 */
import { Prisma } from '@prisma/client'
import { orderInSalesWindow, salesRollupCte } from './sales-rollup.js'
import { barCodeCondition, channelDiffersCondition, marketCondition } from './size-facts.js'
import prisma from '../../db.js'
import { allowApiKeyScope } from '../../lib/api-key-hook.js'
// PS.1 — the generic two-tier cache (L1 memory + L2 Redis, time-boxed, circuit-broken). Reused
// rather than re-implemented: a third copy of that breaker is a third thing to get wrong. Its
// key prefix is `adscache:`, so an ads flush also drops these — harmless, it only forces a
// recompute of a 15s value.
import { cached } from '../advertising/ads-cache.js'
import { createHash } from 'node:crypto'
import {
  getAvailableFields,
  getFieldDefinition,
} from '../pim/field-registry.service.js'
import {
  buildUploadPlan,
  parseUploadBuffer,
  summarisePlan,
  type PlanRow,
} from '../products/bulk-upload.service.js'
import { parseZipUpload } from '../products/bulk-zip-upload.service.js'
import { auditLogService } from '../audit-log.service.js'
import { masterPriceService } from '../master-price.service.js'
import { masterContentService } from '../master-content.service.js'
import { applyStockMovement } from '../stock-movement.service.js'
import { listEtag, matches } from '../../utils/list-etag.js'
import { productEventService } from '../product-event.service.js'
import {
  productReadCacheService,
  pickFaceImage,
  FACE_IMAGE_ORDER_BY,
  FACE_IMAGE_SELECT,
} from '../product-read-cache.service.js'
import { deriveFulfillmentMethod, type FulfillmentMethod } from '../fulfillment-derivation.service.js'
import { countedStock, stockLevelOf } from '@nexus/shared/products-grid'
import { computeAvailableToPublish } from '../available-to-publish.service.js'
import { MARKETPLACE_ID_TO_CODE } from '../../utils/marketplace-code.js'
import { getPendingMcfReservedByProduct } from '../amazon-mcf.service.js'
import { primaryConnectionIds } from '../connection-resolver.service.js'
import { productSearch, sizeSearch } from './size-search.js'
import { loadPoolSources, summarizePoolSources, type PoolSourceSummary } from '../stock-pool/pool-sources.js'
import { lineValueSql } from '../orders/line-money.js'
import {
  shadowCompareProductRead,
  isShadowEnabled,
} from '../pim/resolver-shadow.js'

/** A nonempty cache can still contain deleted products or omit newly created ones.
 * Check source revisions before trusting it for rows, counts, filters and sorting. */
export async function isCacheReady(): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ ready: boolean }>>`
    SELECT EXISTS (SELECT 1 FROM "ProductReadCache")
      AND NOT EXISTS (
        SELECT 1 FROM "Product" p LEFT JOIN "ProductReadCache" c ON c.id = p.id
        WHERE c.id IS NULL OR c."updatedAt" IS DISTINCT FROM p."updatedAt"
          OR c."deletedAt" IS DISTINCT FROM p."deletedAt"
          OR c."parentId" IS DISTINCT FROM p."parentId"
          OR c.version IS DISTINCT FROM p.version
      ) AND NOT EXISTS (
        SELECT 1 FROM "ProductReadCache" c LEFT JOIN "Product" p ON p.id = c.id WHERE p.id IS NULL
      ) AS ready
  `.catch(() => [])
  return rows[0]?.ready === true
}

export interface ProductListQuery {
  /** Shared cutoff for every measure in one grid response. */
  asOf?: Date
  /**
   * VT.1b (VX §11.4) — the catalogue's `Variation mapping` dimension:
   * `?variationMapping=derived|rule|overridden|unset|collides`, the same pipe-separated words the page's
   * `?filter=variation-mapping:…` term carries. Narrowed server-side by `restrictVariationMapping`.
   */
  variationMapping?: string
  language?: string
  languageStates?: string[]
  /** LX.F P2-16 — tri-state. `'none'` is "the operator selected no value in the
   *  fallback@<lang> filter", which used to be written onto `languageStates` (the
   *  READINESS predicate) and silently clobbered a readiness filter set moments
   *  earlier by the same loop. */
  languageFallback?: boolean | 'none'
  languageSort?: { field: 'title' | 'description' | 'readiness' | 'fallback'; direction: 'asc' | 'desc' }
  page?: string
  limit?: string
  search?: string
  /**
   * 2026-12-24 — '1': the search also finds a main product through one of its sizes (SKU, name, barcode). Only the products
   * grid asks: typing a size's SKU there answered "0 products". Other callers of this list keep their answer.
   */
  searchSizes?: string
  status?: string
  channels?: string
  /** Actual listing presence, used by the grid's Channels column. */
  listedChannels?: string
  stockLevel?: string
  sort?: string
  // W5.4 — multi-column sort. Comma-separated `field:dir` pairs:
  //   ?sorts=brand:asc,basePrice:desc,sku:asc
  // When set, takes priority over legacy `sort=`. Each pair is
  // validated against the same field allowlist; unknown fields
  // are silently dropped (no operator wants a 400 because they
  // pasted a stale URL).
  sorts?: string
  // C.2 — new filters
  /** Names. From a URL one text with commas; from the grid a list, because a name can hold a comma ("Rossi, Figli"). */
  productTypes?: string | string[]
  brands?: string | string[]
  // eBay LISTING SHELLS (2026-07-18) — shared-family parents that are
  // extra eBay listings OF an existing product. Hidden by default;
  // pass listingShells=1 (or select the EBAY_LISTING_SHELL type) to show.
  listingShells?: string
  // W2.12 — filter by ProductFamily.id (comma-separated). Layered
  // on top of brands/productTypes; matches *any* of the listed
  // family ids (Prisma `in:`). Pass `families=null` to filter for
  // products with no family attached (the "unfamilied" backlog).
  families?: string
  // W3.9 — filter by WorkflowStage.id (comma-separated). Same
  // 'null' literal convention for the "no stage" bucket.
  workflowStages?: string
  tags?: string
  fulfillment?: string
  marketplaces?: string
  hasPhotos?: string
  hasDescription?: string
  hasBrand?: string
  hasGtin?: string
  driftOnly?: string
  /** A-36 (Step 3.5a) — only products whose listing holds a different value ON THE CHANNEL (`ChannelDrift`). */
  channelDrift?: string
  /** Market ("AMAZON:IT,EBAY:DE"), bar code (has, part, none) and differs from the channel (yes, no, unknown): `size-facts.ts`. */
  markets?: string
  barCode?: string
  channelDiffers?: string
  /** Sharing studio step 2 — comma list of own | following | shared (the grid's Source column filter). */
  sharing?: string
  includeCoverage?: string
  includeTags?: string
  // Lazy-load children of this parent. Pass the parent's ID
  // verbatim. Disables the default parentId=null filter.
  parentId?: string
  /** Include a windowed sales roll-up per row (`sales`). Opt-in — costs one extra groupBy. */
  includeSales?: string
  /** Window for `includeSales`, in days. Default 90, clamped 1–365. */
  salesDays?: string
  // P.10 — products that are NOT listed on any of these channels.
  // Comma-separated channel names (AMAZON, EBAY, ...). Used by
  // the "Missing on..." filter chips to surface coverage gaps.
  // Distinct from the positive `channels` filter, which uses
  // syncChannels intent rather than actual ChannelListing
  // presence.
  missingChannels?: string
  // F.1 — soft-delete view. Default (omitted / 'false') returns
  // only active rows (deletedAt IS NULL). 'true' flips to the
  // recycle-bin view: only soft-deleted rows. The /products page
  // uses the latter to render the "Deleted" lens after the
  // operator clicks the bin icon in the page header.
  deleted?: string
  // PN.1 — the products grid's Server-Side Row Model contract. All additive; every one is
  // a filter the /products/next page used to apply in the browser over a 200-row page and
  // can no longer, because the grid now asks the server for blocks.
  //   stockLevels  comma-separated subset of out|low|in. Multi-select OR of the same three
  //                clauses `stockLevel=` applies singly ("low": up to the product's own limit).
  //   priceMin/priceMax   inclusive bounds on basePrice.
  //   stockMin/stockMax   inclusive bounds on totalStock.
  //   photos=none  products with no photos (the "Needs attention" tile).
  stockLevels?: string
  priceMin?: string
  priceMax?: string
  stockMin?: string
  stockMax?: string
  photos?: string
}

export interface ListProductsOptions {
  /** The caller's If-None-Match check; absent means "always build the body". */
  etagMatches?: (etag: string) => boolean
}

export type ListProductsResult =
  | { status: 304; etag: string }
  /** `admitted`: every id the filters admit, when the counts below read them anyway (`numbersOfScope`). */
  | { status: 200; etag: string; body: ProductListBody; admitted?: string[] }

export type ProductListBody = {
  products: any[]
  page: number
  limit: number
  total: number
  totalPages: number
  salesUnattributed: Array<{ channel: string; orders: number; units: number; revenueCents: number }> | null
  stats: { total: number; active: number; draft: number; inStock: number; outOfStock: number }
}

/**
 * WHO is in the list, from the query alone: the Prisma `where` (and its read-cache twin), the
 * paging window, the single-sort `orderBy` and the row-shape flags. Shared by `listProducts` and
 * the grouped path of the grid endpoint, so a group row and a flat row can never disagree about
 * which products a filter admits. Moved out of `listProducts` intact.
 */
/** The literal a "no value" group key travels as — a null brand cannot be a URL value. */
export const NULL_FILTER_VALUE = '__null__'

/**
 * AVAILABLE — the one measure. `Product.totalStock` is a maintained column that is stale in
 * practice (measured 2026-08-28: 0 on 11 of 14 families whose cells show hundreds of units, 10
 * on a standalone product holding 58), and it never includes a family's children. The cell
 * reads the stock-level available roll-up (on-hand minus reserved) for the product and its
 * active variations. Sorting, stock filters, KPI counts and groups use that same CTE.
 */
export const stockRollupCte = (ids: readonly string[]): Prisma.Sql => Prisma.sql`
  stockq AS (
    SELECT own.id, COALESCE(SUM(sl.available), 0)::float AS qty
    FROM unnest(${[...ids]}::text[]) AS own(id)
    LEFT JOIN "Product" c ON c.id = own.id OR (c."parentId" = own.id AND c."deletedAt" IS NULL)
    LEFT JOIN "StockLevel" sl ON sl."productId" = c.id
    GROUP BY own.id
  )`

/**
 * `stockRollupCte` in JavaScript — the per-ROW Available, folded from StockLevel rows already
 * fetched for the page rather than a second round-trip.
 *
 * A row counts its OWN stock always, and a parent counts every variation's on top. Both halves
 * matter: keying only by owner (which the FBA/FBM buckets do) reports 0 for a variation whose
 * stock was folded into its parent, and counting only children reports 0 for a standalone product.
 *
 * Every variation, not the ten the page previews inline: the preview cap is a rendering decision,
 * and a family's Available is the whole family.
 */
export function foldStockRollup(
  stockRows: ReadonlyArray<{ productId: string; available: number }>,
  childToParent: ReadonlyMap<string, string>,
): Map<string, number> {
  const out = new Map<string, number>()
  const add = (id: string, qty: number) => out.set(id, (out.get(id) ?? 0) + qty)
  for (const s of stockRows) {
    add(s.productId, s.available)
    const parentId = childToParent.get(s.productId)
    if (parentId) add(parentId, s.available)
  }
  return out
}

/** Available per product id (self + variations), for a set of ids. */
export async function stockRollup(ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = await prisma.$queryRaw<Array<{ id: string; qty: number }>>`WITH ${stockRollupCte(ids)} SELECT id, qty FROM stockq`
  return new Map(rows.map((r) => [r.id, Number(r.qty)]))
}

/** What the ROW of a product says about its stock, for a set of ids: the same inputs and the same rules as the row itself. */
export interface StockFacts {
  /** Every available piece, wherever it lies (self + variations): the sort and the filter "Units". */
  total: number
  /** The pieces that say out or low (`countedStock`): its own ones, or those at Amazon when it lives only there. */
  counted: number
  /** FBA, FBM or both, by its live offers and its stock; null = neither says it (then the stored word counts). */
  fulfilment: FulfillmentMethod
}
export async function stockFacts(ids: readonly string[]): Promise<Map<string, StockFacts>> {
  if (ids.length === 0) return new Map()
  const [offers, stock] = await Promise.all([
    prisma.$queryRaw<Array<{ id: string; method: 'FBA' | 'FBM' }>>`
      SELECT DISTINCT cl."productId" AS id, o."fulfillmentMethod"::text AS method
      FROM "Offer" o JOIN "ChannelListing" cl ON cl.id = o."channelListingId"
      WHERE o."isActive" AND cl."productId" = ANY(${[...ids]}::text[])`,
    // `own` = our own warehouses, the "FBM" number of the row; a Shopify location is the channel's number (W1-9).
    prisma.$queryRaw<Array<{ id: string; total: number; own: number; fba: number; non: number }>>`
      SELECT own.id, COALESCE(SUM(sl.available), 0)::float AS total,
             COALESCE(SUM(sl.available) FILTER (WHERE l.type = 'WAREHOUSE'), 0)::float AS own,
             COALESCE(SUM(sl.available) FILTER (WHERE l.type = 'AMAZON_FBA'), 0)::float AS fba,
             COALESCE(SUM(sl.available) FILTER (WHERE l.type <> 'AMAZON_FBA'), 0)::float AS non
      FROM unnest(${[...ids]}::text[]) AS own(id)
      JOIN "Product" c ON c.id = own.id OR (c."parentId" = own.id AND c."deletedAt" IS NULL)
      JOIN "StockLevel" sl ON sl."productId" = c.id
      JOIN "StockLocation" l ON l.id = sl."locationId"
      GROUP BY own.id`,
  ])
  const methods = new Map<string, Set<'FBA' | 'FBM'>>()
  for (const offer of offers) methods.set(offer.id, (methods.get(offer.id) ?? new Set()).add(offer.method))
  const pieces = new Map(stock.map((s) => [s.id, { total: Number(s.total), own: Number(s.own), fba: Number(s.fba), non: Number(s.non) }]))
  return new Map(ids.map((id): [string, StockFacts] => {
    const s = pieces.get(id) ?? { total: 0, own: 0, fba: 0, non: 0 }
    const fulfilment = deriveFulfillmentMethod({ offerMethods: methods.get(id), stock: s, fallback: null })
    return [id, { total: s.total, counted: countedStock({ own: s.own, amazon: s.fba, fulfilment }).pieces, fulfilment }]
  }))
}
const NO_STOCK: StockFacts = { total: 0, counted: 0, fulfilment: null }

/** The stock predicates a query carries, evaluated against what the row says rather than against the column. */
export interface StockPredicate {
  levels: string[]
  min?: number
  max?: number
}
/** `in` = not out, so what is low is in it too. `limit` = the product's own (`Product.lowStockThreshold`). */
export const stockMatches = (stock: Pick<StockFacts, 'total' | 'counted'>, p: StockPredicate, limit: number | null | undefined): boolean => {
  if (p.min !== undefined && stock.total < p.min) return false
  if (p.max !== undefined && stock.total > p.max) return false
  if (p.levels.length === 0) return true
  const level = stockLevelOf(stock.counted, limit)
  return p.levels.includes(level) || (p.levels.includes('in') && level !== 'out')
}

/** Restrict `where` to the ids the predicates admit. Candidates come from the base scope first. */
async function restrictToStock(where: any, cacheWhere: any, useCache: boolean, p: StockPredicate): Promise<void> {
  const select = { id: true, lowStockThreshold: true } as const
  const candidates: Array<{ id: string; lowStockThreshold: number | null }> = useCache
    ? await prisma.productReadCache.findMany({ where: cacheWhere, select })
    : await prisma.product.findMany({ where, select })
  const facts = await stockFacts(candidates.map((c) => c.id))
  keepOnly(where, cacheWhere, candidates.filter((c) => stockMatches(facts.get(c.id) ?? NO_STOCK, p, c.lowStockThreshold)).map((c) => c.id))
}
function keepOnly(where: any, cacheWhere: any, kept: string[]): void {
  where.AND = [...((where.AND as any[]) ?? []), { id: { in: kept } }]
  cacheWhere.AND = [...((cacheWhere.AND as any[]) ?? []), { id: { in: kept } }]
}

/**
 * The Fulfilment filter finds what the ROW says (`deriveFulfillmentMethod`: live offers, then stock, then the stored word), not the
 * stored word alone: a product made in Nexus has none, and a family with stock at Amazon and at home is "FBA" and "FBM".
 */
async function restrictToFulfilment(where: any, cacheWhere: any, useCache: boolean, asked: readonly string[]): Promise<void> {
  const select = { id: true, fulfillmentMethod: true } as const
  const candidates: Array<{ id: string; fulfillmentMethod: string | null }> = useCache
    ? await prisma.productReadCache.findMany({ where: cacheWhere, select })
    : await prisma.product.findMany({ where, select })
  const facts = await stockFacts(candidates.map((c) => c.id))
  keepOnly(where, cacheWhere, candidates.filter((c) => {
    const says = facts.get(c.id)?.fulfilment ?? c.fulfillmentMethod
    return !!says && (asked.includes(says) || (says === 'BOTH' && (asked.includes('FBA') || asked.includes('FBM'))))
  }).map((c) => c.id))
}

/** `field IN (ids)`, where the word 'null' among them means "has none". */
function applyIdsOrNone(target: any, field: string, list: readonly string[]): void {
  if (list.length === 0) return
  const ids = list.filter((id) => id !== 'null')
  if (ids.length === list.length) target[field] = { in: ids }
  else if (ids.length === 0) target[field] = null
  else target.AND = [...(target.AND ?? []), { OR: [{ [field]: null }, { [field]: { in: ids } }] }]
}

/**
 * `field IN (...)`, where the list may name the NULL value itself. Grouping by Brand yields a
 * "(no brand)" group; opening it asks for `brands=__null__`, which no `IN` can express.
 */
function applyInOrNull(target: any, field: string, list: string[]): void {
  if (list.length === 0) return
  const values = list.filter((v) => v !== NULL_FILTER_VALUE)
  const wantsNull = values.length !== list.length
  if (!wantsNull) { target[field] = { in: values }; return }
  target.AND = [...(target.AND ?? []), { OR: [{ [field]: null }, { [field]: { in: ['', ...values] } }] }]
}

/**
 * The KPI counts of a scope. Cache counts when the cache can serve the scope — single
 * flat-table COUNTs against 5 × multi-join Product COUNTs.
 */
/**
 * PS.1 — the KPI counts are cached; the ROWS are not.
 *
 * Measured on prod 2026-08-31: `pageSize=1` and `pageSize=200` both cost ~780ms of server time.
 * The work is fixed, not per-row — `countStatsTuple` counts the whole FILTERED scope on every
 * request, and its stock half fetches every matching id and rolls StockLevel up across each
 * product AND its variations. Correct (the `totalStock` column is measurably stale, so the live
 * roll-up is the only honest number) but paid again on every page, sort and keystroke.
 *
 * 15 seconds, chosen deliberately: the expensive pattern is many requests in quick succession
 * while an operator pages and sorts, and that is entirely absorbed. The exposure is that a KPI
 * card can trail an edit by up to the TTL while the grid rows beside it are already correct.
 */
const STATS_TTL_SEC = 15

/**
 * A cache key must depend on the SCOPE, or every filter would share one entry and the cards
 * would report another view's numbers. Keys are sorted before hashing: `JSON.stringify` follows
 * insertion order, so two identical filters built by different code paths would otherwise hash
 * differently and quietly halve the hit rate.
 */
function statsCacheKey(scope: { where: any; cacheWhere: any; useCache: boolean; revision?: string }): string {
  const stable = (v: any): any =>
    v === null || typeof v !== 'object'
      ? v
      : Array.isArray(v)
        ? v.map(stable)
        : Object.keys(v)
            .sort()
            .reduce((o: any, k) => { o[k] = stable(v[k]); return o }, {})
  const json = JSON.stringify({ w: stable(scope.where), c: stable(scope.cacheWhere), u: scope.useCache, r: scope.revision })
  return 'products:stats:' + createHash('sha1').update(json).digest('hex').slice(0, 24)
}

/** Test seam — key stability is the property worth asserting, and it is pure. */
export const __statsCacheKeyForTest = statsCacheKey

/** `countStatsTuple` behind the cache. The only entry point callers should use. */
function cachedStatsTuple(scope: { where: any; cacheWhere: any; useCache: boolean; revision?: string }): Promise<[number, number, number, number, number]> {
  return cached(statsCacheKey(scope), STATS_TTL_SEC, () => countStatsTuple(scope))
}

async function countStatsTuple(scope: { where: any; cacheWhere: any; useCache: boolean }): Promise<[number, number, number, number, number]> {
  const { where, cacheWhere, useCache } = scope
  if (!useCache) return (await numbersOfScope(where)).tuple
  // In / out of stock as the row and the Stock filter say it (`stockFacts`): over all variations, never the (stale)
  // `totalStock` column.
  const stockCounts = async (): Promise<[number, number]> => {
    const ids: Array<{ id: string }> = await prisma.productReadCache.findMany({ where: cacheWhere, select: { id: true } })
    const facts = await stockFacts(ids.map((r) => r.id))
    let inStock = 0, outOfStock = 0
    for (const r of ids) { if ((facts.get(r.id) ?? NO_STOCK).counted > 0) inStock++; else outOfStock++ }
    return [inStock, outOfStock]
  }
  const [total, active, draft, [inStock, outOfStock]] = await Promise.all([
    prisma.productReadCache.count({ where: cacheWhere }),
    prisma.productReadCache.count({ where: { AND: [cacheWhere, { status: 'ACTIVE' }] } }),
    prisma.productReadCache.count({ where: { AND: [cacheWhere, { status: 'DRAFT' }] } }),
    stockCounts(),
  ])
  return [total, active, draft, inStock, outOfStock]
}

/**
 * The same numbers from the live tables. The filters are asked ONCE, for the ids and their status, and everything is counted
 * from that list: each further count asked them all again, and with 5,000 products a filter over the listings or a long list
 * of ids costs 30 to 90 ms a time (measured 24 December 2026; the grid asked eight times).
 */
async function numbersOfScope(where: any): Promise<{ ids: string[]; tuple: [number, number, number, number, number] }> {
  const rows = await prisma.product.findMany({ where, select: { id: true, status: true } })
  const ids = rows.map((row) => row.id)
  const facts = await stockFacts(ids)
  const inStock = ids.filter((id) => (facts.get(id) ?? NO_STOCK).counted > 0).length
  const of = (status: string) => rows.filter((row) => row.status === status).length
  return { ids, tuple: [ids.length, of('ACTIVE'), of('DRAFT'), inStock, ids.length - inStock] }
}

/** What these products lack themselves: no photo, no description, no brand. The scopes of the three filters with those names. */
export async function countMissing(ids: readonly string[]): Promise<{ photos: number; description: number; brand: number }> {
  if (ids.length === 0) return { photos: 0, description: 0, brand: 0 }
  const [row] = await prisma.$queryRaw<Array<{ photos: number; description: number; brand: number }>>`
    SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "ProductImage" i WHERE i."productId" = p.id AND i."mediaType" = 'IMAGE'))::int AS photos,
           count(*) FILTER (WHERE p.description IS NULL OR p.description = '')::int AS description,
           count(*) FILTER (WHERE p.brand IS NULL OR p.brand = '')::int AS brand
    FROM unnest(${[...ids]}::text[]) AS asked(id) JOIN "Product" p ON p.id = asked.id`
  return { photos: Number(row.photos), description: Number(row.description), brand: Number(row.brand) }
}

/** The grid's numbers for a query, with what the products lack: what the page's first read shows on its chips. */
export async function countGridNumbers(q: ProductListQuery): Promise<ProductListBody['stats'] & { missing: Awaited<ReturnType<typeof countMissing>> }> {
  const { where } = await resolveProductsScope(q)
  const { ids, tuple: [total, active, draft, inStock, outOfStock] } = await numbersOfScope(where)
  return { total, active, draft, inStock, outOfStock, missing: await countMissing(ids) }
}

/** The KPI counts for a query — what a grouped level reports beside its group rows. */
export async function countProductStats(q: ProductListQuery): Promise<ProductListBody['stats']> {
  const scope = await resolveProductsScope(q)
  const { count, maxUpdatedAtMs } = await listEtag(prisma, { model: 'product', where: scope.where })
  const [total, active, draft, inStock, outOfStock] = await (scope.includeSales ? countStatsTuple(scope) : cachedStatsTuple({ ...scope, revision: `${count}:${maxUpdatedAtMs}` }))
  return { total, active, draft, inStock, outOfStock }
}

export async function resolveProductsScope(q: ProductListQuery) {
  const page = Math.max(parseInt(q.page ?? '1', 10) || 1, 1)
  const limit = Math.max(
    Math.min(parseInt(q.limit ?? '50', 10) || 50, 500),
    1,
  )
  const search = (q.search ?? '').trim()
  const statusList = (q.status ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
  const channelList = (q.channels ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
  const listedChannels = (q.listedChannels ?? '').split(',').map(value => value.trim().toUpperCase()).filter(Boolean)
  const names = (value: string | string[] | undefined) => (Array.isArray(value) ? value : (value ?? '').split(',').map((s) => s.trim())).filter(Boolean)
  const productTypeList = names(q.productTypes)
  const brandList = names(q.brands)
  // W2.12 — family filter: comma-separated family ids. The literal 'null' among them means "products with no family
  // attached", alone or beside others ("No family" and "Jackets" are both ticked).
  const familiesRaw = (q.families ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  // W3.9 — workflow-stage filter. Same 'null' convention.
  const wfStagesRaw = (q.workflowStages ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const tagIdList = (q.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const fulfillmentList = (q.fulfillment ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  const marketplaceList = (q.marketplaces ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  // P.10 — channels we want products NOT to be listed on. Coverage-gap surface.
  const missingChannelList = (q.missingChannels ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  const stockLevel = (q.stockLevel ?? 'all').toLowerCase()
  const sort = q.sort ?? 'updated'
  const includeCoverage = q.includeCoverage === 'true' || q.includeCoverage === '1'
  const includeTags = q.includeTags === 'true' || q.includeTags === '1'
  // Sales roll-up is opt-in and windowed. Off by default so the plain list stays one query.
  const includeSales = q.includeSales === 'true' || q.includeSales === '1'
  const salesDays = Math.min(Math.max(Number(q.salesDays ?? 90) || 90, 1), 365)

  // Default scope: top-level rows only. Override with ?parentId=<id>
  // to fetch children of a specific parent (used by the grid's
  // expand-on-chevron flow).
  const where: any = q.parentId ? { parentId: q.parentId } : { parentId: null }
  if (search) {
    where.OR = [
      productSearch(search),
      ...(q.searchSizes === '1' && !q.parentId ? [{ children: { some: sizeSearch(search) } }] : []),
    ]
  }
  if (statusList.length > 0) {
    where.status = { in: statusList }
  }
  if (channelList.length > 0) {
    where.syncChannels = { hasSome: channelList }
  }
  if (listedChannels.length > 0) where.AND = [{ channelListings: { some: { channel: { in: listedChannels } } } }]
  applyInOrNull(where, 'productType', productTypeList)
  applyInOrNull(where, 'brand', brandList)
  // eBay LISTING SHELLS — extra eBay listings OF an existing product
  // (shared-family siblings). Catalog noise by default: excluded unless
  // the operator asks (listingShells=1) or explicitly selects the type in
  // the facet — complete control through the existing Filters UI.
  const includeListingShells =
    q.listingShells === '1' || q.listingShells === 'true' ||
    productTypeList.includes('EBAY_LISTING_SHELL')
  if (!includeListingShells) {
    where.AND = [...(where.AND ?? []), { OR: [{ productType: null }, { productType: { not: 'EBAY_LISTING_SHELL' } }] }]
  }
  // W2.12 — family filter.
  applyIdsOrNone(where, 'familyId', familiesRaw)
  // W3.9 — workflow-stage filter, same shape.
  applyIdsOrNone(where, 'workflowStageId', wfStagesRaw)
  if (marketplaceList.length > 0) {
    where.channelListings = { some: { marketplace: { in: marketplaceList } } }
  }
  // P.10 — products NOT listed on the given channels. Cleanly
  // composes with the existing marketplace filter via Prisma's
  // implicit AND on `where` keys, except both target the same
  // relation, so we use AND[] when both are set.
  if (missingChannelList.length > 0) {
    const missingClause = {
      channelListings: { none: { channel: { in: missingChannelList } } },
    } as const
    if (where.channelListings) {
      where.AND = [
        ...((where.AND as any[]) ?? []),
        { channelListings: where.channelListings },
        missingClause,
      ]
      delete where.channelListings
    } else {
      where.channelListings = missingClause.channelListings
    }
  }
  // A-36 (Step 3.5a) — "Differs on the channel": the products (and their parents) with a drifted listing. An id list,
  // like the tag filter, and pushed into AND so it narrows whatever `where.id` already says.
  const channelDriftIds = q.channelDrift === 'true' ? await (await import('../channel-drift.service.js')).productIdsWithChannelDrift() : null
  if (channelDriftIds) where.AND = [...(where.AND ?? []), { id: { in: channelDriftIds } }]
  // Sharing studio step 2 — the Source column's filter: an id condition, pushed into AND like the one above.
  const sharingCondition = q.sharing ? await (await import('../assortment/product-sharing.service.js')).sharingSourceCondition(q.sharing.split(',')) : null
  if (sharingCondition) where.AND = [...(where.AND ?? []), sharingCondition]
  // What a family answers with its sizes (`size-facts.ts`).
  const sizeFacts = [marketCondition(q.markets), barCodeCondition(q.barCode), await channelDiffersCondition(q.channelDiffers)].filter((one) => one !== null)
  if (sizeFacts.length > 0) where.AND = [...(where.AND ?? []), ...sizeFacts]
  if (tagIdList.length > 0) {
    // Filter products that have AT LEAST ONE of the selected tags
    where.id = {
      in: (await prisma.productTag.findMany({
        where: { tagId: { in: tagIdList } },
        select: { productId: true },
        distinct: ['productId'],
      })).map((r) => r.productId),
    }
  }
  if (q.hasPhotos === 'true') where.images = { some: { mediaType: 'IMAGE' } }
  if (q.hasPhotos === 'false') where.images = { none: { mediaType: 'IMAGE' } }
  // Catalog hygiene tri-states. Treat empty strings as missing
  // (Postgres distinguishes NULL from '', but the operator wants
  // both classes flagged for cleanup). We push these into AND[]
  // rather than touching where.OR — the OR slot is already owned
  // by `search` and combining the two via OR would mix "matches
  // search" with "missing description" semantically.
  const hygieneClauses: any[] = []
  if (q.hasDescription === 'true') {
    hygieneClauses.push({ description: { not: null }, NOT: { description: '' } })
  } else if (q.hasDescription === 'false') {
    hygieneClauses.push({ OR: [{ description: null }, { description: '' }] })
  }
  if (q.hasBrand === 'true') {
    hygieneClauses.push({ brand: { not: null }, NOT: { brand: '' } })
  } else if (q.hasBrand === 'false') {
    hygieneClauses.push({ OR: [{ brand: null }, { brand: '' }] })
  }
  if (q.hasGtin === 'true') {
    hygieneClauses.push({ gtin: { not: null }, NOT: { gtin: '' } })
  } else if (q.hasGtin === 'false') {
    hygieneClauses.push({ OR: [{ gtin: null }, { gtin: '' }] })
  }
  if (hygieneClauses.length > 0) {
    where.AND = [...((where.AND as any[]) ?? []), ...hygieneClauses]
  }
  // Stock predicates are NOT column clauses: they are evaluated against the roll-up once the
  // rest of the scope is known (see `restrictToStock` at the end). The multi-select
  // `stockLevels=` takes precedence over the single `stockLevel=` — the newer caller.
  const stockLevels = (q.stockLevels ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  const stockPredicate: StockPredicate = {
    // A word that is no level admits nothing, and is not left out: without it the filter would be off and show everything.
    levels: stockLevels.length ? stockLevels : ['in', 'low', 'out'].includes(stockLevel) ? [stockLevel] : [],
  }
  // PN.1 — inclusive ranges. A non-numeric bound is ignored rather than 400'd — the page
  // holds these as free text and an operator mid-keystroke must not lose the grid.
  const num = (v?: string) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : undefined }
  const priceMin = num(q.priceMin), priceMax = num(q.priceMax)
  if (priceMin !== undefined || priceMax !== undefined) {
    where.basePrice = { ...(priceMin !== undefined ? { gte: priceMin } : {}), ...(priceMax !== undefined ? { lte: priceMax } : {}) }
  }
  stockPredicate.min = num(q.stockMin)
  stockPredicate.max = num(q.stockMax)
  // PN.1 — the "Needs attention" tile.
  if ((q.photos ?? '').toLowerCase() === 'none') {
    where.images = { none: { mediaType: 'IMAGE' } }
  }
  // PN.1 — the grid's "clicked tile excludes every accordion status" case: an empty set,
  // stated as one, rather than a widened result.
  if (q.status === '__none__') where.status = { in: [] }

  // F.1 — soft-delete scope. Default = active only (deletedAt IS
  // NULL); ?deleted=true = recycle bin (deletedAt NOT NULL).
  const showDeleted = q.deleted === 'true' || q.deleted === '1'
  where.deletedAt = showDeleted ? { not: null } : null

  // ES.3 — Build ProductReadCache where + decide whether to use it.
  // Cache can only serve queries that don't need ChannelListing joins
  // (marketplaces= and missingChannels= filters require those).
  const useCacheFilters = marketplaceList.length === 0 && missingChannelList.length === 0 && listedChannels.length === 0 && sizeFacts.length === 0
  // Sales grids read changing relations directly; Product revisions cannot validate listing/image changes.
  const useCache = !includeSales && !search && useCacheFilters && (await isCacheReady())

  const cacheWhere: any = q.parentId ? { parentId: q.parentId } : { parentId: null }
  if (useCache) {
    if (search) {
      cacheWhere.OR = [
        { sku: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
        { brand: { contains: search, mode: 'insensitive' } },
      ]
    }
    if (statusList.length > 0) cacheWhere.status = { in: statusList }
    if (channelList.length > 0) cacheWhere.syncChannels = { hasSome: channelList }
    applyInOrNull(cacheWhere, 'productType', productTypeList)
    applyInOrNull(cacheWhere, 'brand', brandList)
    // eBay listing shells — mirror the live-table default exclusion.
    if (!includeListingShells) {
      cacheWhere.AND = [...(cacheWhere.AND ?? []), { OR: [{ productType: null }, { productType: { not: 'EBAY_LISTING_SHELL' } }] }]
    }
    applyIdsOrNone(cacheWhere, 'familyId', familiesRaw)
    applyIdsOrNone(cacheWhere, 'workflowStageId', wfStagesRaw)
    // Tag filter produces an id-list subquery above; reuse the result.
    if (tagIdList.length > 0 && where.id) cacheWhere.id = where.id
    // Hygiene flags — direct booleans in cache (no sub-clause needed).
    if (q.hasPhotos === 'true') cacheWhere.hasPhotos = true
    if (q.hasPhotos === 'false') cacheWhere.hasPhotos = false
    if ((q.photos ?? '').toLowerCase() === 'none') cacheWhere.hasPhotos = false
    if (q.hasDescription === 'true') cacheWhere.hasDescription = true
    if (q.hasDescription === 'false') cacheWhere.hasDescription = false
    if (q.hasBrand === 'true') cacheWhere.hasBrand = true
    if (q.hasBrand === 'false') cacheWhere.hasBrand = false
    if (q.hasGtin === 'true') cacheWhere.hasGtin = true
    if (q.hasGtin === 'false') cacheWhere.hasGtin = false
    // IN.4 — the OVERRIDES filter (any listing with a field that does not follow the master). A-36: this counts
    // overrides, never the channel — the "differs on the channel" filter is `channelDrift` below.
    if (q.driftOnly === 'true') cacheWhere.driftCount = { gt: 0 }
    if (channelDriftIds) cacheWhere.AND = [...(cacheWhere.AND ?? []), { id: { in: channelDriftIds } }]
    if (sharingCondition) cacheWhere.AND = [...(cacheWhere.AND ?? []), sharingCondition]
    // Price bounds apply to the cache exactly as to the table; stock is the roll-up (below).
    if (priceMin !== undefined || priceMax !== undefined) {
      cacheWhere.basePrice = { ...(priceMin !== undefined ? { gte: priceMin } : {}), ...(priceMax !== undefined ? { lte: priceMax } : {}) }
    }
    cacheWhere.deletedAt = showDeleted ? { not: null } : null
  }

  const orderBy: any = (() => {
    switch (sort) {
      case 'created':
        return { createdAt: 'desc' }
      case 'sku':
        return { sku: 'asc' }
      case 'name':
        return { name: 'asc' }
      case 'price-asc':
        return { basePrice: 'asc' }
      case 'price-desc':
        return { basePrice: 'desc' }
      case 'stock-asc':
        return { totalStock: 'asc' }
      case 'stock-desc':
        return { totalStock: 'desc' }
      // U.26 — derived-column sorting via Prisma's relation _count.
      // The grid already shows photoCount / channelCount /
      // variantCount per row; without server-side sort an
      // operator click-sorted the visible 100-row page instead
      // of the full filtered catalog, which made "show me the
      // worst" queries impossible past the page boundary.
      //
      // Completeness sort isn't here — it's a CASE-expression
      // sum over 6 fields, which Prisma's orderBy doesn't
      // express natively. Lands in a follow-up using $queryRaw
      // for the order then findMany for the data.
      case 'photos-asc':
        return { images: { _count: 'asc' } }
      case 'photos-desc':
        return { images: { _count: 'desc' } }
      case 'channels-asc':
        return { channelListings: { _count: 'asc' } }
      case 'channels-desc':
        return { channelListings: { _count: 'desc' } }
      case 'variants-asc':
        return { variations: { _count: 'asc' } }
      case 'variants-desc':
        return { variations: { _count: 'desc' } }
      case 'completeness-asc':
      case 'completeness-desc':
        // F.5 / U.29 — completeness is a CASE-expression sum of
        // 6 binary checks (name / brand / productType / photos /
        // channels / tags). Prisma's orderBy can't express that.
        // Handled below: a separate prefetch pass scores every
        // matching row in JS, then we slice to the page and use
        // the resulting id list as the sort key. Returning
        // updatedAt here is just a placeholder — the real sort
        // is applied via where: { id: { in: <sortedSliceIds> } }
        // and a JS re-order after the findMany returns.
        return { updatedAt: 'desc' }
      case 'updated':
      default:
        return { updatedAt: 'desc' }
    }
  })()
  // The roll-up predicates last, over everything the scope already admits.
  const stockActive = stockPredicate.levels.length > 0 || stockPredicate.min !== undefined || stockPredicate.max !== undefined
  if (stockActive) await restrictToStock(where, cacheWhere, useCache, stockPredicate)
  if (fulfillmentList.length > 0) await restrictToFulfilment(where, cacheWhere, useCache, fulfillmentList)

  const languageIds = await restrictCatalogLanguage(q, where)
  if (languageIds !== null) {
    where.AND = [...(where.AND ?? []), { id: { in: languageIds } }]
    cacheWhere.AND = [...(cacheWhere.AND ?? []), { id: { in: languageIds } }]
  }

  // VT.1b (VX §11.4) — the Variation mapping dimension, narrowed the same way and in the same place as the language
  // one: bounded by the ids the scope already admits, and applied to BOTH predicates so the cached read cannot answer
  // wider than the live one.
  if (q.variationMapping !== undefined && String(q.variationMapping).trim() !== '') {
    const { restrictVariationMapping } = await import('../pim/variation-mapping-filter.js')
    const candidates = await prisma.product.findMany({
      where: languageIds !== null ? { AND: [where, { id: { in: languageIds } }] } : where,
      select: { id: true },
    })
    const variationIds = await restrictVariationMapping(q.variationMapping, candidates.map(row => row.id))
    if (variationIds !== null) {
      where.AND = [...(where.AND ?? []), { id: { in: variationIds } }]
      cacheWhere.AND = [...(cacheWhere.AND ?? []), { id: { in: variationIds } }]
    }
  }
  return { page, limit, where, cacheWhere, useCache, orderBy, sort, stockLevel, includeCoverage, includeTags, includeSales, salesDays }
}

export async function listProducts(q: ProductListQuery, opts: ListProductsOptions = {}): Promise<ListProductsResult> {
  const { page, limit, where, cacheWhere, useCache, orderBy, sort, stockLevel, includeCoverage, includeTags, includeSales, salesDays } = await resolveProductsScope(q)

  // W5.4 — Multi-column sort. When `sorts=` is present + parses
  // to at least one valid pair, it overrides the single-sort
  // orderBy above. Field mapping mirrors the single-sort switch
  // for consistency.
  const sortsRaw = (q.sorts ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  type Dir = 'asc' | 'desc'
  const SORT_FIELD_MAP: Record<string, (dir: Dir) => any> = {
    sku:         (dir) => ({ sku: dir }),
    name:        (dir) => ({ name: dir }),
    basePrice:   (dir) => ({ basePrice: dir }),
    price:       (dir) => ({ basePrice: dir }), // alias
    totalStock:  (dir) => ({ totalStock: dir }),
    stock:       (dir) => ({ totalStock: dir }), // alias
    status:      (dir) => ({ status: dir }),
    brand:       (dir) => ({ brand: dir }),
    productType: (dir) => ({ productType: dir }),
    updated:     (dir) => ({ updatedAt: dir }),
    updatedAt:   (dir) => ({ updatedAt: dir }),
    created:     (dir) => ({ createdAt: dir }),
    createdAt:   (dir) => ({ createdAt: dir }),
    photos:      (dir) => ({ images: { _count: dir } }),
    channels:    (dir) => ({ channelListings: { _count: dir } }),
    variants:    (dir) => ({ variations: { _count: dir } }),
  }
  const multiOrderBy: any[] = []
  for (const pair of sortsRaw) {
    const [field, dirRaw] = pair.split(':')
    const dir: Dir = dirRaw === 'desc' ? 'desc' : 'asc'
    const mapper = SORT_FIELD_MAP[field?.trim()]
    if (!mapper) continue // unknown field — silently drop
    multiOrderBy.push(mapper(dir))
  }

  // ES.3 — Cache-native sort map. Counts are stored as columns
  // so no _count magic needed — direct column sort is faster.
  const CACHE_SORT_MAP: Record<string, (dir: Dir) => any> = {
    sku: (dir) => ({ sku: dir }),
    name: (dir) => ({ name: dir }),
    basePrice: (dir) => ({ basePrice: dir }),
    price: (dir) => ({ basePrice: dir }),
    totalStock: (dir) => ({ totalStock: dir }),
    stock: (dir) => ({ totalStock: dir }),
    status: (dir) => ({ status: dir }),
    brand: (dir) => ({ brand: dir }),
    productType: (dir) => ({ productType: dir }),
    updated: (dir) => ({ updatedAt: dir }),
    updatedAt: (dir) => ({ updatedAt: dir }),
    created: (dir) => ({ createdAt: dir }),
    createdAt: (dir) => ({ createdAt: dir }),
    photos: (dir) => ({ photoCount: dir }),
    channels: (dir) => ({ channelCount: dir }),
    variants: (dir) => ({ variantCount: dir }),
  }
  const cacheSingleOrderBy: any = (() => {
    switch (sort) {
      case 'created': return { createdAt: 'desc' }
      case 'sku': return { sku: 'asc' }
      case 'name': return { name: 'asc' }
      case 'price-asc': return { basePrice: 'asc' }
      case 'price-desc': return { basePrice: 'desc' }
      case 'stock-asc': return { totalStock: 'asc' }
      case 'stock-desc': return { totalStock: 'desc' }
      case 'photos-asc': return { photoCount: 'asc' }
      case 'photos-desc': return { photoCount: 'desc' }
      case 'channels-asc': return { channelCount: 'asc' }
      case 'channels-desc': return { channelCount: 'desc' }
      case 'variants-asc': return { variantCount: 'asc' }
      case 'variants-desc': return { variantCount: 'desc' }
      default: return { updatedAt: 'desc' }
    }
  })()
  const cacheMultiOrderBy: any[] = []
  for (const pair of sortsRaw) {
    const [field, dirRaw] = pair.split(':')
    const dir: Dir = dirRaw === 'desc' ? 'desc' : 'asc'
    const cacheMapper = CACHE_SORT_MAP[field?.trim()]
    if (!cacheMapper) continue
    cacheMultiOrderBy.push(cacheMapper(dir))
  }
  const effectiveCacheOrderBy = cacheMultiOrderBy.length > 0 ? cacheMultiOrderBy : cacheSingleOrderBy

  // U.29 — completeness sort prefetch. Score = number of
  // "passes" across 6 hygiene checks; lower score = more
  // missing. Sorting ascending surfaces "what needs work";
  // descending shows the cleanest rows first.
  //
  // Tradeoff: we fetch every matching id+score before slicing,
  // not just the page. On Xavia's 279-row catalog that's
  // negligible (a single _count rollup query under 50ms). At
  // larger catalogs this would need a materialized
  // `completenessScore Int` column updated on PATCH. Comment
  // calls out the threshold so the next operator hitting the
  // wall knows the next step.
  let preorderedIds: string[] | null = null
  if (sort === 'completeness-asc' || sort === 'completeness-desc') {
    const direction = sort === 'completeness-asc' ? 1 : -1
    const start = (page - 1) * limit

    if (useCache) {
      // ES.3 — cache path: hygiene flags + counts are columns, no _count join.
      const candidates = await prisma.productReadCache.findMany({
        where: cacheWhere,
        select: {
          id: true,
          name: true,
          hasBrand: true,
          hasPhotos: true,
          productType: true,
          channelCount: true,
        },
      })
      const scored = candidates.map((p) => {
        const score = [
          !!(p.name && p.name.trim().length > 0 && p.name !== 'Untitled product'),
          p.hasBrand,
          !!p.productType,
          p.hasPhotos,
          p.channelCount > 0,
        ].reduce((n, ok) => n + (ok ? 1 : 0), 0)
        return { id: p.id, score }
      })
      scored.sort((a, b) => (a.score - b.score) * direction)
      preorderedIds = scored.slice(start, start + limit).map((s) => s.id)
    } else {
      const candidates = await prisma.product.findMany({
        where,
        select: {
          id: true,
          name: true,
          brand: true,
          productType: true,
          _count: { select: { images: true, channelListings: true } },
        },
      })
      const scored = candidates.map((p) => {
        const checks = [
          !!(p.name && p.name.trim().length > 0 && p.name !== 'Untitled product'),
          !!p.brand,
          !!p.productType,
          (p._count?.images ?? 0) > 0,
          (p._count?.channelListings ?? 0) > 0,
        ]
        const score = checks.reduce((n, ok) => n + (ok ? 1 : 0), 0)
        return { id: p.id, score }
      })
      scored.sort((a, b) => (a.score - b.score) * direction)
      preorderedIds = scored.slice(start, start + limit).map((s) => s.id)
    }
  }

  // PN.1 — Sales and Units are a windowed roll-up of orders, not a column, so Prisma has
  // nothing to ORDER BY. The filters still decide WHO is in the list (the same `where` as every
  // other sort, so the two cannot disagree); Postgres then does the roll-up, the ordering and
  // the page slice in one statement over that id set. Nothing is sorted in JavaScript, and the
  // window stays a request parameter — a precomputed column would freeze it. A child's orders
  // land on its parent, exactly as the cells are rendered. Ties break on name, then id, so
  // paging is stable. Every requested sort key retains its priority.
  const metricFields = new Set(['sales', 'units', 'totalStock', 'stock'])
  const metricSorts = sortsRaw.length ? sortsRaw : sort === 'stock-asc' ? ['stock:asc'] : sort === 'stock-desc' ? ['stock:desc'] : []
  if (preorderedIds === null && metricSorts.some(pair => metricFields.has(pair.split(':')[0]))) {
    const candidates: Array<{ id: string }> = useCache
      ? await prisma.productReadCache.findMany({ where: cacheWhere, select: { id: true } })
      : await prisma.product.findMany({ where, select: { id: true } })
    const ids = candidates.map(c => c.id)
    const until = q.asOf ?? new Date()
    const since = new Date(until.getTime() - salesDays * 86_400_000)
    const fields: Record<string, Prisma.Sql> = {
      sales: Prisma.sql`s."revenueCents"`, units: Prisma.sql`s.units`, totalStock: Prisma.sql`st.qty`, stock: Prisma.sql`st.qty`,
      sku: Prisma.sql`p.sku`, name: Prisma.sql`p.name`, brand: Prisma.sql`p.brand`, status: Prisma.sql`p.status`,
      productType: Prisma.sql`p."productType"`, basePrice: Prisma.sql`p."basePrice"`, price: Prisma.sql`p."basePrice"`,
      updatedAt: Prisma.sql`p."updatedAt"`, updated: Prisma.sql`p."updatedAt"`, createdAt: Prisma.sql`p."createdAt"`, created: Prisma.sql`p."createdAt"`,
    }
    const order = metricSorts.flatMap(pair => {
      const [field, direction] = pair.split(':')
      return fields[field] ? [Prisma.sql`${fields[field]} ${direction === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`} NULLS LAST`] : []
    })
    const ordered = ids.length ? await prisma.$queryRaw<Array<{ id: string }>>`
      WITH ${stockRollupCte(ids)}, ${salesRollupCte(ids, since, until)}
      SELECT p.id FROM "Product" p JOIN stockq st ON st.id = p.id JOIN salesq s ON s.id = p.id
      ORDER BY ${Prisma.join(order, ', ')}, p.name ASC, p.id ASC
      LIMIT ${limit} OFFSET ${(page - 1) * limit}
    ` : []
    preorderedIds = ordered.map(row => row.id)
  }

  if (q.language && q.languageSort) preorderedIds = await orderCatalogLanguage(q, where, (page - 1) * limit, limit)

  // Phase 10b — short-circuit with 304 when nothing has changed.
  // /products grid polls every 30s + on visibility-change; without
  // ETag every poll re-runs the heavy product list with relations.
  const { etag, count: etagCount, maxUpdatedAtMs } = await listEtag(prisma, {
    model: 'product',
    where,
    filterContext: {
      page,
      limit,
      sort: q.sort,
      sorts: q.sorts,
      includeSales,
      salesDays,
      language: q.language, languageSort: q.languageSort,
      includeCoverage,
      includeTags,
      parentId: q.parentId ?? null,
    },
  })
  // Orders and stock can change without touching Product.updatedAt.
  if (!q.language && !includeSales && opts.etagMatches?.(etag)) {
    return { status: 304 as const, etag }
  }

  // U.29 / PN.1 — when sorting by completeness or sales, the page slice already
  // resolved into preorderedIds; the findMany targets
  // those ids directly (no take/skip; the slice owned that).
  // The rows of this page first, by their ids alone, then what each row shows. In one query PostgreSQL counted photos, listings
  // and sizes of the WHOLE table once for every row that a filter admits: a price from 20 to 60 took 35 seconds with 5,000
  // products (measured 24 December 2026). The id decides between two equal values, so no product stands on two pages.
  if (preorderedIds === null && !useCache) {
    const order = multiOrderBy.length > 0 ? multiOrderBy : [orderBy]
    preorderedIds = (await prisma.product.findMany({ where, orderBy: [...order, { id: 'asc' }], take: limit, skip: (page - 1) * limit, select: { id: true } })).map((row) => row.id)
  }
  const preordered = preorderedIds !== null
  const effectiveWhere: any = preordered
    ? { id: { in: preorderedIds } }
    : where
  const effectiveTake = preordered ? undefined : limit
  const effectiveSkip = preordered ? undefined : (page - 1) * limit
  // W5.4 — multi-sort overrides legacy single-sort when present.
  // The pre-ordered path (completeness, sales: prefetch + post-sort) ignores
  // both because it's IN-list-driven; multi-sort here is the
  // preferred Prisma-native path for everything else.
  const effectiveOrderBy = preordered
    ? undefined
    : multiOrderBy.length > 0
      ? multiOrderBy
      : orderBy

  // ES.3 — cache-aware effective where/orderBy for cache path.
  const effectiveCacheWhere: any = preordered
    ? { id: { in: preorderedIds } }
    : cacheWhere

  const rawProductsPromise: Promise<any[]> = useCache
    ? prisma.productReadCache.findMany({
        where: effectiveCacheWhere,
        orderBy: preordered ? undefined : effectiveCacheOrderBy,
        take: effectiveTake,
        skip: effectiveSkip,
      })
    : prisma.product.findMany({
          where: preordered ? { id: { in: preorderedIds } } : where,
          orderBy: effectiveOrderBy,
          take: effectiveTake,
          skip: effectiveSkip,
          select: {
            id: true,
            sku: true,
            name: true,
            brand: true,
            basePrice: true,
            totalStock: true,
            lowStockThreshold: true,
            status: true,
            syncChannels: true,
            updatedAt: true,
            createdAt: true,
            isParent: true,
            parentId: true,
            productType: true,
            fulfillmentMethod: true,
            family: { select: { id: true, code: true, label: true } },
            workflowStage: {
              select: {
                id: true,
                code: true,
                label: true,
                isPublishable: true,
                isTerminal: true,
                workflow: { select: { id: true, code: true, label: true } },
              },
            },
            version: true,
            images: {
              where: { mediaType: 'IMAGE' },
              select: FACE_IMAGE_SELECT,
              orderBy: FACE_IMAGE_ORDER_BY,
            },
            children: {
              where: { deletedAt: null, images: { some: { mediaType: 'IMAGE' } } },
              orderBy: { sku: 'asc' }, take: 1,
              select: { images: { where: { mediaType: 'IMAGE' }, select: FACE_IMAGE_SELECT, orderBy: FACE_IMAGE_ORDER_BY } },
            },
            _count: {
              select: { images: { where: { mediaType: 'IMAGE' } }, channelListings: true, variations: true, children: { where: { deletedAt: null } } },
            },
            ...(includeCoverage
              ? {
                  channelListings: {
                    select: {
                      channel: true,
                      marketplace: true,
                      listingStatus: true,
                      lastSyncStatus: true,
                      isPublished: true,
                    },
                  },
                }
              : {}),
          },
        })

  // Stats reflect the FILTERED set — the same counts a grouped level reports for its scope.
  let admitted: string[] | undefined
  const statsPromise = includeSales && !useCache ? numbersOfScope(where).then(({ ids, tuple }) => { admitted = ids; return tuple }) : includeSales ? countStatsTuple({ where, cacheWhere, useCache }) : cachedStatsTuple({ where, cacheWhere, useCache, revision: `${etagCount}:${maxUpdatedAtMs}` })

  const [rawProducts, total, statsRows] = await Promise.all([
    rawProductsPromise,
    Promise.resolve(etagCount),
    statsPromise,
  ])

  // U.29 / PN.1 — when a pre-ordered sort is active, re-order to match the
  // prefetched id sequence (IN-list doesn't preserve order).
  let sortedRawProducts = rawProducts
  if (preorderedIds) {
    const byId = new Map(rawProducts.map((p: any) => [p.id, p]))
    sortedRawProducts = preorderedIds
      .map((id) => byId.get(id))
      .filter((p): p is (typeof rawProducts)[number] => !!p)
  }

  // Optional tag rollup — single grouped query, fan out client-side
  let tagsByProduct: Map<string, Array<{ id: string; name: string; color: string | null }>> = new Map()
  if (includeTags) {
    const productIds = sortedRawProducts.map((p) => p.id)
    const rows = await prisma.productTag.findMany({
      where: { productId: { in: productIds } },
      orderBy: { tag: { name: 'asc' } },
      select: {
        productId: true,
        tag: { select: { id: true, name: true, color: true, icon: true } },
      },
    })
    for (const r of rows) {
      const arr = tagsByProduct.get(r.productId) ?? []
      arr.push(r.tag)
      tagsByProduct.set(r.productId, arr)
    }
  }

  // Fulfillment derivation (offers > stock locations > Product.fulfillmentMethod).
  // Two cheap side queries on the page's product ids; overlay live signal
  // on top of whatever raw value the cache or direct path returned.
  const pageProductIds = sortedRawProducts.map((p) => p.id)
  const offersByProduct = new Map<string, Set<'FBA' | 'FBM'>>()
  /** fba / non: the fulfilment-method derivation's inputs; fbm: own WAREHOUSE only, the FBM number shown (W1-9). */
  const stockByProduct = new Map<string, { fba: number; non: number; fbm: number }>()
  /** Available per row: the product's own StockLevels plus every variation's. */
  let rollupByProduct = new Map<string, number>()
  const salesByProduct = new Map<string, { units: number; revenueCents: number | null }>()
  /** Shared stock step 5 — the pool a row sells from (a parent: its pooled variations added up). */
  const poolByProduct = new Map<string, PoolSourceSummary>()
  /** Sharing studio step 2 — the business a row follows, and the businesses that follow it (the Source column). */
  let sharingByProduct = new Map<string, import('../assortment/product-sharing.service.js').ProductSharingSummary>()
  let salesUnattributed: Array<{ channel: string; orders: number; units: number; revenueCents: number }> = []
  if (pageProductIds.length > 0) {
    // Stock lives on the child (variation) products — a parent owns none
    // directly — so a parent's Available total is the sum across its
    // children. Pull the children of any parents on this page so their
    // stock can be rolled up onto the parent row.
    const childRows = await prisma.product.findMany({
      where: { parentId: { in: pageProductIds }, deletedAt: null },
      select: { id: true, parentId: true },
    })
    const childToParent = new Map<string, string>(
      childRows.map((c) => [c.id, c.parentId as string]),
    )
    const stockIds = [...pageProductIds, ...childRows.map((c) => c.id)]

    const [offerRows, stockRows] = await Promise.all([
      prisma.offer.findMany({
        where: {
          isActive: true,
          channelListing: { productId: { in: pageProductIds } },
        },
        select: {
          fulfillmentMethod: true,
          channelListing: { select: { productId: true } },
        },
      }),
      prisma.stockLevel.findMany({
        where: { productId: { in: stockIds } },
        select: {
          productId: true,
          available: true,
          location: { select: { type: true } },
        },
      }),
    ])
    for (const o of offerRows) {
      const pid = o.channelListing.productId
      const s = offersByProduct.get(pid) ?? new Set<'FBA' | 'FBM'>()
      s.add(o.fulfillmentMethod as 'FBA' | 'FBM')
      offersByProduct.set(pid, s)
    }
    for (const s of stockRows) {
      // A child's stock rolls up to its parent's row; a standalone /
      // top-level product's own stock stays on itself.
      const ownerId = childToParent.get(s.productId) ?? s.productId
      const cur = stockByProduct.get(ownerId) ?? { fba: 0, non: 0, fbm: 0 }
      if (s.location.type === 'AMAZON_FBA') cur.fba += s.available
      else cur.non += s.available
      // Owner D2 (W1-9): FBM = own WAREHOUSE; a channel mirror (Shopify location) is the channel's number.
      if (s.location.type === 'WAREHOUSE') cur.fbm += s.available
      stockByProduct.set(ownerId, cur)
    }
    rollupByProduct = foldStockRollup(stockRows, childToParent)

    sharingByProduct = await (await import('../assortment/product-sharing.service.js')).sharingByProducts(pageProductIds)

    // Shared stock step 5 — beside the own numbers, never added to them (a product uses one source).
    const pools = await loadPoolSources(prisma, stockIds)
    if (pools.size > 0) {
      const childrenOf = new Map<string, string[]>()
      for (const [child, parent] of childToParent) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), child])
      for (const id of pageProductIds) {
        const own = pools.get(id)
        const summary = own ? { ...own, products: 1 } : summarizePoolSources(childrenOf.get(id) ?? [], pools)
        if (summary) poolByProduct.set(id, summary)
      }
    }

    if (includeSales) {
      const until = q.asOf ?? new Date()
      const since = new Date(until.getTime() - salesDays * 86_400_000)
      const salesRows = await prisma.$queryRaw<Array<{ id: string; units: bigint | number; revenueCents: bigint | number | null }>>`
        WITH ${salesRollupCte(pageProductIds, since, until)} SELECT * FROM salesq
      `
      for (const r of salesRows) salesByProduct.set(r.id, {
        units: Number(r.units), revenueCents: r.revenueCents == null ? null : Number(r.revenueCents),
      })

      // Revenue the column CANNOT show, reported rather than dropped. An order line with no
      // productId is a real sale that no product row can carry — measured over 90 days:
      // €840.00 on Amazon and €109.95 on eBay, ~1.9% of the window. Without this the column
      // simply under-reports and looks precise while doing it, which is worse than a gap you
      // can see. Per-channel because the reason differs by channel and the fix does too.
      const orphanRows = await prisma.$queryRaw<
        Array<{ channel: string; orders: bigint | number; units: bigint | number; revenueCents: bigint | number }>
      >`
        SELECT o.channel::text AS channel,
               COUNT(DISTINCT o.id)::bigint AS orders,
               SUM(oi.quantity)::bigint AS units,
               ROUND(SUM(${lineValueSql('o', 'oi')}) * 100)::bigint AS "revenueCents"
        FROM "OrderItem" oi
        JOIN "Order" o ON o.id = oi."orderId"
        WHERE oi."productId" IS NULL
          AND ${orderInSalesWindow(since, until)}
          AND COALESCE(o."currencyCode", 'EUR') = 'EUR'
        GROUP BY 1
      `
      salesUnattributed = orphanRows.map((r) => ({
        channel: r.channel,
        orders: Number(r.orders ?? 0),
        units: Number(r.units ?? 0),
        revenueCents: Number(r.revenueCents ?? 0),
      }))
    }
  }

  // P-RT.5 — OutboundSyncQueue rollup per product. Gated on
  // includeCoverage to keep the lightweight default fetch cheap;
  // the grid's "sync-status" column is opt-in. One findMany
  // bounded by the page's productIds; in-memory aggregation
  // picks the most-urgent state per product. State precedence:
  //   dead > failed (retrying) > pending > succeeded.
  // syncedAt is the most-recent successful sync across channels —
  // drives the "Synced Nm ago" copy when no in-flight work.
  const syncQueueByProduct = new Map<
    string,
    {
      pending: number
      failed: number
      dead: number
      syncedAt: string | null
      mostUrgentChannel: string | null
      mostUrgentStatus: 'PENDING' | 'FAILED' | 'DEAD' | 'SYNCED' | null
    }
  >()
  if (includeCoverage && pageProductIds.length > 0) {
    const queueRows = await prisma.outboundSyncQueue.findMany({
      where: { productId: { in: pageProductIds } },
      select: {
        productId: true,
        targetChannel: true,
        syncStatus: true,
        syncedAt: true,
        isDead: true,
        updatedAt: true,
      },
      // Newest-first so the per-product fold sees recent rows
      // before older retries when picking mostUrgentChannel.
      orderBy: { updatedAt: 'desc' },
    })
    for (const r of queueRows) {
      if (!r.productId) continue
      const cur = syncQueueByProduct.get(r.productId) ?? {
        pending: 0, failed: 0, dead: 0,
        syncedAt: null,
        mostUrgentChannel: null,
        mostUrgentStatus: null,
      }
      const isPending = r.syncStatus === 'PENDING'
      const isFailed = r.syncStatus === 'FAILED' && !r.isDead
      // OutboundSyncStatus enum value is SUCCESS (not SUCCEEDED).
      const isSucceeded = r.syncStatus === 'SUCCESS'
      if (r.isDead) cur.dead++
      else if (isFailed) cur.failed++
      else if (isPending) cur.pending++
      if (isSucceeded && r.syncedAt) {
        const candidate = r.syncedAt.toISOString()
        if (!cur.syncedAt || candidate > cur.syncedAt) cur.syncedAt = candidate
      }
      // Pick mostUrgentChannel/Status by precedence. Once we've
      // picked DEAD we don't downgrade; on FAILED we don't downgrade
      // to PENDING; PENDING only loses to FAILED/DEAD.
      const rank = (s: typeof cur.mostUrgentStatus): number =>
        s === 'DEAD' ? 3 : s === 'FAILED' ? 2 : s === 'PENDING' ? 1 : s === 'SYNCED' ? 0 : -1
      const candidateStatus: typeof cur.mostUrgentStatus =
        r.isDead ? 'DEAD' :
        isFailed ? 'FAILED' :
        isPending ? 'PENDING' :
        isSucceeded ? 'SYNCED' : null
      if (candidateStatus && rank(candidateStatus) > rank(cur.mostUrgentStatus)) {
        cur.mostUrgentStatus = candidateStatus
        cur.mostUrgentChannel = r.targetChannel
      }
      syncQueueByProduct.set(r.productId, cur)
    }
  }

  // ES.3 — transform either a ProductReadCache row or a full Prisma
  // Product row into the canonical ProductRow shape.
  const products = sortedRawProducts.map((p: any) => {
    let coverage: Record<string, { live: number; draft: number; error: number; total: number }> | null = null

    const stockBuckets = stockByProduct.get(p.id) ?? { fba: 0, non: 0, fbm: 0 }
    const derivedFulfillment = deriveFulfillmentMethod({
      offerMethods: offersByProduct.get(p.id),
      stock: stockBuckets,
      fallback: (p.fulfillmentMethod ?? null) as 'FBA' | 'FBM' | null,
    })

    if (useCache) {
      // Cache path: counts + family + workflowStage are pre-built columns/JSON.
      if (includeCoverage && p.coverageJson) {
        coverage = p.coverageJson as typeof coverage
      }
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        brand: p.brand,
        basePrice: p.basePrice != null ? Number(p.basePrice) : null,
        // AVAILABLE is the ROLL-UP, never the stale column (see `stockRollupCte` above). Filters,
        // sorting, the KPI counts and the group totals were moved onto it on 2026-08-28; the ROW's own
        // field was left behind, so `totalStock` still answered 0 for a family holding hundreds.
        // These buckets are the same StockLevel sum the CTE computes — self plus EVERY variation, not
        // the ten the page previews — so the number agrees with the cell, the sort and the export.
        totalStock: rollupByProduct.get(p.id) ?? 0,
        lowStockThreshold: p.lowStockThreshold,
        status: p.status,
        syncChannels: p.syncChannels,
        updatedAt: p.updatedAt,
        createdAt: p.createdAt,
        isParent: !p.parentId && (p.isParent || (useCache ? p.childCount : p._count?.children) > 0),
        parentId: p.parentId,
        productType: p.productType,
        fulfillmentMethod: derivedFulfillment,
        fbaStock: stockBuckets.fba,
        fbmStock: stockBuckets.fbm,
        poolSource: poolByProduct.get(p.id) ?? null,
        sharing: sharingByProduct.get(p.id) ?? null,
        family: (p.familyJson as any) ?? null,
        workflowStage: (p.workflowStageJson as any) ?? null,
        version: p.version,
        imageUrl: p.imageUrl ?? null,
        amazonAsin: null,
        photoCount: p.photoCount,
        channelCount: p.channelCount,
        variantCount: p.variantCount,
        childCount: p.childCount,
        driftCount: (p as any).driftCount ?? 0,
        // Same field on BOTH response paths. This branch returns its own object literal, so
        // adding `sales` only to the live-query branch below would leave it `undefined`
        // whenever the read cache serves the page — the column would render empty on a
        // cache hit and fill on a miss, which is the hardest kind of bug to reproduce.
        // `salesByProduct` is folded before the branch, so it is in scope for both.
        sales: includeSales
          ? { ...(salesByProduct.get(p.id) ?? { units: 0, revenueCents: 0 }), days: salesDays }
          : null,
        coverage,
        // P-RT.5 — outbound queue rollup. Null when includeCoverage
        // is false; populated map miss = empty state (no queue rows
        // for this product).
        syncQueue: includeCoverage
          ? (syncQueueByProduct.get(p.id) ?? {
              pending: 0, failed: 0, dead: 0,
              syncedAt: null, mostUrgentChannel: null, mostUrgentStatus: null,
            })
          : null,
        tags: includeTags ? (tagsByProduct.get(p.id) ?? []) : undefined,
      }
    }

    // Direct Prisma path (unchanged original transform).
    const photoCount = p._count?.images ?? 0
    if (includeCoverage && Array.isArray(p.channelListings)) {
      coverage = {}
      for (const cl of p.channelListings) {
        const c = (coverage[cl.channel] ??= { live: 0, draft: 0, error: 0, total: 0 })
        c.total++
        if (cl.listingStatus === 'ACTIVE' && cl.isPublished) c.live++
        else if (cl.listingStatus === 'ERROR' || cl.lastSyncStatus === 'FAILED') c.error++
        else c.draft++
      }
    }
    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      brand: p.brand,
      basePrice: p.basePrice != null ? Number(p.basePrice) : null,
      // AVAILABLE is the ROLL-UP, never the stale column (see `stockRollupCte` above). Filters,
      // sorting, the KPI counts and the group totals were moved onto it on 2026-08-28; the ROW's own
      // field was left behind, so `totalStock` still answered 0 for a family holding hundreds.
      // These buckets are the same StockLevel sum the CTE computes — self plus EVERY variation, not
      // the ten the page previews — so the number agrees with the cell, the sort and the export.
      totalStock: rollupByProduct.get(p.id) ?? 0,
      lowStockThreshold: p.lowStockThreshold,
      status: p.status,
      syncChannels: p.syncChannels,
      updatedAt: p.updatedAt,
      createdAt: p.createdAt,
      isParent: !p.parentId && (p.isParent || (useCache ? p.childCount : p._count?.children) > 0),
      parentId: p.parentId,
      productType: p.productType,
      fulfillmentMethod: derivedFulfillment,
      fbaStock: stockBuckets.fba,
      fbmStock: stockBuckets.fbm,
      poolSource: poolByProduct.get(p.id) ?? null,
      sharing: sharingByProduct.get(p.id) ?? null,
      family: p.family ?? null,
      workflowStage: p.workflowStage ?? null,
      version: p.version,
      imageUrl: pickFaceImage(p.images ?? []) ?? pickFaceImage(p.children?.[0]?.images ?? []),
      amazonAsin: p.amazonAsin ?? null,
      photoCount,
      channelCount: p._count?.channelListings ?? 0,
      variantCount: p._count?.variations ?? 0,
      childCount: p._count?.children ?? 0,
      // `null` when not requested, so a consumer can tell "not asked" from "asked, none" —
      // a zero would read as a measured no-sales. `days` travels with the figures so the
      // column can label its own window instead of assuming one.
      sales: includeSales
        ? { ...(salesByProduct.get(p.id) ?? { units: 0, revenueCents: 0 }), days: salesDays }
        : null,
      coverage,
      // P-RT.5 — see cache path above for shape rationale.
      syncQueue: includeCoverage
        ? (syncQueueByProduct.get(p.id) ?? {
            pending: 0, failed: 0, dead: 0,
            syncedAt: null, mostUrgentChannel: null, mostUrgentStatus: null,
          })
        : null,
      tags: includeTags ? (tagsByProduct.get(p.id) ?? []) : undefined,
    }
  })

  if (q.language) {
    const content = await catalogLanguageValues(products.map(product => product.id), q.language)
    for (const product of products) Object.assign(product, { languageContent: content.get(product.id) ?? null })
  }

  const body = {
    products,
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    // Per-channel revenue in the window that no product row can carry. `null` when sales
    // were not requested; `[]` when every line attributed cleanly.
    salesUnattributed: includeSales ? salesUnattributed : null,
    stats: {
      total: statsRows[0],
      active: statsRows[1],
      draft: statsRows[2],
      inStock: statsRows[3],
      outOfStock: statsRows[4],
    },
  }
  return { status: 200 as const, etag, body, ...(admitted ? { admitted } : {}) }
}
