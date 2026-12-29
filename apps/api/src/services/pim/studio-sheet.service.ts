import { variationBag } from './shared-variation-values.js'
import { offerActiveHonoured } from '@nexus/shared/listing-capabilities'
import { inDatabaseReadTransaction } from '../../lib/database-context.js'
import { studioContentFacts } from './studio-content-wire.js'
import { amazonDraftChanged, amazonImmutableDraftWarning } from './amazon-draft-policy.js'
import type { ResolvedContent as importResolvedContent } from '@nexus/shared/content-language'
import type { ContentWriteFacts } from '@nexus/shared/content-language'
import type { AmazonOfferCellExtras } from './amazon-offer-cells.js'
import type { StudioRowBusiness, StudioRowSharedStock, StudioRowStock } from './studio-stock.js'
import { marketLanguages } from './market-languages.js'
import { PRIMARY_CONTENT_LOCALE } from './content-locale.js'
import { isLocalizableContent, contentField, listingFollowsContent, listingShowsSharedContent, translationMissing } from './content-resolver.js'
import { contentWireValue } from './content-read.js'
import { AMAZON_FULFILMENT_KEY } from './channel-specs/amazon.js'
import { effectiveFulfilment, reportedFulfilment } from './matrix-cells.js'
import { normalizeLanguage } from './content-language.js'
/**
 * PES.5 — the Product Edit Studio's sheet read: ONE family, ONE scope.
 *
 * `docs/2026-09-01-product-edit-studio-layout.md` §1, `docs/pes5-phase0-backend.md` §3.
 *
 * The catalogue-wide master sheet (MS.1/MS.2, `sheet-rows.service.ts`) reads a
 * PAGE OF FAMILIES for a market. The studio reads ONE family, re-projected
 * through a scope:
 *
 *   master        — the stored truth. Rows = parent + children.
 *   channel×market— the same children, once per listing ALIAS, with each cell
 *                   showing which layer supplied it.
 *
 * It reuses that service's machinery rather than forking it: same columns, same
 * resolver, same readiness (now one definition — `readiness.service.ts`). The
 * shape of the work is unchanged and deliberately so:
 *
 *   1. the family                      <- one findMany
 *   2. its listings on this coordinate <- one findMany
 *   3. its aliases + link groups       <- two small findMany
 *   4. per row x column: pure
 *
 * No per-product round-trips. That is the rule the older per-product surfaces
 * broke and what made them unusable at sheet scale (project_master_sheet_gds4).
 *
 * ⚠ Quantity is PER ALIAS and is never summed. Three aliases of one product on
 * eBay·IT each draw on the same stock pool; adding them would advertise three
 * times the stock that exists (reference_oversell_is_per_channel_not_summed).
 * This module therefore emits no family-total quantity field at ALL — not even
 * a convenience one — so no client can accidentally render the sum.
 */
import { resolveAttributes, type ProductLike, type ChannelListingLike, type ResolvedAttributes } from './attribute-resolver.js'
import { canonicalVariantAxis } from './variant-attribute-keys.js'
import { linkForCoordinate, type FieldLinkGroupLike } from './resolve-channel-field.js'
// PES.6's mapping barrel is imported LAZILY, inside the channel branch below.
// A static import pulls its transitive Redis-backed queue in at module load, so
// merely importing this service (master scope, a unit test, any consumer) would
// start connecting to Upstash and retry forever when it is unreachable —
// measured: the probe hung for two minutes emitting nothing but queue errors
// (reference_tool_registry_needs_redis). Types are `import type`, so they erase.
import type { ResolvedCell } from './mapping/resolve-batch.service.js'
import type { ResolvedCategory } from './mapping/category-mapping.service.js'
import { buildCoordinateValidators, evaluateRow, NO_CATEGORY_MESSAGE, type FlatRow } from './readiness.service.js'
import { AMAZON_TYPE_UNSET_KEY, missingRuleSentence, type ListingStanding } from '@nexus/shared/listing-readiness'
import { listingStandings } from './publication-members.js'
import { applyPublishVerdict, textColumns } from './studio-sheet-verdict.js'
import { rowTextProblems } from './publish-review-gate.js'
import { columnApplies, columnEditableOnRow, columnRequiredByAny, columnRequiredHere, columnForCategory, familyRowHoldsValue, productRoleOf } from '@nexus/shared/master-sheet'
import { relationshipColumns, relationshipValues } from './studio-relationships.js'
import { groupSheetColumns } from '@nexus/shared/sheet-groups'
import { storedChannelState } from './channel-value-mutation.js'
import { shopifyDefinitionApplicability } from '@nexus/shared/shopify-linked-products'
import { UnknownMarketError, VARIATION_THEME_KEY, issueFieldLabel, type SheetColumn, type SheetCoordinate, type SheetGroup, type SheetSpecCoverage } from './sheet-columns.service.js'
import { projectCellValue, readPath, isBlankValue } from './sheet-values.js'
import { pickFaceImage, FACE_IMAGE_SELECT, FACE_IMAGE_ORDER_BY } from '../product-read-cache.service.js'
import { AMAZON_ALIAS_PHOTOS, followsMainListingPhotos, mediaLocaleSchema, mediaObject, resolveMediaCollection } from '@nexus/shared/product-media'
import { legacyImageUrls, legacyPhotoItems } from '../images/listing-photos.pure.js'
import { sheetMediaPlans } from '../images/media-plan.service.js'
import { getStudioColumns } from './studio-columns.js'
import { withCachedSchemas } from './cached-schema-context.js'
import { channelLabel } from '@nexus/shared/channel-label'
import { productCategoryContext } from './product-category-context.js'
import { isPrimaryChannelConnection } from '../connection-resolver.service.js'
import { categoryForListing, categorySourceLabel, type CategoryResolutionSource } from './mapping/category-mapping.service.js'
import { savedAttributeFields } from './family-sheet-schema.js'
import { normalizeEbayListingValue } from './ebay-listing-values.js'
import { writerAcceptsField } from './master-field-gate.js'
import { completenessFor, decimalToNumber, listedState, type SheetCellValue, type SheetListing, type SheetReadiness, type ReadinessIssue } from './sheet-rows.service.js'
import { contentDriftByListing, type SheetContentDrift } from '../channel-drift/content-drift-view.js'
import { ETSY_CONTENT_SOURCE } from '../channel-drift/etsy-content-compare.js'
import type { MasterCompleteness } from './master-completeness.service.js'
import { readSheetSkuStores, sheetRowSku, type StudioRowSku } from './studio-sheet-sku.js'
import { categoryFieldValue, channelCategoryField } from './mapping/category-mapping.service.js'

// ────────────────────────────────────────────────────────────────────
// Types — the contract PES.2 / PES.3 / PES.4 consume
// ────────────────────────────────────────────────────────────────────

export type StudioScopeKind = 'master' | 'channel'

export interface StudioScope {
  kind: StudioScopeKind
  channel: string | null
  marketplace: string | null
  /** `Master` or `eBay · IT` — what the scope chip and messages say. */
  label: string
  connectionId: string | null
  locale: string
}

/**
 * Which layer supplied a cell. This is what the layout's provenance glyphs
 * render from: `master` -> the tinted link, anything pinned -> the pencil.
 */
export type CellLayer =
  | 'master'        // the family root's own value
  | 'variant'       // this child's own value, pinned over the parent's
  | 'alias'         // this alias's override, over master/variant
  | 'channel'       // a channel override on the primary listing
  | 'linked'        // supplied through a FieldLinkGroup
  | 'default'       // nothing anywhere

/**
 * What the global mapping engine (PES.6) would actually SHIP for this cell.
 *
 * Deliberately kept BESIDE `value` rather than replacing it. `value` is what is
 * stored and resolved through the master/variant/alias cascade; `mapped.value`
 * is what the mapping rules would send after transforms and enum
 * auto-correction. They differ whenever a rule transforms, defaults or corrects
 * — and the operator needs to see BOTH, because "what I typed" and "what ships"
 * disagreeing is the single thing this surface exists to expose. The layout is
 * explicit that the sheet only SHOWS mapping results (§1 Mapping); it does not
 * own them.
 */
export interface MappedCell {
  derived?: boolean
  nexusDraft?: boolean
  sourceOwner?: { kind: 'listing' | 'system'; label: string; path: string } | null

  supplyingRule?: { id: string; name: string; version: number; href: string }
  value: unknown
  status: 'mapped' | 'unmapped'
  provenance: string | null
  /** Mapping inputs explain origin; the sheet never executes the rule itself. */
  sourcePath?: string | null
  fallbackPath?: string | null
  usesExpression?: boolean
  legacySource?: 'source' | 'fallback' | 'default' | 'missing'
  appliedTransforms: string[]
  warnings: string[]
  errors: string[]
  mappingErrors?: string[]
  autoCorrected: { from: string; to: string } | null
  requiredByRule: boolean
  overLimit: { chars?: number; bytes?: number } | null
  /**
   * P1 (report 5 I-1) — an eBay item specific that is not an axis has one value per listing: this row shows the value
   * eBay receives, from the row `productId`/`sku` (the parent, or the first variation that holds one). A write on any row
   * lands on the parent listing. `variation`: this row is a variation, so the value is the listing's (no reset of its own).
   * `ownValue`: this row's own different value, which eBay does not receive.
   */
  listingLevel?: import('./ebay-listing-level.js').ListingLevelMark
}

export interface StudioCellValue extends Omit<SheetCellValue, 'requestedLocale' | 'effectiveLocale' | 'translationState' | 'needsTranslation'>, ContentWriteFacts, AmazonOfferCellExtras {
  /** D9 = A: Amazon's last report on an Amazon Fulfillment method cell, set only when it differs from what Nexus sends. */
  fulfilmentReported?: 'AFN'
  tier?: importResolvedContent['tier']
  language?: importResolvedContent['language']
  requested?: importResolvedContent['requested']
  provenance?: importResolvedContent['provenance']
  translation?: importResolvedContent['translation']

  resettable?: boolean
  /** Shopify: Nexus holds a value for this cell — a saved pin, or an edit Shopify does not have yet (see `unsentDraft`). */
  nexusDraft?: boolean
  /**
   * Shopify (2026-10-04, channel cell marks): an edit saved in Nexus that Shopify does not have yet — it waits for
   * Review synchronization. Set only when true. A saved pin that synchronization already sent has `nexusDraft` without
   * it, so the sheet can tell "waits to be sent" from "pinned".
   */
  unsentDraft?: boolean
  /**
   * Shopify (2026-10-04, channel cell marks): the Shared product supplies no value for this field on this listing — no
   * Shared mapping reaches it, or a Shopify sharing rule decides it (`channel-sheet-projection.ts`). Its value is
   * Shopify's own (or Nexus's pin or edit of it), and a reset returns Shopify's value, never the Shared product's. Set
   * only when true. The projection sends `mapped: null` for every value Nexus holds, so `mapped.sourceOwner` cannot say it.
   */
  channelOnly?: boolean
  shopifyWrite?: import('@nexus/shared/shopify-information').ShopifySheetWrite
  /**
   * The operator-authored formula for this cell, WITHOUT its leading `=`
   * (D16/#473). Absent — never null — when the cell has none (#415).
   *
   * The evaluated value lives in `value` like any other, so every existing
   * reader and publish path is unchanged; this is the expression behind it.
   * A client derives the `formula` provenance mark from `formula != null`;
   * nothing sends a provenance string.
   */
  /**
   * Set only when another layer holds a DIFFERENT non-blank value for this key
   * (#674). The cell shows — and edits — the layer the write targets; this names
   * the other one and what it means, rather than the sheet silently choosing.
   * `nexusValue`: set when the cell shows Shopify's own value (an adopted colour product) and Nexus holds this other one.
   */
  divergence?: { publishesAs: unknown; note: string; nexusValue?: unknown }
  formula?: string
  /**
   * Why the last evaluation produced no value. `formula` present WITH
   * `formulaError` present is a real and expected state — a formula whose
   * result was refused by a cap, a closed list, or a required check — so it
   * must not be collapsed into "no formula".
   */
  formulaError?: string
  /** The TRANSITIVE attribute closure the formula reads, not the direct refs. */
  dependsOn?: string[]
  layer: CellLayer
  /** True when THIS layer stores the value — the `✎` state. */
  pinned: boolean
  /** followMaster* for the six flagged fields; null for every other column. */
  follows: boolean | null
  editable: boolean
  linkGroupId: string | null
  /**
   * The mapping engine's verdict for this cell, or null in master scope / when
   * the engine returned nothing for this field. NEVER computed here: `status`
   * comes from PES.6, because `rule.source` can legitimately be EMPTY for a
   * constant/expression rule and anything deriving "is mapped" from a non-empty
   * source under-counts.
   */
  mapped: MappedCell | null
  /**
   * What `PATCH /api/products/bulk` expects in `changes[].field` — ALREADY
   * channel-prefixed (`ebay_title`) when `writeTarget` is `channelListing`.
   * The two always agree; sending the master field name with a channel target
   * would land the write on master, which is the whole failure this pair exists
   * to prevent.
   */
  writeField: string
  /**
   * Where an edit to this cell ACTUALLY lands. Derived from the TARGET layer
   * (where a write goes), never from `layer` (where the value reads from today).
   * A cell can inherit from master and still write to the channel — that is the
   * normal case for a channel override, and conflating the two is what made
   * every channel cell claim `master`.
   */
  writeTarget: 'master' | 'channelListing'
  /**
   * What to send as `changes[].target` on `PATCH /api/products/bulk`. Echo it
   * back rather than deriving it — the write contract is the mirror of this one
   * (#171.1), which is the whole reason `target` is a field and not a field-name
   * prefix.
   */
  writeVerb: 'master' | 'channel'
  /**
   * 🔴 TRUE when this cell is shown in a CHANNEL scope but writes to the MASTER
   * record — so an edit here changes every channel at once, not just this one.
   *
   * This is not a rare edge: `PATCH /api/products/bulk` can route only SIX
   * fields to a ChannelListing (`{amazon,ebay}_{title,description,variationTheme}`,
   * its `CHANNEL_FIELD_MAP`). Every other column on a channel scope — every
   * `attr_*`, every identity and logistics field — genuinely lands on master.
   * The UI must say so before the operator commits, rather than presenting a
   * channel-scoped grid whose cells quietly edit the shared record.
   */
  affectsAllChannels: boolean
  /** False when this cell must not be written yet; `writeBlockedReason` says why. */
  writable: boolean
  writeBlockedReason: string | null
}

/** P2 (D2 = A) — the resolver's provenance for the row's channel category, with its plain-English label. */
export interface StudioCategorySource {
  source: CategoryResolutionSource
  label: string
  fromMarkets?: string[]
  otherMarketConflicts?: string[]
  /** The variation has no product type of its own; the row uses its parent's. */
  fromParent?: true
}
function categorySourceOf(category: ResolvedCategory): StudioCategorySource {
  return { source: category.source, label: categorySourceLabel(category),
    ...(category.fromMarkets ? { fromMarkets: category.fromMarkets } : {}),
    ...(category.otherMarketConflicts ? { otherMarketConflicts: category.otherMarketConflicts } : {}),
    ...(category.fromParent ? { fromParent: true as const } : {}) }
}

export interface StudioRow {
  /** Multiple product owners can belong to one connected listing alias. */
  shopify?: import('@nexus/shared/shopify-information').ShopifySheetRow
  /** `muted`: a variant's Common photo shown after its own set (photo plan families, P3c). */
  productMedia?: Array<{ id: string; type: string; preview: string | null; alt: string; muted?: boolean }>
  productMediaError?: string
  /** Photo plan families only (P3c): the set this row's cell edits — Common, the value's set or the SKU's own set. */
  productMediaSet?: { ref: string; label: string; sharedBy: number }
  /**
   * Owner 2026-10-05 — set when the cell shows an eBay listing's old Image URLs list (no Product media saved on it yet):
   * Publish still sends that list, and a save in Product media moves it into Product media.
   */
  productMediaSource?: 'image-urls'
  /**
   * Owner 2026-10-05 — an Amazon alias row on its Main listing's product page (`followsMainListingPhotos`): the cell shows
   * the Main listing's photos, read-only (`AMAZON_ALIAS_PHOTOS`) — Amazon keeps one photo set per product. Publish sends
   * them from the alias only to a new row or while the Main listing is not live; otherwise none.
   */
  productMediaFollows?: 'main-listing'
  productRole?: import('@nexus/shared/master-sheet').ProductRole
  parentSku?: string | null
  familyId?: string | null
  id: string
  sku: string
  name: string | null
  parentId: string | null
  isParent: boolean
  /** Tree position: a legacy 'parent' band also represents a standalone listing. Use productRole for its product role. */
  rowKind: 'parent' | 'variant'
  status: string
  productType: string | null
  /** Channel scope only: where `productType` (the channel category) came from, e.g. another market's Amazon listing. */
  categorySource?: StudioCategorySource
  version: number
  basePrice: number | null
  childCount: number
  /**
   * The row's face image, for the pinned identity cell.
   *
   * Chosen by the SERVER-side `pickFaceImage` (isPrimary → first MAIN → lowest
   * sortOrder) — the same rule the drawer's client-side picker applies, so the
   * grid thumbnail and the drawer's main image cannot disagree. One rule, two
   * consumers.
   */
  imageUrl: string | null
  /** The row's OWN images. May be 0 while `imageUrl` is set — see below. */
  photoCount: number
  /**
   * True when `imageUrl` came from the PARENT because this row has none of its
   * own. Measured: 74 of 301 children (25%) have zero own images, so without
   * the fallback a quarter of rows would show nothing — and without this flag a
   * row would show a thumbnail beside `photoCount: 0` and read as a bug.
   * Tint it like any other inherited value.
   */
  imageInherited: boolean
  /**
   * This row's variation-axis values, e.g. `{ Color: 'Nero', Size: '3XL' }`.
   * `{}` when the row stores none — which is the common case on this catalogue
   * and must be rendered as absent, never inferred from the SKU.
   */
  axisValues: Record<string, string>
  /** null = the primary listing (or master scope). */
  aliasId: string | null
  values: Record<string, StudioCellValue>
  listing: SheetListing | null
  /** Channel scope only: the Matrix coordinate and cells the Mode / Qty / Buffer columns show and write (`studio-stock.ts`). */
  stock?: StudioRowStock
  /**
   * Amazon Business (step 5 Part 4) — Amazon scopes only: the Matrix market coordinate and cells the read-only B2B price
   * and Quantity discounts columns show (`studio-stock.ts` `attachStudioStock`). Set on the Matrix, never written here.
   */
  business?: StudioRowBusiness
  /** Bulk Operations, Shared scope only: the Stock (own warehouses) and FBA units behind those two read-only cells (`attachSharedStock`). */
  sharedStock?: StudioRowSharedStock
  /**
   * S11 — channel scope only: the first column's SKU (the SKU Publish sends for this row's listing), whether it differs
   * from the Shared SKU, and whether it can be edited here (`studio-sheet-sku.ts`). The Shared scope's is `sku`.
   */
  skuFacts?: StudioRowSku
  readiness: SheetReadiness
  completeness: MasterCompleteness
  /** `forReadiness` on a channel scope only: where this row stands in the listing (`listingStandings`), and why it is out. */
  standing?: ListingStanding
  standingReason?: string | null
}

export interface AliasReadiness {
  /**
   * Required-fields-filled for this alias, or NULL when the schema declares no
   * required field here — there is nothing to be ready against, and reporting
   * `0` (alarming) or `100` (falsely reassuring) would both be inventions.
   * PES.1's scope chips use the same `null` convention.
   */
  percent: number | null
  state: SheetReadiness['state']
  errors: number
  warnings: number
  rowsMissingRequired: number
}

export interface AliasGroup {
  /** null = the product's PRIMARY listing, rendered as position 0. */
  id: string | null
  label: string
  position: number
  status: string
  externalListingId: string | null
  listingStatus: string | null
  isPublished: boolean | null
  readiness: AliasReadiness
  rowIds: string[]
}

/**
 * One variation axis of a family, as an EXPLICIT key→label map.
 *
 * `variationAxes` alone is a list of localised DISPLAY labels (`['Colore',
 * 'Taglia']`), and clients were string-matching those against value keys —
 * `'colore'.includes('color')` happens to hit, `'taglia'` vs `'size'` does not.
 * That is luck, not a mapping, so the pairing is done here once.
 *
 * ⚠ `coverage` is not decoration. The axis VALUES live in
 * `Product.variantAttributes`, and on this catalogue that is mostly empty —
 * rendering an axis column without checking coverage produces the very
 * emptiness the curated-view rule exists to remove.
 */
export interface StudioAxis {
  /** The key values are actually stored under, e.g. `Color`. */
  key: string
  /** The family's display label for it, e.g. `Colore`. Falls back to `key`. */
  label: string
  /** Rows in this family that actually carry a value for this axis. */
  rowsWithValue: number
  /** Rows in the family, for the ratio. */
  rowsTotal: number
  /**
   * `stored` — values are actually written under this key.
   * `declared` — the family lists this axis in `variationAxes` but NOTHING is
   *   stored under it. Measured: GALE-JACKET declares `Colore`/`Taglia` and
   *   stores under `Color`/`Size`, so both spellings appear and only the stored
   *   pair carries data.
   *
   * Explicit, because the alternative is guessing that `Colore` means `Color` —
   * `'colore'.includes('color')` happens to be true and `'taglia'` vs `'size'`
   * is not, which is luck rather than a mapping. Render the `stored` ones.
   */
  source: 'stored' | 'declared'
}

export interface StudioSheet {
  scope: StudioScope
  /**
   * D14.3 — server-stated counts for the scope bar's chips. `null` means NOT
   * COUNTED, which is a different fact from 0 — and 0 is a real answer, so they
   * must not share a value.
   */
  counts: {
    total: number
    filled: number
    empty: number
    notWritable: number
    pinned: number
    /** `null` when the mapping enrichment did not run — never 0 for that. */
    mapped: number | null
  }
  /**
   * #558 — the schema this payload was built against. NOT derivable from
   * `scope`: a master scope's `marketplace` is null, because a scope names a
   * coordinate and not the market the sheet was opened on.
   */
  schema: { marketplace: string; locale: string }
  family: {
    id: string
    sku: string
    name: string | null
    productType: string | null
    /** The raw declared display labels. Kept for compatibility. */
    variationAxes: string[]
    /** The explicit key→label map. Prefer this over `variationAxes`. */
    axes: StudioAxis[]
  }
  columns: SheetColumn[]
  /** AM.1 — the column groups in display order, with the channel's own title where there is one. */
  groups: SheetGroup[]
  /** [] in master scope. In channel scope always contains the primary group. */
  aliases: AliasGroup[]
  rows: StudioRow[]
  meta: {
    schemaMissing: string[]
    schemaAge: Array<{ productType: string; fetchedAt: string }>
    droppedKeys: string[]
    availableMarkets: string[]
    /** AM.1 — per channel spec: declared properties vs served columns (the conformance witness). */
    coverage: SheetSpecCoverage[]
    tookMs: number
    /**
     * Per-phase server time for THIS read (#513.3). Measured inside the request
     * because an outside instrument localises cost to a route and cannot say
     * what the route waits on.
     *
     * Measured on the 50-row `xracing` family: the per-cell row build — the
     * ~5,700 field resolutions the cost was attributed to — is **11-15 ms**.
     * The time is the per-market column build (cached after the first read) and
     * the mapping resolve.
     */
    phases?: Record<string, number>
    /** Channel scope only. How each product's rule set was selected. */
    mapping: {
      /**
       * Per product: which channel category drove the rules, and HOW it was
       * found. On production today `source` is always `'productType'` because
       * the `Category` table has 0 rows — surfaced verbatim rather than
       * presented as a category mapping that does not exist (hub ruling #15).
       */
      categoryByProduct: Record<string, ResolvedCategory>
      /** Products the resolver could not find. Named, never silently dropped. */
      missingProductIds: string[]
      /**
       * True when mapped values were resolved at PRODUCT level and therefore do
       * NOT account for per-alias overrides — the resolver is keyed by product,
       * and mapping rules are global per (channel, marketplace, category). Every
       * alias projection of one product currently shows the SAME mapped value.
       */
      productLevelOnly: boolean
      /** Null when the resolver was not run (master scope) or was skipped. */
      skippedReason: string | null
    } | null
  }
}

export interface GetStudioSheetInput {
  /** Languages view; ordinary reads keep their existing single-language wire. */
  locales?: string[]
  accountId?: string
  includeMapping?: boolean
  /** A parent OR a child id — the family root is resolved either way. */
  productId: string
  scope: StudioScopeKind
  market: string
  channel?: string
  locale?: string
  /**
   * P1 — each row's OWN stored value of an eBay listing-level item specific, for the readers that judge rows one by one
   * (the variation projection's candidate axes). The operator's sheet shows the listing's one value on every row.
   */
  rowOwnValues?: boolean
  /** `products.price.edit` for the caller: without it the Amazon offer price columns are held (as the Matrix). Absent = true. */
  canEditPrice?: boolean
  /** Fill the Mode / Qty / Buffer and ASIN cells (one Matrix read of the family). Only the sheet a person sees asks for
   * them; readiness, import previews, transfers and other internal reads skip the extra read (the columns still come). */
  stockCells?: boolean
  /** The readiness writer: each channel row also says where it stands in the listing (`StudioRow.standing`). */
  forReadiness?: boolean
  /**
   * Bulk Operations (D3) — keep the Nexus catalog status (`Product.status`) column on the Shared scope. The studio drops
   * it there (each channel scope has its own Status); the bulk page edits it, through the same row writer,
   * and the stamp door re-reads it to check a Status edit (`sheet-stamp-door.ts`).
   */
  catalogStatus?: boolean
}

export class UnknownProductError extends Error {
  readonly code = 'unknown_product'
  constructor(readonly productId: string) {
    super(`No product with id "${productId}"`)
    this.name = 'UnknownProductError'
  }
}

export class ScopeNotAvailableError extends Error {
  readonly code = 'scope_not_available'
  constructor(readonly channel: string, readonly market: string, readonly available: string[]) {
    // Both halves must speak about the same thing. The old wording asserted
    // marketplace CONFIGURATION ("is not an active channel") while the list it
    // printed was built from listing PRESENCE, so `?market=PL&channel=EBAY`
    // answered "Active here: none" on a market where AMAZON is configured and
    // active — sending an operator to check a connection that was fine.
    super(`${channel} has no marketplace configured on ${market}. Configured here: ${available.join(', ') || 'none'}`)
    this.name = 'ScopeNotAvailableError'
  }
}

// ────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────

const PRODUCT_SELECT = {
  workspaceId: true,
  familyId: true, weightValue: true, weightUnit: true, dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true,
  costPrice: true, minMargin: true, minPrice: true, maxPrice: true, lowStockThreshold: true,
  hsCode: true, countryOfOrigin: true, ppeCategory: true, garmentClass: true,
  hazmatClass: true, hazmatUnNumber: true, notifiedBodyNumber: true, notifiedBodyName: true,
  declarationOfConformityUrl: true, impactProtectors: true, fitGarment: true,
  id: true, sku: true, name: true, parentId: true, isParent: true, status: true, productType: true,
  version: true, basePrice: true, categoryAttributes: true, localizedContent: true, translations: true, variantAttributes: true,
  description: true, bulletPoints: true, keywords: true, brand: true, manufacturer: true,
  gtin: true, ean: true, upc: true, totalStock: true, variationAxes: true,
  // VT.1 — `Product.variationTheme` is the eBay axis SET store, ONE record for every eBay market and alias (T2).
  // The Variation theme cell reads it as the eBay override when the coordinate carries no `_variationAxes` of its
  // own, which is the precedence VX D1 settles; without it the eBay cell could not name where its set came from.
  variationTheme: true,
  // 2026-09-27 — the product's own fulfilment flag: the Amazon fulfilment cell falls back to it (the Matrix rule).
  fulfillmentMethod: true,
} as const

const LISTING_SELECT = {
  translations: true,
  workspaceId: true, channelConnectionId: true, aliasKey: true,
  id: true, productId: true, aliasId: true, version: true, channel: true, marketplace: true, listingStatus: true,
  isPublished: true, price: true, quantity: true, externalListingId: true, overrideData: true,
  titleOverride: true, descriptionOverride: true, priceOverride: true, quantityOverride: true,
  bulletPointsOverride: true, followMasterTitle: true, followMasterDescription: true,
  followMasterPrice: true, followMasterQuantity: true, followMasterImages: true,
  followMasterBulletPoints: true, offerActive: true, lastSyncedAt: true, lastSyncStatus: true,
  offerClosedAt: true, offerClosedBy: true, offerCloseReason: true, syncPaused: true,
  // #542(2) — the three ChannelListing COLUMNS the prefixed write route targets
  // (`amazon_title` → `title`, etc.). They were never selected, which is why a
  // cell advertising `writeField: amazon_title` could not read what that write
  // had put there: the projection did not carry the column at all.
  title: true, description: true, variationTheme: true,
  // VT.1 — the mapping the Amazon/Shopify/Etsy publish path reads. R-VT-13 (VT.F2): it is the ORDERED shape
  // `{axes:[{axisKey,target,order}]}` now, and every reader takes the flat legacy map too. The variation
  // theme cell reports the coordinate's own projection, and its override tier IS these two columns; selecting the
  // theme without the mapping would have shown an override whose axis targets the cell could not name.
  variationMapping: true,
  // AM.1 — the listing's OWN bag: eBay item specifics and listing settings, Amazon's synced
  // attributes. Read for columns whose `channels[coord].store` is a `platformAttributes` path.
  platformAttributes: true,
  // 2026-09-27 — the typed fulfilment column (`setFulfillmentMethod` writes it with both mirrors) and the active
  // offer's method: the first two tiers of `effectiveFulfilment`.
  fulfillmentMethod: true,
  offers: { where: { isActive: true }, select: { fulfillmentMethod: true }, take: 1 },
  // What Publish asks about a row before it judges it (`listingStandings`): its Status choice and a relist choice made after a delete.
  sellingTarget: true, sellingTargetAt: true, publishAction: true, publishActionAt: true,
} as const

const FOLLOW_FLAGS = ['followMasterTitle', 'followMasterDescription', 'followMasterPrice', 'followMasterQuantity', 'followMasterImages', 'followMasterBulletPoints'] as const

/**
 * Column key -> its followMaster* flag. Only SIX fields have one; every other
 * column returns `follows: null`, which is the honest answer rather than a
 * defaulted `true` that would paint a follow state on a cell that has none.
 *
 * Both key spaces are mapped because the sheet's columns carry BOTH the master
 * names (`name`, `description`) and the Amazon manifest names (`item_name`,
 * `product_description`, `bullet_point`) — measured on the live column set.
 */
const FOLLOW_BY_KEY: Record<string, (typeof FOLLOW_FLAGS)[number]> = {
  title: 'followMasterTitle', name: 'followMasterTitle', item_name: 'followMasterTitle',
  description: 'followMasterDescription', product_description: 'followMasterDescription',
  price: 'followMasterPrice', basePrice: 'followMasterPrice',
  quantity: 'followMasterQuantity',
  bulletPoints: 'followMasterBulletPoints', bullet_point: 'followMasterBulletPoints',
}


/**
 * The ONLY fields `PATCH /api/products/bulk` can route to a ChannelListing,
 * mirroring its `CHANNEL_FIELD_MAP`. Anything absent here writes to MASTER even
 * when the operator is looking at a channel scope.
 *
 * Kept as an explicit table rather than a prefix rule because the write endpoint
 * uses an explicit table: inventing `ebay_material` would be accepted by no
 * branch there and rejected as "Field not editable", so guessing would hand the
 * grid a field name that always fails.
 */
const CHANNEL_WRITABLE: Record<string, 'title' | 'description' | 'bulletPoints' | 'price' | 'quantity'> = {
  price: 'price', quantity: 'quantity',
  title: 'title', name: 'title', item_name: 'title',
  description: 'description', product_description: 'description',
  // VT.1 (2026-09-13, D-VT3) REMOVED `variationTheme` and `variation_theme` from this table. The variation theme
  // has ONE writer now - `PATCH /studio/projection` (channel) and `PATCH /studio/variation-axes` (master), named
  // per cell in `cell.value.write.endpoint` - and the raw sheet columns that used these routes are retired in
  // `channel-specs/`. Leaving them here would keep a second, unvalidated path open to the same store: the bulk
  // PATCH has no lock, no keys-the-variants check and no collision rule, so a cell that reached it could set a
  // theme on a LIVE parent that Amazon answers with an 8541-class error.
  // `CHANNEL_FIELD_MAP` in `channel-field-map.ts` dropped `{amazon,ebay}_variationTheme` in the same step, so the
  // write endpoint refuses the field rather than silently routing it to master.
  // AM.1 — the master bullet list on a channel scope writes the listing's own array
  // (`amazon_bulletPoints` → `bulletPointsOverride`, channel-field-map.ts). Slot columns
  // (`bulletPoints_3`) route through their base key and append `[3]` to the write field.
  bulletPoints: 'bulletPoints',
}

/** Channels whose prefix the write endpoint understands (`channelOf`). */
const CHANNEL_WRITE_PREFIX: Record<string, string> = { AMAZON: 'amazon', EBAY: 'ebay' }

/** `studio-stock.ts`, loaded by the first channel read: it imports the Matrix, whose module graph imports THIS module, and
 * a static import would close that cycle (a half-built module — `variation-excluded.ts`). */
let studioStock: typeof import('./studio-stock.js') | null = null
const loadStudioStock = async () => (studioStock ??= await import('./studio-stock.js'))


export interface WriteRouting extends Pick<ContentWriteFacts, 'contentAddress' | 'contentAcknowledgement'> {
  writeField: string
  writeVerb: 'master' | 'channel'
  writeTarget: 'master' | 'channelListing'
  affectsAllChannels: boolean
  writable: boolean
  writeBlockedReason: string | null
}

/**
 * Where an edit to this cell LANDS. Pure, and exported so the rule can be tested
 * without a database — it is the single most dangerous thing in this payload to
 * get wrong.
 *
 * ⚠ Derived from the TARGET layer, never from the cell's current `layer`. The
 * first version keyed off `projection.id !== null`, which is FALSE for the
 * primary listing, so every cell on a channel scope claimed `master` — a pin
 * routed by it would have edited the shared record and changed every channel at
 * once. Found by PES.3's 409 rehearsal against the live contract.
 */
export function resolveWriteRouting(
  col: Pick<SheetColumn, 'key' | 'writeField' | 'storage'> & Partial<Pick<SheetColumn, 'slot' | 'editable' | 'helpText' | 'kind'>>,
  coordinate: { channel: string } | null,
  aliasId: string | null,
  content?: { requested: string; primary: string; resolved?: { tier?: string; follows?: boolean; language?: string }; market?: string; accountId?: string; reach?: string[]; languages?: readonly string[] },
): WriteRouting {
  // VT.1 — the variation theme has its OWN endpoints (`PATCH /studio/variation-axes` on master,
  // `PATCH /studio/projection` on a coordinate), named per cell in `cell.value.write.endpoint`. It must therefore
  // never be handed a bulk-PATCH field name: the Shopify/Etsy branch below would have rewritten it to
  // `attr_variation_theme` and the Amazon/eBay branch to the override bag — measured on Shopify·GLOBAL, where the
  // served column came back with `writeField: "attr_variation_theme"` before this branch existed. Routed FIRST and
  // by `kind`, so both sheet builders and every caller of this function get the same answer.
  if (col.kind === 'variationTheme') {
    return {
      writeField: col.key,
      writeVerb: coordinate ? 'channel' : 'master',
      writeTarget: coordinate ? 'channelListing' : 'master',
      // The theme on a channel coordinate writes THAT coordinate's parent listing row, never the shared record.
      affectsAllChannels: false,
      writable: col.editable !== false,
      writeBlockedReason: null,
    }
  }
  // Amazon sheet gaps — a stock column IS a Matrix cell, written through `PATCH /studio/matrix`, never a bulk field. Only a
  // channel read builds one, after loading `studio-stock.ts`; anything else fails loudly rather than route it as a bulk write.
  if (col.kind === 'stockControl') {
    if (!studioStock) throw new Error('A stock column is routed by studio-stock.ts, which no channel sheet read has loaded yet.')
    return studioStock.stockControlRouting({ ...col, editable: col.editable !== false })
  }
  const localizable = isLocalizableContent(col.slot?.of ?? col.key, col.storage)
  if (content && localizable) {
    const language = normalizeLanguage(content.requested)
    const shared = language === content.primary ? { tier: 'source' as const } : { tier: 'language' as const, language }
    const languageLabel = new Intl.DisplayNames(['en'], { type: 'language' }).of(language) ?? language
    // LX.F2 R-LX-16 (F-LX-8) — a pin address is only offered for a language the
    // COORDINATE can carry. `content-write.ts:48` refuses a pin whose language is
    // not in `marketLanguages(channel, market)`, so offering one here produced the
    // third path R-LX-16 forbids: the read handed the client an address
    // (`contentAcknowledgement.pin`) and the write answered 400 for it. Measured on
    // the fixture Etsy·GLOBAL coordinate (`Marketplace.languages` = `['en']`) with
    // German pressed: the cell served `contentAddress: null` + a `Pin on Etsy ·
    // GLOBAL · de` choice, and that choice was unwritable. When the coordinate
    // cannot carry the language there is no choice to make: the destination is the
    // LANGUAGE tier, `contentAddress` says so, and no acknowledgement is emitted.
    // The gate is skipped when the caller did not supply the authority (`undefined`
    // ≠ empty — `reference_could_not_measure_vs_measured_empty`), so a caller
    // without the marketplace rows keeps the previous answer.
    const coordinateCarriesLanguage = !content.languages || content.languages.map(normalizeLanguage).includes(language)
    const pin = coordinate && coordinateCarriesLanguage ? { tier: 'pin' as const, language, coordinate: { channel: coordinate.channel, market: content.market!,
      ...(content.accountId ? { accountId: content.accountId } : {}), ...(aliasId ? { aliasId } : {}) } } : null
    const pinned = content.resolved?.tier === 'pin' && content.resolved.follows === false
    return { writeField: col.writeField, writeVerb: pin ? 'channel' : 'master', writeTarget: pin ? 'channelListing' : 'master',
      affectsAllChannels: !!coordinate && !pinned, writable: col.editable !== false, writeBlockedReason: col.editable === false ? col.helpText ?? 'This field is read-only.' : null,
      contentAddress: pin ? pinned ? pin : null : shared,
      ...(pin ? { contentAcknowledgement: {
        shared: { label: `${content.resolved?.language === language ? 'Edit the shared' : 'Write the shared'} ${languageLabel}${content.resolved?.language === language ? '' : ' (new)'}`, address: shared },
        // LX.F P2-15 — one `channelLabel`, in `@nexus/shared`. The chain here and in
        // the reach list below labelled ANY fifth channel "Etsy".
        pin: { label: `Pin on ${channelLabel(coordinate.channel)} · ${content.market} · ${language}`, address: pin },
        reach: content.reach ?? [],
      } } : {}),
    }
  }
  // Store fields use the contract's storage address through the shared attribute writer.
  // In particular, a store title must never write the shared Product.name column.
  if (coordinate && ['SHOPIFY', 'ETSY'].includes(coordinate.channel) && (coordinate.channel === 'SHOPIFY' || col.key !== 'sku')) {
    const baseKey = col.slot?.of ?? col.key
    return { writeField: `attr_${baseKey}${col.slot ? `[${col.slot.index}]` : ''}`,
      writeVerb: 'channel', writeTarget: 'channelListing', affectsAllChannels: false,
      writable: col.editable !== false, writeBlockedReason: col.editable === false ? col.helpText ?? 'This field is read-only.' : null }
  }
  const prefix = coordinate ? CHANNEL_WRITE_PREFIX[coordinate.channel] : undefined
  // A SLOT routes exactly as its list does; the slot index rides on the write field (`[3]`).
  const baseKey = contentField(col.slot?.of ?? col.key)
  const slotSuffix = col.slot ? `[${col.slot.index}]` : ''
  const chanField = CHANNEL_WRITABLE[baseKey]
  // Route 1 (pre-existing): the six prefixed fields that map to ChannelListing
  // COLUMNS — {amazon,ebay}_{title,description,variationTheme}.
  const routesToColumn = Boolean(coordinate && prefix && chanField)

  // Route 2 (PES.5 / #169): everything stored in a JSONB bag now lands in
  // `ChannelListing.overrideData` for the coordinate, via `target: 'channel'` on
  // the bulk PATCH. The resolver already read that layer; only the write was
  // missing, which is why ~90% of channel cells rendered not-writable.
  //
  // `storage: 'column'` stays master: sku / gtin / status / productType are
  // master truth, and a per-channel SKU is a different feature (#171.4).
  // Shopify and Etsy use their explicit field stores in the earlier route.
  // This compatibility route remains limited to Amazon and eBay.
  const routesToOverride = Boolean(coordinate && prefix) && !routesToColumn && col.storage !== 'column'

  const routesToChannel = routesToColumn || routesToOverride

  return {
    // The six column-backed fields still need their prefixed name; an
    // override-bag write uses the ordinary field name plus `target: 'channel'`.
    writeField: routesToColumn ? `${prefix}_${chanField}${slotSuffix}` : col.writeField,
    // The six column-backed fields route by their PREFIX (legacy path) and must
    // NOT also send target:'channel'; the override bag routes by target.
    writeVerb: routesToOverride ? 'channel' : 'master',
    writeTarget: routesToChannel ? 'channelListing' : 'master',
    // Only a channel-scoped cell that STILL lands on master edits the shared
    // record — now just the identity/column fields.
    affectsAllChannels: Boolean(coordinate) && !routesToChannel,
    // Alias writes are routable now: `marketplaceContexts[].aliasKey` carries
    // the coordinate and the upsert's ON CONFLICT names `aliasKey`, so the merge
    // lands on THE listing the cell belongs to rather than the primary.
    writable: true,
    writeBlockedReason: null,
  }
}


/**
 * Read a row's variation-axis values out of `Product.variantAttributes`.
 *
 * Two things are filtered, both measured on production 2026-09-01:
 *  • a literal `variantAttributes` key holding the string `"[object Object]"` —
 *    a stringified object written as a value by some upstream path. 2 rows carry
 *    it, and both are GALE-JACKET children, the family the default view was
 *    being designed against.
 *  • any non-string value, so a nested object can never reach a cell as
 *    `[object Object]` a second time.
 */
export function readAxisValues(variantAttributes: unknown): Record<string, string> {
  if (!variantAttributes || typeof variantAttributes !== 'object' || Array.isArray(variantAttributes)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(variantAttributes as Record<string, unknown>)) {
    if (k === 'variantAttributes') continue
    if (typeof v !== 'string') continue
    if (v === '[object Object]' || v.trim() === '') continue
    out[k] = v
  }
  return out
}

/** Identity and coverage follow the same effective cells the operator edits, including resets. */
export function axisValuesFromCells(legacy: unknown, declared: string[], cells: Record<string, { value: unknown; mapped?: { status: string; value?: unknown } }>): Record<string, string> {
  const declaredKeys = new Set(declared.map(canonicalVariantAxis))
  const result = Object.fromEntries(Object.entries(readAxisValues(legacy)).filter(([key]) => declaredKeys.has(canonicalVariantAxis(key))))
  for (const axis of declared) {
    const match = Object.entries(cells).find(([key]) => canonicalVariantAxis(key) === canonicalVariantAxis(axis))
    if (!match) continue
    const existing = Object.keys(result).filter(key => canonicalVariantAxis(key) === canonicalVariantAxis(axis))
    const key = existing[0] ?? match[0]
    for (const old of existing) delete result[old]
    const cell = match[1], value = cell.mapped?.status === 'mapped' ? cell.mapped.value : cell.value
    if ((typeof value === 'string' && value.trim()) || typeof value === 'number' || typeof value === 'boolean') result[key] = String(value)
  }
  return result
}

/**
 * Pair the family's declared display labels with the keys values are actually
 * stored under, and report how many rows carry each.
 *
 * Matching is normalised (case- and space-insensitive) and falls back to the key
 * itself — never a substring guess. `Colore`/`Color` pair; `Taglia`/`Size` do
 * not, and a wrong pairing is worse than an unpaired axis, so an unmatched key
 * keeps its own name as the label.
 */
export function buildAxes(declaredLabels: string[], rowValues: Array<Record<string, string>>): StudioAxis[] {
  const keys = new Set<string>()
  for (const v of rowValues) for (const k of Object.keys(v)) keys.add(k)
  // A declared label with no stored values still deserves a column definition —
  // the operator declared the axis, it is simply unfilled.
  for (const l of declaredLabels) if (![...keys].some((k) => norm(k) === norm(l))) keys.add(l)

  return [...keys].map((key) => {
    const rowsWithValue = rowValues.filter((v) => typeof v[key] === 'string').length
    return {
      key,
      label: declaredLabels.find((l) => norm(l) === norm(key)) ?? key,
      rowsWithValue,
      rowsTotal: rowValues.length,
      // An axis nobody has written a value under is DECLARED, not stored — even
      // if the family lists it. Saying which is which is the whole point.
      source: rowsWithValue > 0 ? ('stored' as const) : ('declared' as const),
    }
  })
}

const norm = canonicalVariantAxis

const isBlank = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

/**
 * #728 — THE value a sheet column holds for a product, in ONE place.
 *
 * The sheet loop below and the formula engine's lookup both need "what does
 * this column read for this row". They had different answers: the sheet read
 * master COLUMNS from the Product, while a formula's `$ref` resolved only
 * against `resolveAttributes` — 18 keys on the programme fixture — so `$sku`,
 * `$name`, `$basePrice` and `$manufacturer` all evaluated to null while the
 * same columns showed values on the sheet one pane away. Two derivations, two
 * answers; this is the single one both now call.
 *
 * Returns the RAW value only. Source, inheritance and divergence are the
 * sheet's business and stay in the loop.
 */
export function sheetValueForColumn(
  col: Pick<SheetColumn, 'key' | 'kind' | 'storage'> & Partial<Pick<SheetColumn, 'shape' | 'slot'>>,
  product: Record<string, unknown>,
  resolved: Record<string, { value?: unknown } | undefined>,
): unknown {
  // AM.1 — a slot reads its LIST's store and projects one item; a list/measure column normalises
  // the stored shape. The base key is the store's key (`bulletPoints` for `bulletPoints_3`).
  const baseKey = contentField(col.slot?.of ?? col.key)
  let base: unknown
  if (resolved[baseKey] && (isLocalizableContent(baseKey, col.storage))) base = resolved[baseKey]?.value
  else if (col.storage === 'column') {
    base = normalise(product[baseKey], col.kind)
    if (baseKey === 'countryOfOrigin' && isBlankValue(base)) base = resolved.country_of_origin?.value ?? null
  }
  else {
    base = resolved[baseKey]?.value

  }
  if (base === undefined) base = null
  return contentWireValue(projectCellValue(col, base), col.slot ? undefined : col.shape, col.slot?.of ?? col.key)
}

/**
 * The flat map a formula's `$ref` resolves against: every key the sheet exposes
 * for this row — columns AND attributes — valued by `sheetValueForColumn`.
 * A ref outside this map is UNKNOWN, and that is the whole point: it is the
 * same set the editor's autocomplete offers, so the two cannot disagree.
 */
export function formulaLookupMap(
  columns: Array<Pick<SheetColumn, 'key' | 'kind' | 'storage'> & Partial<Pick<SheetColumn, 'scope' | 'shape' | 'slot'>>>,
  product: Record<string, unknown>,
  resolved: Record<string, { value?: unknown } | undefined>,
  parent?: Record<string, unknown> | null,
): Record<string, unknown> {
  const flat: Record<string, unknown> = {}
  // Attributes first, so a column of the same name wins — the column is the
  // layer the sheet shows and the write targets (#677).
  for (const [k, v] of Object.entries(resolved)) flat[k] = v?.value ?? null
  for (const col of columns) {
    const value = sheetValueForColumn(col, product, resolved)
    flat[col.key] = !resolved[contentField(col.slot?.of ?? col.key)] && isBlankValue(value) && parent && col.scope === 'global'
      ? sheetValueForColumn(col, parent, resolved) : value
  }
  return flat
}

function normalise(v: unknown, kind: SheetColumn['kind']): unknown {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return v.toISOString()
  if (kind === 'number') return decimalToNumber(v)
  if (typeof v === 'object' && typeof (v as { toNumber?: unknown }).toNumber === 'function') return decimalToNumber(v)
  return v
}

/** The row's OWN storage for a key — what decides pinned vs inherited. */
function ownValue(row: ProductLike, col: SheetColumn, locale: string): unknown {
  if (col.storage === 'categoryAttributes') return row.categoryAttributes?.[col.key]
  return (row as unknown as Record<string, unknown>)[col.key]
}

/** Map the resolver's `ValueSource` onto the studio's layer vocabulary. */
function layerFor(source: string | null, hasAlias: boolean): CellLayer {
  // `null` = an EMPTY cell (#449): no layer supplied a value. Typed explicitly
  // rather than left to fall through `default:` — this file's tsconfig has
  // `strictNullChecks` off, so a null reaching a `string` parameter compiles
  // silently, and the behaviour would be right by accident rather than by
  // intent.
  if (source === null) return 'default'
  switch (source) {
    // P1 — the listing's own stored text (an old eBay title), not Master's: it differs from Master
    // on 80 of 82 REGAL eBay IT cells. It is the LISTING layer's value, so its reset is the
    // listing's "Follow Master". `follows`/`pinned` keep the resolver's intent (not an operator pin).
    case 'channelSnapshot':
      return hasAlias ? 'alias' : 'channel'
    case 'master':
    case 'masterLocale':
    case 'masterColumn':
      return 'master'
    case 'variant':
    case 'variantLocale':
      return 'variant'
    case 'channelOverride':
    case 'channelExplicit':
      // The SAME storage means "this alias's value" when the row belongs to an
      // alias, and "the primary listing's channel override" when it does not.
      // One field, two honest names, decided by the row — not by the caller.
      return hasAlias ? 'alias' : 'channel'
    default:
      return 'default'
  }
}

/** Where an eBay row's photos come from: the photo plan, the listing's old Image URLs list, Product media saved on the
 *  listing, or the Shared product's photos it follows. */
export type EbayPhotoSource = 'plan' | 'image-urls' | 'listing' | 'shared'

/** Review 2026-10-05 (finding 9) — why a photo plan family's Image URLs cell takes no edit. */
export const PHOTO_PLAN_IMAGE_URLS_REASON = 'This family uses the photo plan. Change its photos on the Media page.'
/** Amazon's product photo roots (main, other, swatch, safety): the ASIN's, one set for every SKU of the product. An offer
 *  image (`*_offer_image_locator*`) belongs to one seller SKU and is not one of them. */
const AMAZON_PRODUCT_PHOTO_ROOT = /^(?!.*offer_image_locator).*image_locator/

/**
 * Owner 2026-10-05 — the eBay Image URLs cell is the photo addresses of the list the Product media cell shows (what
 * Publish sends; photos only, eBay takes no videos). The listing's own list (its Product media, or its old Image URLs
 * list) is the listing's value; Shared photos, or the photo plan's (kept on the family's main product), are inherited.
 * No mapping rule decides an eBay photo, so `mapped` is null. Off the plan the cell stays editable: an edit writes Image
 * URLs (one list at a time, the last save wins). On the plan it is read-only: Publish sends the plan's photos and ignores
 * Image URLs, so an edit was saved and then snapped back to the plan's list (review finding 9).
 */
export function ebayPhotoCell(cell: StudioCellValue, urls: string[], from: EbayPhotoSource, row: { hasAlias: boolean; rootId: string }): StudioCellValue {
  const own = from === 'image-urls' || from === 'listing'
  const source = own ? 'channelExplicit' : 'master'
  return { ...cell, value: urls, source, inheritedFrom: own ? null : row.rootId, inherited: !own, mapped: null,
    layer: layerFor(source, row.hasAlias), pinned: own, follows: cell.follows === null ? null : !own,
    ...(from === 'plan' ? { editable: false, writable: false, writeBlockedReason: PHOTO_PLAN_IMAGE_URLS_REASON } : {}) }
}


/**
 * The mapping resolve is an ENRICHMENT, not the payload. The stored values are
 * the truth and stay editable without it, so it gets a budget and the sheet
 * ships without it rather than making the operator wait on it.
 */
/**
 * Layout spec §9.3 / §9.3c / §9.3d — column widths the contract owns, EVERY scope.
 *
 * `name` 220 (#371): the 21 name cells on eBay·IT hold 3 distinct values that are
 * byte-identical for their first 127 characters, and neither 380px (~45-50 chars)
 * nor 220px (~26-30) reaches the first difference — the extra 160px bought no
 * discrimination, while what does distinguish those rows already has its own
 * columns (Colore x Taglia).
 *
 * The three long-text columns 110 (#395/#396): gated on §9.3a, which landed — a
 * long-text cell renders its state as a mark with the counter in the tooltip, so
 * the column no longer has to be wide enough to read the value. Every scope,
 * because the argument is about the FIELD KIND, not the scope: 160px cannot show
 * a bullet point on any scope either, and in the sheet these cells' job is
 * `empty · filled · near · over · unchecked`, not content.
 */
const SPEC_WIDTHS: Record<string, number> = {
  name: 220,
  description: 110,
  // AM.1 — the bullet list is served as ten slot columns; each is a long-text cell of the same kind.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`bulletPoints_${i + 1}`, 110])),
}


/** Identity codes: refused on a parent row for a different reason than an axis. */
const IDENTITY_CODE_KEYS = new Set(['ean', 'gtin', 'upc'])

const MAPPING_TIMEOUT_MS = 8_000

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
      // Do not hold the process open for a timer that is only a deadline.
      if (typeof timer === 'object' && 'unref' in timer) (timer as { unref: () => void }).unref()
    }),
  ])
}

// ────────────────────────────────────────────────────────────────────
// The read
// ────────────────────────────────────────────────────────────────────

/**
 * R-LX-10 (on LX.R's P2-19, confirmed live by LX.6) — a Studio sheet read is
 * CACHE-ONLY by construction, not by every branch inside it remembering to be.
 *
 * `channel-specs/index.ts:73` falls back to `amazonSellerSpec` (an SP-API
 * `getDefinitionsProductType`) when a coordinate has no active `CategorySchema`
 * row and an account is present — measured by LX.6 on Amazon·PL / OUTERWEAR:
 * **2 provider attempts on a cold page load**, 0 on the three cached scopes. The
 * fallback is right for an on-demand caller that asks for live data
 * (`ReferenceSelectEditor.tsx`, `sheetRecovery.ts`, `reference-values.service.ts`
 * all pass an explicit intent) and wrong for a page load, so the SCOPE decides:
 * inside here `cachedSchemasOnly()` is true, the spec comes back `absent: true`
 * and the sheet reports it honestly in `meta.schemaMissing` instead of reaching
 * for the provider. Expiry is deliberately NOT a miss (the latest row is used
 * regardless of `expiresAt`, per VT.1) — only a MISSING row is.
 */
export async function getStudioSheet(input: GetStudioSheetInput): Promise<StudioSheet> {
  const started = Date.now()
  const { default: prisma } = await import('../../db.js')
  const sheet = await withCachedSchemas(() => inDatabaseReadTransaction(prisma, () => studioSheetRead(input)))
  return { ...sheet, meta: { ...sheet.meta, tookMs: Date.now() - started } }
}

/** Bulk Operations API-1 — the studio read of MANY families: one scope, a list of family roots, the same rows. */
export interface StudioFamiliesInput extends Omit<GetStudioSheetInput, 'productId'> {
  /** Family ROOT ids, in the order the families come back (resolve a child to its parent first). An unknown or deleted id is not read (`missingRootIds`). */
  rootIds: readonly string[]
}

/** One family of a many-family read: its header, its listing groups (channel scope) and its rows (root first, as the studio). */
export interface StudioFamilyBlock {
  family: StudioSheet['family']
  aliases: AliasGroup[]
  rows: StudioRow[]
}

/** The studio sheet of many families: ONE column set for all of them, then each family's own block, in the asked order. */
export interface StudioFamiliesSheet extends Omit<StudioSheet, 'family' | 'aliases' | 'rows'> {
  families: StudioFamilyBlock[]
  /** Asked ids with no live product (deleted or unknown): named, never silently dropped. */
  missingRootIds: string[]
}

/**
 * The studio sheet read for many families at once (Bulk Operations, `GET /api/products/studio/sheet`). It is the SAME read
 * as `getStudioSheet` — one code path: the studio reads one family through it — with the per-family reads made into one
 * `IN (…)` read each. The columns are built once for every family on the page; each row is built exactly as on its own
 * family's sheet (its own listings, aliases, link groups, photo plan, variation theme and stock cells).
 */
export async function readStudioFamilies(input: StudioFamiliesInput): Promise<StudioFamiliesSheet> {
  const started = Date.now()
  const { default: prisma } = await import('../../db.js')
  const sheet = await withCachedSchemas(() => inDatabaseReadTransaction(prisma, () => studioFamiliesRead(input)))
  return { ...sheet, meta: { ...sheet.meta, tookMs: Date.now() - started } }
}

async function studioSheetRead(input: GetStudioSheetInput): Promise<StudioSheet> {
  const { default: prisma } = await import('../../db.js')
  // ── 1. the family: a parent OR a child id names it ────────────────
  const seed = await prisma.product.findFirst({
    where: { id: input.productId, deletedAt: null },
    select: { id: true, parentId: true },
  })
  if (!seed) throw new UnknownProductError(input.productId)
  const { productId, ...scope } = input
  const sheet = await studioFamiliesRead({ ...scope, rootIds: [seed.parentId ?? seed.id] }, productId)
  const [one] = sheet.families
  return { scope: sheet.scope, family: one.family, columns: sheet.columns, groups: sheet.groups, aliases: one.aliases, rows: one.rows,
    counts: sheet.counts, schema: sheet.schema, meta: sheet.meta }
}

/** `unknownProductId`: the studio's one-family read — a missing family root is its `UnknownProductError`, before any other work. */
async function studioFamiliesRead(input: StudioFamiliesInput, unknownProductId?: string): Promise<StudioFamiliesSheet> {
  const t0 = Date.now()
  // #513(3) — per-phase server timing, IN the request. An outside instrument
  // localises cost to a route and cannot say what the route WAITS on; a 50-row
  // family measured 9,045 ms and the question is which phase owns it.
  // Kept on `meta` rather than logged: a number nobody can read is not a
  // measurement, and this makes every slow read self-describing.
  const phases: Record<string, number> = {}
  let _pm = Date.now()
  const mark = (name: string) => { const n = Date.now(); phases[name] = (phases[name] ?? 0) + (n - _pm); _pm = n }
  const market = String(input.market).toUpperCase()
  const wantChannel = input.scope === 'channel' ? String(input.channel ?? '').toUpperCase() : null
  const { default: prisma } = await import('../../db.js')

  // ── 1. the families ───────────────────────────────────────────────
  // ONE read for every family asked: the roots and their children. Each family then keeps the studio's own order (root
  // first, children by SKU) — the read's order, kept by the partition below.
  const askedRoots = [...new Set(input.rootIds)]
  const members = askedRoots.length ? await prisma.product.findMany({
    where: { OR: [{ id: { in: askedRoots } }, { parentId: { in: askedRoots } }], deletedAt: null },
    // `images` rides the family read — one query, not one per row.
    select: { ...PRODUCT_SELECT, images: { select: { ...FACE_IMAGE_SELECT, id: true, mediaType: true, posterUrl: true, alt: true }, orderBy: FACE_IMAGE_ORDER_BY } },
    orderBy: [{ parentId: { sort: 'asc', nulls: 'first' } }, { sku: 'asc' }],
  }) : []
  mark('family')
  const asked = new Set(askedRoots)
  const membersByRoot = new Map<string, typeof members>()
  for (const p of members) {
    // The studio's own family rule (`id = root OR parentId = root`): an asked id is the root of its family, every other row
    // belongs to its parent. The callers ask for roots (the studio resolves a child to its parent first).
    const owner = asked.has(p.id) ? p.id : p.parentId
    if (!owner || !asked.has(owner)) continue
    const list = membersByRoot.get(owner)
    if (list) list.push(p)
    else membersByRoot.set(owner, [p])
  }
  const families = askedRoots.flatMap((rootId) => {
    const family = membersByRoot.get(rootId) ?? []
    const root = family.find((p) => p.id === rootId)
    return root ? [{ rootId, root, family, children: family.filter((p) => p.id !== rootId) }] : []
  })
  const missingRootIds = askedRoots.filter((rootId) => !families.some((f) => f.rootId === rootId))
  if (unknownProductId !== undefined && missingRootIds.length) throw new UnknownProductError(unknownProductId)
  /** Every member of every family, family by family (for one family: the studio's family read, row for row). */
  const allMembers = families.flatMap((f) => f.family)
  const rootIds = families.map((f) => f.rootId)

  // ── 2. the columns for this scope ─────────────────────────────────
  let productTypes = [...new Set(allMembers.map((p) => p.productType).filter(Boolean) as string[])]
  const variationAxes = [...new Set(allMembers.flatMap((p) => (Array.isArray(p.variationAxes) ? p.variationAxes : [])))]
  // Narrowing to ONE channel matters: `maxLength`/`maxBytes` are the TIGHTEST
  // cap across the coordinates in the set, so asking for every channel shows
  // eBay's scope Amazon's tighter title cap and calls it eBay's.
  //
  // ⚠ This used `channels`, which does NOT narrow — it force-INCLUDES past the
  // presence filter and excludes nothing. The comment above described a
  // correctness property the code never had: measured on GALE-JACKET, master /
  // Amazon·IT / eBay·IT returned byte-identical column sets and all 36 capped
  // columns on the EBAY scope carried `capFrom: "Amazon · IT"`. `onlyChannels`
  // is the real filter.
  // AM.1 — the eBay leaf categories this family is listed under decide which aspects the eBay
  // coordinate declares. One light read of the family's eBay listings, before the column build.
  const context = wantChannel ? await productCategoryContext(allMembers.map(p => p.id), wantChannel, market, input.accountId) : null
  if (wantChannel === 'AMAZON') productTypes = context!.categories
  const ebayCategoryIds = wantChannel === 'EBAY' ? context!.categories : []
  const columnSet = await getStudioColumns({
    accountId: context?.connectionId,
    locale: input.locale,
    market,
    productTypes,
    familyIds: [...new Set(allMembers.map(p => p.familyId).filter((v): v is string => !!v))],
    savedFields: savedAttributeFields(allMembers.map(p => p.categoryAttributes)),
    // P3b S4 — only the saved keys that belong on Shared (not channel-placed, archived or channel-only).
    savedFieldsFor: 'shared',
    variationAxes,
    ebayCategoryIds,
    etsyCategoryIds: wantChannel === 'ETSY' ? context!.categories : [],
    ...(wantChannel === 'SHOPIFY' ? { shopifyCategoryIds: context!.categories } : {}),
    scopeKind: wantChannel ? 'channel' : 'master',
    // ⚠ BOTH options, and the pair is load-bearing. `onlyChannels` narrows to
    // this channel's caps; `includeEmptyChannels` keeps a coordinate the product
    // is NOT yet listed on. Narrowing alone dropped every unlisted coordinate
    // (`coordinatesFor` filters on `present`), so eBay·DE returned zero
    // coordinates and the scope threw `scope_not_available` — killing the create
    // path, which is exactly the case where an operator opens a scope to list
    // there for the first time. The two pull in opposite directions on one call.
    ...(wantChannel ? { onlyChannels: [wantChannel], includeEmptyChannels: true } : {}),
  })
  /* Bulk operations PAGE-3b2 (12-09) — a family with NO category on this channel, read beside families that have one: the
     columns above are built for those families' categories, so each carries their product types and none applied to it
     ("Not applicable to this category."), while read alone the same family gets the channel's generic columns, which apply
     to it. Its rows are judged against that generic set — the one its own read builds (cached) — so a family's writable
     cells are the same alone and on a page of many. Families with a category are judged as before. */
  /** No row of these products (any listing of theirs) has a category on this channel: their own read builds the generic set. */
  const withoutCategory = (productIds: ReadonlyArray<string>) => {
    const ids = new Set(productIds)
    return ![...(context?.byRow ?? new Map<string, { channelCategoryId?: string | null }>()).entries()]
      .some(([key, category]) => ids.has(key.slice(0, key.indexOf(':'))) && !!category.channelCategoryId)
  }
  const genericColumns = wantChannel && context && context.categories.length > 0 && families.some((f) => withoutCategory(f.family.map((p) => p.id)))
    ? new Map((await getStudioColumns({
      accountId: context.connectionId, locale: input.locale, market, productTypes: wantChannel === 'AMAZON' ? [] : productTypes,
      familyIds: [...new Set(allMembers.map(p => p.familyId).filter((v): v is string => !!v))],
      savedFields: savedAttributeFields(allMembers.map(p => p.categoryAttributes)), savedFieldsFor: 'shared', variationAxes,
      ebayCategoryIds: [], etsyCategoryIds: [], ...(wantChannel === 'SHOPIFY' ? { shopifyCategoryIds: [] } : {}),
      scopeKind: 'channel', onlyChannels: [wantChannel], includeEmptyChannels: true,
    })).columns.map((c) => [c.key, c] as const))
    : null
  mark('columns')
  const { coordinates, locale: marketLocale, droppedKeys, schemaMissing, schemaAge, availableMarkets, coverage } = columnSet
  // P1 — widened below by the eBay item specifics the family stores outside its category (a copy: the set is cached).
  let columns = columnSet.columns, columnGroups = columnSet.groups
  // Sheet publish parity, build shape v2 (Owner 2026-10-04) — the Nexus product status (`Product.status`) is the Products
  // list's "Catalog status", not a selling state, so the Shared scope no longer shows it: every channel scope has its own
  // Status column (Active / Inactive / Ended, sent by Publish). The field registry, the master-field gate, the Products
  // list's bulk edit and the workbook import and export keep it.
  if (!wantChannel && !input.catalogStatus) columns = columns.filter((c) => !(c.key === 'status' && c.storage === 'column'))
  const locale = normalizeLanguage(input.locale ?? marketLocale)

  let coordinate: SheetCoordinate | null = null
  if (wantChannel) {
    coordinate = coordinates.find((c) => c.channel === wantChannel) ?? null
    if (!coordinate) {
      // `coordinates` is ALREADY narrowed to `wantChannel` by `onlyChannels`, so
      // deriving "where else could I go" from it can only ever return
      // [wantChannel] or nothing — it structurally cannot answer the question
      // the field exists to answer. Re-read the market's FULL coordinate set so
      // the answer comes from the marketplace rows. Error path only, and the
      // build is cached, so the happy path pays nothing for it.
      const full = await getStudioColumns({ market, productTypes, variationAxes, ebayCategoryIds, includeEmptyChannels: true })
      throw new ScopeNotAvailableError(wantChannel, market, [...new Set(full.coordinates.map((c) => c.channel))])
    }
  }
  // Amazon sheet gaps (D1) — on a channel sheet Mode / Qty / Buffer replace the raw quantity columns (the specs keep them).
  const stock = coordinate ? await loadStudioStock() : null
  if (stock && coordinate) columns = stock.withoutRawQuantityColumns(columns, coordinate.channel)

  const scope: StudioScope = coordinate
    ? { kind: 'channel', channel: coordinate.channel, marketplace: coordinate.marketplace, label: coordinate.label, connectionId: null, locale }
    : { kind: 'master', channel: null, marketplace: null, label: 'Master', connectionId: null, locale }

  // ── 3. aliases, listings, link groups ─────────────────────────────
  const memberIds = allMembers.map((p) => p.id)

  // #473 — one read for the whole family's formulas. Never per cell: a 97-column
  // sheet would otherwise be one query per cell per row.
  //
  // `channel`/`marketplace`/`locale` are NOT NULL with `''` as the "not scoped"
  // sentinel, deliberately: Postgres treats NULLs as DISTINCT in a unique index,
  // so nullable columns would accept the SAME master formula twice with no way
  // to say which wins (reference_prisma_upsert_on_conflict). Match with `''`,
  // never `null`.
  let formulaRows = await prisma.cellFormula.findMany({
    where: {
      productId: { in: memberIds },
      scope: coordinate ? 'channel' : 'master',
      channel: coordinate ? coordinate.channel : '',
      marketplace: coordinate ? coordinate.marketplace : '',
      channelConnectionId: coordinate ? context?.connectionId ?? '' : '',
      // A formula may be pinned to one locale or apply to every locale (`''`).
      // Both are matched here and the locale-specific one wins below.

    },
    select: { productId: true, aliasKey: true, fieldKey: true, locale: true, expr: true, lastError: true, dependsOn: true },
  })
  mark('formulas')
  const formulaByProduct = new Map<string, Map<string, (typeof formulaRows)[number]>>()
  for (const f of formulaRows) {
    const column = columns.find(c => c.key === f.fieldKey)
    if (f.locale && normalizeLanguage(f.locale) !== locale && (!column || column.storage === 'localizedContent')) continue
    let m = formulaByProduct.get(`${f.productId}:${f.aliasKey ?? ''}`)
    if (!m) { m = new Map(); formulaByProduct.set(`${f.productId}:${f.aliasKey ?? ''}`, m) }
    const existing = m.get(f.fieldKey)
    // Locale-specific beats the all-locale row; otherwise first wins.
    if (!existing || (existing.locale === '' && f.locale !== '')) m.set(f.fieldKey, f)
  }

  const [allAliasRows, listingRows, allLinkGroups] = await Promise.all([
    coordinate
      ? prisma.productListingAlias.findMany({
          where: { productId: { in: rootIds }, channel: coordinate.channel, marketplace: coordinate.marketplace, status: 'ACTIVE', channelConnectionId: context?.connectionId ?? null },
          orderBy: { position: 'asc' },
        })
      : Promise.resolve([]),
    coordinate
      ? prisma.channelListing.findMany({
          where: { productId: { in: memberIds }, channel: coordinate.channel, marketplace: coordinate.marketplace, channelConnectionId: context?.connectionId ?? null },
          select: LISTING_SELECT,
        })
      : Promise.resolve([]),
    prisma.fieldLinkGroup.findMany({
      where: { productId: { in: rootIds } },
      select: { fieldKey: true, variantId: true, translatePolicy: true, sourceLanguage: true, members: true, id: true, productId: true },
    }),
  ])
  const [reachListings, reachMarkets] = coordinate ? await Promise.all([
    prisma.channelListing.findMany({ where: { productId: { in: memberIds } }, select: { id: true, productId: true, channel: true, marketplace: true, title: true, description: true, titleOverride: true, descriptionOverride: true, bulletPointsOverride: true, followMasterTitle: true, followMasterDescription: true, followMasterBulletPoints: true, translations: true } }),
    prisma.marketplace.findMany({ select: { channel: true, code: true, languages: true, language: true } }),
  ]) : [[], []]
  // Per product: a cell asks only for its own product's listings (on many families, never a scan of every family's).
  const reachByProduct = new Map<string, typeof reachListings>()
  for (const listing of reachListings) {
    const list = reachByProduct.get(listing.productId)
    if (list) list.push(listing)
    else reachByProduct.set(listing.productId, [listing])
  }
  mark('related')

  // P1 (report 3 I-3.4, report 6 I-8b) — item specifics the family's listings store that are not in eBay's list for the
  // category still publish; they are served as editable, clearable columns ("Other item specifics").
  if (coordinate?.channel === 'EBAY') {
    const { otherItemSpecificColumns, OTHER_SPECIFICS_GROUP } = await import('./channel-specs/ebay-other-specifics.js')
    const other = otherItemSpecificColumns({ columns, coordinateLabel: coordinate.label, listings: listingRows, category: context?.categories[0] ?? null })
    if (other.length) {
      columns = [...columns, ...other]
      columnGroups = [...(columnGroups ?? []), OTHER_SPECIFICS_GROUP]
    }
  }

  // 2026-10-01 — the sheet's groups: the Amazon names, order and one colour each, on every sheet (`@nexus/shared/sheet-groups`).
  // Here, before the rows are built, so each row's completeness counts by the groups the sheet shows. Presentation only:
  // the channel specs keep their own groups for the mapping page and the sharing rules.
  ;({ columns, groups: columnGroups } = groupSheetColumns(columns, coordinate?.channel))

  // ── 3b. what the MAPPING ENGINE would ship for these cells ────────
  // Composed IN-PROCESS (hub ruling #15.2 / #20.1): one payload, no second HTTP
  // hop, and PES.2/3 are barred from fetching PES.6 separately. `status` and
  // every verdict below come from PES.6 — this service never decides what
  // "mapped" means, because a constant/expression rule has an EMPTY
  // `rule.source` and anything inferring mapped-ness from that under-counts.
  let mappingMeta: StudioSheet['meta']['mapping'] = null
  const mappedByRow: Record<string, Record<string, ResolvedCell>> = {}
  if (coordinate && input.includeMapping !== false) {
    // Let the resolver select each listing's category. Pinning the master's Amazon productType
    // here selected OUTERWEAR rules on eBay and bypassed category mappings on both channels.
    try {
      // The IMPORT is bounded too, not just the call. PES.6's barrel connects to
      // its Redis-backed queue during module INITIALISATION, so a dynamic import
      // of it blocks before any function of ours runs — measured locally as >60s
      // with no output at all. Bounding only the call left the hang untouched.
      const { resolveChannelValues } = await withTimeout(
        import('./mapping/index.js'),
        MAPPING_TIMEOUT_MS,
        `mapping module load exceeded ${MAPPING_TIMEOUT_MS}ms (its queue backend is unreachable)`,
      )
      // ⚠ BOUNDED. The mapping resolver reaches a Redis-backed queue on the way
      // in; when that host is unreachable it does not throw, it RETRIES —
      // measured locally as an indefinite hang emitting only queue errors. An
      // unbounded await here would hang the whole sheet read on an infrastructure
      // problem that has nothing to do with the stored values the operator is
      // trying to edit. A read that fails fast and says why beats one that spins
      // (reference_networkidle_gate_hung_request).
      // The primary listing ('') for every member; an alias for the members of ITS family only (an alias belongs to one root).
      const asks = [{ aliasKey: '', productIds: memberIds }, ...families.flatMap((f) => allAliasRows.filter((alias) => alias.productId === f.rootId)
        .map((alias) => ({ aliasKey: alias.id, productIds: f.family.map((p) => p.id) })))]
      const resolutions = await withTimeout(
        Promise.all(asks.map(async ({ aliasKey, productIds }) => ({ aliasKey, result: await resolveChannelValues({
          aliasKey,
          channelConnectionId: context?.connectionId ?? null,
          channel: coordinate.channel,
          marketplace: coordinate.marketplace,
          productIds,
          // Asked by the CHANNEL's own field names (`bullet_point`, `item_name`), which is what the
          // engine's rules are keyed on — never by the merged sheet keys or slot keys. Measured
          // 2026-09-05: sending 186 sheet keys made the resolve 3.7 s; ~107 channel keys is the truth.
          fieldKeys: [...new Set(columns.map((c) => c.channels?.[coordinate.label]?.key ?? c.channels?.[coordinate.label]?.attribute).filter((k): k is string => !!k))],
          slotFieldKeys: [...new Set(columns.filter(c => c.slot).map(c => c.channels?.[coordinate.label]?.key ?? c.channels?.[coordinate.label]?.attribute).filter((k): k is string => !!k))],
          locale,
        }) }))),
        MAPPING_TIMEOUT_MS * Math.max(1, Math.ceil(memberIds.length / 250)),
        'Channel mapping resolution timed out; retry to validate the complete family.',
      )
      const resolved = resolutions[0].result
      for (const { aliasKey, result } of resolutions) for (const [id, cells] of Object.entries(result.byProduct)) mappedByRow[`${id}:${aliasKey}`] = cells
      mark('mapping')
      mappingMeta = {
        categoryByProduct: resolved.categoryByProduct,
        missingProductIds: [...new Set(resolutions.flatMap(({ result }) => result.missingProductIds))],
        productLevelOnly: false,
        skippedReason: null,
      }
    } catch (err) {
      // A mapping failure must not take the sheet down: the stored values are
      // still the truth and are still editable. The cells report `mapped: null`
      // and the reason travels with the payload instead of vanishing into a log.
      mappingMeta = {
        categoryByProduct: {},
        missingProductIds: memberIds,
        productLevelOnly: true,
        skippedReason: err instanceof Error ? err.message : String(err),
      }
    }
  }

  scope.connectionId = context?.connectionId ?? null

  // listings keyed by `${productId}:${aliasId ?? ''}`
  const listingByRow = new Map<string, (typeof listingRows)[number]>()
  for (const l of listingRows) listingByRow.set(`${l.productId}:${l.aliasId ?? ''}`, l)
  // E5 — the Listing ID cell's "Differs on Etsy": Etsy's last content read, ONE query for the whole sheet (Etsy only, E5 §7 Q1).
  // A mark, not the sheet: an unreadable drift store must not take the sheet down. It is then NOT COMPUTED — the listing
  // carries no `contentDrift` at all — never `null`, which says "no difference recorded" (the exclusion store's rule, below).
  let contentDrift: Map<string, SheetContentDrift> | null = new Map()
  if (coordinate?.channel === 'ETSY' && listingRows.length) {
    try { contentDrift = await contentDriftByListing(listingRows.map((l) => l.id), ETSY_CONTENT_SOURCE) }
    catch { contentDrift = null }
  }

  // ── 4. the alias groups to project each family through ────────────
  // The PRIMARY listing is always a group, so the client renders ONE uniform
  // list and never special-cases the un-aliased rows. Its name is the studio's one
  // word for it, "Main listing" (review 2026-10-05: the picker, Presentation and band).
  // An alias belongs to ONE family root: each family is projected through its own.
  const groupsOf = (rootId: string): Array<{ id: string | null; label: string; position: number; status: string }> => [
    { id: null, label: 'Main listing', position: 0, status: 'ACTIVE' },
    ...allAliasRows.filter((a) => a.productId === rootId).map((a) => ({ id: a.id, label: a.label, position: a.position, status: a.status })),
  ]

  // ── 5. pure per-row work ──────────────────────────────────────────
  // Validators are per (coordinate, productType, isParent) — built once here,
  // never per row.
  const validatorCache = new Map<string, ReturnType<typeof buildCoordinateValidators>>()
  const readinessCoord: SheetCoordinate = coordinate ?? { channel: 'MASTER' as SheetCoordinate['channel'], marketplace: market, label: 'Master', inMarket: true,
    languages: coordinates.find(c => c.channel === 'AMAZON' && c.marketplace === market)?.languages }
  const missingSchemaFor = (category: string | null | undefined) => !!coordinate &&
    ((coordinate.channel !== 'SHOPIFY' && !category) ||
      (schemaMissing ?? []).some(key => key === category || key === `${coordinate.channel}:${category}` || key === `${coordinate.channel}:*`))
  const validatorsFor = (row: { isParent: boolean; productType: string | null; familyId?: string | null }) => {
    const key = `${row.isParent}:${row.productType ?? ''}:${row.familyId ?? ''}`
    let v = validatorCache.get(key)
    if (!v) { v = buildCoordinateValidators(columns, readinessCoord, row); validatorCache.set(key, v) }
    return v
  }

  // A family on the photo plan: the "Product media" cell reads the plan (P3c), never the older gallery store. One read of
  // the plans for every family; only a family on the plan loads its own (`sheetMediaPlans`).
  const mediaPlans = await sheetMediaPlans(rootIds)
  // Amazon sheet gaps (D4=B, D3) — the offer columns' rule (draft over live, holds, Publish words) and the real fulfilment code.
  const offerCells = coordinate?.channel === 'AMAZON' ? await (await import('./amazon-offer-cells.js')).loadAmazonOfferCells({ listingIds: listingRows.map((l) => l.id), keys: columns.map((c) => c.key), canEditPrice: input.canEditPrice !== false }) : null
  // S11 — the first column's SKU stores for every listing of this coordinate (`studio-sheet-sku.ts`).
  const skuStores = coordinate ? await readSheetSkuStores(prisma, listingRows.map((l) => l.id), coordinate.channel) : null

  // Each family's rows are built exactly as on its own sheet: its own root, children, aliases, link groups and photo plan.
  const built: Array<(typeof families)[number] & { groups: ReturnType<typeof groupsOf>; projections: ReturnType<typeof groupsOf>; rows: StudioRow[] }> = []
  for (const { rootId, root, family, children } of families) {
    const groups = groupsOf(rootId)
    const projections = coordinate ? groups : [{ id: null, label: 'Master', position: 0, status: 'ACTIVE' }]
    const linkGroups = allLinkGroups.filter((g) => g.productId === rootId)
    const linkGroupLikes: FieldLinkGroupLike[] = linkGroups as unknown as FieldLinkGroupLike[]
    /* P1 (report 2 I-11) — which per-variant columns the FAMILY row holds for its variations: the axis wording only for
       real axes, and a family value (`familyRowHoldsValue`) editable on the family row of the Shared sheet. */
    const variationAxisKeys = new Set((Array.isArray(root.variationAxes) ? root.variationAxes : []).map((a) => canonicalVariantAxis(String(a))))
    const withAxis = <C extends { key: string; scope: string }>(col: C) => ({ ...col, axis: col.scope === 'per_variant' && variationAxisKeys.has(canonicalVariantAxis(col.key)) })
    const rows: StudioRow[] = []
    const mediaPlan = mediaPlans.get(rootId) ?? null
    /* PAGE-3b2 — this family has no category on this channel while others on the page have: its rows read the generic set. */
    const familyGeneric = genericColumns && withoutCategory(family.map((p) => p.id)) ? genericColumns : null

    for (const projection of projections) {
      mark('preRows')
      for (const product of family) {
        const productRole = productRoleOf({ ...product, childCount: product.parentId ? 0 : children.length })
        const isParent = productRole === 'parent'
        const parent = product.parentId ? (root as unknown as ProductLike) : null
        const listingRow = coordinate ? listingByRow.get(`${product.id}:${projection.id ?? ''}`) ?? null : null

        const rowCategory = coordinate ? categoryForListing(context?.defaults[product.id], coordinate.channel, listingRow?.platformAttributes) : null
        const effectiveCategory = rowCategory ? rowCategory.channelCategoryId : product.productType
        const rowShape = { isParent, productType: effectiveCategory, familyId: product.familyId ?? root.familyId }
        /* PAGE-3b2 — a row of a family with no category here is judged against the channel's generic columns (see
           `genericColumns`): a column the generic set does not hold does not apply to it, as it would not exist on its own read. */
        const genericRule = familyGeneric
        const appliesHere = (col: Parameters<typeof columnApplies>[0] & { key: string }) => {
          if (!genericRule) return columnApplies(col, rowShape)
          const own = genericRule.get(col.key)
          return !!own && columnApplies(own, rowShape)
        }
        const resolved: ResolvedAttributes = resolveAttributes({
          localizableKeys: columns.filter(c => c.storage === 'localizedContent').map(c => c.slot?.of ?? (c.key === 'name' ? 'title' : c.key)),
          product: product as unknown as ProductLike,
          parent,
          // Master scope resolves WITHOUT a listing so a cell shows the stored
          // truth; channel scope resolves WITH it so the cell shows what that
          // listing would actually publish.
          channelListing: (listingRow as unknown as ChannelListingLike) ?? null,
          marketLanguages: coordinate?.languages,
          locale,
        })

        const values: Record<string, StudioCellValue> = {}
        const draftWarnings: ReadinessIssue[] = []
        const rowColumns = coordinate ? columns.map(header => columnForCategory(header, coordinate.label, effectiveCategory)) : columns
        // Amazon replaces whole roots. A writable leaf still warns when its companion makes that root immutable.
        const immutableAmazonRoots = coordinate?.channel === 'AMAZON' && listingRow?.externalListingId
          ? new Set(rowColumns.flatMap(col => {
            const facts = col.channels?.[coordinate.label]
            const inCategory = facts?.categories?.some(category => category === '*' || category.toUpperCase() === effectiveCategory?.toUpperCase())
            return inCategory && facts?.editableOnExisting === false && facts.attribute ? [facts.attribute] : []
          })) : null
        for (const col of rowColumns) {


          let base: SheetCellValue | null = null
          let divergence: { publishesAs: unknown; note: string } | null = null
          let fulfilmentReported: 'AFN' | null = null
          const contentHit = resolved[contentField(col.slot?.of ?? col.key)]?.language ? resolved[contentField(col.slot?.of ?? col.key)] : null
          const routing = resolveWriteRouting(col, coordinate, projection.id, { requested: locale, primary: PRIMARY_CONTENT_LOCALE,
            resolved: contentHit ? { tier: contentHit.tier, language: contentHit.language, follows: contentHit.tier === 'pin' ? contentHit.follows ?? false : true } : undefined,
            market: coordinate?.marketplace, accountId: context?.connectionId ?? undefined,
            // LX.F2 R-LX-16 — the coordinate's own language authority, the same list
            // the resolver is handed at :1206, so the acknowledgement can never offer
            // a pin the write path refuses.
            languages: coordinate?.languages,
            // The listings a shared write reaches: those that show the shared text, and this cell's own listing (choosing
            // the shared text here follows it). Another listing's own text — a legacy snapshot too — stays as it is.
            reach: [...new Set((reachByProduct.get(product.id) ?? []).filter(listing => marketLanguages(listing.channel, listing.marketplace, reachMarkets).includes(locale) && (listing.id === listingRow?.id ? listingFollowsContent : listingShowsSharedContent)(listing, col.slot?.of ?? col.key, locale, marketLanguages(listing.channel, listing.marketplace, reachMarkets))).map(listing => `${channelLabel(listing.channel)} · ${listing.marketplace} (${locale})`))] })
          if (contentHit) {
            base = { value: sheetValueForColumn(col, product as unknown as Record<string, unknown>, resolved),
              source: contentHit.source, inheritedFrom: contentHit.inheritedFrom,
              inherited: contentHit.contentProvenance?.member === 'inherited' }
          } else if (col.storage === 'column') {
            // #674 — the cell shows the layer the WRITE targets, and says so when
            // another layer disagrees.
            //
            // #508(1) had this branch prefer the resolver, which layers
            // `categoryAttributes` OVER the legacy column. That fixed the screen
            // (the sheet showed what publishes) and left the WRITE pointing at the
            // column — so a `brand` PATCH landed in the column and the cell went on
            // showing the attribute, permanently. Not staleness: no cache, no
            // duration, a different store. Worse than display, because #641's
            // reconcile reads this endpoint to resolve an unknown write and would
            // have called a landed write `refused`, telling the operator to retype
            // something already saved.
            //
            // Read store = write store. Where the resolver holds a DIFFERENT
            // non-blank value the cell carries it explicitly rather than silently
            // showing one or the other — the honest state until canonicality is
            // ruled (Owner item 29). Measured: exactly one key has an attribute
            // twin (`brand`, on one product), so this mark is rare by construction
            // and its absence is meaningful.
            // ONE derivation, shared with the formula lookup (#728). Behaviour
            // here is unchanged — proven by hashing this endpoint's response
            // before and after the extraction.
            const raw = sheetValueForColumn(col, product as unknown as Record<string, unknown>, resolved)
            if (!isBlank(raw)) base = { value: raw, source: 'masterColumn', inheritedFrom: null, inherited: false }
            else if (parent && col.scope === 'global') {
              const inherited = sheetValueForColumn(col, parent as unknown as Record<string, unknown>, resolved)
              if (!isBlankValue(inherited)) base = { value: inherited, source: 'masterColumn', inheritedFrom: rootId, inherited: true }
            }
            const alt = resolved[col.key]
            if (alt && !isBlank(alt.value) && String(alt.value) !== String(raw ?? '')) {
              divergence = {
                publishesAs: alt.value,
                note: `This cell edits the master column, which holds ${JSON.stringify(raw ?? null)}. An attribute of the same name holds ${JSON.stringify(alt.value)}, and that is what publishes.`,
              }
            }
          } else {
            // AM.1 — ONE derivation for every storage (`sheetValueForColumn`): a slot reads its list's
            // store and projects one item, a list/measure normalises its shape, the content trio falls
            // back to its Product column. This branch used to read `resolved[col.key]` directly, so a
            // master slot (`bulletPoints_3`) — a key no store holds — read nothing (rehearsal 2026-09-05:
            // the write landed in `Product.bulletPoints[2]` and the cell stayed empty).
            const baseKey = contentField(col.slot?.of ?? col.key)
            const raw = sheetValueForColumn(col, product as unknown as Record<string, unknown>, resolved)
            if (resolved[baseKey] || !isBlankValue(raw)) {
              const hit = resolved[baseKey]
              const own = ownValue(product as unknown as ProductLike, { ...col, key: baseKey }, locale)
              const fromColumn = !hit || isBlankValue(hit.value)
              base = {
                value: raw,
                source: fromColumn ? 'masterColumn' : hit.source,
                inheritedFrom: fromColumn ? null : hit.inheritedFrom,
                inherited: !fromColumn && !isParent && (col.scope === 'global' || familyRowHoldsValue(withAxis(col))) && isBlank(own) && hit.inheritedFrom !== null,
              }
            }
          }
          // #449 / D14 — a declared column is a PROMISE: every row carries a cell
          // for every declared column, empty where there is no value.
          //
          // `continue` here is the Owner's "I cannot write a lot of attributes such
          // as color". Measured on XAVIA Amazon·IT: 97 declared columns, 21 cells
          // per row, so **76 declared columns had no cell on any row** — `color`
          // among them. `values['color']` was `undefined`, so the client's
          // `isCellEditable` said false and there was nothing to carry a reason.
          // The write path worked the whole time; the read never offered the cell.
          //
          // An empty cell is NOT skipped and NOT half-built: it carries the same
          // routing as a filled one, so a client never has to synthesise
          // `writable`/`writeVerb` — those are the server's answers. It also still
          // carries `mapped`, because a cell with no stored value can have a
          // DERIVED one, and dropping it hid the derived layer on exactly the
          // cells where it is the only content.
          // The same stored-state reader drives the grid, import previews and channel mapping.
          // An explicit blank is a stored value; follow flags suppress stale listing snapshots.
          const channelFacts = coordinate ? col.channels?.[coordinate.label] : undefined
          if (!contentHit && coordinate && routing.writeTarget === 'channelListing' && listingRow) {
            const channelColumn = routing.writeVerb === 'master' ? CHANNEL_WRITABLE[col.slot?.of ?? col.key] : undefined
            const store = channelFacts?.store ?? (channelColumn ? { kind: 'listingColumn' as const,
              column: channelColumn === 'bulletPoints' ? 'bulletPointsOverride' : channelColumn,
              followFlag: FOLLOW_BY_KEY[col.slot?.of ?? col.key] } : undefined)
            const stored = storedChannelState(listingRow as unknown as Record<string, unknown>, store,
              [...new Set([col.slot?.of ?? col.key, channelFacts?.key ?? col.key])])
            if (stored.state === 'stored') {
              const raw = coordinate.channel === 'EBAY' ? normalizeEbayListingValue(col.key, stored.value) : stored.value
              base = { value: projectCellValue(col, col.shape === 'measure' || col.shape === 'list' ? raw : normalise(raw, col.kind)),
                source: 'channelExplicit', inheritedFrom: null, inherited: false }
            }
          }

          // 2026-09-27 — the Fulfillment method cell shows the ONE rule the Matrix and the Amazon publish step read
          // (`effectiveFulfilment`): what this listing will be published as. The channel's own answers (an active offer,
          // the typed column, Amazon's reported code) are explicit; the flat mirror and the product flag are inherited.
          if (coordinate?.channel === 'AMAZON' && col.key === AMAZON_FULFILMENT_KEY) {
            const row = listingRow as { fulfillmentMethod?: string | null; platformAttributes?: unknown; offers?: Array<{ fulfillmentMethod: string | null }> } | null
            const effective = effectiveFulfilment({ activeOfferMethod: row?.offers?.[0]?.fulfillmentMethod, typed: row?.fulfillmentMethod,
              platformAttributes: row?.platformAttributes, productMethod: (product as { fulfillmentMethod?: string | null }).fulfillmentMethod ?? null })
            const code = effective?.method === 'FBA' ? col.options?.find((o) => o.startsWith('AMAZON_')) : effective?.method === 'FBM' && col.options?.includes('DEFAULT') ? 'DEFAULT' : undefined
            const own = effective?.source === 'offer' || effective?.source === 'set' || effective?.source === 'reported'
            base = code ? { value: code, source: own ? 'channelExplicit' : 'master', inheritedFrom: own ? null : rootId, inherited: !own } : null
            // D9 = A — Amazon's last report says FBA while Nexus sends FBM: the cell says so, in the Matrix's words.
            if (base && effective?.method === 'FBM' && reportedFulfilment(row?.platformAttributes) === 'AFN') fulfilmentReported = 'AFN'
          }

          // The mapped category fills only the coordinate channel's own category field (`CHANNEL_CATEGORY_FIELD`), never
          // another channel's key — Shopify's free-text `productType` is not its category.
          if (!base && coordinate && col.key === channelCategoryField(coordinate.channel) && effectiveCategory) {
            base = { value: categoryFieldValue(col.kind, effectiveCategory), source: 'master', inheritedFrom: rootId, inherited: true }
          }
          const empty: SheetCellValue = { value: contentWireValue(null, col.slot ? undefined : col.shape), source: null, inheritedFrom: null, inherited: false }
          const cell = base ?? empty

          const link = coordinate
            ? linkForCoordinate(linkGroupLikes, col.key, coordinate.channel, coordinate.marketplace, isParent ? null : product.id, locale)
            : null
          const layer = link ? 'linked' : layerFor(cell.source, projection.id !== null)
          // D14.2 — `follows` is DERIVED from where the cell writes, never from a
          // fixed list of six.
          //
          // Measured 2026-09-02: on Amazon·IT the fixed list set it on 6 cells
          // while **63 columns route to the channel** — 57 channel cells said
          // nothing. Worse, on eBay·IT it was set on 3 cells where only 2 columns
          // route to the channel: `description`, `name` and `basePrice` write
          // MASTER there, so the flag asserted a follow relationship that does not
          // exist. An absent flag reads "not applicable"; a false one reads "this
          // cell tracks master" when nothing tracks anything.
          //
          // Where the listing carries an explicit `followMaster*` column that is
          // the stored INTENT and wins. Everywhere else it is the observable fact:
          // a cell follows master while the channel layer holds no value of its
          // own.
          const followFlag = FOLLOW_BY_KEY[col.slot?.of ?? col.key]
          const follows = contentHit && coordinate ? contentHit.tier === 'pin' ? contentHit.follows ?? false : true : routing.writeTarget === 'channelListing' && listingRow
            ? followFlag
              ? (listingRow as unknown as Record<string, boolean>)[followFlag] !== false
              : layer !== 'channel' && layer !== 'alias'
            : null

          // The two live refusal rules, each with the sentence it owes an operator.
          // Order matters: the parent-row rule is the more specific one, so it
          // speaks first when both apply.
          const axisColumn = col.scope === 'per_variant' ? withAxis(col) : col
          // The family row holds this per-variant column's value for its variations (Shared sheet only: a channel's
          // family-row cell writes that listing, which its variations do not read).
          const familyHolds = !coordinate && isParent && familyRowHoldsValue(axisColumn)
          const blockedByAxis = isParent && col.scope === 'per_variant' && !familyHolds
          const shopifyOwnerApplies = !col.shopifyField || (col.shopifyField.owner === 'PRODUCT' ? !product.parentId : !isParent)
          const shopifyApplicability = col.shopifyField?.definition ? shopifyDefinitionApplicability(col.shopifyField.definition, rowShape.productType) : null
          const immutableDraftWarning = amazonImmutableDraftWarning({ channel: coordinate?.channel,
            externalListingId: listingRow?.externalListingId, fieldKey: channelFacts?.key, editableOnExisting: channelFacts?.editableOnExisting,
            rootImmutable: !!channelFacts?.attribute && immutableAmazonRoots?.has(channelFacts.attribute) })
          const immutableListingField = !!listingRow?.externalListingId && channelFacts?.editableOnExisting === false && !immutableDraftWarning
          const cellEditable = col.editable && !immutableListingField && shopifyOwnerApplies && !shopifyApplicability && (familyHolds ? columnEditableOnRow(axisColumn, rowShape) : appliesHere(col))
          if (immutableDraftWarning && cellEditable && amazonDraftChanged({ fieldKey: channelFacts?.key, ownValue: cell.source === 'channelExplicit', value: cell.value,
            shared: channelFacts?.key === 'brand' ? [product.brand, parent?.brand] : [product.gtin, product.ean, product.upc] })) draftWarnings.push({ key: col.key, label: col.label, message: immutableDraftWarning, severity: 'warn' })
          // The COLUMN's own refusal speaks first, because it applies on every row.
          // Measured while verifying this: `sku` is both per-variant scoped AND
          // read-only, and putting the axis rule first made the parent row say
          // "set on each variant" while the variant row said "read-only" — sending
          // the operator to a cell they still cannot edit. A reason that redirects
          // has to be true at the destination.
          // F1a — the sentence must not name a channel on a scope that has none.
          // Measured: 11 master DE/de columns said "Read-only on this channel"
          // where there IS no channel, which sends the operator looking for a
          // channel setting to change. A master cell names the master record and
          // the reason class instead.
          const cellBlockedReason = !col.editable
            ? col.helpText || (col.storage === 'listing'
              ? 'This listing field has no manual writer. Its stored value is preserved.'
              : coordinate
              ? 'Read-only on this channel — the marketplace does not accept a value for this field.'
              : 'Read-only on the master record — this field is not editable by hand in this market.')
            : immutableListingField ? 'The channel marks this field read-only on an existing listing.'
            : !shopifyOwnerApplies ? `This Shopify field belongs to ${col.shopifyField?.owner === 'PRODUCT' ? 'the product row' : 'a variant row'}.`
            : shopifyApplicability ? shopifyApplicability
            : !(familyHolds ? columnEditableOnRow(axisColumn, rowShape) : appliesHere(col)) && !blockedByAxis
              ? 'Not applicable to this category.'
            : blockedByAxis
              ? IDENTITY_CODE_KEYS.has(col.key)
                ? 'Set on each variant — an identity code belongs to the individual product, not the family.'
                : axisColumn.axis
                ? 'Set on each variant — this is a variation axis, so the family row has no single value.'
                : coordinate && familyRowHoldsValue(axisColumn)
                ? 'Set on each variant here. The family value every variation inherits is edited on the Shared product sheet.'
                : `Set on each variant — ${col.label} is stored on each variation, and the family row holds no value they inherit.`
              : null

          // The mapping engine is keyed by the CHANNEL's field name (`bullet_point`, not the merged
          // `bulletPoints`); a slot takes its item out of the engine's array value.
          const mappedKey = coordinate?.channel === 'EBAY' ? channelFacts?.key ?? col.key : channelFacts?.attribute && channelFacts.path.length === 0 ? channelFacts.attribute : channelFacts?.key ?? (col.slot ? col.slot.of : col.key)
          const rowMapping = mappedByRow[`${product.id}:${projection.id ?? ''}`]
          const mRaw = rowMapping?.[mappedKey] ?? rowMapping?.[col.slot ? col.slot.of : col.key]
          const m = mRaw && col.slot
            ? { ...mRaw, value: projectCellValue(col, mRaw.value),
                ...(isBlank(mRaw.value) && col.slot.index > Math.max(1, channelFacts?.cardinality?.min ?? 1) ? { errors: [], mappingErrors: [] } : {}) }
            : mRaw
          // #473 — ABSENT, not null, when the cell has no formula (#415's rule,
          // which the wire already follows). Most cells carry none of the three,
          // so spreading a conditional object keeps the payload delta at zero for
          // them rather than adding three null keys to every cell on the sheet.
          const fx = formulaByProduct.get(`${product.id}:${coordinate ? projection.id ?? '' : ''}`)?.get(col.key)
          values[col.key] = {
            ...cell,
            ...(fulfilmentReported ? { fulfilmentReported } : {}),
            ...studioContentFacts(contentHit?.content, m, fx, locale, coordinate?.label),
            // Show the effective channel value that preview validates, including an empty mapping.
            // The separate mapping object retains transforms, provenance and diagnostics.
            value: contentWireValue(m?.status === 'mapped' ? m.value : contentHit ? cell.value : coordinate?.channel === 'SHOPIFY' ? m ? m.value : cell.source === 'channelExplicit' ? cell.value : null : cell.value, col.slot ? undefined : col.shape),
            ...(divergence ? { divergence } : {}),
            ...(fx
              ? {
                  formula: fx.expr,
                  // `lastError` set means the last evaluation produced no value.
                  // Carried alongside `formula`, never instead of it.
                  ...(fx.lastError ? { formulaError: fx.lastError } : {}),
                  ...(fx.dependsOn.length > 0 ? { dependsOn: fx.dependsOn } : {}),
                }
              : {}),
            mapped: m
              ? {
                  value: m.value,
                  derived: m.content ? m.content.tier === 'computed' : m.provenance !== 'override' && !!m.rule,
                  sourceOwner: m.sourceOwner,
                  status: m.status,
                  provenance: m.provenance,
                  supplyingRule: m.supplyingRule,
                  sourcePath: m.rule?.source ?? null,
                  fallbackPath: m.rule?.fallback ?? null,
                  usesExpression: m.rule?.transforms?.some(op => op.type === 'expr') ?? false,
                  legacySource: m.legacySource,
                  appliedTransforms: m.appliedTransforms,
                  warnings: immutableDraftWarning && cellEditable ? [...m.warnings, immutableDraftWarning] : m.warnings,
                  errors: blockedByAxis ? m.errors.filter((_, i) => m.findings?.[i]?.rule !== 'required') : m.errors,
                  mappingErrors: m.mappingErrors,
                  autoCorrected: m.autoCorrected,
                  // An axis the family's row cannot hold is asked on each variation, never here.
                  requiredByRule: m.required && !blockedByAxis && (!col.slot || col.slot.index <= (channelFacts?.cardinality?.min ?? 1)),
                  overLimit: m.overLimit,
                }
              : null,
            layer,
            // `pinned` is about THIS layer holding the value, which is exactly
            // "the value did not come from somewhere further up".
            pinned: follows !== true && (layer === 'alias' || layer === 'channel' || (layer === 'variant' && !isParent)),
            follows,
            editable: cellEditable,
            linkGroupId: link ? (linkGroups.find((g) => g.fieldKey === col.key)?.id ?? null) : null,
            ...routing,
            ...(routing.contentAddress?.tier === 'language' ? { contentVersion: product.translations.find(row => row.language === locale)?.version ?? 0 }
              : routing.contentAddress?.tier === 'pin' ? { contentVersion: listingRow?.translations.find(row => row.language === locale)?.version ?? 0 } : {}),
            ...(routing.contentAddress === undefined ? { contentAddress: routing.writeTarget === 'channelListing' && coordinate ? { tier: 'pin' as const, language: locale, coordinate: { channel: coordinate.channel, market: coordinate.marketplace, ...(context?.connectionId ? { accountId: context.connectionId } : {}), ...(projection.id ? { aliasId: projection.id } : {}) } } : { tier: 'source' as const } } : {}),
            // #513/#522 — `writable` MIRRORS editability, and the reason travels
            // with whichever rule said no.
            //
            // Measured 2026-09-02: `writable` was `true` on 100% of cells in every
            // scope — including the 13 (master), 11 (Amazon), 9 (eBay) and 7
            // (Shopify) that `editable: false` already refused — and
            // `writeBlockedReason` was never set anywhere. A client reading
            // `writable` was told yes on every cell in the sheet. That is the
            // honesty defect; the missing sentence was only its symptom.
            //
            // `routing` is spread ABOVE deliberately: it decides WHERE a writable
            // cell writes, and this decides WHETHER it can be written at all. The
            // two are different questions and the second is the one a client asks
            // first.
            writable: cellEditable,
            writeBlockedReason: cellBlockedReason,
          }
        }
        offerCells?.apply(values, { listingId: listingRow?.id ?? null, isParent })

        const listing: SheetListing | null = listingRow
          ? {
              id: listingRow.id,
              // The token a channel write must CAS on — see SheetListing.version.
              version: listingRow.version,
              listingStatus: listingRow.listingStatus,
              isPublished: listingRow.isPublished,
              price: decimalToNumber(listingRow.priceOverride ?? listingRow.price),
              quantity: listingRow.quantityOverride ?? listingRow.quantity ?? null,
              externalListingId: listingRow.externalListingId,
              offerActive: listingRow.offerActive !== false,
              offerActiveHonoured: offerActiveHonoured(listingRow.channel),
              offerClosedAt: listingRow.offerClosedAt?.toISOString() ?? null,
              offerClosedBy: listingRow.offerClosedBy ?? null,
              offerCloseReason: listingRow.offerCloseReason ?? null,
              syncPaused: listingRow.syncPaused ?? null,
              // #327(8) — the Listings pane had no time reference at all. This is
              // when a sync last RAN, which is NOT "last checked against the
              // channel": nothing here polls the channel to confirm the remote
              // still matches. Named `lastSyncedAt` so a renderer cannot label it
              // as a freshness check it is not; null means never synced.
              lastSyncedAt: listingRow.lastSyncedAt ? listingRow.lastSyncedAt.toISOString() : null,
              // Item ID control (I2): the last channel read's verdict (Etsy MISSING = not found on its last read), never a time.
              lastSyncStatus: listingRow.lastSyncStatus ?? null,
              ...(contentDrift ? { contentDrift: contentDrift.get(listingRow.id) ?? null } : {}),
              follows: Object.fromEntries(FOLLOW_FLAGS.map((f) => [f, (listingRow as unknown as Record<string, boolean>)[f] !== false])),
            }
          : null

        // Face image: the row's own, else the FAMILY's — the same two-step the
        // catalogue already does (sync-control.routes.ts). Measured: 74 of 301
        // children have no images of their own, so without the fallback a quarter
        // of rows would show nothing.
        // Mirrors FACE_IMAGE_SELECT exactly — createdAt included, because
        // pickFaceImage's contract takes an array already sorted by
        // [sortOrder, createdAt] and the type says so.
        const ownImages = product.images ?? []
        const parentImages = root.images ?? []
        const ownFace = pickFaceImage(ownImages.filter(image => (image.mediaType ?? 'IMAGE') === 'IMAGE'))
        const face = ownFace ?? (isParent ? null : pickFaceImage(parentImages.filter(image => (image.mediaType ?? 'IMAGE') === 'IMAGE')))
        let productMedia: StudioRow['productMedia'], productMediaError: string | undefined, productMediaSet: StudioRow['productMediaSet']
        // Where the cell's list comes from — the eBay Image URLs cell shows its photo addresses (`ebayPhotoCell`, below).
        let photoSource: EbayPhotoSource | undefined
        // Owner 2026-10-05 — the cell shows what Publish sends: an eBay listing with no Product media saved yet still sends
        // its old Image URLs list, so the cell shows that list (a library file by its id, any other photo by its address).
        const legacy = !mediaPlan && coordinate?.channel === 'EBAY' ? legacyImageUrls(listingRow?.platformAttributes) : undefined
        // Owner 2026-10-05 — an Amazon alias row on its Main listing's product page (`followsMainListingPhotos`, the one rule)
        // shows the Main listing's photos, read-only (one photo set per product): the cell is the Main listing's row of this
        // product (built first: the Main listing is the first projection). An alias on its own ASIN keeps its own. On the photo
        // plan the Amazon layer is the account's already (`sheetMediaPlans`).
        const mainRow = !mediaPlan && followsMainListingPhotos({ channel: coordinate?.channel, aliasKey: projection.id, asin: listingRow?.externalListingId,
          mainAsin: listingByRow.get(`${product.id}:`)?.externalListingId, aliasRootAsin: listingByRow.get(`${rootId}:${projection.id ?? ''}`)?.externalListingId,
          mainRootAsin: listingByRow.get(`${rootId}:`)?.externalListingId }) ? rows.find(r => r.id === product.id && r.aliasId === null) : undefined
        if (mediaPlan) {
          const cell = mediaPlan.row(product.id, coordinate ? { channel: coordinate.channel, marketplace: coordinate.marketplace, accountId: context?.connectionId ?? '', aliasKey: projection.id ?? '' } : null, locale)
          productMedia = cell.items
          productMediaSet = cell.set
          photoSource = 'plan'
        } else if (mainRow) {
          productMedia = mainRow.productMedia
          productMediaError = mainRow.productMediaError
        } else if (legacy) {
          photoSource = 'image-urls'
          // The same ids as the Product media editor (`legacyPhotoItems`), so a drag or a paste in the cell matches it: the
          // editor's file order too (product-media.service.ts snapshot: own files, then the parent's, each by sortOrder then
          // id) — the sheet reads them by sortOrder then createdAt, so two files of one address could pick another id.
          const editorOrder = (images: typeof ownImages) => [...images].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          const library = [...editorOrder(ownImages), ...(isParent ? [] : editorOrder(parentImages))]
          const { items, outside } = legacyPhotoItems(legacy, library.map(image => ({ ...image, productId: ownImages.includes(image) ? product.id : root.id })), product.id)
          productMedia = items.map(item => { const asset = library.find(image => image.id === item.assetId)
            return { id: item.assetId, type: 'IMAGE', preview: asset?.url ?? outside.find(photo => photo.id === item.assetId)!.url, alt: asset?.alt ?? '' } })
        } else try {
          const media = resolveMediaCollection({ locale: mediaLocaleSchema.parse(input.locale ?? marketLocale),
            own: coordinate ? mediaObject(listingRow?.platformAttributes)._productMediaLocales : product.localizedContent,
            shared: coordinate ? product.localizedContent : undefined, parent: isParent ? undefined : root.localizedContent,
            ownIds: ownImages.map(image => image.id), parentIds: isParent ? [] : parentImages.map(image => image.id) })
          const assets = new Map([...parentImages, ...ownImages].map(image => [image.id, image]))
          productMedia = media.collection.items.map(item => { const asset = assets.get(item.assetId); return {
            id: item.assetId, type: asset?.mediaType ?? 'FILE', preview: asset ? asset.mediaType === 'IMAGE' ? asset.url : asset.posterUrl : null,
            alt: item.alt ?? asset?.alt ?? '',
          } })
          photoSource = media.source === 'locale' || media.source === 'all-languages' ? 'listing' : 'shared'
        } catch { productMediaError = 'Saved media needs attention. Open the gallery to inspect it.' }
        // Owner 2026-10-05 — the eBay Image URLs column shows the photos of the Product media cell (what Publish sends), never
        // the raw store: after a save in Product media the old list is gone and the column read blank.
        if (coordinate?.channel === 'EBAY' && values.imageUrls && photoSource && !productMediaError) {
          values.imageUrls = ebayPhotoCell(values.imageUrls, photoSource === 'image-urls' ? legacy! : (productMedia ?? []).flatMap(item => item.type === 'IMAGE' && item.preview ? [item.preview] : []),
            photoSource, { hasAlias: projection.id !== null, rootId })
        }
        // The alias's Amazon photo columns likewise: the main listing's values, read-only, with the same reason.
        if (mainRow && coordinate) for (const column of columns) {
          if (!values[column.key] || !AMAZON_PRODUCT_PHOTO_ROOT.test(column.channels?.[coordinate.label]?.key ?? column.key)) continue
          values[column.key] = { ...(mainRow.values[column.key] ?? values[column.key]), editable: false, writable: false, writeBlockedReason: AMAZON_ALIAS_PHOTOS }
        }

        const axisValues = axisValuesFromCells(variationBag(product as never), root.variationAxes ?? [], values)   // R-23 (Step 2.6c): the store first; it read the legacy bag only

        const flat: FlatRow = {}
        for (const [k, cell] of Object.entries(values)) flat[k] = cell.mapped?.status === 'mapped' ? cell.mapped.value : cell.value
        const rulesMissing = missingSchemaFor(effectiveCategory)
        // A row whose rules are not here says ONE sentence about it (below), never "Product type" on a channel that has none.
        const issues: ReadinessIssue[] = evaluateRow(flat, validatorsFor(rowShape), { requested: locale, fields: Object.fromEntries(Object.entries(values).filter(([, cell]) => cell.language).map(([key, cell]) => [key, { language: cell.language }])) })
          .filter((i) => !(rulesMissing && i.message === NO_CATEGORY_MESSAGE)).map((i) => ({
          key: i.field,
          label: issueFieldLabel(columns, i.field, coordinate && coordinate.channel !== 'WOOCOMMERCE' ? coordinate.channel : 'shared'),
          message: i.message,
          severity: i.severity === 'error' ? 'error' : 'warn',
        }))
        issues.push(...draftWarnings)
        for (const column of columns) {
          if (!appliesHere(column)) continue
          const localized = values[column.key]
          if (localized?.language && translationMissing({ language: localized.language }, locale)) {
            const message = `${locale} content ${localized.translation?.outdated ? 'is outdated' : 'is missing'}${localized.language ? `; showing ${localized.language} fallback` : ''}.`
            // LX.F P1-4 — one defect, one issue. `readiness.service.ts:212` nulls an
            // untranslated value before validating, so a required untranslated field
            // ALREADY has an error for this key; pushing a second one double-counted
            // the alias summary and listed the field twice in ReadinessIndex.missing
            // with two sentences. Same precedence rule as the mapping push below.
            const existing = issues.findIndex(issue => issue.key === column.key && issue.severity === 'error')
            if (existing >= 0) issues[existing] = { ...issues[existing], message: `${issues[existing].message} — ${message}`, kind: 'language-fallback' }
            else issues.push({ key: column.key, label: column.label, message, kind: 'language-fallback',
              severity: columnRequiredByAny(column, rowShape) || localized.mapped?.requiredByRule ? 'error' : 'warn' })
          }
          for (const message of values[column.key]?.mapped?.errors ?? []) {
            // A blocking mapping verdict replaces the weaker warning for the same field.
            for (let index = issues.length - 1; index >= 0; index--) {
              if (issues[index].key === column.key && issues[index].severity === 'warn') issues.splice(index, 1)
            }
            if (!issues.some(issue => issue.key === column.key && issue.severity === 'error')) {
              issues.push({ key: column.key, label: column.label, message, severity: 'error' })
            }
          }
        }
        // A missing translation is a warning everywhere, as Publish says it (the source text shows meanwhile). On a channel
        // `applyPublishVerdict` says it after the mapping's own findings; the Shared sheet has none.
        if (!coordinate) for (const issue of issues) if (issue.kind === 'language-fallback') issue.severity = 'warn'
        if (rulesMissing) {
          const categoryKey = channelCategoryField(coordinate?.channel) ?? 'productType'
          const categoryColumn = columns.find(column => column.key === categoryKey || Object.values(column.channels ?? {}).some(facts => facts.key === categoryKey))
          const missingKey = effectiveCategory ? coordinate!.channel === 'AMAZON' ? effectiveCategory : coordinate!.channel === 'SHOPIFY' ? 'SHOPIFY:*' : `${coordinate!.channel}:${effectiveCategory}`
            : coordinate!.channel === 'AMAZON' ? AMAZON_TYPE_UNSET_KEY : `${coordinate!.channel}:*`
          issues.push({ key: categoryColumn?.key ?? categoryKey, label: 'Channel requirements', severity: 'error',
            kind: effectiveCategory || coordinate!.channel === 'SHOPIFY' ? 'rules-missing' : 'category-unset',
            message: missingRuleSentence(coordinate!.channel, coordinate!.marketplace, missingKey) })
        }
        const hasErrors = issues.some((i) => i.severity === 'error')
        const readiness: SheetReadiness = {
          state: hasErrors
            ? 'errors'
            : listedState(listing, listingRow?.channel)
              ?? (!listing && coordinate
                ? 'unlisted'
                : issues.length > 0
                  ? 'missing'
                  : 'ready'),
          issues,
          ref: listing?.externalListingId ?? undefined,
        }

        const plainValues: Record<string, SheetCellValue> = {}
        for (const [k, v] of Object.entries(values)) plainValues[k] = v

        rows.push({
          id: product.id,
          sku: product.sku,
          name: product.name ?? null,
          parentId: product.parentId,
          productRole,
          parentSku: product.parentId ? root.sku : null,
          isParent,
          rowKind: product.parentId === null ? 'parent' : 'variant',
          status: product.status ?? 'ACTIVE',
          productType: effectiveCategory ?? null,
          ...(rowCategory ? { categorySource: categorySourceOf(rowCategory) } : {}),
          familyId: rowShape.familyId,
          version: product.version ?? 1,
          basePrice: decimalToNumber(product.basePrice),
          childCount: isParent ? children.length : 0,
          imageUrl: face,
          photoCount: ownImages.filter(image => (image.mediaType ?? 'IMAGE') === 'IMAGE').length,
          imageInherited: face !== null && ownFace === null,
          productMedia,
          ...(productMediaError ? { productMediaError } : {}),
          ...(productMediaSet ? { productMediaSet } : {}),
          ...(photoSource === 'image-urls' ? { productMediaSource: 'image-urls' as const } : {}),
          ...(mainRow ? { productMediaFollows: 'main-listing' as const } : {}),
          axisValues,
          aliasId: projection.id,
          values: { ...values, ...relationshipValues({ parentId: product.parentId, isParent }, product.parentId ? root.sku : null) },
          listing,
          // S11 — the first column's SKU facts (channel scope only).
          ...(coordinate ? { skuFacts: sheetRowSku({ channel: coordinate.channel, marketplace: coordinate.marketplace, productSku: product.sku,
            listing: listingRow ? { ...listingRow, ...skuStores?.get(listingRow.id) } : null,
            alias: projection.id ? { id: projection.id, label: projection.label } : null, band: product.parentId === null }) } : {}),
          readiness,
          completeness: completenessFor(columns, rowShape, plainValues),
        })
      }
    }

    built.push({ rootId, root, family, children, groups, projections, rows })
  }

  // ── 5b. VT.1 — the ONE Variation theme column, one cell per FAMILY per coordinate ──
  //
  // Computed ONCE for the scope, after the per-row work, and written onto the PARENT rows only: the structure lives
  // on the parent (design VT.8), a child row shows `—` with `Set on the parent`, and an ALIAS row carries the
  // alias's OWN projection because the store is the alias's own parent listing row (T10).
  //
  // The facts are gathered by `variation-theme-facts.ts` from CACHED sources only — the latest `CategorySchema` row
  // regardless of expiry for Amazon, the sheet's own `variantEligible` columns for eBay — so opening the editor
  // costs no schema call (T13).
  let excluded = new Set<string>()
  let exclusionKnown = true
  /** The axes each listing's projection has, by `root:alias` — what an eBay listing sends as variation specifics. */
  const axesByListing = new Map<string, ReadonlyArray<{ included: boolean; channelName?: string | null; familyKey?: string; label?: string }>>()
  {
    const { buildVariationThemeCells } = await import('./variation-theme-facts.js')
    const themeColumn = columns.find((c) => c.key === VARIATION_THEME_KEY) ?? { key: VARIATION_THEME_KEY, writeField: VARIATION_THEME_KEY, storage: 'listing' as const, kind: 'variationTheme' as const, editable: true }
    const { childVariationCell, variationReadinessItems, VT_COPY } = await import('./variation-rules.service.js')
    // The LEAF, not `family-projection.service.js`: that module imports THIS one, and a cycle hands back a
    // half-built module rather than failing loudly (the measurement is in `variation-excluded.ts`).
    const { readExcludedListingIds } = await import('./variation-excluded.js')

    // Inclusion comes from the SAME reader the projection uses, so the cell's collision count and the Variants
    // page's cannot disagree. Master scope has no inclusion concept: every child is part of the family.
    // An unreadable exclusion store means the collision count is NOT COMPUTED, never silently zero: the cell then
    // reports `collisions: null` rather than "0 collisions", which is a different sentence.
    if (coordinate && listingRows.length > 0) {
      try { excluded = await readExcludedListingIds(listingRows.map((l) => l.id)) }
      catch { exclusionKnown = false }
    }
    const { ownAxisKeysToRead, ownAxisValuesFor, storedOwnAxisKeys } = await import('./variation-own-axes.js')
    const { ownAxisKey } = await import('@nexus/shared/variation-mapping')
    // The coordinate's mapping is the same for every family: read once, when the first family asks (its error, if any, too).
    const { getMappingForMarketplaceWithWarnings } = await import('./schema-mapping.service.js')
    let marketplaceMapping: ReturnType<typeof getMappingForMarketplaceWithWarnings> | null = null
    const readMarketplaceMapping = coordinate
      ? () => (marketplaceMapping ??= getMappingForMarketplaceWithWarnings(coordinate.channel, coordinate.marketplace))
      : undefined
    for (const { rootId, root, children, projections, rows } of built) {
      const parentListings = new Map<string, import('./variation-rules.service.js').VariationListingFacts | null>()
      for (const group of projections) {
        const aliasKey = group.id ?? ''
        const row = coordinate ? listingByRow.get(`${rootId}:${group.id ?? ''}`) ?? null : null
        parentListings.set(aliasKey, row ? {
          version: row.version ?? 0,
          variationTheme: row.variationTheme ?? null,
          // R-VT-13: either shape, relayed RAW — `variation-rules.service.ts` parses it through the one parser.
          variationMapping: row.variationMapping ?? null,
          platformAttributes: (row.platformAttributes ?? null) as Record<string, unknown> | null,
          externalListingId: row.externalListingId ?? null,
          listingStatus: row.listingStatus ?? null,
        } : null)
      }

      // Sheet pop-up P3 — a channel-only axis's values ride beside the family's, under its raw `own:` key, read by the one
      // reader (`variation-own-axes.ts`): the axes this alias's parent STORES, plus this coordinate's variation-enabled
      // columns no family axis uses (the pop-up's "Only on <channel>" list counts their values). Master: none.
      const familyAxisKeys = new Set((Array.isArray(root.variationAxes) ? root.variationAxes : []).map((a) => canonicalVariantAxis(String(a))))
      const channelCandidateKeys = coordinate
        ? columns.filter((c) => c.variantEligible && !familyAxisKeys.has(canonicalVariantAxis(c.key))).map((c) => ownAxisKey({ from: 'channel', field: c.key }))
        : []
      const ownKeysFor = (aliasKey: string) => coordinate ? ownAxisKeysToRead(storedOwnAxisKeys(coordinate.channel, parentListings.get(aliasKey) ?? null), channelCandidateKeys) : []
      const valuesFor = (child: (typeof children)[number], aliasKey: string) => {
        const row = rows.find((r) => r.id === child.id && (r.aliasId ?? '') === aliasKey)
        return { ...(row?.axisValues ?? {}), ...ownAxisValuesFor(ownKeysFor(aliasKey), row?.values, child.categoryAttributes) }
      }

      const variants = !exclusionKnown ? undefined : children.map((child) => {
        const own = coordinate ? listingByRow.get(`${child.id}:`) ?? null : null
        return {
          id: child.id,
          sku: child.sku,
          included: coordinate ? !!own && !excluded.has(own.id) : true,
          axisValues: valuesFor(child, ''),
        }
      })

      const cells = await buildVariationThemeCells({
        coordinate: coordinate ? { channel: coordinate.channel, marketplace: coordinate.marketplace, label: coordinate.label } : null,
        market,
        accountId: context?.connectionId ?? null,
        columns,
        family: {
          rootId,
          familyAxes: Array.isArray(root.variationAxes) ? root.variationAxes : [],
          productVersion: root.version ?? 1,
          productTheme: root.variationTheme ?? null,
          productType: root.productType ?? null,
          childIds: children.map((c) => c.id),
          ...(variants ? { variants } : {}),
        },
        parentListings,
        readMarketplaceMapping,
        categoriesByAlias: coordinate ? new Map([...parentListings].map(([alias, listing]) => [alias, categoryForListing(context?.defaults[rootId], coordinate.channel, listing?.platformAttributes).channelCategoryId])) : undefined,
        variantsByAlias: !exclusionKnown ? undefined : new Map(projections.map(group => [group.id ?? '', children.map(child => {
          const own = coordinate ? listingByRow.get(`${child.id}:${group.id ?? ''}`) ?? null : null
          return { id: child.id, sku: child.sku, included: coordinate ? !!own && !excluded.has(own.id) : true, axisValues: valuesFor(child, group.id ?? '') }
        })])),
      })

      for (const [aliasKey, cell] of cells) if (cell?.axes) axesByListing.set(`${rootId}:${aliasKey}`, cell.axes)
      for (const row of rows) {
        const parentRow = row.parentId === null
        const cell = parentRow ? cells.get(row.aliasId ?? '') ?? null : null
        const blocked = childVariationCell()
        // ONE predicate: the same `resolveWriteRouting` every other cell uses, so the cell and the column cannot
        // disagree about where this write lands (reference_write_predicate_must_match_its_readers).
        const themeRouting = resolveWriteRouting(themeColumn, coordinate, row.aliasId ?? null)
        row.values[VARIATION_THEME_KEY] = {
          // The cell VALUE is the whole projection on a parent row, and `null` on a child — the renderer draws `—`.
          value: (cell ?? null) as unknown as SheetCellValue['value'],
          source: 'none',
          layer: 'master',
          pinned: !!cell && cell.source.kind === 'override',
          follows: null,
          editable: parentRow,
          linkGroupId: null,
          mapped: null,
          writeField: themeRouting.writeField,
          writeTarget: themeRouting.writeTarget,
          writeVerb: themeRouting.writeVerb,
          affectsAllChannels: themeRouting.affectsAllChannels,
          writable: parentRow ? (cell?.writable ?? false) : false,
          writeBlockedReason: parentRow ? (cell?.writeBlockedReason ?? null) : blocked.writeBlockedReason,
        } as StudioCellValue
        if (!parentRow) row.values[VARIATION_THEME_KEY].value = null
        if (!parentRow) row.values[VARIATION_THEME_KEY].writeBlockedReason = VT_COPY.setOnParent

        // VT.1 Phase 5 — the three variation readiness items, on the PARENT row where the structure lives. They ride
        // the row's existing `readiness.issues`, which is what the alias summaries, the Needs-attention list and the
        // catalogue filter already read: one vocabulary, no second channel. `scope-readiness.service.ts` is NOT
        // touched - it reads only the materialized `ReadinessIndex` ("never construct a sheet here"), so emitting
        // these from the sheet is the only place the facts exist without a new index column and its writer.
        if (parentRow && cell) {
          for (const found of variationReadinessItems(cell, coordinate?.label ?? 'Master')) {
            // Etsy has no listing without a property for each variation: Publish refuses it, so it blocks here too, in
            // Publish's words (2026-12-24). On eBay and Shopify the push goes out without the axis: a warning.
            const axis = coordinate?.channel === 'ETSY' && found.kind === 'attribute-unbound' ? cell.axes.find((a) => a.axisKey === found.subjects[0]) : undefined
            const item = axis ? { ...found, severity: 'error' as const, message: (await import('./studio-publication-etsy-build.js')).etsyAxisUnchosen(axis) } : found
            row.readiness.issues.push({
              key: VARIATION_THEME_KEY,
              label: 'Variation theme',
              message: item.message,
              severity: item.severity === 'error' ? 'error' : 'warn',
              // VT.1b — the FACT beside the sentence (LX.F's P2-14 field): `readiness-index.service.ts` carries it into
              // `ReadinessIndex.missing[].kind`, which is what the catalogue's `variation-mapping:unset|collides` filter
              // narrows on. A reader matching the message wording would go false the day the copy changes.
              kind: item.kind,
            })
          }
          // Re-apply the row's OWN state rule (line ~1516) rather than inventing a second one: an error dominates
          // every other state there, so adding an error must move the state exactly as an error found in-loop would.
          if (row.readiness.issues.some((i) => i.severity === 'error')) row.readiness.state = 'errors'
          else if (row.readiness.state === 'ready' && row.readiness.issues.length > 0) row.readiness.state = 'missing'
        }
      }

      // P1 (report 5 I-1) — eBay takes one value per listing for an item specific that is not an axis: every row shows the
      // value eBay receives (`ebay-listing-level.ts`). After the theme cells, which read the rows' own values as candidates.
      if (coordinate?.channel === 'EBAY' && exclusionKnown && !input.rowOwnValues) {
        const { showEbayListingLevel } = await import('./ebay-listing-level.js')
        showEbayListingLevel({ rows, columns, label: coordinate.label, groups: projections.map(group => ({ aliasKey: group.id ?? '', axes: cells.get(group.id ?? '')?.axes,
          familyAxes: root.variationAxes, includedIds: new Set(children.filter(child => { const own = listingByRow.get(`${child.id}:${group.id ?? ''}`); return !!own && !excluded.has(own.id) }).map(child => child.id)) })) })
      }
    }
  }

  /** Every row, family by family (for one family: the studio's rows). The steps below read the rows of every family. */
  const rows = built.flatMap((b) => b.rows)

  // ── 5c. the stock cells (and the Amazon ASIN): each family's Matrix cells (`attachStudioStock`) ──
  if (stock && coordinate && input.stockCells) {
    phases.stock = (await stock.attachStudioStock({ families: built.map((b) => ({ rootId: b.rootId, rows: b.rows })), channel: coordinate.channel, marketplace: coordinate.marketplace, accountId: context?.connectionId ?? null,
      canEditPrice: input.canEditPrice !== false })).ms
    _pm += phases.stock // not counted again in the `rows` remainder
    // D2 = A — while Nexus sends a Shopify listing's quantity, Shopify's own inventory field is held, pointing to Qty (the
    // family row keeps its own reason: the field belongs to the variant rows).
    const inventory = coordinate.channel === 'SHOPIFY' ? columns.filter(stock.isShopifyInventoryColumn) : []
    if (inventory.length) for (const row of rows) {
      const reason = row.isParent ? null : stock.shopifyInventoryHeldReason(row)
      if (reason) for (const col of inventory) if (row.values[col.key]) Object.assign(row.values[col.key], { editable: false, writable: false, writeBlockedReason: reason })
    }
  }

  // Audit P5 (2026-10-01) — what eBay needs for a NEW listing beyond its category's fields (an item location, the three
  // business policies), named on the main row only when Nexus KNOWS publish could not fill it (`ebay-publish-readiness.ts`).
  if (coordinate?.channel === 'EBAY') {
    const { judgeEbayItemLevelOnMainRow } = await import('./ebay-publish-readiness.js')
    // Wave 2 (C6) — a variation row shows the main row's value of those fields, read-only, with the reason. Not for the
    // readers that judge rows by their own values. An Inventory-model listing keeps condition and package per variation.
    if (!input.rowOwnValues) {
      const [{ holdEbayItemLevelOnVariations }, { usesEbayInventory }] = await Promise.all([import('./ebay-listing-level.js'), import('./ebay-listing-model.js')])
      // Per family: a main row and its variations are one eBay listing, and the main row is the family's own.
      for (const { family, projections, rows: familyRows } of built) {
        const inventoryAliases = new Set(projections.filter(group => usesEbayInventory({ listings: family.flatMap(product => {
          const listing = listingByRow.get(`${product.id}:${group.id ?? ''}`)
          return listing ? [listing] : []
        }) })).map(group => group.id ?? ''))
        holdEbayItemLevelOnVariations({ rows: familyRows, columns, label: coordinate.label, inventoryAliases })
      }
    }
    // Follow-up 2026-10-01 — Condition, policies, location… go to eBay once, from the main row: a variation row's own
    // value is never sent, so it names no issue there (the publish review judges them the same way).
    for (const { rows: familyRows } of built) judgeEbayItemLevelOnMainRow({ rows: familyRows, columns, label: coordinate.label,
      recount: (row, kept) => completenessFor(kept as SheetColumn[], { isParent: row.isParent, productType: row.productType, familyId: row.familyId }, row.values as Record<string, SheetCellValue>),
      restate: row => row.readiness.issues.some(issue => issue.severity === 'error') ? 'errors'
        : listedState(row.listing, coordinate.channel) ?? (!row.listing ? 'unlisted' : row.readiness.issues.length ? 'missing' : 'ready') })
  }

  // ── 5d. Publish's own answer about every row (`studio-sheet-verdict.ts`) ──
  // Which rows are in the listing, and how hard each problem is, from the functions Publish itself calls: the row's pill,
  // the listing's band, the dot and Publish say one thing.
  const standingOf = new Map<string, { standing: ListingStanding; reason: string | null }>()
  if (coordinate) {
    const { readListingDeletions } = await import('../listings/listing-deletions.js')
    const deletions = await readListingDeletions(listingRows)
    /** A column's name on the channel, as the mapping run answers it (the same rule as the cells above). */
    const mappedField = (col: (typeof columns)[number]) => {
      const facts = col.channels?.[coordinate.label]
      return coordinate.channel === 'EBAY' ? facts?.key ?? col.key : facts?.attribute && facts.path.length === 0 ? facts.attribute : facts?.key ?? (col.slot ? col.slot.of : col.key)
    }
    const columnByField = new Map<string, (typeof columns)[number]>()
    for (const col of columns) for (const field of [mappedField(col), col.slot ? col.slot.of : col.key]) if (!columnByField.has(field)) columnByField.set(field, col)
    const fields = coordinate.channel !== 'EBAY' ? [] : columns.flatMap((col) => {
      const store = col.channels?.[coordinate.label]?.store as import('./ebay-listing-level.js').ListingLevelField['store']
      return store ? [{ key: mappedField(col), label: col.label, store, names: [mappedField(col), col.key, col.label] }] : []
    })
    const { ebayAxisIdentities, projectionAxisNames } = await import('./ebay-listing-level.js')
    const { ebayStoredSpecificIssues } = await import('./ebay-stored-specifics.js')
    const languages = coordinate.languages ?? []
    const textColumnOf = textColumns(columns)
    const specificColumnOf = (name: string) => columns.find((col) => { const store = col.channels?.[coordinate.label]?.store as { kind?: string; path?: string[] } | undefined
      return store?.kind === 'platformAttributes' && store.path?.[0] === 'itemSpecifics' && store.path[1] === name })
    for (const { rootId, root, family, projections, rows: familyRows } of built) for (const projection of projections) {
      const aliasKey = projection.id ?? ''
      const rowOf = (productId: string) => listingByRow.get(`${productId}:${aliasKey}`) ?? null
      const own = family.flatMap((product) => rowOf(product.id) ?? [])
      const standings = listingStandings({ channel: coordinate.channel, aliasKey, familyId: rootId, products: family, listings: own, excludedIds: excluded, deletions, rowOf,
        closedOffer: (productId) => coordinate.channel === 'AMAZON' && !!rowOf(productId)?.offerClosedAt })
      const aliasRows = familyRows.filter((row) => (row.aliasId ?? '') === aliasKey)
      for (const row of aliasRows) standingOf.set(`${row.id}:${aliasKey}`, standings.rows.get(row.id)!)
      const names = projectionAxisNames(axesByListing.get(`${rootId}:${aliasKey}`))
      applyPublishVerdict({ channel: coordinate.channel, place: coordinate.label, familyId: rootId, rows: aliasRows, standings, isFamily: root.isParent === true || family.length > 1,
        cellsOf: (productId) => mappedByRow[`${productId}:${aliasKey}`], columnOf: (field) => columnByField.get(field), textColumnOf, specificColumnOf, fields,
        axes: coordinate.channel === 'EBAY' ? ebayAxisIdentities(names.length ? names : (root.variationAxes ?? [])) : null,
        familyAxes: Array.isArray(root.variationAxes) ? root.variationAxes : [],
        live: (productId) => !!rowOf(productId)?.externalListingId,
        textOf: (productId, variationText) => {
          const product = family.find((p) => p.id === productId)
          return !product || !languages.length ? [] : rowTextProblems({ product: product as never, parent: productId === rootId ? null : root as never, listing: rowOf(productId),
            channel: coordinate.channel, marketplace: coordinate.marketplace, languages, variationText,
            cells: Object.values(mappedByRow[`${productId}:${aliasKey}`] ?? {}) }).filter((problem) => problem.language === null || problem.language === locale)
        },
        storedSpecifics: (included, axes) => ebayStoredSpecificIssues({ parentId: rootId, rows: included, listings: own,
          fields: fields.filter((field) => mappedByRow[`${rootId}:${aliasKey}`]?.[field.key]), axes }) })
    }
    // eBay only — one read of the account for every family; it names its issues on each main row (a row without a parent).
    if (coordinate.channel === 'EBAY' && context?.connectionId) {
      const { addEbayPublishReadiness } = await import('./ebay-publish-readiness.js')
      await addEbayPublishReadiness({ rows, columns, label: coordinate.label, market: coordinate.marketplace, accountId: context.connectionId })
    }
    for (const row of rows) {
      const place = standingOf.get(`${row.id}:${row.aliasId ?? ''}`)
      // A row that is not in the listing is not "Errors": nothing of it is refused. Its problems stay listed (still to fill).
      const counts = !place || place.standing === 'listed'
      row.readiness.state = counts && row.readiness.issues.some((issue) => issue.severity === 'error') ? 'errors'
        : listedState(row.listing, coordinate.channel) ?? (!row.listing || !counts ? 'unlisted' : row.readiness.issues.length ? 'missing' : 'ready')
      if (input.forReadiness && place) { row.standing = place.standing; row.standingReason = place.reason }
    }
  }

  // ── 6. alias group summaries ──────────────────────────────────────
  const itemLevelColumn = coordinate?.channel === 'EBAY' ? (await import('./ebay-publish-readiness.js')).isEbayItemLevelColumn : null
  /** One family's listing groups with their readiness, from that family's own rows. */
  const summarise = (groups: ReturnType<typeof groupsOf>, rows: StudioRow[]): AliasGroup[] => coordinate
    ? groups.map((g) => {
        const mine = rows.filter((r) => r.aliasId === g.id)
        // PAGE-3b2 — a family with no category here (beside families that have one) counts against the generic columns.
        const genericForRows = genericColumns && withoutCategory(rows.map((r) => r.id)) ? genericColumns : null
        // Only the rows of this listing count (a variant left out of it, or a listing that does not exist yet, refuses nothing).
        const counted = mine.filter((r) => { const place = standingOf.get(`${r.id}:${g.id ?? ''}`); return !place || place.standing === 'listed' })
        const errors = counted.reduce((n, r) => n + r.readiness.issues.filter((i) => i.severity === 'error').length, 0)
        const warnings = counted.reduce((n, r) => n + r.readiness.issues.filter((i) => i.severity === 'warn').length, 0)
        const rowsMissingRequired = counted.filter((r) => r.readiness.issues.some((i) => i.severity === 'error')).length
        // Readiness is measured against the REQUIRED-field schema (layout §1),
        // not overall completeness: a listing is publishable when what the
        // channel demands is present, regardless of optional richness.
        //
        // Count this coordinate's static and evaluated conditional requirements.
        // Other marketplace requirements cannot affect this destination.
        let filled = 0
        let total = 0
        // Follow-up 2026-10-01 — an eBay variation row does not hold the listing's item-level fields (its main row does).
        const withMain = mine.some(r => r.parentId === null)
        for (const r of mine) {
          for (const c of columns) {
            const rule = genericForRows ? genericForRows.get(c.key) : c
            if (!rule || !columnApplies(rule, { isParent: r.isParent, productType: r.productType, familyId: r.familyId })) continue
            if (itemLevelColumn && withMain && r.parentId !== null && itemLevelColumn(c, coordinate.label)) continue
            if (!r.values[c.key]?.mapped?.requiredByRule && !columnRequiredHere(c, coordinate.label, r.productType, r.familyId, r.values)) continue
            total++
            if ((!r.values[c.key]?.language || !translationMissing({ language: r.values[c.key].language }, locale)) && !isBlank(r.values[c.key]?.value)) filled++
          }
        }
        const headRow = mine.find((r) => r.isParent) ?? mine[0]
        return {
          id: g.id,
          label: g.label,
          position: g.position,
          status: g.status,
          externalListingId: headRow?.listing?.externalListingId ?? null,
          listingStatus: headRow?.listing?.listingStatus ?? null,
          isPublished: headRow?.listing?.isPublished ?? null,
          readiness: {
            percent: mine.some(row => missingSchemaFor(row.productType)) ? null : total > 0 ? Math.round((filled / total) * 100) : null,
            state: errors > 0 ? 'errors' : rowsMissingRequired > 0 ? 'missing' : headRow?.readiness.state ?? 'unlisted',
            errors,
            warnings,
            rowsMissingRequired,
          },
          rowIds: mine.map((r) => r.id),
        }
      })
    : []

  // #327(14) — routing on the COLUMN, not only on cells that happen to hold a
  // value. `values` omits a cell entirely when it is blank (`if (!base) continue`
  // below), so on a measured Amazon·IT read only 7 of 142 fields carried a write
  // target: routing was present exactly where it was least needed (already-filled
  // fields) and absent on the empty field the operator is about to edit — which is
  // what left the drawer guessing. `resolveWriteRouting` is a pure function of
  // (column, coordinate): its third parameter is never read, so the answer cannot
  // vary by row and belongs here. Emitted ALONGSIDE the per-cell copies, not
  // instead of them, so no existing consumer changes.
  // #371 / layout spec §9.3 — the master-scope width the SERVER owns, so PES.2's
  // client-side `SPEC_WIDTHS` allow-list can shrink to nothing.
  //
  // `name` arrives from the field registry at 380, a width chosen for the
  // catalogue grid. In the studio it is wrong for a measured reason: every row
  // of a family carries the SAME parent title (all 21 GALE-JACKET rows share an
  // identical 100-char name), so at 380 the widest column on the sheet is also
  // the one that discriminates between rows least.
  //
  // EVERY scope, per §9.3c (UX.1, spec owner). The spec originally said "master"
  // because that is where it was measured, not because the channel scope had
  // been ruled differently — and re-measuring made the case stronger: on
  // eBay·IT the 21 name cells hold 3 distinct values that are byte-identical
  // for their first 127 characters. 380px shows ~45-50 characters and 220px
  // shows ~26-30, so NEITHER reaches the first difference; the extra 160px buys
  // no discrimination at all, and what does distinguish those rows already has
  // its own columns (Colore x Taglia). On the channel scope it also pays for
  // itself: eBay·IT measured 1,404px of columns against a 1,372px grid area,
  // and 160px back takes it to 1,244 — the first scope here to fit at 1440 with
  // no horizontal scroll.
  //
  // Serving 220 on one scope and 380 on the other would leave the client
  // compensating for a contract that disagrees with itself, which is exactly
  // what PES.2's `SPEC_WIDTHS` map was.
  // P11 — computed once, here, because it is the only place that knows BOTH
  // the column set and the family. `buildAxes` pairs each axis with the KEY its
  // values are actually stored under; the labels never enter the comparison.
  const familyAxes = (root: (typeof families)[number]['root'], rows: StudioRow[]) => buildAxes(
    (root.variationAxes as string[]) ?? [],
    rows.filter((r) => !r.isParent).map((r) => r.axisValues),
  )
  // A column is an axis when it is one of a family's axes; with many families on one sheet, of any of them.
  const axisKeys = new Set(families.flatMap(({ root }) => (root.variationAxes ?? []).map(canonicalVariantAxis)))

  const columnsWithRouting = columns.map((col) => ({
    ...col,
    localizable: isLocalizableContent(col.slot?.of ?? col.key, col.storage),
    ...resolveWriteRouting(col, coordinate, null),
    ...(SPEC_WIDTHS[col.key] !== undefined ? { width: SPEC_WIDTHS[col.key] } : {}),
    // Case-insensitive EXACT key match — `color` is the column, `Color` the
    // stored axis key. Never a substring: that is what made `size` invisible.
    // Both `stored` and `declared` axes count: a declared axis IS one of the
    // family's axes even with nothing written under it yet, and coverage is
    // reported separately per axis in `family.axes[].rowsWithValue`.
    axis: col.scope === 'per_variant' && axisKeys.has(canonicalVariantAxis(col.key)),
    // #756 — would the FORMULA writer accept this column here? Asked of the
    // writer's own gate, not a copy. Routing decides the scope: a write landing
    // on the Product is gated by MASTER_WRITABLE; the channel writer merges into
    // `overrideData` and has NO field gate at all, so every channel-routed
    // column is writable as far as the column is concerned. (The channel write
    // still throws when the product has no listing on the coordinate — a row
    // condition, not a column one, and deliberately not encoded here.)
    // #775 — ONE gate, asked of the ROUTED name, with no scope branch: the
    // writer a formula now uses is the writer an ordinary cell edit uses, so
    // "can a formula write this" and "can the operator type into this" are the
    // same question. Asked of `writeField` because that is the name the writer
    // receives — #758 asked this same function the routed name here and the raw
    // key in the writer, so the sheet offered columns the writer refused.
    // AND the column must be editable at all. Measured after the widening:
    // `sku` and `condition_type` are in the writer's gate but read-only on the
    // sheet, so the gate alone would let a formula write what an operator
    // cannot type — MORE than the rule allows, not less. "Anything the operator
    // can type" has two halves and the writer's gate is only one of them.
    formulaWritable: col.shopifyField || coordinate && resolveWriteRouting(col, coordinate, null).writeTarget === 'master' ? false :
      col.editable && writerAcceptsField(resolveWriteRouting(col, coordinate, null).writeField),
  }))

  return {
    scope,
    // The relationship columns join the sheet's groups too (Offer Identity, on every sheet), and so do the stock columns
    // (Amazon sheet gaps): Mode / Qty / Buffer (`master:inventory`) land in Offer, the ASIN (`master:identifiers`) in Offer Identity.
    ...groupSheetColumns(
      [...relationshipColumns.map(col => ({ ...col, ...resolveWriteRouting(col, coordinate, null), writable: false, affectsAllChannels: false, writeBlockedReason: col.helpText, formulaWritable: false, axis: false })), ...columnsWithRouting,
        ...(stock && coordinate ? stock.studioStockSheetColumns(coordinate.channel) : [])],
      coordinate?.channel),
    families: built.map(({ root, groups, rows: familyRows }) => ({
      family: {
        id: root.id,
        sku: root.sku,
        name: root.name ?? null,
        productType: root.productType ?? null,
        variationAxes: (root.variationAxes as string[]) ?? [],
        axes: familyAxes(root, familyRows),
      },
      aliases: summarise(groups, familyRows),
      rows: familyRows,
    })),
    missingRootIds,
    // D14.3 — counts are SERVER-STATED. A client deriving them from the rows it
    // was sent would be counting a page and calling it a total (#357).
    //
    // `null` means "not counted", which is a different fact from 0 — and 0 is a
    // real answer here, so the two must not share a value. `mapped` is null
    // exactly when the enrichment did not run: reporting 0 mapped cells because
    // the resolver timed out would be a measurement of our own failure
    // presented as a property of the data.
    counts: (() => {
      const all = rows.flatMap((r) => Object.values(r.values))
      return {
        total: all.length,
        filled: all.filter((c) => c.value !== null).length,
        empty: all.filter((c) => c.value === null).length,
        notWritable: all.filter((c) => !c.writable).length,
        pinned: all.filter((c) => c.pinned).length,
        // `null` on a MASTER scope too, not 0: the enrichment only runs for a
        // coordinate (`if (coordinate)`), so master never counts mapped cells at
        // all. Reporting 0 there would answer a question nobody asked — the
        // same error as reporting 0 when the resolver timed out.
        mapped: !coordinate || mappingMeta?.skippedReason
          ? null
          : all.filter((c) => c.mapped?.status === 'mapped').length,
      }
    })(),
    // #558 — the schema this payload was built against.
    //
    // `scope.marketplace` is NULL on a master scope, because a scope names a
    // COORDINATE and not the market the sheet was opened on. So without this a
    // client holding a master payload cannot say which marketplace's schema
    // produced its columns and caps. That gap is not hypothetical: storing the
    // scope without the market is exactly what made `apply` throw
    // `unknown_market` on every master job (#600) — the same fact missing in the
    // same place, one layer down.
    schema: { marketplace: market, locale },
    meta: { schemaMissing, schemaAge, droppedKeys, availableMarkets, coverage, tookMs: Date.now() - t0, phases: { ...phases, rows: Date.now() - _pm }, mapping: mappingMeta },
  }
}

export { UnknownMarketError }
