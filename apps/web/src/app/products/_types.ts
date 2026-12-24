/**
 * P.1f — shared types for /products.
 *
 * Extracted from ProductsWorkspace.tsx as part of the
 * file-decomposition sweep so the grid view's components and the
 * workspace can both import the same canonical shape.
 */

export type ProductRow = {
  id: string
  sku: string
  name: string
  brand: string | null
  basePrice: number
  totalStock: number
  lowStockThreshold: number
  status: string
  syncChannels: string[]
  imageUrl: string | null
  amazonAsin: string | null
  isParent: boolean
  parentId: string | null
  productType: string | null
  fulfillmentMethod: string | null
  fbaStock?: number
  fbmStock?: number
  /** Shared stock step 5 — the pool this product sells from (a parent: its pooled variations), or null. */
  poolSource?: { lenderName: string; available: number; products?: number } | null
  /** Sharing studio step 2 — the business this product follows, and the businesses that follow it; null for an own product. */
  sharing?: { following: { businessName: string } | null; sharedWith: string[] } | null
  /**
   * W2.12 — ProductFamily attached via Product.familyId. Null when
   * the row hasn't been categorised yet (the legacy categoryAttributes
   * JSON path still applies). Cheap projection — id/code/label only.
   */
  family: { id: string; code: string; label: string } | null
  /**
   * W3.9 — Workflow stage attached via Product.workflowStageId.
   * Null when the product isn't on any workflow. Includes the parent
   * workflow's id+label so the grid chip can deep-link to the
   * workflow editor + distinguish same-named stages across workflows.
   */
  workflowStage: {
    id: string
    code: string
    label: string
    isPublishable: boolean
    isTerminal: boolean
    workflow: { id: string; code: string; label: string }
  } | null
  /**
   * W5.1 — Family-driven completeness score (filled-required /
   * totalRequired × 100). Async-fetched on grid mount via the
   * /products/family-completeness/bulk endpoint, populated only when
   * the column is enabled. Score = -1 when product has no family
   * (the legitimate "not scoreable" signal); undefined while still
   * loading.
   */
  familyCompleteness?: {
    score: number
    filled: number
    totalRequired: number
    familyId: string | null
  }
  /**
   * OL.C — marketplace-aware listing health: % of this product's
   * channel×market listings that are publish-ready (title + positive
   * price, + Amazon needs a productType, not in ERROR). Async-fetched
   * via /products/listing-health/bulk only when the `listingHealth`
   * column is enabled. undefined while loading; score=null = not listed.
   */
  listingHealth?: {
    score: number | null
    ready: number
    total: number
    blocked: number
    byChannel: Record<string, { ready: number; total: number }>
  }
  /**
   * P.7 — Product.version for optimistic-concurrency check on inline
   * edits. Sent as If-Match on PATCH /api/products/:id; server
   * returns 409 if the row changed since this list was fetched.
   * Optional because older list responses (and lazy-loaded children
   * fallback) may not include it.
   */
  version?: number
  photoCount: number
  channelCount: number
  variantCount: number
  /**
   * Number of child Products (Product.children self-relation). Used
   * by the grid to decide whether a parent gets a chevron. Differs
   * from variantCount, which counts ProductVariation rows (matrix
   * cells).
   */
  childCount?: number
  /**
   * Windowed sales, present only when the list was fetched with `includeSales`.
   *
   * `null` = not requested; `{units: 0, revenueCents: 0}` = requested and genuinely none in the
   * window. Those are different answers and the grid renders them differently — a measured zero
   * is a fact about the product, an absent field is a fact about the request.
   *
   * ROLLED UP on a parent row: linked order lines include the parent and its variations.
   * Revenue is null when a EUR total cannot be represented because another currency is present. `days`
   * travels with it so a column can label its own window.
   */
  sales?: { units: number; revenueCents: number | null; days: number } | null
  coverage: Record<
    string,
    { live: number; draft: number; error: number; total: number }
  > | null
  /**
   * P-RT.5 — outbound sync state aggregated across all OutboundSyncQueue
   * rows for this product. Populated only when `?coverage=true` is set
   * on the list query (gated alongside coverage to keep cheap rows
   * cheap). Used by the 'sync-status' grid column to show "Pushing to
   * Amazon", "Failed (retry 2/3)", "Synced 2m ago", etc. — closing the
   * "did my save reach the channel?" gap on /products. The most-urgent
   * channel wins when multiple states coexist: dead > failed > pending
   * > succeeded.
   */
  syncQueue?: {
    pending: number      // PENDING + retry-pending count
    failed: number       // FAILED but not yet dead (still retrying)
    dead: number         // isDead = true
    syncedAt: string | null  // most recent successful syncedAt
    mostUrgentChannel: string | null  // channel driving the chip state
    mostUrgentStatus: 'PENDING' | 'FAILED' | 'DEAD' | 'SYNCED' | null
  } | null
  tags?: Array<{ id: string; name: string; color: string | null; icon?: string | null }>
  /** The products grid only: a variation's own words ("Nero · M"), and on a main product the variation the search found. */
  variant?: string | null
  foundSize?: { id: string; sku: string; more: number } | null
  updatedAt: string
  createdAt: string
}

export type Tag = {
  id: string
  name: string
  color: string | null
  /** A curated glyph id (design-system `TAG_ICONS`); null renders the dot every tag started with. */
  icon?: string | null
  productCount?: number
}
