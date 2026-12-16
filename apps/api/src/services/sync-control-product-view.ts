/**
 * SCV.1 — product-first Sync Control aggregation.
 *
 * Pure presentation reducer: folds a product's per-listing SyncControl rows
 * (each already derived by resolveIntendedQuantity / resolveMembershipIntended)
 * into ONE product-level rollup — mode distribution, FBA presence, drift count,
 * routed-location union. No DB, no derivation of its own, so it is unit-tested
 * in isolation and can never disagree with the engine.
 */

/** Minimal shape the rollup needs from a computed SyncControl row. */
export interface SyncRowLike {
  channel: string
  /** 'FOLLOW' | 'PINNED' | 'PAUSED' | 'PAUSED_POLICY' | 'UNCOUNTED' | 'FBA' | 'EXCLUDED' */
  mode: string
  intendedQty: number | null
  liveQty: number | null
  buffer: number
  routedLocations: string[]
}

export interface ProductSyncRollup {
  /** Number of controllable rows (listings + shared memberships) for the product. */
  listings: number
  /** Distinct channels the product is on, sorted. */
  channels: string[]
  /** Count per mode, e.g. { FOLLOW: 4, PINNED: 1 }. */
  modeCounts: Record<string, number>
  /** The single mode when uniform; otherwise the most common NON-FBA mode
   *  (falls back to the most common mode overall if every row is FBA). */
  dominantMode: string | null
  /** True when every row shares one mode. */
  uniform: boolean
  /** True when any row is Amazon-managed (FBA) — surfaces the untouchable badge. */
  hasFba: boolean
  /** Largest per-listing buffer across the product. */
  maxBuffer: number
  /** Union of routed locations across FOLLOW rows, sorted. */
  routedLocations: string[]
  /** Rows whose live quantity differs from intended (both known) — live drift. */
  driftCount: number
}

/**
 * Fold a product's rows into its rollup. Drift compares live vs intended only
 * where BOTH are known (FOLLOW/PINNED rows carry an intended; FBA/UNCOUNTED/
 * PAUSED do not, so they never count as drift).
 */
export function summarizeProductSync(rows: SyncRowLike[]): ProductSyncRollup {
  const modeCounts: Record<string, number> = {}
  const channels = new Set<string>()
  const routed = new Set<string>()
  let hasFba = false
  let maxBuffer = 0
  let driftCount = 0

  for (const r of rows) {
    modeCounts[r.mode] = (modeCounts[r.mode] ?? 0) + 1
    channels.add(r.channel)
    for (const loc of r.routedLocations) routed.add(loc)
    if (r.mode === 'FBA') hasFba = true
    if (r.buffer > maxBuffer) maxBuffer = r.buffer
    if (r.intendedQty != null && r.liveQty != null && r.intendedQty !== r.liveQty) driftCount++
  }

  const modes = Object.keys(modeCounts)
  const uniform = modes.length === 1
  let dominantMode: string | null = null
  if (rows.length > 0) {
    const nonFba = modes.filter((m) => m !== 'FBA')
    const pool = nonFba.length > 0 ? nonFba : modes
    dominantMode = pool.reduce((best, m) => (modeCounts[m] > (modeCounts[best] ?? 0) ? m : best), pool[0])
  }

  return {
    listings: rows.length,
    channels: [...channels].sort(),
    modeCounts,
    dominantMode,
    uniform,
    hasFba,
    maxBuffer,
    routedLocations: [...routed].sort(),
    driftCount,
  }
}

/**
 * A product's (or a variant's) Intended and Live: the sum over its non-FBA rows, an unknown number counted as 0. The one
 * calculation for both, so the variants of a product always add up to the product.
 */
export function sumQuantities(rows: ReadonlyArray<Pick<SyncRowLike, 'mode' | 'intendedQty' | 'liveQty'> & { amazonManaged?: true }>): { intendedTotal: number; liveTotal: number; amazonRows: number } {
  // The listings Follow, Pin, Zero & Pin and Buffer leave to Amazon (the confirm says how many). An Inactive
  // listing gets no number either, but the action counts it as Inactive.
  const amazonRows = rows.filter((r) => r.mode === 'FBA' || (r.amazonManaged && r.mode !== 'CLOSED')).length
  let intendedTotal = 0
  let liveTotal = 0
  for (const r of rows) {
    if (r.mode === 'FBA') continue
    intendedTotal += r.intendedQty ?? 0
    liveTotal += r.liveQty ?? 0
  }
  return { intendedTotal, liveTotal, amazonRows }
}

/** What a screen shows of a product beside its numbers: name, photo, variant words. */
export interface ProductFace { id: string; sku: string; name: string; imageUrl: string | null; variant: string | null }

/** One line under a product: a variant with its own listings added up. */
export interface SyncVariant extends ProductFace {
  /** The listings of the product itself, or of a duplicate folded into it: not a variant. */
  own: boolean
  /** `masterIds: [id]` reaches exactly this line's listings. False for the family's own listings: its id means the whole family. */
  actionable: boolean
  pool: number
  listingCount: number
  intendedTotal: number
  liveTotal: number
  amazonRows: number
  rollup: ProductSyncRollup
}

/**
 * The variants of one product, from the rows shown (the filters' rows when a filter is on), in the rows' order. Each
 * carries the rollup and the sums the product carries, made by the same functions.
 */
export function variantsOf<R extends SyncRowLike & { sku: string; productId: string | null }>(
  masterId: string,
  foldedIds: ReadonlySet<string>,
  rows: readonly R[],
  faceOf: (id: string) => ProductFace | undefined,
  poolOf: (id: string) => number,
): SyncVariant[] {
  const byProduct = new Map<string, R[]>()
  for (const r of rows) if (r.productId) byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r])
  // A product without variants has nothing under it: its listings are the row itself.
  if (byProduct.size === 0 || (byProduct.size === 1 && byProduct.has(masterId))) return []
  const lines = [...byProduct].map(([id, mine]): SyncVariant => {
    const face = faceOf(id)
    return {
      id, sku: face?.sku ?? mine[0]!.sku, name: face?.name ?? mine[0]!.sku, imageUrl: face?.imageUrl ?? null, variant: face?.variant ?? null,
      own: id === masterId || foldedIds.has(id),
      actionable: id !== masterId,
      pool: poolOf(id), listingCount: mine.length, ...sumQuantities(mine), rollup: summarizeProductSync(mine),
    }
  })
  return [...lines.filter((l) => !l.own), ...lines.filter((l) => l.own)]
}

/** A row's market as the Market filter names it: upper case, an eBay token without its prefix (EBAY_IT → IT). */
function filterMarketOf(rowMarketplace: string): string {
  return rowMarketplace.toUpperCase().replace(/^EBAY_/, '')
}

/** Normalize an eBay market token (EBAY_IT → IT) for filter comparison. */
export function marketMatches(rowMarketplace: string, filter: string): boolean {
  return filterMarketOf(rowMarketplace) === filter.toUpperCase()
}

/**
 * 2026-10-01 — the markets the rows are on, as the Market filter offers them: named the way `marketMatches` compares
 * them, distinct and sorted. Taken from the rows, so a market they have (GLOBAL for Shopify and Etsy, a legacy
 * DEFAULT) can never be missing from the filter, which used to be a fixed IT/DE/FR/ES/DEFAULT list.
 */
export function rowMarkets(rows: ReadonlyArray<{ marketplace: string }>): string[] {
  return [...new Set(rows.map((r) => filterMarketOf(r.marketplace ?? '')).filter(Boolean))].sort()
}

/**
 * SCV.1b — big-family threshold. A master with more than this many listed
 * variants (jackets/suits: 30–49) does NOT ship its child rows in the list
 * payload — the client shows an "Open ↗" button to the dedicated per-product
 * page instead. Keeps the 37-row overview light. Tunable via env.
 */
export const BIG_FAMILY_VARIANT_THRESHOLD = Number.parseInt(
  process.env.NEXUS_SCV_INLINE_VARIANT_MAX ?? '',
  10,
) || 20

/** True when a master's children should be TRUNCATED in the list payload. */
export function omitChildrenInList(variantCount: number, threshold = BIG_FAMILY_VARIANT_THRESHOLD): boolean {
  return variantCount > threshold
}

/**
 * SCD.2 — how many listing rows a BIG family ships inline. The row still
 * expands like every other product (owner's request); the rest live on the
 * dedicated per-product page, reachable from a line under the preview. Keeps
 * the list payload light (a 268-listing family ships 12 rows, not 268).
 */
export const INLINE_PREVIEW_ROWS = 12

/**
 * SCD.3 — the FAMILIES inside one product group.
 *
 * The owner's model: several parent listings ("families") share the SAME child
 * SKUs — e.g. GALE is sold through 5 separate eBay listings, each pooling the
 * same 20 variant SKUs. Control must be availabe per family (change one
 * family's child SKUs without pushing to every copy), so we expose the split.
 *
 * A family = one eBay listing (itemId), or one channel+market for non-shared
 * listings (an Amazon marketplace). Pure: fold the group's rows.
 */
export interface SyncFamily {
  key: string
  channel: string
  marketplace: string
  itemId: string | null
  /** SKU of the parent product that owns this listing, when known. */
  ownerSku: string | null
  listings: number
  skus: number
  modeCounts: Record<string, number>
  driftCount: number
}

export function familyKeyOf(row: { channel: string; marketplace: string; itemId?: string }): string {
  return row.itemId ? `${row.channel}:${row.marketplace}:${row.itemId}` : `${row.channel}:${row.marketplace}`
}

/** SCT.3 — the single act-on-what-you-see predicate. The /products endpoint
 *  narrows each family's displayed children with it, and POST /actions narrows
 *  a masterIds expansion with the SAME function — so a bulk action touches
 *  exactly the rows the filtered view shows, never a hidden market. (Before
 *  this, "filter Market=IT → Set Follow" silently flipped the family's DE/ES
 *  listings too — a stealth refill right after an owner zeroes them.) */
export interface SyncScope {
  channels?: string[]
  markets?: string[]
  modes?: string[]
  drift?: boolean
}

export function rowMatchesScope(
  r: { channel: string; marketplace: string; mode: string; intendedQty?: number | null; liveQty?: number | null },
  s: SyncScope,
): boolean {
  if (s.channels?.length && !s.channels.includes(r.channel)) return false
  if (s.markets?.length && !s.markets.some((m) => marketMatches(r.marketplace, m) || r.marketplace === m)) return false
  if (s.modes?.length && !s.modes.includes(r.mode)) return false
  if (s.drift && !(r.mode !== 'FBA' && r.intendedQty != null && r.liveQty != null && r.intendedQty !== r.liveQty)) return false
  return true
}

export function summarizeFamilies(
  rows: Array<SyncRowLike & { sku: string; marketplace: string; itemId?: string }>,
  ownerSkuByItemId: Map<string, string> = new Map(),
): SyncFamily[] {
  const byKey = new Map<string, SyncFamily & { _skus: Set<string> }>()
  for (const r of rows) {
    const key = familyKeyOf(r)
    let f = byKey.get(key)
    if (!f) {
      f = {
        key, channel: r.channel, marketplace: r.marketplace, itemId: r.itemId ?? null,
        ownerSku: r.itemId ? ownerSkuByItemId.get(r.itemId) ?? null : null,
        listings: 0, skus: 0, modeCounts: {}, driftCount: 0, _skus: new Set<string>(),
      }
      byKey.set(key, f)
    }
    f.listings++
    f._skus.add(r.sku)
    f.modeCounts[r.mode] = (f.modeCounts[r.mode] ?? 0) + 1
    if (r.intendedQty != null && r.liveQty != null && r.intendedQty !== r.liveQty) f.driftCount++
  }
  return [...byKey.values()]
    .map(({ _skus, ...f }) => ({ ...f, skus: _skus.size }))
    .sort((a, b) => a.channel.localeCompare(b.channel) || a.marketplace.localeCompare(b.marketplace) || (a.itemId ?? '').localeCompare(b.itemId ?? ''))
}

/**
 * SCD.1 — pure canonical-master resolution (the pool-derived grouping).
 *
 * The owner's insight, verified in the data: only PARENT skus differ between
 * duplicate copies; every copy shares the same CHILD skus via the shared
 * listing pool. So:
 *   - a master that OWNS child products is canonical → maps to itself;
 *   - a CHILDLESS master (a pure duplicate listing) folds into the canonical
 *     master whose variant products its listings pool (`canonicalMasterByItemId`).
 * A genuinely-different product shares no pool → resolves to self (never
 * wrongly merged). Deterministic, no regex/name/ASIN guessing.
 */
export function resolveCanonicalMap(
  masterIds: string[],
  mastersWithChildren: Set<string>,
  itemIdsByMaster: Map<string, string[]>,
  canonicalMasterByItemId: Map<string, string>,
  // SCD.1b — secondary fallback for a CHILDLESS, unpooled duplicate (a copy
  // whose listing isn't inventory-pooled, e.g. VENTRA-JACKET-ALT1): fold by
  // SKU stem into a same-stem canonical. Safe because a genuinely-different
  // product owns its own children (never childless), so it can never be
  // stem-merged.
  canonicalByStem?: Map<string, string>,
  stemOfMaster?: Map<string, string>,
): Map<string, string> {
  const out = new Map<string, string>()
  for (const mid of masterIds) {
    if (mastersWithChildren.has(mid)) { out.set(mid, mid); continue }
    let resolved = mid
    for (const itemId of itemIdsByMaster.get(mid) ?? []) {
      const canonical = canonicalMasterByItemId.get(itemId)
      if (canonical && canonical !== mid) { resolved = canonical; break }
    }
    if (resolved === mid && canonicalByStem && stemOfMaster) {
      const canonical = canonicalByStem.get(stemOfMaster.get(mid) ?? '\0')
      if (canonical && canonical !== mid) resolved = canonical
    }
    out.set(mid, resolved)
  }
  return out
}

/** SCD.1b — canonical SKU stem: strip trailing -ALT#/-FBM/-FBA and a leading
 *  market prefix (IT-/DE-/FR-/ES-). Only the CHILDLESS-master fallback uses it. */
export function canonicalStem(sku: string): string {
  let s = sku.trim()
  s = s.replace(/^(IT|DE|FR|ES|UK|EU)-/i, '')
  s = s.replace(/-(ALT\d*|FBM|FBA|EBAY|AMZ|AMAZON)$/i, '')
  s = s.replace(/-(ALT\d*|FBM|FBA)$/i, '')
  return s.toUpperCase()
}
