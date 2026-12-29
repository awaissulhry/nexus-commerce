import { ProductBulkError } from '../../lib/product-bulk-error.js'
import { produceReadinessForProducts } from '../pim/readiness-index.service.js'
import { contentAddress, type ContentAddress } from '@nexus/shared/content-language'
import { isLocalizableContent, contentField } from '../pim/content-resolver.js'
import { applyContentBulk, type ContentEdit, type ContentOwnerVersion } from '../pim/content-bulk-write.js'
import { variationAttributePatch } from '../pim/shared-variation-values.js'
import { optionModeFrom } from '@nexus/shared/attributes'
import type { SheetChannel } from '../pim/sheet-columns.service.js'
import type { FastifyBaseLogger } from 'fastify'
import { channelLabel } from '@nexus/shared/channel-label'
import { DraftListingError, ensureDraftListings } from '../pim/draft-listing.service.js'
import { activeDatabaseTransaction, afterDatabaseCommitBatch, inDatabaseTransaction, insideSavepoint, inSavepoint, transactionMustRestart } from '../../lib/database-context.js'
import { ChannelSkuError, setChannelSku } from '../listings/channel-sku.js'
import { SHOPIFY_SKU_STORES } from '../listings/channel-sku.pure.js'
import { SkuRenameConflict, applySkuRenamePlan, planSkuRenames, productSkuRuleRefusal, skuRenameClashes, skuRenameRefusal, type SkuRenamePlan } from '../listings/channel-sku-rename.js'
import { currentFormulaWrite } from '../pim/mapping/formula-write-context.js'
import { validateShopifyField, shopifyDefinitionApplicability } from '@nexus/shared/shopify-linked-products'
import { nativeFieldValueError, nativeWriteValue, normalizeShopifyWeight, type NativeEdit } from '@nexus/shared/shopify-information'
import { MATRIX_COPY } from '@nexus/shared/matrix-contract'
import { BULK_FULFILMENT_REFUSAL } from '../../lib/amazon-fulfillment.js'
import { FitGarmentError, normalizeFitGarment } from '@nexus/shared/fit-garment'
import { SHOPIFY_STATUS_FROM_STATUS_COLUMN } from '@nexus/shared/listing-actions'
import { writeChannelOverrideMerge } from '../pim/channel-value-write.js'
import { isReferenceField } from '@nexus/shared/reference-values'
import { createReferenceResolver } from '../pim/reference-values.service.js'
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { getFieldDefinition } from '../pim/field-registry.service.js'
import { readStoredChannelValue } from '../pim/channel-inheritance.js'
import { applyPlatformMutations, channelValueMutation, type ChannelValueMutation } from '../pim/channel-value-mutation.js'
import { CHANNEL_FIELD_MAP, CHANNEL_SKU_FIELD, FOLLOW_FLAG_FOR_COLUMN, channelOverrideKeys } from '../pim/channel-field-map.js'
import { checkForStorage, coerceForShape, isBlankValue, parseSlotField, readListValue, readPath, withSlotValue, type ShapeWriteFacts } from '../pim/sheet-values.js'
import { isEbayListingLevel, loadEbayListingAxes } from '../pim/ebay-listing-level.js'
import { OTHER_SPECIFIC_PREFIX } from '../pim/channel-specs/ebay-other-specifics.js'
import { ALLOWED_MASTER_FIELDS, MASTER_FIELD_OPTIONS } from '../pim/master-field-gate.js'
import { BARCODE_FIELDS, barcodeDuplicateWarning, barcodeDuplicates, barcodeProblem, listingSkuRefusal, skusUsedByListings } from '../identity/identity-write-guards.js'
import { validationMarketplace } from '../pim/validation-marketplace.js'
import { writeBulkEditReceipts } from './bulk-edit-receipts.js'
import { reevaluateDependents } from '../pim/mapping/cell-formula.service.js'
import { masterPriceService, PRICE_EDIT_PERMISSION, PRICE_EDIT_REFUSAL } from '../master-price.service.js'
import { applyStockMovement } from '../stock-movement.service.js'
import { productReadCacheService } from '../product-read-cache.service.js'
import { isPrimaryChannelConnection, primaryConnectionIds, resolveConnection } from '../connection-resolver.service.js'
import { normalizeEbayListingValue } from '../pim/ebay-listing-values.js'
import { numericStorageError } from '../pim/numeric-storage.js'
import { isMoneyKey, moneyOfText, moneyReadsTwoWays } from '../../lib/typed-money.js'
import { writeChannelPrices } from '../pim/channel-price-write.service.js'
import { AMAZON_FULFILMENT_KEY } from '../pim/channel-specs/amazon.js'
import { setFulfillmentMethod } from '../pim/fulfillment-method.service.js'
import { isStillDraftListing } from '@nexus/shared/push-lock'
import { effectiveFulfilment } from '../pim/matrix-cells.js'
import { AMAZON_FULFILMENT_CHOICES, describeAmazonFulfilmentCode } from '../../lib/amazon-fulfilment-programme.js'
import { OFFER_VERSION_REQUIRED, isAmazonOfferSheetField, writeSheetOfferChanges } from '../pim/amazon-offer-writes.js'
import { applySheetQuantityChanges, isSheetQuantityChange, type SheetQuantityOutcome } from '../pim/sheet-quantity-door.js'
import { STOCK_FBA_KEY, STUDIO_STOCK_KEYS } from '../pim/studio-stock.js'
import { UnsupportedPlatformBatch, settleWrittenPhotos, setsImageUrls, type PlatformBulkPlan } from './bulk-edit-platform-batch.js'
import type { EbayFamilyClearOperation, EbayFamilyScope, EbayListingVersion } from './ebay-family-clear.js'

export interface ProductBulkInput {
  changes: Array<{
    id: string
    field: string
    value: unknown
    cascade?: boolean
    /**
     * PES.5 / #169 — WHERE this change lands.
     *
     * `master` (the default, and today's behaviour for every existing
     * caller) writes the Product. `channel` writes the ChannelListing's
     * `overrideData` bag for the coordinate(s) in `marketplaceContexts`.
     *
     * Deliberately a target rather than a field-name prefix: the existing
     * 6-entry CHANNEL_FIELD_MAP would need an `ebay_attr_<name>` per
     * attribute, exploding the namespace. This makes the write contract the
     * mirror of the studio read contract — a client echoes back the
     * `writeTarget` it was given instead of deriving a name.
     */
    target?: 'master' | 'channel'
    intent?: 'set' | 'pin' | 'reset'
    contentAddress?: ContentAddress
    contentAcknowledged?: boolean
    contentVersion?: number
    contentState?: 'draft' | 'reviewed'
    /**
     * Field stamps (the product sheet, 2026-10-13, `sheet-stamp-door.ts`): what the edited cell showed when the person
     * read it (`@nexus/shared/sheet-stamp`), and the sheet column it is (`column`, the key the scope's sheet read uses).
     * Read only by the stamp door; this writer ignores both.
     */
    expected?: import('@nexus/shared/sheet-stamp').SheetCellStamp
    column?: string
  }>
  /** The questions of the price door the person said yes to (`ask` in the refusal). */
  yes?: ReadonlyArray<'LOW'>
  /** Field stamps — the listing the page read on this row (channel scope); a stamped retry needs the same listing. */
  expectedListingId?: string | null
  marketplaceContext?: {
    accountId?: string
    locale?: string
    channel: SheetChannel
    marketplace: string
  }
  /** R.1 — multi-target fan-out. When set (and non-empty), every
   *  channel-field upsert runs once per matching context, so a
   *  single edit lands on AMAZON:IT + AMAZON:DE + AMAZON:FR in
   *  one PATCH. Falls back to `marketplaceContext` (singular) for
   *  backwards compat. */
  marketplaceContexts?: Array<{
    accountId?: string
    locale?: string
    channel: SheetChannel
    marketplace: string
    /**
     * PES.5 — which listing ALIAS the write targets. `''` = the product's
     * primary listing. Absent is treated as `''` ONLY here, where the
     * caller supplied a context and simply omitted the field; a change that
     * names no context at all still cannot reach the channel layer.
     */
    aliasKey?: string
  }>
  /** W1.2 — optimistic concurrency for single-product callers
   *  (MasterDataTab on /products/[id]/edit). Caller passes the
   *  Product.version it read with via the If-Match header
   *  (preferred) or this body field (fallback). When supplied:
   *
   *    - all `changes` must target the same product id (else 400),
   *    - the transaction CAS-bumps version inside the same tx as
   *      the field updates, so concurrent writers see VERSION_
   *      CONFLICT instead of silently overwriting,
   *    - the response includes `currentVersion`, READ BACK from the
   *      row (never `expectedVersion + 1` — #600(6) removed the
   *      computed form; see the response builder below for why),
   *      so the client can keep its local copy in sync without a
   *      refetch.
   *
   *  Multi-product bulk-ops PATCHes (which may legitimately span
   *  hundreds of products in a single call) still pass nothing here
   *  and behave exactly as before.
   *
   *  ⚠ CORRECTED 2026-09-01, and CORRECTED AGAIN 2026-09-02 (#689(3)).
   *  THIS ROUTE does not bump `Product.version` without a token: measured
   *  by PES.2 (a PATCH without expectedVersion returned updated:1 and left
   *  v5 at v5), and by construction the CAS update below — inside
   *  `if (expectedVersion !== undefined)` — is the only bump IN THIS FILE'S
   *  bulk path. No Prisma middleware or client extension bumps it either.
   *
   *  🔴 The 2026-09-01 correction ALSO claimed that CAS was "the ONLY
   *  `version: { increment: 1 }` on Product in the entire API". That is
   *  FALSE, and a correction is the last place a false claim should hide.
   *  Grepped and read 2026-09-02, there are five others:
   *    - `products-catalog.routes.ts:1299` — CAS bump (token path)
   *    - `products-catalog.routes.ts:1317` — bumps with NO token AT ALL,
   *      deliberately: "still bump version so the field is a useful
   *      freshness signal even for callers that don't send If-Match".
   *      This is the direct contradiction: that path does what this
   *      comment said nothing does.
   *    - `products-catalog.routes.ts:1552` — bulk lowStockThreshold
   *      `updateMany` bump
   *    - `services/pim/mapping/cell-formula.service.ts:250` — master
   *      formula writes bump
   *    - `products.routes.ts:846` — the restore path bumps
   *  So: a version that moved under you did NOT necessarily move through
   *  the path you are testing, and "no token means no bump" is a fact
   *  about this handler, never about the API.
   *
   *  ── What `Product.version` actually is ───────────────────────
   *  NOT a row version. It is a CAS token maintained ONLY by the
   *  single-product edit path. Product rows are updated from 124
   *  other call sites across 45 files — the catalog-refresh and
   *  sync-drift jobs, inventory, pim-global, flat-file, the pricing
   *  engine — and NONE of them bump it.
   *
   *  So a consumer must read it as: "nobody has edited this product
   *  through the single-product editor since I read it." It does NOT
   *  mean "this row is unchanged". A CAS that SUCCEEDS can still be
   *  overwriting a sync job's or a bulk-op's write.
   *
   *  That gap is not closed by making this branch bump: that fixes
   *  1 of 125 writers while adding an UPDATE per row to bulk-ops
   *  spanning hundreds of products. Making the token trustworthy is
   *  an architecture decision (bump it in a Prisma extension, or
   *  accept the narrow meaning and rename it) — deliberately not
   *  taken here. Consumers that must not over-trust it: the Product
   *  Edit Studio's cell autosave, products-catalog's inline grid
   *  edit (~:1213), and PES.8's AI draft-apply.
   *
   *  2026-09-30 — one exception inside THIS writer: a master ATTRIBUTE
   *  merge that changes a product moves its `version` (+1) and
   *  `updatedAt` in the same statement, token or not
   *  (`setBasedAttrMerges`; no extra UPDATE). A tokenless bulk
   *  attribute change otherwise left both unchanged, so a studio edit
   *  opened before it passed this CAS and overwrote it unseen, and
   *  the list ETags (count + newest `updatedAt`) answered 304 with the
   *  old attributes. Every other tokenless field write here still
   *  leaves `version` alone. */
  expectedVersion?: number
  /**
   * D15.4 / item 8 — validate and report, write NOTHING.
   *
   * The import diff needs the write path's own verdicts, not a second
   * implementation of them: a validator written to "do what this does"
   * passes the day it is written and drifts the first time either copy is
   * edited. So the preview calls THIS handler and stops before the
   * transaction.
   *
   * ⚠ This codebase has already shipped a `dryRun` that was accepted,
   * logged, echoed back and never forwarded — the flag read as honoured
   * while the write happened anyway. The guarantee here is therefore
   * structural, not a promise in a field: the early return below sits above
   * every write in this handler, including the `BulkOperation` row the
   * empty-validation branch creates. A dry run that leaves an audit row is
   * not a dry run.
   */
  dryRun?: boolean
}

export interface ProductBulkChangeError {
  id: string
  field: string
  error: string
}

/** P1 (`pim/value-verdict.ts`) — a value that was STORED with a problem the channel or Nexus flags, and its reason. */
export interface ProductBulkChangeWarning {
  id: string
  field: string
  warning: string
}

export interface ProductBulkContext {
  ifMatch?: string | string[]
  formulaWriteToken?: string | string[]
  formulaCascade: boolean
  userId?: string | null
  ip?: string | null
  logger: Pick<FastifyBaseLogger, 'warn' | 'error'>
  /**
   * R-60 — CONTENT rows (title, description, bullets, keywords) judged PER ROW: a good row is stored, a refused row is
   * refused with its reason in `errors[]` and nothing of it is stored. OPT-IN, set only by the sheet's `PATCH
   * /products/bulk`, whose clients read per-row errors. Every other caller (translation form, restore, AI writes) keeps
   * all-or-nothing: they answer "failed" on any error and would otherwise hide a partial save.
   */
  contentPerRow?: boolean
  /**
   * MCP full control T1 — `false`: a CONTENT write (title, description, bullets, keywords, translatable attributes)
   * saves Nexus only. A shared write still cascades to the listings that follow it (their follow markers), but no
   * channel update is queued; the channels change only through Publish. Default: queue, exactly as before. Other
   * fields in the same request are not affected by it.
   */
  queueOutbound?: boolean
  /**
   * MCP full control — the provenance of CONTENT writes: `sourceModel` stamped on a translation row ("claude-mcp"),
   * `reason` in the audit rows ("mcp:set-content"). Never supplied by HTTP.
   */
  contentProvenance?: { sourceModel?: string; reason?: string }
  /** Internal continuation after content checked this request's precondition; never supplied by HTTP. */
  readContentOwner?: ContentOwnerVersion
  /** Internal, savepoint-local evidence owned by one bulk-save transaction attempt. */
  ebayFamilyOperation?: EbayFamilyClearOperation
  /**
   * S1 (F4, F5) — the acting person's permissions, from the request (`permissionCheckerFor`). Given, a change to a price
   * needs `products.price.edit` and a change to a cost needs `pricing.costs.edit`, beside the route's products.edit.
   * `products.price.edit` also holds the Amazon offer price columns (bug 8, as the Matrix). Absent: allowed, as before.
   */
  can?: (permission: string) => boolean
  /**
   * Editing speed (2026-10-13) — a write that rebuilds a WHOLE family's readiness answers before the rebuild: the rows
   * are marked pending in this transaction and the family is rebuilt right after the response
   * (`pim/readiness-after-response.ts`). OPT-IN, set only by the product sheet's saves (a stamped `PATCH
   * /products/bulk`, `POST /products/bulk-save`), whose page reads readiness after the save and is answered once the
   * rebuild is done. Absent: the rebuild runs inside the write, as before.
   */
  readinessAfterResponse?: boolean
  /**
   * SAFE-2 (Bulk Operations) — the bulk save's operation id (its Idempotency-Key), stamped on every `BulkOperation` row
   * the operation writes, so a history lists one operation, not one anonymous row per unit. Absent: null, as before.
   */
  operationId?: string | null
  /** HIST-2b — which page sent the save ('studio' | 'bulk-operations'), stored on its BulkOperation rows. Absent: null. */
  source?: string | null
  /**
   * SAFE-2 — `false` (sent by the bulk page): a channel change on a product that has no listing at that channel ·
   * market is refused by name, and no draft listing is started. Absent or true: the first channel save starts the
   * draft (`ensureDraftListings`), as the product sheet does.
   */
  startDrafts?: boolean
}

/**
 * A Product column's value as the model update takes it. Garment measurements (2026-10-14): a cleared table is a
 * database NULL — a bare `null` sent to a `Json?` column through the model is stored as the JSON value `null`, which
 * reads back as null but is not one (`IS NULL` is false).
 */
const productColumnValue = (field: string, value: unknown) => (field === 'fitGarment' && value === null ? Prisma.DbNull : value)

/** S1 (F5) — the product fields that ARE a price: the master price, its floor and ceiling, and the eBay listing price. */
const PRICE_FIELDS = new Set(['basePrice', 'minPrice', 'maxPrice', 'ebay_price'])
/** S1 (F4) — the cost price is the cost permission's (the cost grid's write takes the same). */
const COST_FIELDS = new Set(['costPrice'])
/** S1 (F4) — the sentence for a cost change its person may not make (also `POST /products/bulk-set-field`). */
export const COST_EDIT_REFUSAL = 'You do not have permission to change costs (pricing.costs.edit)'

/**
 * S1 (F4, F5) — the sentence for a request holding a price or a cost change its person may not make, or null. One
 * refused change refuses the whole request, before anything is read or written: the sheet shows the sentence.
 */
export function bulkEditPermissionRefusal(changes: ReadonlyArray<{ field?: unknown }>, can: (permission: string) => boolean): { code: string; error: string } | null {
  const fields = new Set(changes.map((change) => String(change?.field ?? '')))
  if ([...fields].some((field) => PRICE_FIELDS.has(field)) && !can(PRICE_EDIT_PERMISSION)) return { code: 'PRICE_PERMISSION', error: PRICE_EDIT_REFUSAL }
  if ([...fields].some((field) => COST_FIELDS.has(field)) && !can('pricing.costs.edit')) {
    return { code: 'COST_PERMISSION', error: COST_EDIT_REFUSAL }
  }
  return null
}

export { ProductBulkError } from '../../lib/product-bulk-error.js'

type SheetColumnRow = Map<string, import('../pim/sheet-columns.service.js').SheetColumn>

/**
 * One CHANNEL coordinate's column contract, per row — the columns the sheet shows on that scope, with each row's category
 * and editability applied. The ONE builder for it: the request's own channel scope reads it, and so does the master bullet
 * cap (R-58), which asks every coordinate a product is listed on. A second copy would be two answers to "what does this
 * channel allow".
 */
async function channelRowContract(
  ctx: { channel: SheetChannel; marketplace: string; locale?: string; accountId: string | null; aliasKey?: string },
  ids: string[],
  owners: Array<{ id: string; parentId: string | null; isParent: boolean; productType: string | null }>,
) {
  const { getSheetColumns } = await import('../pim/sheet-columns.service.js')
  const { productCategoryContext } = await import('../pim/product-category-context.js')
  const { columnForCategory, columnApplies } = await import('@nexus/shared/master-sheet')
  const productTypes = [...new Set(owners.map((r) => r.productType).filter((v): v is string => !!v))]
  // `owners` is each caller's own read of these rows in this transaction, nothing written since: not read again.
  const context = await productCategoryContext(ids, ctx.channel, ctx.marketplace, ctx.accountId, owners)
  const channelSet = await getSheetColumns({
    locale: ctx.locale,
    accountId: context.connectionId,
    market: ctx.marketplace, productTypes: ctx.channel === 'AMAZON' ? context.categories : productTypes,
    ebayCategoryIds: ctx.channel === 'EBAY' ? context.categories : [], includeEmptyChannels: true,
    etsyCategoryIds: ctx.channel === 'ETSY' ? context.categories : [],
    onlyChannels: [ctx.channel], scopeKind: 'channel',
  })
  const label = channelSet.coordinates.find((c) => c.channel === ctx.channel)?.label
  // P1 (report 3 I-3.4) — the eBay item specifics the family stores outside its category are columns of the sheet
  // (`ebay-other-specifics.ts`), so they are columns of the write contract too: editable and clearable.
  let headers = channelSet.columns
  /** eBay: the family's listings on this coordinate (every alias), read once — the listing-level writes reuse them. */
  let familyListings: Array<{ productId: string; aliasKey: string; parentId: string | null; platformAttributes: unknown }> = []
  if (ctx.channel === 'EBAY' && label) {
    const roots = [...new Set(owners.map(owner => owner.parentId ?? owner.id))]
    familyListings = (await prisma.channelListing.findMany({ where: { channel: 'EBAY', marketplace: ctx.marketplace, channelConnectionId: context.connectionId ?? null,
      OR: [{ productId: { in: roots } }, { product: { parentId: { in: roots } } }] }, select: { productId: true, aliasKey: true, platformAttributes: true, product: { select: { parentId: true } } } }))
      .map(row => ({ productId: row.productId, aliasKey: row.aliasKey, parentId: row.product?.parentId ?? null, platformAttributes: row.platformAttributes }))
    const { otherItemSpecificColumns } = await import('../pim/channel-specs/ebay-other-specifics.js')
    headers = [...headers, ...otherItemSpecificColumns({ columns: headers, coordinateLabel: label, listings: familyListings, category: context.categories[0] ?? null })]
  }
  const rows = new Map<string, SheetColumnRow>()
  const categories = new Map<string, string | null>()
  for (const id of ids) {
    const aliasKey = ctx.aliasKey ?? ''
    const category = context.byRow.get(`${id}:${aliasKey}`)?.channelCategoryId ?? context.defaults[id]?.channelCategoryId ?? null
    categories.set(id, category)
    const row: SheetColumnRow = new Map()
    for (const header of headers) {
      const col = label ? columnForCategory(header, label, category) : header
      const owner = owners.find(p => p.id === id)
      const shopifyApplies = !col.shopifyField || (col.shopifyField.owner === 'PRODUCT' ? !owner?.parentId : !owner?.isParent)
      row.set(col.key, { ...col, editable: col.editable && shopifyApplies && columnApplies(col, { isParent: !!owner?.isParent, productType: category }) })
      if (col.slot && !row.has(col.slot.of)) row.set(col.slot.of, { ...col, key: col.slot.of, slot: undefined, shape: 'list', cardinality: { min: 0, max: col.channels?.[label!]?.cardinality?.max ?? col.slot.max } })
    }
    rows.set(id, row)
  }
  return { channelSet, label, rows, categories, familyListings }
}

/**
 * R-58 (A-47) — a MASTER bullet longer than the TIGHTEST bullet cap of the channels the product (or a child that
 * inherits it) is listed on. The caps are read from each listed coordinate's own column contract (`channelRowContract`, the
 * same facts the channel sheet and its slot writes use) — never a number kept here. A product listed nowhere has no cap.
 * P1 — the bullet is stored either way: one warning per over-cap bullet change, naming the bullet's own number and the
 * coordinate whose cap it passes (or the coordinate whose facts could not be read). That channel's publish blocks it.
 */
async function masterBulletCapWarnings(edits: ContentEdit[]): Promise<ProductBulkChangeWarning[]> {
  const bulletEdits = edits.filter(edit => contentField(edit.column.slot?.of ?? edit.column.key) === 'bulletPoints')
  if (!bulletEdits.length) return []
  const editIds = [...new Set(bulletEdits.map(edit => edit.change.id))]
  const children = await prisma.product.findMany({ where: { parentId: { in: editIds }, deletedAt: null }, select: { id: true, parentId: true } })
  const familyOf = new Map<string, string[]>(editIds.map(id => [id, [id, ...children.filter(c => c.parentId === id).map(c => c.id)]]))
  const productIds = [...new Set([...familyOf.values()].flat())]
  const listings = await prisma.channelListing.findMany({ where: { productId: { in: productIds } },
    select: { productId: true, channel: true, marketplace: true, channelConnectionId: true, aliasKey: true } })
  const owners = await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, parentId: true, isParent: true, productType: true } })
  const SHEET_CHANNELS = new Set<string>(['AMAZON', 'EBAY', 'SHOPIFY', 'WOOCOMMERCE', 'ETSY'])
  const coordinates = new Map<string, { ctx: { channel: SheetChannel; marketplace: string; accountId: string | null; aliasKey: string }; ids: string[] }>()
  for (const listing of listings) {
    if (!SHEET_CHANNELS.has(listing.channel) || !listing.marketplace) continue
    const key = [listing.channel, listing.marketplace, listing.channelConnectionId ?? '', listing.aliasKey ?? ''].join('|')
    const entry = coordinates.get(key) ?? { ctx: { channel: listing.channel as SheetChannel, marketplace: listing.marketplace, accountId: listing.channelConnectionId ?? null, aliasKey: listing.aliasKey ?? '' }, ids: [] }
    if (!entry.ids.includes(listing.productId)) entry.ids.push(listing.productId)
    coordinates.set(key, entry)
  }
  // productId → every (cap, where) a listed coordinate declares for its bullets; or the coordinate that could not be read.
  const capsOf = new Map<string, Array<{ cap: number; where: string }>>()
  const unreadable = new Map<string, string>()
  for (const { ctx, ids } of coordinates.values()) {
    const where = `${ctx.channel} · ${ctx.marketplace}`
    try {
      const { rows, label } = await channelRowContract(ctx, ids, owners)
      for (const id of ids) {
        const caps = [...(rows.get(id)?.values() ?? [])]
          .filter(c => contentField(c.slot?.of ?? c.key) === 'bulletPoints' && typeof c.maxLength === 'number')
          .map(c => c.maxLength as number)
        if (caps.length) capsOf.set(id, [...(capsOf.get(id) ?? []), { cap: Math.min(...caps), where: label ?? where }])
      }
    } catch {
      for (const id of ids) if (!unreadable.has(id)) unreadable.set(id, where)
    }
  }
  const refusals: ProductBulkChangeWarning[] = []
  for (const { change, column } of bulletEdits) {
    const family = familyOf.get(change.id) ?? [change.id]
    const blind = family.map(id => unreadable.get(id)).find(Boolean)
    const slotAddress = parseSlotField(change.field)
    let items: Array<{ n: number; text: string }>
    if (slotAddress) items = typeof change.value === 'string' ? [{ n: slotAddress.index, text: change.value.trim() }] : []
    else {
      const list = coerceForShape({ ...column, maxLength: undefined, maxBytes: undefined, validation: undefined }, change.value)
      items = list.ok && Array.isArray(list.value) ? list.value.map((text, i) => ({ n: i + 1, text: typeof text === 'string' ? text : String(text ?? '') })) : []
    }
    if (!items.some(item => item.text.length > 0)) continue
    if (blind) {
      refusals.push({ id: change.id, field: change.field, warning: `Could not read the bullet limit for ${blind}; the bullets are saved and checked again at publish.` })
      continue
    }
    const all = family.flatMap(id => capsOf.get(id) ?? [])
    if (!all.length) continue // listed nowhere that declares bullets: no cap
    const tightest = all.reduce((a, b) => (b.cap < a.cap ? b : a))
    const over = items.find(item => item.text.length > tightest.cap)
    if (over) refusals.push({ id: change.id, field: change.field, warning: `Bullet ${over.n} takes at most ${tightest.cap} characters — the ${tightest.where} cap (it has ${over.text.length})` })
  }
  return refusals
}

/** P2 — rows per set-based statement: bounds the statement's size whatever a cascade fans out to. */
export const SET_BASED_CHUNK = 2000

/**
 * P2 (docs/attributes/PLAN.md §4.7) — the master attribute merges of one bulk edit as set-based statements.
 *
 * Each product's merges are FOLDED in their original order into one `(remove, patch)` pair, which is exactly what the
 * old sequence of per-product statements produced: `((v - r1) || p1 - r2) || p2` equals `(v - (r1 ∪ r2)) || fold`,
 * where a key a later step removes leaves the fold and a key a later step sets wins. One UPDATE per chunk then writes
 * every product; a product matched by two source rows would be updated with an arbitrary one, which the fold rules out.
 *
 * A product whose merge touches its VARIATION AXES keeps the per-product statement (`writeAttrMerge`), for every one of
 * its merges and in their order: that statement also rewrites `variations` and the legacy axis bag from the locked row.
 *
 * A product whose attributes the merge CHANGES moves like any other product write: `updatedAt` to now (what Prisma's
 * `@updatedAt` does for the other master fields), and `version` up by one, so an edit opened before this one no longer
 * passes the version check and cannot overwrite it unseen. `versionCheckedProductId` is the product the caller's version check
 * already bumps (a token write); its merge leaves the version to that check. A merge that stores the same attributes
 * moves neither.
 */
export function setBasedAttrMerges(
  merges: Array<{ id: string; patch: Record<string, unknown>; remove: string[] }>,
  writeOne: (productId: string, patch: Record<string, any>, remove: string[], bumpVersion: boolean) => Promise<unknown>,
  variationOwners: Map<string, { categoryAttributes: unknown; variantAttributes: unknown; variationAxes: string[] }>,
  versionCheckedProductId?: string,
): Array<Promise<unknown>> {
  const axisProducts = new Set(merges.filter(m => {
    const owner = variationOwners.get(m.id)
    return owner ? variationAttributePatch(owner, owner.variationAxes, m.patch, m.remove).changed : false
  }).map(m => m.id))
  const statements: Array<Promise<unknown>> = []
  const folded = new Map<string, { patch: Record<string, unknown>; remove: Set<string> }>()
  for (const merge of merges) {
    if (axisProducts.has(merge.id)) { statements.push(writeOne(merge.id, merge.patch, merge.remove, merge.id !== versionCheckedProductId)); continue }
    const acc = folded.get(merge.id) ?? { patch: {}, remove: new Set<string>() }
    for (const key of merge.remove) { delete acc.patch[key]; acc.remove.add(key) }
    Object.assign(acc.patch, merge.patch)
    folded.set(merge.id, acc)
  }
  const rows = [...folded].map(([id, acc]) => ({ id, patch: acc.patch, remove: [...acc.remove], bump: id !== versionCheckedProductId }))
  for (let i = 0; i < rows.length; i += SET_BASED_CHUNK) {
    const chunk = JSON.stringify(rows.slice(i, i + SET_BASED_CHUNK))
    // Every SET expression reads the row as it was, so each compares the new bag with the stored one.
    statements.push(prisma.$executeRaw`
      UPDATE "Product" AS p
      SET "categoryAttributes" = (COALESCE(p."categoryAttributes", '{}'::jsonb) - v.remove) || v.patch,
          "version" = CASE WHEN v.bump AND ((COALESCE(p."categoryAttributes", '{}'::jsonb) - v.remove) || v.patch) IS DISTINCT FROM p."categoryAttributes"
            THEN p."version" + 1 ELSE p."version" END,
          "updatedAt" = CASE WHEN ((COALESCE(p."categoryAttributes", '{}'::jsonb) - v.remove) || v.patch) IS DISTINCT FROM p."categoryAttributes"
            THEN now() ELSE p."updatedAt" END
      FROM jsonb_to_recordset(${chunk}::jsonb) AS v(id text, patch jsonb, remove text[], bump boolean)
      WHERE p.id = v.id
    `)
  }
  return statements
}

/**
 * P2 — `cascadedFields` edits of one bulk edit, set-based. `remove` = what `array_remove` did per field (every
 * occurrence goes, order and NULL members are kept); `push` = what Prisma's `{ push }` did per field (appended in
 * order, and `updatedAt` moves as Prisma's `@updatedAt` moved it).
 */
export function setBasedCascadedFields(fieldsByProduct: Map<string, string[]>, mode: 'remove' | 'push'): Array<Promise<unknown>> {
  const rows = [...fieldsByProduct].filter(([, fields]) => fields.length).map(([id, fields]) => ({ id, fields }))
  const statements: Array<Promise<unknown>> = []
  for (let i = 0; i < rows.length; i += SET_BASED_CHUNK) {
    const chunk = JSON.stringify(rows.slice(i, i + SET_BASED_CHUNK))
    statements.push(mode === 'remove'
      ? prisma.$executeRaw`
          UPDATE "Product" AS p
          SET "cascadedFields" = CASE WHEN p."cascadedFields" IS NULL THEN NULL ELSE ARRAY(
            SELECT f FROM unnest(p."cascadedFields") WITH ORDINALITY AS c(f, n)
            WHERE f IS NULL OR NOT (f = ANY(v.fields)) ORDER BY n) END
          FROM jsonb_to_recordset(${chunk}::jsonb) AS v(id text, fields text[])
          WHERE p.id = v.id
        `
      : prisma.$executeRaw`
          UPDATE "Product" AS p
          SET "cascadedFields" = COALESCE(p."cascadedFields", '{}'::text[]) || v.fields, "updatedAt" = now()
          FROM jsonb_to_recordset(${chunk}::jsonb) AS v(id text, fields text[])
          WHERE p.id = v.id
        `)
  }
  return statements
}

/** A listing compare-and-swap: the version (and, for a snapshot, the `updatedAt`) the write was computed from. */
interface ListingGuard { id: string; version: number; updatedAt?: Date; at: Date }

/**
 * Every listing guard of one edit as ONE statement, before any of its writes. Each guard is what one
 * `channelListing.update({ where: { id, version, updatedAt? }, data: { updatedAt: at } })` did — VERIFY ONLY, the write
 * that follows bumps the version — and, as there, a guard that matches no row fails the edit with P2025 (the caller's
 * 409). Measured 2026-10-01: a family clear guarded each of its 21 listings with a statement of its own.
 */
async function guardListings(guards: ListingGuard[]): Promise<void> {
  if (!guards.length) return
  const rows = JSON.stringify(guards.map(guard => ({ id: guard.id, version: guard.version, updatedAt: guard.updatedAt ?? null, at: guard.at })))
  const matched = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "ChannelListing" AS listing
    SET "updatedAt" = guard.at
    FROM jsonb_to_recordset(${rows}::jsonb) AS guard(id text, version integer, "updatedAt" timestamp, at timestamp)
    WHERE listing.id = guard.id AND listing.version = guard.version
      AND (guard."updatedAt" IS NULL OR listing."updatedAt" = guard."updatedAt")
    RETURNING listing.id
  `
  if (matched.length !== guards.length) {
    throw Object.assign(new Error('A listing changed after this edit read it.'), { code: 'P2025' })
  }
}

/** Validate, preview or atomically apply product edits, including their formula dependencies. */
export async function applyProductBulkEdits(input: ProductBulkInput, context: ProductBulkContext,
  prepareBatch?: (plan: PlatformBulkPlan) => Promise<{ success: boolean; updated: number }>) {
  // Bind mutation promises before constructing them, including facts and formula cascades.
  if (!activeDatabaseTransaction()) return inDatabaseTransaction(prisma, () => applyProductBulkEdits(input, context, prepareBatch))
  const { changes, marketplaceContext, marketplaceContexts } =
    input ?? {}
  // Effective context list: prefer the new array, fall back to the
  // singular form, dedupe.
  const rawContexts: Array<{ channel: SheetChannel; marketplace: string; accountId?: string; aliasKey?: string; locale?: string }> =
    Array.isArray(marketplaceContexts) && marketplaceContexts.length > 0
      ? marketplaceContexts
      : marketplaceContext
      ? [marketplaceContext]
      : []
  // One row commit has one account per channel. Mixed-account files use catalog transfer,
  // which resolves each explicit destination independently.
  const namedAccounts = new Map<string, string | undefined>()
  for (const ctx of rawContexts) {
    if (!ctx?.channel || !ctx.marketplace) continue
    if (ctx.locale !== undefined && (typeof ctx.locale !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(ctx.locale))) throw new ProductBulkError(400, { error: 'Choose a valid destination locale.' })
    if (ctx.channel === 'SHOPIFY' && rawContexts.some(other => other.channel === 'SHOPIFY' && other.locale !== ctx.locale)) throw new ProductBulkError(400, { error: 'Submit each Shopify language separately.' })
    if (ctx.accountId !== undefined && (typeof ctx.accountId !== 'string' || !ctx.accountId.trim())) throw new ProductBulkError(400, { error: 'accountId must name an account, or be omitted for the primary account.' })
    if (namedAccounts.has(ctx.channel) && namedAccounts.get(ctx.channel) !== ctx.accountId) throw new ProductBulkError(400, { error: 'Conflicting accounts for one channel. Submit each destination separately.' })
    namedAccounts.set(ctx.channel, ctx.accountId)
  }
  // Resolve only requested, unnamed destinations. An explicit account or a Shared
  // edit must not depend on another channel having a unique primary account.
  const connFor = await primaryConnectionIds([...namedAccounts].filter(([, id]) => id === undefined).map(([channel]) => channel))
  for (const [channel, accountId] of namedAccounts) {
    if (accountId === undefined) continue
    const account = await resolveConnection({ accountId })
    if (account.channelType !== channel || !account.isActive) throw new ProductBulkError(400, { error: 'Account is not active on the requested channel' })
    connFor.set(channel, account.id)
  }
  const effectiveContexts = (() => {
    const seen = new Set<string>()
    const out: typeof rawContexts = []
    for (const c of rawContexts) {
      if (!c?.channel || !c?.marketplace) continue
      const k = `${c.channel}:${c.marketplace}:${(c as { aliasKey?: string }).aliasKey ?? ''}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push(c)
    }
    return out
  })()
  // First context drives schema lookups (registry validation needs ONE
  // marketplace; rule of thumb is the schema is consistent across the
  // selected fan-out targets — selectors that mix incompatible
  // schemas get rejected per change anyway).
  const primaryContext = effectiveContexts[0] ?? null
  // #569 — the registry marketplace comes from the RAW contexts, before the
  // channel filter above drops a master scope's channel-less context.
  const registryMarketplace = validationMarketplace(rawContexts) ?? primaryContext?.marketplace ?? null
  if (!Array.isArray(changes) || changes.length === 0) {
    throw new ProductBulkError(400, { error: 'No changes provided' })
  }
  if (changes.length > 1000) {
    throw new ProductBulkError(400, { error: 'Max 1000 changes per request' })
  }
  const permissionRefusal = context.can ? bulkEditPermissionRefusal(changes, context.can) : null
  if (permissionRefusal) throw new ProductBulkError(403, permissionRefusal)

  // W1.2 — pick up the optimistic-concurrency hint. If-Match takes
  // precedence over the body field; both must parse as a positive
  // integer to be honoured.
  const ifMatchHeader = context.ifMatch
  const headerVersion =
    typeof ifMatchHeader === 'string' && /^\d+$/.test(ifMatchHeader)
      ? Number(ifMatchHeader)
      : undefined
  const bodyExpectedVersion =
    typeof input?.expectedVersion === 'number' &&
    Number.isFinite(input.expectedVersion) &&
    input.expectedVersion >= 0
      ? Math.floor(input.expectedVersion)
      : undefined
  // #689(2) — a token that is PRESENT but unreadable is refused, never
  // dropped. Measured cost of the drop: PES.2's AIREON probe carried a token
  // this parser could not read, so no CAS statement was built and a write the
  // caller believed was version-guarded ran unguarded — and `BulkOperation`
  // does not record the token, so nothing afterwards could show it.
  //
  // `null` is treated as ABSENT, not as malformed. It is what a client means
  // by "I have no version"; PES.3's channel writer omits on `!== undefined`,
  // so a `listing.version: null` would serialise as null and a strict rule
  // would 400 every save on such a row. The fix for a silent defect must not
  // create a loud one one branch down — this file has already made exactly
  // that mistake once (the #675 400 on an all-no-op request).
  //
  // Safe to refuse the rest, measured 2026-09-02: the master writer's
  // `versions` Map is typeof-guarded and `masterWrite.ts:140` omits the key
  // when undefined; the channel writer spreads on `!== undefined` and 21/21
  // fixture rows carry a numeric `listing.version`; the import path
  // (`product-studio.routes.ts:500`) never constructs the key at all.
  if (ifMatchHeader !== undefined && headerVersion === undefined) {
    throw new ProductBulkError(400, {
      error:
        'If-Match must be a non-negative integer — the version you read — or be omitted. It was present but unreadable, and a write that believes it is version-guarded must not run unguarded.',
      received: String(ifMatchHeader).slice(0, 80),
    })
  }
  const rawBodyExpectedVersion = input?.expectedVersion
  if (
    rawBodyExpectedVersion !== undefined &&
    rawBodyExpectedVersion !== null &&
    bodyExpectedVersion === undefined
  ) {
    throw new ProductBulkError(400, {
      error:
        'expectedVersion must be a non-negative number — the version you read — or be omitted (null counts as omitted). It was present but unreadable, and a write that believes it is version-guarded must not run unguarded.',
      received: String(rawBodyExpectedVersion).slice(0, 80),
    })
  }
  const originalExpectedVersion = headerVersion ?? bodyExpectedVersion
  let expectedVersion = originalExpectedVersion
  if (expectedVersion !== undefined) {
    const ids = new Set(changes.map((c) => c?.id).filter(Boolean))
    if (ids.size !== 1) {
      throw new ProductBulkError(400, {
        error:
          'expectedVersion / If-Match requires every change to target the same product id',
      })
    }
  }

  // #775 — moved to `services/pim/master-field-gate.ts` so the FORMULA path
  // and the sheet contract read the same gate this handler enforces. Same
  // members; it was unreachable here, which is why the formula writer kept a
  // narrower list of its own and the contract advertised that narrower list.
  const ALLOWED_FIELDS = ALLOWED_MASTER_FIELDS
  // D.3d: prefixed channel fields write to ChannelListing instead of
  // Product. Only the suffixes in this set are wired today; the rest
  // of amazon_*/ebay_* are still read-only in the registry.
  // #758 — moved to `services/pim/channel-field-map.ts` so the FORMULA writer
  // reads the same map. Same members, same behaviour; it was unreachable here
  // and the formula path merged raw keys into `overrideData` as a result.
  const isChannelField = (f: string) =>
    Object.prototype.hasOwnProperty.call(CHANNEL_FIELD_MAP, f)
  const channelOf = (f: string): 'AMAZON' | 'EBAY' | null =>
    f.startsWith('amazon_') ? 'AMAZON' : f.startsWith('ebay_') ? 'EBAY' : null
  const isCategoryAttrField = (f: string) => f.startsWith('attr_')
  /**
   * #693 — THE routing predicate: does this change land on the ChannelListing?
   * Defined once, beside the map it consults, and called by the write and by
   * every reader of the write. Three sites had re-derived it and two of them
   * disagreed; a fourth would have been found by whoever paid for it.
   *
   * ⚠ It is NOT `isChannelField(f) || target === 'channel'`. The two field
   * classes route differently and the difference is load-bearing:
   *   - `attr_*` routes on TARGET (:2317) — the same attribute is a listing
   *     override or a product categoryAttribute depending on the scope asked
   *     for;
   *   - everything else routes on the FIELD NAME (:2398) and IGNORES target —
   *     `amazon_title` is always a listing write; `brand` is always a master
   *     column, even with `target: 'channel'`, because `CHANNEL_FIELD_MAP`
   *     has no entry for it and `updateChannelListings` returns [] for a
   *     field it cannot map. Treating `brand` + `target:'channel'` as a
   *     channel change would route it to a writer that silently drops it.
   */
  const isChannelChange = (v: { field: string; target?: string }) =>
    isCategoryAttrField(v.field) ? v.target === 'channel' : isChannelField(v.field)
  const NUMERIC_FIELDS = new Set([
    'basePrice',
    'costPrice',
    'minMargin',
    'minPrice',
    'maxPrice',
    'weightValue',
    // D.3j
    'dimLength',
    'dimWidth',
    'dimHeight',
  ])
  const INTEGER_FIELDS = new Set(['totalStock', 'lowStockThreshold'])
  const STATUS_VALUES = new Set(['ACTIVE', 'DRAFT', 'INACTIVE'])
  // D.3j: unit enums for the editable weightUnit / dimUnit fields.
  const WEIGHT_UNIT_VALUES = new Set(['kg', 'g', 'lb', 'oz'])
  const DIM_UNIT_VALUES = new Set(['cm', 'mm', 'in'])
  // Locale-tolerant numeric coercion: accept Italian / European
  // decimal commas ("5,5") alongside the canonical period.
  const numericFromLocale = (raw: unknown): number => {
    if (typeof raw === 'number') return raw
    if (raw == null) return NaN
    const s = String(raw).trim()
    if (s === '') return NaN
    // Only swap commas to periods when there's no period already
    // (avoids "1,000.00" → "1.000.00"). For our domain, raw user
    // inputs like "5,5" or "5.5" are the common cases.
    if (s.includes('.') || !s.includes(',')) return Number(s)
    return Number(s.replace(',', '.'))
  }

  interface Validated {
    id: string
    field: string
    value: any
    cascade: boolean
    /**
     * PES.5 — carried through validation. It was omitted here first, and the
     * change silently fell through to the master path: the rehearsal wrote
     * "channel only" into `Product.categoryAttributes`. Nothing failed; the
     * value simply landed on the wrong layer. Typed (not read through a cast)
     * so a future push site that forgets it does not compile.
     */
    target?: 'master' | 'channel'
    /**
     * AM.1 — the 1-based slot of a LIST field this change addresses (`bulletPoints[3]`). Present
     * only until the expansion pass below turns the change into a whole-array write.
     */
    slot?: number
    reset?: boolean
  }

  const validated: Validated[] = []
  const errors: ProductBulkChangeError[] = []
  const warnings: ProductBulkChangeWarning[] = []
  const warnFrom = (id: string, field: string, found: Array<{ message: string }>) => { for (const f of found) warnings.push({ id, field, warning: f.message }) }

  // ── #489 — the server enforces the caps the SHEET shows ──────────────
  // Measured 2026-09-02: this path enforced closed lists and NO length cap at
  // all, in either unit, on either layer. A 5,000-character `name` stored at
  // 5,000 where Amazon caps at 200. The client gate is a convenience; nothing
  // behind it was a guard, so a paste or a fill-handle drag wrote over-cap
  // values straight to the database to fail later at publish.
  //
  // The caps come from `getSheetColumns` — the SAME function the sheet
  // displays from — never a second cap table. If the two ever disagreed, an
  // operator would be refused against a limit their screen never showed,
  // which is worse than no guard at all.
  //
  // Market: the request's own context when it has one. A master change with
  // no context has no single market and therefore no single cap, so the
  // tightest across the markets the product is ACTUALLY listed on is used and
  // `capFrom` names which one — see the note in the reply to #489, this half
  // is stricter than any one market's sheet and is flagged, not assumed.
  const capMarket = primaryContext?.marketplace ?? null
  const changeIds = [...new Set(changes.map((c) => c?.id).filter((v): v is string => !!v))]
  const capsByKey = new Map<string, { maxLength?: number; maxBytes?: number; capFrom?: string }>()
  /**
   * AM.1 — the CHANNEL scope's own columns for the primary context: where a channel field's value
   * lives (`channels[coord].store`), so an `attr_*` write to an eBay item specific or listing
   * setting lands on `platformAttributes` — the store the eBay push reads — and not in the override
   * bag. The channel spec is also the REGISTRY for these keys: `getFieldDefinition` only knows
   * Amazon's cached schemas, so without this an eBay aspect write was refused as "unknown".
   */
  type ChannelStoreFact = { kind: 'listingColumn'; column: string; followFlag?: string } | { kind: 'platformAttributes'; path: string[]; unitPath?: string[] }
  const channelStoreByKey = new Map<string, ChannelStoreFact>()
  /**
   * Every column the CONTRACT serves for these product types (channel scope of the primary context,
   * then the master builds) with its editability — the registry for `attr_*` writes. The old
   * registry (`getFieldDefinition` over `schema-to-fields`) never knew a measure or a compound leaf
   * (it skipped them), so `attr_item_weight` on master was refused as "unknown" (dry-run, 2026-09-05).
   */
  const channelColumnKeys = new Set<string>()
  const contractEditableByKey = new Map<string, boolean>()
  /**
   * AM.1 — the SHAPE facts of every column the write can address (channel scope first, then the
   * master builds), so an `attr_*` value is coerced INTO its column's shape or refused — never
   * stringified. Measured before this (b0, 2026-09-05): an array to a list attribute would have
   * landed in the bag as `"a,b"`, a measure as `"[object Object]"`.
   */
  const columnFactsByKey = new Map<string, ShapeWriteFacts>()
  const variationOwners = new Map<string, { parentId?: string | null; categoryAttributes: unknown; variantAttributes: unknown; variationAxes: string[] }>()
  const rowContract = new Map<string, Map<string, import('../pim/sheet-columns.service.js').SheetColumn>>()
  const rowCategoryById = new Map<string, string | null>()
  /** P1 — eBay: the family listings the write contract read, and each written product's place in its family. */
  let ebayFamilyListings: Array<{ productId: string; aliasKey: string; parentId: string | null; platformAttributes: unknown }> = []
  const familyPlace = new Map<string, { parentId: string | null; isParent: boolean }>()
  const masterRowContract = new Map<string, Map<string, import('../pim/sheet-columns.service.js').SheetColumn>>()
  const storeFor = (id: string, key: string) => {
    const col = rowContract.get(id)?.get(key)
    return col ? Object.values(col.channels ?? {})[0]?.store : channelStoreByKey.get(key)
  }
  /**
   * S9 (per-channel SKU) — a write of a listing's OWN SKU: the `channel_sku` field in any channel scope, or the Shopify
   * sheet's SKU column (`listing_sku`: Shopify's native SKU, whose old store is `platformAttributes.sku`). Both go
   * through the one writer (`setChannelSku`, the channel-SKU door below), never a generic store, so validation,
   * uniqueness per account, the live-move rule, the version and the history are the same for both.
   */
  const isShopifySkuColumn = (v: { id: string; field: string; target?: string }) => {
    if (v.target !== 'channel' || primaryContext?.channel !== 'SHOPIFY' || !v.field.startsWith('attr_')) return false
    const key = v.field.slice(5)
    if (!SHOPIFY_SKU_STORES.overrideKeys.includes(key)) return false
    const store = storeFor(v.id, key)
    return store?.kind === 'platformAttributes' && store.path.length === 1 && store.path[0] === 'sku'
  }
  const isChannelSkuChange = (v: { id: string; field: string; target?: string }) => v.field === CHANNEL_SKU_FIELD || isShopifySkuColumn(v)

  /**
   * P6 (docs/attributes/PLAN.md §4.4) — the save rule for an attribute cell. The column's `mode` says how the sheet
   * DRAWS the list; the save refuses an off-list value only when the BUSINESS made the attribute strict
   * (`validation.optionMode: 'strict'`). A channel's closed list never blocks the save: the value is stored, the
   * channel validator flags it (readiness, mapping preview) and that listing's publish is held until it is mapped or
   * changed. Shape errors (text in a number, an unknown unit, a list sent to a single value) still refuse.
   */
  const factsOf = (col: { key: string; label: string; maxLength?: number; maxBytes?: number; validation?: Record<string, unknown>; kind?: string; shape?: string; cardinality?: { min: number; max: number | null }; unitOptions?: string[]; options?: string[]; mode?: 'strict' | 'open' }): ShapeWriteFacts =>
    ({ key: col.key, label: col.label, maxLength: col.maxLength, maxBytes: col.maxBytes, validation: col.validation, kind: col.kind, shape: (col.shape ?? 'scalar') as ShapeWriteFacts['shape'], cardinality: col.cardinality, unitOptions: col.unitOptions, options: col.options,
      mode: optionModeFrom(col.validation?.optionMode) === 'strict' ? 'strict' : 'open' })
  if (changeIds.length > 0) {
    try {
      const [ptRows, mkRows] = await Promise.all([
        // The whole row: the no-op check below reads exactly this (`prodRows`), so a transaction that remembers reads
        // answers it from memory. The parent's family comes from the family read below, not from a relation read.
        prisma.product.findMany({ where: { id: { in: changeIds } } }),
        capMarket ? Promise.resolve([]) : prisma.channelListing.findMany({
          where: { productId: { in: changeIds } }, select: { marketplace: true }, distinct: ['marketplace'],
        }),
      ])
      const productTypes = [...new Set(ptRows.map((r) => r.productType).filter((v): v is string => !!v))]
      const markets = capMarket || registryMarketplace
        ? [capMarket ?? registryMarketplace!]
        : [...new Set(mkRows.map((r) => r.marketplace).filter(Boolean))]
      // P8 (docs/attributes/PLAN.md §10.8) — a product listed nowhere still gets its Master contract. The family
      // schema below takes its attribute columns from the business dictionary (family + saved fields) and loads no
      // channel spec, so the market only names coordinates; `GLOBAL` with `allowUnknownMarket` names none of a
      // marketplace's own.
      const marketFree = markets.length === 0
      // Studio exposes saved fields across the entire parent/variation group. Build that same
      // schema for a child edit, including fields currently stored only on its parent or sibling.
      const rootIds = [...new Set(ptRows.map(r => r.parentId ?? r.id))]
      const schemaFamilyRows = rootIds.length ? await prisma.product.findMany({
        where: { OR: [{ id: { in: rootIds } }, { parentId: { in: rootIds } }], deletedAt: null },
        select: { id: true, parentId: true, familyId: true, categoryAttributes: true, variantAttributes: true, variationAxes: true },
      }) : []
      // A variation's family is its own, else its parent's. Every live parent is a root of the read above; a deleted one
      // (which that read leaves out) is read by id, as the parent relation read it.
      const parentFamily = new Map(schemaFamilyRows.map(row => [row.id, row.familyId]))
      const unreadParents = [...new Set(ptRows.filter(r => !r.familyId && r.parentId && !parentFamily.has(r.parentId)).map(r => r.parentId!))]
      if (unreadParents.length) for (const row of await prisma.product.findMany({ where: { id: { in: unreadParents } }, select: { id: true, familyId: true } })) parentFamily.set(row.id, row.familyId)
      const familyOf = (r: { familyId: string | null; parentId: string | null }) => r.familyId ?? (r.parentId ? parentFamily.get(r.parentId) : undefined)
      const familyIds = [...new Set(ptRows.map(familyOf).filter((v): v is string => !!v))]
      for (const { familyId: _familyId, ...row } of schemaFamilyRows) variationOwners.set(row.id, { ...row, variationAxes: row.variationAxes?.length ? row.variationAxes : schemaFamilyRows.find(parent => parent.id === row.parentId)?.variationAxes ?? [] })
      if (ptRows.length > 0) {
        const { getSheetColumns } = await import('../pim/sheet-columns.service.js')
        if (primaryContext) {
          const { channelSet, label, rows, categories, familyListings } = await channelRowContract({ channel: primaryContext.channel, marketplace: primaryContext.marketplace,
            locale: primaryContext.locale, accountId: connFor.get(primaryContext.channel) ?? null, aliasKey: (primaryContext as { aliasKey?: string }).aliasKey }, changeIds, ptRows)
          ebayFamilyListings = familyListings
          for (const row of ptRows) familyPlace.set(row.id, { parentId: row.parentId, isParent: !!row.isParent })
          for (const id of changeIds) {
            rowCategoryById.set(id, categories.get(id) ?? null)
            rowContract.set(id, rows.get(id)!)
          }
          for (const col of channelSet.columns) {
            channelColumnKeys.add(col.key)
            contractEditableByKey.set(col.key, col.editable)
            if (!columnFactsByKey.has(col.key)) columnFactsByKey.set(col.key, factsOf(col))
            const store = label ? col.channels?.[label]?.store : undefined
            if (store) channelStoreByKey.set(col.key, store as ChannelStoreFact)
          }
        }
        for (const mk of marketFree ? ['GLOBAL'] : markets) {
          const set = await getSheetColumns({ market: mk, ...(marketFree ? { allowUnknownMarket: true } : {}), productTypes, familyIds, savedFields: (await import('../pim/family-sheet-schema.js')).savedAttributeFields(schemaFamilyRows.map(r => r.categoryAttributes)), savedFieldsFor: 'shared', includeEmptyChannels: true })
          const { columnEditableOnRow } = await import('@nexus/shared/master-sheet')
          const { canonicalVariantAxis } = await import('../pim/variant-attribute-keys.js')
          for (const product of ptRows) {
            const row = new Map<string, import('../pim/sheet-columns.service.js').SheetColumn>()
            const shape = { isParent: product.isParent, productType: product.productType, familyId: familyOf(product) }
            // P1 (report 2 I-11) — the family row holds a per-variant column's value for its variations unless it is a
            // variation axis (the studio sheet's own rule, `columnEditableOnRow`); `axis` from this family's axes.
            const axes = new Set((variationOwners.get(product.id)?.variationAxes ?? []).map(axis => canonicalVariantAxis(String(axis))))
            for (const col of set.columns) row.set(col.key, { ...col, editable: col.editable && columnEditableOnRow({ ...col, axis: col.scope === 'per_variant' && axes.has(canonicalVariantAxis(col.key)) }, shape) })
            masterRowContract.set(product.id, row)
          }
          for (const col of set.columns) {
            if (!columnFactsByKey.has(col.key)) columnFactsByKey.set(col.key, factsOf(col))
            if (!contractEditableByKey.has(col.key)) contractEditableByKey.set(col.key, col.editable)
            if (col.maxLength === undefined && col.maxBytes === undefined) continue
            const prev = capsByKey.get(col.key)
            // Tightest across markets wins, and `capFrom` travels with the
            // cap that won so the message names the coordinate that refused.
            const takeL = prev?.maxLength === undefined || (col.maxLength !== undefined && col.maxLength < prev.maxLength)
            const takeB = prev?.maxBytes === undefined || (col.maxBytes !== undefined && col.maxBytes < prev.maxBytes)
            capsByKey.set(col.key, {
              maxLength: takeL ? col.maxLength : prev?.maxLength,
              maxBytes: takeB ? col.maxBytes : prev?.maxBytes,
              capFrom: takeL || takeB ? col.capFrom : prev?.capFrom,
            })
          }
        }
      }
    } catch (error) {
      // A lost race (40001, deadlock, or a statement the race already aborted) kills the whole transaction: it must
      // restart it, not refuse this row and carry on in a transaction every next statement fails (measured 2026-09-30:
      // a 41-row save answered 503 after its restarts all met 25P02).
      if (transactionMustRestart(error)) throw error
      context.logger.warn({ err: error }, 'Attribute write contract unavailable')
      if (changes.some(c => isCategoryAttrField(c.field))) {
        throw new ProductBulkError(503, { error: 'Could not load attribute requirements. Reload the sheet before saving attributes.' })
      }
    }
  }
  // LX.8: the sheet contract supplies both validation and the field label. All
  // content writes leave this legacy mutation branch before it can touch a bag
  // or an untagged listing column. Paste/fill use this identical boundary.
  const contentEdits: ContentEdit[] = []
  for (const change of changes) {
    const base = parseSlotField(change.field)?.base ?? change.field
    const key = contentField(CHANNEL_FIELD_MAP[base] === 'bulletPointsOverride' ? 'bulletPoints' : CHANNEL_FIELD_MAP[base] ?? base.replace(/^attr_/, ''))
    const contract = (primaryContext ? rowContract : masterRowContract).get(change.id)
    const columns = [...(contract?.values() ?? [])]
    // R-58 — a SLOT write takes ITS slot's column (label, cap), not the first column of its group: `bulletPoints[4]`
    // was judged and named as "Bullet 1". Anything else keeps the order below.
    const slotAddress = parseSlotField(change.field)
    const col = (slotAddress ? columns.find(col => col.slot?.index === slotAddress.index && contentField(col.slot.of) === key) : undefined)
      // A whole-list RESET of a slotted list (the sheet's Reset to Shared on Amazon's bullets, `reset-list`; Claude's
      // set-listing-content follow) is the list's: its own contract column (the `slot.of` entry), never Bullet 1, whose
      // slot the content writer may edit but not reset alone. A whole-list SET still takes Bullet 1 and is refused as a shape.
      ?? (!slotAddress && change.intent === 'reset'
        ? columns.find(col => !col.slot && contentField(col.key) === key && columns.some(other => other.slot?.of === col.key)) : undefined)
      ?? columns.find(col => col.writeField === change.field || col.key === base || contentField(col.slot?.of ?? col.key) === key)
    // LX.F F-LX-1 — the ContentAddress gate belongs to LOCALIZABLE changes only.
    // It used to run for EVERY change, before this predicate, so a price, a
    // quantity or a factual attribute sent without an address was refused with
    // "Base price needs a ContentAddress before it can be saved." — a sentence
    // about content, on a number. The studio never saw it because
    // `studio-sheet.service.ts:1418` synthesises an address on EVERY cell, but a
    // caller that does not (`variant-transfer.routes.ts:125` and `:173`, measured,
    // and any client of `PATCH /products/bulk` that is not the studio) was refused
    // on every field. Design §6's refusal is for a CONTENT write without an
    // address, and that is exactly where it now fires.
    // LX.F P2-12 — when a column WAS found, derive the verdict from the column
    // exactly as `resolveWriteRouting` does (`col.slot?.of ?? col.key`); the wire
    // field's mapped key stays the fallback for a change with no column. The two
    // derivations could disagree for a column whose key is not a CONTENT_COLUMNS
    // name (`item_name`) while its write field is (`amazon_title → title`), and
    // then this branch ran while the router took its legacy path.
    const localizable = isLocalizableContent(col ? contentField(col.slot?.of ?? col.key) : key, col?.storage)
    if (localizable) {
      try { contentAddress(change.contentAddress, col?.label ?? change.field) }
      catch (error) { errors.push({ id: change.id, field: change.field, error: (error as Error).message }); continue }
      if (!col) errors.push({ id: change.id, field: change.field, error: `Could not load the sheet label and requirements for ${change.field}. Reload before saving.` })
      else contentEdits.push({ change, column: col })
    }
  }
  // A batch preparation is read-only until its explicit callback below. Content keeps its own ordered writer.
  if (prepareBatch && (contentEdits.length || errors.length || changes.some(change =>
    storeFor(change.id, change.field.replace(/^attr_/, ''))?.kind !== 'platformAttributes' || isChannelSkuChange(change)))) throw new UnsupportedPlatformBatch('This edit needs the row writer.')
  if (contentEdits.length && !primaryContext) {
    // P1 — a master bullet over a listed channel's cap is stored and flagged; that channel's publish blocks it.
    for (const warning of await masterBulletCapWarnings(contentEdits)) warnings.push(warning)
  }
  if (errors.length && !context.contentPerRow) return { success: false, updated: 0, errors }
  // R-60 — per row (the sheet's opt-in only): a refused content row leaves BOTH paths below; the other rows go on.
  const refusedRows = errors.length ? new Set(changes.filter(change => errors.some(e => e.id === change.id && e.field === change.field))) : null
  const contentToWrite = refusedRows ? contentEdits.filter(edit => !refusedRows.has(edit.change)) : contentEdits
  const otherRows = async (remaining: typeof changes, readContentOwner?: ContentOwnerVersion) => {
    if (!remaining.length) return { updated: 0, errors: [] }
    try {
      return await applyProductBulkEdits({ ...input, changes: remaining, expectedVersion }, { ...context, ifMatch: undefined, readContentOwner })
    } catch (error) {
      // Per row, "every other row was refused" is a set of row errors, not a failure of the rows that were saved.
      if (context.contentPerRow && error instanceof ProductBulkError && error.statusCode === 400 && Array.isArray(error.details.errors)) {
        return { updated: 0, errors: error.details.errors as ProductBulkChangeError[] }
      }
      throw error
    }
  }
  if (contentToWrite.length) {
    const addressed = new Set(contentEdits.map(edit => edit.change))
    const remaining = changes.filter(change => !addressed.has(change) && !refusedRows?.has(change))
    return applyContentBulk({ ...input, expectedVersion }, context, contentToWrite, readContentOwner => otherRows(remaining, readContentOwner), refusedRows ? errors : [], warnings)
  }
  if (refusedRows) {
    const addressed = new Set(contentEdits.map(edit => edit.change))
    const rest = await otherRows(changes.filter(change => !addressed.has(change) && !refusedRows.has(change)))
    const all = [...errors, ...((rest as { errors?: ProductBulkChangeError[] }).errors ?? [])]
    const allWarnings = [...warnings, ...((rest as { warnings?: ProductBulkChangeWarning[] }).warnings ?? [])]
    return { ...rest, success: (rest.updated ?? 0) > 0, updated: rest.updated ?? 0, errors: all, ...(allWarnings.length ? { warnings: allWarnings } : {}) }
  }
  /** `n > cap` is over; a value exactly AT the cap is accepted. */
  const capViolation = (field: string, value: unknown, id?: string): string | null => {
    if (typeof value !== 'string' || value.length === 0) return null
    const cap = (id ? rowContract.get(id)?.get(field.replace(/^attr_/, '')) : undefined) ?? capsByKey.get(field) ?? capsByKey.get(field.replace(/^attr_/, ''))
    if (!cap) return null
    const where = cap.capFrom ? `the ${cap.capFrom} cap` : 'the cap (source not stated)'
    if (cap.maxLength !== undefined && value.length > cap.maxLength) {
      return `${value.length} characters — over ${where} of ${cap.maxLength}`
    }
    const bytes = Buffer.byteLength(value, 'utf8')
    if (cap.maxBytes !== undefined && bytes > cap.maxBytes) {
      return `${bytes} bytes — over ${where} of ${cap.maxBytes} bytes`
    }
    return null
  }

  /**
   * Wave 2 D4 (Owner decision 9) — a product not on Shopify yet is created with the Status column's choice: its "Shopify
   * status" is read-only. Product id → it is on Shopify at this destination (its listing there has a Shopify id). Read once.
   */
  let shopifyOnChannel: Map<string, boolean> | null = null
  const onShopify = async (productId: string): Promise<boolean> => {
    if (!shopifyOnChannel) {
      const ids = [...new Set(changes.map(change => change?.id).filter((id): id is string => typeof id === 'string'))]
      const rows = await prisma.channelListing.findMany({ where: { productId: { in: ids }, channel: 'SHOPIFY', marketplace: primaryContext?.marketplace ?? 'GLOBAL',
        channelConnectionId: (primaryContext as { accountId?: string } | null)?.accountId ?? connFor.get('SHOPIFY') ?? null, aliasKey: (primaryContext as { aliasKey?: string } | null)?.aliasKey ?? '' },
        select: { productId: true, externalListingId: true } })
      shopifyOnChannel = new Map(ids.map(id => [id, rows.some(row => row.productId === id && !!row.externalListingId)]))
    }
    return shopifyOnChannel.get(productId) === true
  }

  for (const raw of changes) {
    // AM.1 — a SLOT write (`bulletPoints[3]`, `attr_material[2]`, `amazon_bulletPoints[3]`) is
    // validated as its BASE field and lands as ONE array write: the slot index rides along, and the
    // expansion pass before the transaction reads the current array, sets that position and keeps
    // every other one (Owner ruling 2026-09-05: slots are independent cells, holes are kept).
    const slotOf = raw?.field ? parseSlotField(raw.field) : null
    const c = slotOf ? { ...raw, field: slotOf.base } : { ...raw }
    if (c.target === 'channel' && primaryContext?.channel === 'EBAY' && c.field?.startsWith('attr_')) {
      c.value = normalizeEbayListingValue(c.field.slice(5), c.value)
    }
    if (!c?.id || typeof c.id !== 'string') {
      errors.push({ id: c?.id ?? '', field: c?.field ?? '', error: 'Missing id' })
      continue
    }
    // Amazon sheet gaps — Mode / Qty / Buffer ARE the Matrix's cells: written through `PATCH /studio/matrix`, never here.
    if ((STUDIO_STOCK_KEYS as readonly string[]).includes(String(c.field ?? '').replace(/^attr_/, ''))) {
      errors.push({ id: c.id, field: c.field, error: 'Mode, Qty and Buffer save through the Matrix door (the sheet\'s stock cells or the Matrix tab), not through this save.' })
      continue
    }
    // The FBA qty column (Owner 2026-10-07): Amazon's FBA units, shown and locked. No save writes it.
    if (String(c.field ?? '').replace(/^attr_/, '') === STOCK_FBA_KEY) {
      errors.push({ id: c.id, field: c.field, error: MATRIX_COPY.fbaLocked })
      continue
    }
    // SAFE-1 (Bulk Operations) — fulfilment is never bulk-written: FBA ⇄ FBM is the Matrix's confirmed verb. Refused per
    // cell here, in the row writer, not in `master-field-gate.ts` (its allow-list also feeds the mapping reads).
    if (c.field === 'fulfillmentChannel' || c.field === 'fulfillmentMethod') {
      errors.push({ id: c.id, field: c.field, error: BULK_FULFILMENT_REFUSAL })
      continue
    }
    const isCh = isChannelField(c.field ?? '')
    const isAttr = isCategoryAttrField(c.field ?? '')
    if (
      !c.field ||
      (!ALLOWED_FIELDS.has(c.field) && !isCh && !isAttr)
    ) {
      errors.push({ id: c.id, field: c.field ?? '', error: 'Field not editable' })
      continue
    }
    // S9 (the Owner's rule 2026-10-05) — a SKU edit in a channel scope belongs to that listing only (`channel_sku`); the
    // product SKU is the Shared scope's. A product SKU sent as a channel write is refused, never applied to the product.
    if (c.field === 'sku' && c.target === 'channel') {
      errors.push({ id: c.id, field: c.field, error: 'In a channel view a SKU belongs to that listing only (its own SKU there). Change the product SKU in the Shared view.' })
      continue
    }
    // For attr_* fields, the registry must have it AND be editable.
    // D.3g: getFieldDefinition is now async and falls back to the
    // cached Amazon schemas when the id isn't in the static
    // hardcoded list — so any field exposed by /api/pim/fields with
    // a marketplace context is also acceptable here.
    if (isAttr) {
      // #542(1) — an `attr_*` write with NO marketplace context is refused for
      // WHAT IT IS, not as an unknown field.
      //
      // The attribute registry is per marketplace: with `marketplace: null`
      // the lookup falls back to the static hardcoded list, so measured on
      // master DE/de **60 of 60 `attr_*` columns refused** with "Unknown or
      // read-only category attribute" — which is false twice over (they are
      // neither unknown nor read-only) and sent the reader looking at the
      // registry instead of at the missing context. This is the Owner's
      // "unable to write color".
      //
      // Deliberately NOT defaulted from the product's own market: that can
      // differ from the market whose schema the columns were built against,
      // and silently writing against a different schema is worse than
      // refusing. The caller sends the scope it is showing.
      //
      // P8 (docs/attributes/PLAN.md §4.5, §10.8) — a MASTER write of an attribute in the business dictionary (the
      // product's family attributes and its saved attributes) needs no market: the Master contract built above holds
      // its definition, whatever the market. Only an attribute the dictionary does not define (an Amazon-only
      // attribute, defined by one market's cached schema) and every channel write still need the scope.
      const contractKey = c.field.replace(/^attr_/, '')
      if (!registryMarketplace && (c.target === 'channel' || !masterRowContract.get(c.id)?.has(contractKey))) {
        errors.push({
          id: c.id,
          field: c.field,
          error: 'No marketplace context — this attribute is not in the business dictionary for this product, and a channel attribute is defined per marketplace, so this write needs the scope it was made in (marketplaceContexts).',
        })
        continue
      }
      if (c.target === 'channel' && effectiveContexts.length !== 1) {
        errors.push({ id: c.id, field: c.field, error: 'Edit category attributes in one channel, marketplace and listing at a time; each has its own requirements.' })
        continue
      }
      const rowColumn = (c.target === 'channel' ? rowContract : masterRowContract).get(c.id)?.get(contractKey)
      const def = rowColumn ? { editable: rowColumn.editable, type: 'text' as const, options: rowColumn.options } : c.target === 'channel' ? undefined : contractEditableByKey.has(contractKey)
        ? { editable: contractEditableByKey.get(contractKey) === true, type: 'text' as const, options: undefined as string[] | undefined }
        : await getFieldDefinition(c.field, { marketplace: registryMarketplace })
      if (!def || !def.editable) {
        errors.push({
          id: c.id,
          field: c.field,
          error: 'Unknown or read-only category attribute',
        })
        continue
      }
      // Validate select options — only when the CONTRACT does not know the column; where it does,
      // `coerceForShape` below applies the contract's own `mode` (an OPEN list accepts an off-list
      // value; the registry's `select` read every enum as closed, which is not what the sheet says).
      if (!columnFactsByKey.has(c.field.replace(/^attr_/, '')) && def.type === 'select' && def.options && c.value !== null) {
        if (!def.options.includes(String(c.value))) {
          errors.push({
            id: c.id,
            field: c.field,
            error: `Must be one of: ${def.options.join(', ')}`,
          })
          continue
        }
      }
    }
    // Channel fields require at least one marketplace context whose
    // channel matches the field's prefix (amazon_* → AMAZON, ebay_*
    // → EBAY). With R.1 multi-targets, a request that selects e.g.
    // AMAZON:IT + EBAY:UK can carry both `amazon_title` and
    // `ebay_title` changes — each routes to its matching contexts.
    if (isCh) {
      if (effectiveContexts.length === 0) {
        errors.push({
          id: c.id,
          field: c.field,
          error: 'marketplaceContexts required for channel fields',
        })
        continue
      }
      const expectedChannel = channelOf(c.field)
      const matching = expectedChannel
        ? effectiveContexts.filter((ctx) => ctx.channel === expectedChannel)
        : effectiveContexts
      if (matching.length === 0) {
        errors.push({
          id: c.id,
          field: c.field,
          error: `Field belongs to ${expectedChannel} but no ${expectedChannel} target was selected`,
        })
        continue
      }
      // S9 — a listing's own SKU belongs to ONE listing (that channel, that market, that account and listing).
      if (c.field === CHANNEL_SKU_FIELD) {
        if (effectiveContexts.length !== 1 || c.cascade) {
          errors.push({ id: c.id, field: c.field, error: 'Edit a listing\'s own SKU in one channel, marketplace and listing at a time. A SKU never cascades to variations.' })
          continue
        }
        // Always a channel write, whatever the caller sent: its history, version and answer belong to the listing.
        c.target = 'channel'
      }
    }

    if (!slotOf && changes.some(other => other?.id === c.id && parseSlotField(other.field)?.base === c.field)) {
      errors.push({ id: c.id, field: raw.field, error: 'Edit the whole list separately from its individual positions.' })
      continue
    }
    if (c.intent === 'reset') {
      if (c.cascade || slotOf) {
        errors.push({ id: c.id, field: raw.field, error: slotOf
          ? 'Inheritance belongs to the whole list. Reset the full list, or edit this individual value.'
          : 'Return to inheritance requires one field without a family cascade.' })
        continue
      }
      validated.push({ id: c.id, field: c.field, value: null, cascade: false, target: c.target, reset: true })
      continue
    }

    if (slotOf) {
      if (isChannelChange(c) && effectiveContexts.length !== 1) {
        errors.push({ id: c.id, field: raw.field, error: 'Edit list positions in one channel, marketplace and listing at a time to preserve its other values.' })
        continue
      }
      if (changes.some(other => other?.id === c.id && other.field === c.field)) {
        errors.push({ id: c.id, field: raw.field, error: 'Edit the whole list separately from its individual positions.' })
        continue
      }
      const baseKey = c.field.replace(/^attr_/, '').replace(/^(amazon|ebay)_/, '')
      const exact = c.target === 'channel' ? rowContract.get(c.id)?.get(baseKey) : undefined
      const maxSlots = exact?.cardinality?.max ?? 1000
      if (slotOf.index > maxSlots) {
        errors.push({ id: c.id, field: raw.field, error: `This field supports at most ${maxSlots} values for the selected category` })
        continue
      }
      let slotValue: unknown = c.value
      if (slotValue !== null && slotValue !== undefined && typeof slotValue !== 'string' && typeof slotValue !== 'number' && typeof slotValue !== 'boolean') {
        errors.push({ id: c.id, field: raw.field, error: 'A slot takes one value, not a list' })
        continue
      }
      if (typeof slotValue === 'string') {
        const t = slotValue.trim()
        slotValue = t === '' ? null : t
      }
      // #489 — the cap of the SLOT column the sheet shows (`bulletPoints_3` → 700), not of the list.
      const slotColumnKey = `${c.field.replace(/^attr_/, '').replace(/^(amazon|ebay)_/, '')}_${slotOf.index}`
      // P1 — over the cap is stored and flagged; the channel's own limit blocks only at publish.
      const slotCapErr = capViolation(slotColumnKey, slotValue, c.target === 'channel' ? c.id : undefined)
      if (slotCapErr) warnings.push({ id: c.id, field: raw.field, warning: slotCapErr })
      validated.push({ id: c.id, field: c.field, value: slotValue, cascade: !!c.cascade, target: c.target, slot: slotOf.index })
      continue
    }

    let value: any = c.value

    // Category attributes (attr_*) — text + select fields. Trim text,
    // pass select values through (validation already gated above).
    if (isAttr) {
      // AM.1 — INTO the column's shape, or refused. A scalar column still trims; a list column takes
      // an array (per-item cap below); a measure takes { value, unit } with a known unit.
      const rowColumn = (c.target === 'channel' ? rowContract : masterRowContract).get(c.id)?.get(c.field.replace(/^attr_/, ''))
      if (primaryContext?.channel === 'ETSY' && isReferenceField(c.field.slice(5)) && typeof value === 'number' && Number.isSafeInteger(value)) value = String(value)
      if (isReferenceField(c.field.slice(5)) && value != null && typeof value !== 'string') {
        errors.push({ id: c.id, field: c.field, error: 'Enter a reference name or ID as text.' })
        continue
      }
      if (rowColumn?.shopifyField) {
        const field = rowColumn.shopifyField
        if (c.cascade) { errors.push({ id: c.id, field: c.field, error: 'Shopify fields belong to exact product or variant rows. Select the intended rows explicitly instead of cascading a parent value.' }); continue }
        // S1 item 6 — a weight typed or pasted as g / kg / oz / lb is stored in Shopify's unit code (KILOGRAMS); same number.
        if (!field.definition && field.id === 'weight') value = normalizeShopifyWeight(value)
        const store = storeFor(c.id, c.field.replace(/^attr_/, ''))
        const translation = store?.kind === 'platformAttributes' && store.path[0] === '_shopifyInformationLocales'
        // Wave 2 D3 — a cleared theme template is '' (the store's default template, as Shopify reads it), never null.
        const typed = value == null ? null : typeof value === 'object' ? JSON.stringify(value) : String(value)
        const raw = !field.definition && !translation ? nativeWriteValue(field.id, typed) : typed
        if (!field.definition && !translation && field.id === 'status' && primaryContext?.channel === 'SHOPIFY' && !await onShopify(c.id)) {
          errors.push({ id: c.id, field: c.field, error: SHOPIFY_STATUS_FROM_STATUS_COLUMN }); continue
        }
        const error = field.reason ?? (field.definition && raw !== null ? shopifyDefinitionApplicability(field.definition, rowCategoryById.get(c.id)) : null) ?? (translation && raw === null ? null : field.definition ? validateShopifyField(field.definition, raw) : nativeFieldValueError(field.id as NativeEdit['field'], raw))
        if (error) { errors.push({ id: c.id, field: c.field, error }); continue }
        if (field.definition && field.currency && raw !== null && JSON.parse(raw).currency_code !== field.currency) { errors.push({ id: c.id, field: c.field, error: `Use this Shopify store’s ${field.currency} currency.` }); continue }
        // Metafield strings are Shopify's wire format, including JSON and explicit empty text.
        // Never run text trimming, Number coercion or slot flattening on them.
        const stored = field.definition ? raw : raw === null ? null : field.id === 'tags' || field.id === 'weight' || field.id === 'unitPriceMeasurement' ? JSON.parse(raw)
          : field.type === 'boolean' ? raw === 'true' : raw
        validated.push({ id: c.id, field: c.field, value: stored, cascade: !!c.cascade, target: c.target })
        continue
      }
      // An eBay item specific's length is judged as eBay receives it (each value; a joined list as its parts) by the
      // channel check below (`ebayAspectValues`), not by the raw text here.
      const itemSpecific = c.target === 'channel' && (() => { const store = storeFor(c.id, c.field.replace(/^attr_/, '')); return store?.kind === 'platformAttributes' && store.path[0] === 'itemSpecifics' })()
      let facts: ShapeWriteFacts | undefined = rowColumn ? { ...factsOf(rowColumn), ...(itemSpecific ? { maxLength: undefined } : {}) } : columnFactsByKey.get(c.field.replace(/^attr_/, ''))
      // A cleared custom specific retains its real name, but JSON null carries no former scalar/list shape.
      // Both string forms were already storable. Let the new value state its shape without inventing history.
      const blankOtherSpecific = primaryContext?.channel === 'EBAY' && itemSpecific && rowColumn?.key.startsWith(OTHER_SPECIFIC_PREFIX) && (() => {
        const store = storeFor(c.id, rowColumn.key), owner = familyPlace.get(c.id)
        if (store?.kind !== 'platformAttributes' || !owner) return false
        const root = owner.parentId ?? c.id
        const copies = ebayFamilyListings.filter(row => row.aliasKey === (primaryContext.aliasKey ?? '') && (row.productId === root || row.parentId === root))
          .map(row => readPath(row.platformAttributes, store.path))
        return copies.some(value => value === null) && copies.every(isBlankValue)
      })()
      if (blankOtherSpecific) {
        if (value != null && typeof value !== 'string' && !(Array.isArray(value) && value.every(item => typeof item === 'string'))) {
          errors.push({ id: c.id, field: c.field, error: `${rowColumn!.label} takes text or a list of text values.` })
          continue
        }
        facts = { ...facts, shape: Array.isArray(value) ? 'list' : 'scalar', cardinality: { min: 0, max: Array.isArray(value) ? null : 1 } }
      }
      // A display name can exceed the ID's cap. Resolve it before validating the stored form.
      const reference = isReferenceField(c.field.slice(5))
      // P1 (`pim/value-verdict.ts`) — only what the field's type cannot hold is refused; every other rule (the list, a
      // length, a count, a format) stores the value and answers a warning with the same sentence.
      const shaped = checkForStorage(reference ? { key: c.field, shape: 'scalar', kind: 'text' } : facts, value)
      if (shaped.ok === false) {
        // (`strictNullChecks` is off here, so the discriminated union does not narrow by itself.)
        errors.push({ id: c.id, field: c.field, error: (shaped as { error: string }).error })
        continue
      }
      value = (shaped as { value: unknown }).value
      const shapeFindings = (shaped as { findings: Array<{ rule: string; message: string }> }).findings
      warnFrom(c.id, c.field, shapeFindings)
      // #489 — an over-cap value carries the SAME sentence the sheet shows; per item for a list (once per cell).
      const capErr = reference || itemSpecific || shapeFindings.some(f => f.rule === 'length') ? null : Array.isArray(value)
        ? value.map((item, i) => { const e = capViolation(c.field, item, c.target === 'channel' ? c.id : undefined); return e ? `value ${i + 1}: ${e}` : null }).find((e) => e) ?? null
        : capViolation(c.field, value, c.target === 'channel' ? c.id : undefined)
      if (capErr) warnings.push({ id: c.id, field: c.field, warning: capErr })
      validated.push({
        id: c.id,
        field: c.field,
        value,
        cascade: !!c.cascade,
        target: c.target,
      })
      continue
    }

    // Channel fields are all text in D.3d (title, description). Trim,
    // null on empty.
    if (isCh) {
      if (['price', 'quantity'].includes(CHANNEL_FIELD_MAP[c.field])) {
        const n = value === null || value === '' ? null : Number(value)
        if (n === null || !Number.isFinite(n) || n < 0 || CHANNEL_FIELD_MAP[c.field] === 'quantity' && !Number.isSafeInteger(n)) {
          errors.push({ id: c.id, field: c.field, error: CHANNEL_FIELD_MAP[c.field] === 'quantity' ? 'Enter a whole number, 0 or more.' : 'Enter a price of 0 or more.' })
          continue
        }
        const numericError = (CHANNEL_FIELD_MAP[c.field] === 'price' ? moneyReadsTwoWays(value) : null) ?? numericStorageError(CHANNEL_FIELD_MAP[c.field], n)
        if (numericError) {
          errors.push({ id: c.id, field: c.field, error: numericError })
          continue
        }
        validated.push({ id: c.id, field: c.field, value: n, cascade: !!c.cascade, target: c.target })
        continue
      }
      // AM.1 — the bullet override column is an ARRAY; a whole-list write arrives as one.
      if (CHANNEL_FIELD_MAP[c.field] === 'bulletPointsOverride') {
        const list = coerceForShape({ key: c.field, shape: 'list' }, value)
        if (list.ok === false) {
          errors.push({ id: c.id, field: c.field, error: list.error })
          continue
        }
        validated.push({ id: c.id, field: c.field, value: list.value ?? [], cascade: !!c.cascade, target: c.target })
        continue
      }
      if (typeof value !== 'string' && value !== null && value !== undefined) {
        value = String(value)
      }
      if (typeof value === 'string') {
        const trimmed = value.trim()
        value = trimmed === '' ? null : trimmed
      }
      // P1 — a title over the channel's limit is stored and flagged; publish blocks it with the channel's rule.
      if (typeof value === 'string' && c.field === 'amazon_title' && value.length > 200) {
        warnings.push({ id: c.id, field: c.field, warning: 'Amazon title max 200 characters' })
      } else if (typeof value === 'string' && c.field === 'ebay_title' && value.length > 80) {
        warnings.push({ id: c.id, field: c.field, warning: 'eBay title max 80 characters' })
      } else {
        // #489 — the SAME sentence the sheet shows.
        const capErr = capViolation(c.field, value, c.target === 'channel' ? c.id : undefined)
        if (capErr) warnings.push({ id: c.id, field: c.field, warning: capErr })
      }
      validated.push({ id: c.id, field: c.field, value, cascade: !!c.cascade, target: c.target })
      continue
    }

    if (NUMERIC_FIELDS.has(c.field)) {
      if (value === '' || value === null || value === undefined) {
        value = null
      } else {
        // The price of a file ("1.200", "1.234,50") comes here as text: one that reads two ways is asked, never saved as 1.20.
        const n = isMoneyKey(c.field) ? moneyOfText(value) : numericFromLocale(value)
        const numericError = (isMoneyKey(c.field) ? moneyReadsTwoWays(value) : null) ?? numericStorageError(c.field, n)
        if (numericError) {
          errors.push({ id: c.id, field: c.field, error: numericError })
          continue
        }
        value = n
      }
    } else if (c.field === 'weightUnit') {
      const v = String(value ?? '').toLowerCase()
      if (!WEIGHT_UNIT_VALUES.has(v)) {
        errors.push({
          id: c.id,
          field: c.field,
          error: `Weight unit must be one of ${Array.from(WEIGHT_UNIT_VALUES).join(', ')}`,
        })
        continue
      }
      value = v
    } else if (c.field === 'dimUnit') {
      const v = String(value ?? '').toLowerCase()
      if (!DIM_UNIT_VALUES.has(v)) {
        errors.push({
          id: c.id,
          field: c.field,
          error: `Dimension unit must be one of ${Array.from(DIM_UNIT_VALUES).join(', ')}`,
        })
        continue
      }
      value = v
    } else if (c.field === 'gtin') {
      // Empty / null clears it.
      if (value === '' || value === null || value === undefined) {
        value = null
      } else {
        const digits = String(value).replace(/\D/g, '')
        if (digits.length < 8 || digits.length > 14) {
          errors.push({
            id: c.id,
            field: c.field,
            error: 'GTIN must be 8–14 digits',
          })
          continue
        }
        value = digits
      }
    } else if (INTEGER_FIELDS.has(c.field)) {
      if (value === '' || value === null || value === undefined) {
        value = 0
      } else {
        const n = numericFromLocale(value)
        const numericError = numericStorageError(c.field, n)
        if (numericError) {
          errors.push({ id: c.id, field: c.field, error: numericError })
          continue
        }
        value = n
      }
    } else if (c.field === 'status') {
      const v = String(value ?? '').toUpperCase()
      if (!STATUS_VALUES.has(v)) {
        errors.push({
          id: c.id,
          field: c.field,
          error: `Status must be one of ${Array.from(STATUS_VALUES).join(', ')}`,
        })
        continue
      }
      value = v
    } else if (c.field === 'bulletPoints' || c.field === 'keywords') {
      // W1.4 — string[] master fields. Accept array literally or a
      // JSON-string payload (the bulk-ops grid pastes JSON; the
      // edit-page form sends a real array). Empty / null clears
      // the column. Caps at 20 entries; trims each; drops blanks.
      let arr: unknown[] | null = null
      if (value === null || value === undefined || value === '') {
        arr = []
      } else if (Array.isArray(value)) {
        arr = value as unknown[]
      } else if (typeof value === 'string') {
        try {
          const parsed = JSON.parse(value)
          arr = Array.isArray(parsed) ? parsed : null
        } catch {
          arr = null
        }
      }
      if (arr === null) {
        errors.push({
          id: c.id,
          field: c.field,
          error: `${c.field} must be a string array or JSON array`,
        })
        continue
      }
      if (arr.some(x => typeof x !== 'string')) {
        errors.push({ id: c.id, field: c.field, error: `${c.field} must contain text values only` })
        continue
      }
      const cleaned = (arr as string[]).map(x => x.trim()).filter(x => x.length > 0)
      value = cleaned
    } else if (c.field === 'hsCode') {
      // W1.4 — HS tariff code, digit string (6, 8 or 10 digits in
      // most jurisdictions; we accept dots/spaces and strip them).
      // Empty / null clears.
      if (value === null || value === undefined || value === '') {
        value = null
      } else {
        const raw = String(value).replace(/[\s.]/g, '')
        if (!/^\d{4,12}$/.test(raw)) {
          errors.push({
            id: c.id,
            field: c.field,
            error: 'hsCode must be 4–12 digits (dots and spaces ignored)',
          })
          continue
        }
        value = raw
      }
    } else if (c.field === 'countryOfOrigin') {
      // W1.4 — ISO 3166-1 alpha-2, upper-case. Empty / null clears.
      if (value === null || value === undefined || value === '') {
        value = null
      } else {
        const raw = String(value).trim().toUpperCase()
        if (!/^[A-Z]{2}$/.test(raw)) {
          errors.push({
            id: c.id,
            field: c.field,
            error: 'countryOfOrigin must be a 2-letter ISO country code',
          })
          continue
        }
        value = raw
      }
    } else if (c.field === 'ppeCategory') {
      // W7.1 — PPE Directive 2016/425 category. Empty / null clears.
      const VALID_PPE = new Set(MASTER_FIELD_OPTIONS.ppeCategory)
      if (value === null || value === undefined || value === '') {
        value = null
      } else if (!VALID_PPE.has(String(value))) {
        errors.push({
          id: c.id,
          field: c.field,
          error: 'ppeCategory must be CAT_I, CAT_II, or CAT_III',
        })
        continue
      }
    } else if (c.field === 'garmentClass') {
      // C4 — EN 17092 garment class. Empty / null clears.
      const VALID_CLASS = new Set(MASTER_FIELD_OPTIONS.garmentClass)
      if (value === null || value === undefined || value === '') {
        value = null
      } else if (!VALID_CLASS.has(String(value).toUpperCase())) {
        errors.push({ id: c.id, field: c.field, error: 'garmentClass must be AAA, AA, A, B, or C (EN 17092)' })
        continue
      } else {
        value = String(value).toUpperCase()
      }
    } else if (c.field === 'impactProtectors') {
      // C4 — JSON array of { zone, standard, level }. Empty / null clears.
      if (value === null || value === undefined || value === '') {
        value = null
      } else if (!Array.isArray(value)) {
        errors.push({ id: c.id, field: c.field, error: 'impactProtectors must be an array of { zone, standard, level }' })
        continue
      } else {
        value = (value as any[])
          .map((p) => ({
            zone: p?.zone != null ? String(p.zone) : null,
            standard: p?.standard != null ? String(p.standard) : null,
            level: p?.level != null ? String(p.level) : null,
          }))
          .filter((p) => p.zone || p.standard || p.level)
      }
    } else if (c.field === 'fitGarment') {
      // Garment measurements (2026-10-14) — ONE rule with the sheet's editor: the table as stored, `null` when
      // nothing is left to keep (a clear), or every reason it cannot be saved.
      try {
        value = normalizeFitGarment(value)
      } catch (error) {
        errors.push({ id: c.id, field: c.field, error: error instanceof FitGarmentError ? `Garment measurements: ${error.problems.join(' ')}` : 'Garment measurements could not be read.' })
        continue
      }
    } else if (c.field === 'isParent') {
      // GTIN.3 / Step 4 — boolean coercion. Accept true/false +
      // their string forms ("true"/"false", "1"/"0") since the
      // bulk-ops grid sometimes pastes JSON-stringified payloads.
      if (typeof value === 'boolean') {
        // already correct
      } else if (
        value === 'true' ||
        value === '1' ||
        value === 1
      ) {
        value = true
      } else if (
        value === 'false' ||
        value === '0' ||
        value === 0 ||
        value === '' ||
        value === null ||
        value === undefined
      ) {
        value = false
      } else {
        errors.push({
          id: c.id,
          field: c.field,
          error: 'isParent must be a boolean',
        })
        continue
      }
    } else if (c.field === 'parentId') {
      // GTIN.3 / Step 4 — FK to another Product.id. Empty / null
      // unsets the parent link. A non-existent FK would be caught
      // by Prisma; we don't pre-validate here to keep the bulk
      // path narrow.
      if (value === null || value === undefined || value === '') {
        value = null
      } else if (typeof value !== 'string') {
        value = String(value).trim() || null
      } else {
        value = value.trim() || null
      }
    } else {
      // text fields — trim, coerce empty string to null only for
      // optional fields. name + sku are required, leave as-is.
      if (typeof value !== 'string' && value !== null && value !== undefined) {
        value = String(value)
      }
      if (c.field === 'sku') {
        const trimmed = typeof value === 'string' ? value.trim() : ''
        if (!trimmed) {
          errors.push({ id: c.id, field: c.field, error: 'SKU cannot be empty' })
          continue
        }
        // One SKU names one product: copying it onto every variation could only fail (unique per business).
        if (c.cascade) {
          errors.push({ id: c.id, field: c.field, error: 'A SKU names one product, so it never cascades to the variations. Rename each product on its own row.' })
          continue
        }
        value = trimmed
      } else if (c.field === 'name') {
        if (!value || (typeof value === 'string' && value.trim().length === 0)) {
          errors.push({ id: c.id, field: c.field, error: 'Name cannot be empty' })
          continue
        }
        value = (value as string).trim()
      } else if (typeof value === 'string') {
        const trimmed = value.trim()
        value = trimmed === '' ? null : trimmed
      }
    }

    // #489 — the SAME sentence the sheet shows; P1 — stored and flagged, not refused.
    const capErr = capViolation(c.field, value, c.target === 'channel' ? c.id : undefined)
    if (capErr) warnings.push({ id: c.id, field: c.field, warning: capErr })
    validated.push({ id: c.id, field: c.field, value, cascade: !!c.cascade, target: c.target })
  }
  // What was wrong with a change itself never came into `validated`; what is refused from here on did.
  const wrongFromTheStart = errors.length

  // Pre-validate SKU uniqueness — catches conflicts before the transaction
  // so the user gets a clear "SKU already in use" error rather than a
  // generic P2002 database exception.
  const skuChanges = validated.filter((v) => v.field === 'sku' && typeof v.value === 'string')
  if (skuChanges.length > 0) {
    const conflicting = await prisma.product.findMany({
      where: {
        sku: { in: skuChanges.map((v) => String(v.value)) },
        id: { notIn: skuChanges.map((v) => v.id) },
        deletedAt: null,
      },
      select: { sku: true },
    })
    for (const conflict of conflicting) {
      const idx = validated.findIndex((v) => v.field === 'sku' && v.value === conflict.sku)
      if (idx !== -1) {
        errors.push({ id: validated[idx].id, field: 'sku', error: `SKU "${conflict.sku}" is already used by another product` })
        validated.splice(idx, 1)
      }
    }
  }

  // I4 / G4 — a product SKU may not be the SKU an extra listing already uses as its own (ProductListingAlias.sku, once
  // that column exists): imports and channels would name both by it.
  const skuRenames = validated.filter((v) => v.field === 'sku' && typeof v.value === 'string')
  if (skuRenames.length > 0) {
    for (const use of await skusUsedByListings(skuRenames.map((v) => String(v.value)))) {
      const idx = validated.findIndex((v) => v.field === 'sku' && v.value === use.sku)
      if (idx !== -1) {
        errors.push({ id: validated[idx].id, field: 'sku', error: listingSkuRefusal(use) })
        validated.splice(idx, 1)
      }
    }
  }

  // I4 / G5 — a barcode is checked with validateGtin, and another product of this business carrying the same code is
  // named. Stored and flagged (P1), never refused here; set-gtin refuses an invalid code before it asks.
  const barcodeChanges = validated.filter((v) => v.target !== 'channel' && BARCODE_FIELDS.has(v.field)
    && typeof v.value === 'string' && v.value.trim() !== '')
  if (barcodeChanges.length > 0) {
    for (const v of barcodeChanges) {
      const problem = barcodeProblem(String(v.value))
      if (problem) warnings.push({ id: v.id, field: v.field, warning: problem })
    }
    const duplicates = await barcodeDuplicates(barcodeChanges.map((v) => ({ id: v.id, field: v.field, code: String(v.value) })))
    for (const duplicate of duplicates) warnings.push({ id: duplicate.id, field: duplicate.field, warning: barcodeDuplicateWarning(duplicate) })
  }

  // S9 (per-channel SKU) — a SHARED SKU rename keeps every channel in step instead of being refused while a channel
  // holds the product (the old "Can't change the SKU while this product is live", Phase 1): in the same transaction the
  // listings a channel holds keep OLD and drafts follow NEW (`listings/channel-sku-rename.ts`). Planned here, before
  // the dry run, so a preview says which listings keep OLD; written below, beside the rename. The checks a channel SKU
  // adds: NEW is no other product's SKU (case ignored), no channel SKU another product's listing holds or wants, and no
  // clash with another rename of this save.
  let skuRenamePlans: SkuRenamePlan[] = []
  const masterSkuChanges = validated.filter((v) => v.field === 'sku' && typeof v.value === 'string' && !isChannelChange(v))
  if (masterSkuChanges.length > 0) {
    const tx = activeDatabaseTransaction()!
    const current = await prisma.product.findMany({ where: { id: { in: masterSkuChanges.map((v) => v.id) } }, select: { id: true, sku: true } })
    // S11 follow-up — a NEW product SKU follows the product-SKU rule (the sheet's own check, so an import through this
    // writer and Claude's set-product-sku get the same refusal); a SKU the product already has is never refused.
    for (const v of [...masterSkuChanges]) {
      const refusal = productSkuRuleRefusal(current.find((p) => p.id === v.id)?.sku, String(v.value))
      if (!refusal) continue
      errors.push({ id: v.id, field: 'sku', error: refusal })
      validated.splice(validated.indexOf(v), 1)
      masterSkuChanges.splice(masterSkuChanges.indexOf(v), 1)
    }
    skuRenamePlans = await planSkuRenames(tx, masterSkuChanges.flatMap((v) => {
      const from = current.find((p) => p.id === v.id)?.sku
      return from ? [{ productId: v.id, from, to: String(v.value) }] : []
    }))
    for (const clash of await skuRenameClashes(tx, skuRenamePlans)) {
      const idx = validated.findIndex((v) => v.field === 'sku' && v.id === clash.productId && !isChannelChange(v))
      if (idx !== -1) {
        errors.push({ id: clash.productId, field: 'sku', error: clash.error })
        validated.splice(idx, 1)
      }
    }
    skuRenamePlans = skuRenamePlans.filter((plan) => validated.some((v) => v.field === 'sku' && v.id === plan.productId && !isChannelChange(v)))
  }
  /** What a rename does on the channels, for the answer (the sheet's notice and the set-product-sku preview). */
  const skuRenameReport = () => skuRenamePlans.length ? {
    skuRenames: skuRenamePlans.map((plan) => ({ productId: plan.productId, from: plan.from, to: plan.to, summary: plan.summary,
      listings: plan.listings.map((l) => ({ listingId: l.listingId, channel: l.channel, marketplace: l.marketplace, aliasKey: l.aliasKey, outcome: l.outcome, sku: l.sku })) })),
  } : {}

  const aliasTargets = effectiveContexts.flatMap(ctx => {
    const aliasKey = (ctx as { aliasKey?: string }).aliasKey
    if (!aliasKey) return []
    const ids = [...new Set(validated.filter(v => isChannelChange(v) && (!channelOf(v.field) || channelOf(v.field) === ctx.channel)).map(v => v.id))]
    return ids.map(productId => ({ productId, channel: ctx.channel, marketplace: ctx.marketplace, connectionId: connFor.get(ctx.channel) ?? null, aliasKey }))
  })
  if (aliasTargets.length) {
    const { validateAliasWriteTargets } = await import('../pim/listing-alias.service.js')
    await validateAliasWriteTargets(aliasTargets)
  }

  const isFulfilmentChange = (v: Validated) => v.target === 'channel' && v.field === `attr_${AMAZON_FULFILMENT_KEY}`
  // Amazon sheet gaps — an Amazon offer column: its own router below (`amazon-offer-writes.ts`), never the price door's
  // nor the generic writer's (their stores are the LIVE stores).
  const isAmazonOfferChange = (v: Validated) => v.target === 'channel' && isAmazonOfferSheetField(v.field) && effectiveContexts.some(ctx => ctx.channel === 'AMAZON')
  // A listing quantity: the Matrix's Mode / Qty writes (`sheet-quantity-door.ts`), never the generic writer.
  const quantityStoreOf = (v: { id: string; field: string; target?: string }) => v.target === 'channel' ? storeFor(v.id, v.field.replace(/^attr_/, '')) : undefined
  const isQuantityChange = (v: Validated) => effectiveContexts.some(ctx => isSheetQuantityChange(v, ctx.channel, quantityStoreOf(v)))
  const isPriceChange = (v: Validated) => {
    if (isAmazonOfferChange(v)) return false
    if (CHANNEL_FIELD_MAP[v.field] === 'price') return true
    const store = v.target === 'channel' ? storeFor(v.id, v.field.replace(/^attr_/, '')) : undefined
    return store?.kind === 'listingColumn' && store.column === 'price'
  }
  // Step 2.2: the sheet has no licence to invent a listing version, including for children.
  for (let i = validated.length - 1; i >= 0; i--) {
    const v = validated[i]
    if ((isPriceChange(v) || isAmazonOfferChange(v)) && (expectedVersion === undefined || v.cascade)) {
      errors.push({ id: v.id, field: v.field, error: isAmazonOfferChange(v) ? OFFER_VERSION_REQUIRED : 'Price edits require the listing expectedVersion. Edit each listing with the version you read; a parent version cannot guard child prices.' })
      validated.splice(i, 1)
    }
  }

  // ── #675 — a no-op write must not spend a version ──────────────────
  //
  // A cell whose incoming value EQUALS the stored one is dropped here: it
  // spends no version, writes no audit row, and is not counted in `updated`.
  // A version spent on a no-op makes every CAS holder stale for nothing, and
  // the next legitimate write then reports a conflict that never happened.
  //
  // BOUNDED to requests carrying `expectedVersion`, deliberately. Those
  // callers — the sheet editors and the drawer — are exactly the ones whose
  // version economy matters; the tokenless bulk-ops paths gain nothing and
  // would pay this read on the widest requests. **The bound is a bound: a
  // tokenless PATCH behaves exactly as before.**
  //
  // ONE batched read per request, never one per cell — the autosave path is
  // already the slow half of the operator's edit.
  //
  // "Equal" is SEMANTIC, not textual: for the override bag compare the KEY's
  // value, never the serialised bag (a merge that reorders keys is still a
  // no-op, and comparing JSON strings would call it a change); scalars are
  // compared after the route's own normalisation, the one that makes 5 and
  // "5" the same edit.
  // Resolve seller/theme references before equality checks and persistence. Display labels from
  // the browser are never authoritative; the same resolver serves import preview and apply.
  const normalizedChanges: Array<{ id: string; field: string; value: unknown }> = []
  const references = validated.filter(v => isCategoryAttrField(v.field) && isReferenceField(v.field.slice(5)) && !v.reset)
  if (references.length) {
    const resolveReference = createReferenceResolver()
    const scope = effectiveContexts.length === 1 ? primaryContext : null
    const refused = new Set<Validated>()
    try {
      const listings = scope ? await prisma.channelListing.findMany({ where: {
        productId: { in: [...new Set(references.map(v => v.id))] }, channel: scope.channel, marketplace: scope.marketplace,
        channelConnectionId: connFor.get(scope.channel) ?? null, aliasKey: scope.aliasKey ?? '',
      } }) : []
      const listingsByProduct = new Map(listings.map(listing => [listing.productId, listing]))
      for (const change of references) {
        const field = change.field.slice(5)
        if (!isReferenceField(field)) continue
        try {
          if (!scope || change.target !== 'channel') throw new Error('Assign this reference in one channel, account and marketplace at a time.')
          const listing = listingsByProduct.get(change.id)
          const previous = listing ? readStoredChannelValue(storeFor(change.id, field), listing as unknown as Record<string, unknown>, [field]) : undefined
          // Keeping a stored ID is not a new assignment, including a retired or unavailable ID.
          if (previous !== undefined && previous === change.value) continue
          const value = await resolveReference({ field, value: change.value, channel: scope.channel, marketplace: scope.marketplace,
            accountId: connFor.get(scope.channel), productType: rowCategoryById.get(change.id) })
          const column = rowContract.get(change.id)?.get(field)
          const checked = coerceForShape(column ? { ...factsOf(column), options: undefined, mode: 'open' } : undefined, value)
          if (checked.ok === false) throw new Error(checked.error)
          if (checked.value !== change.value) normalizedChanges.push({ id: change.id, field: change.field, value: checked.value })
          change.value = checked.value
        } catch (error) {
          errors.push({ id: change.id, field: change.field, error: error instanceof Error ? error.message : 'This reference could not be verified. Try again.' })
          refused.add(change)
        }
      }
    } catch {
      for (const change of references) {
        errors.push({ id: change.id, field: change.field, error: 'The existing reference could not be read. Reload and try again.' })
        refused.add(change)
      }
    }
    for (let index = validated.length - 1; index >= 0; index--) if (refused.has(validated[index])) validated.splice(index, 1)
  }
  // P1 (report 5 I-1) — which writes are a variation row's LISTING-LEVEL eBay value (an item specific that is not an axis):
  // they are saved on the parent listing, where eBay reads it (`buildSharedListingInput`), below. Decided before the
  // no-op pass, which compares such a write with the parent's value.
  const listingLevelParent = new Map<string, string>()
  /** Every listing-level write on a family row (parent or variation) → its parent; a CLEAR empties the whole listing. */
  const listingLevelFamily = new Map<string, string>()
  const familyChildren = new Map<string, string[]>()
  /** Per family (parent id): its listings on this coordinate's alias, with the stored bags this request read. */
  const familyListingsOf = new Map<string, Array<{ productId: string; platformAttributes: unknown }>>()
  const ebayContext = effectiveContexts.find(ctx => ctx.channel === 'EBAY')
  const familyOperation = ebayContext && effectiveContexts.length === 1 && originalExpectedVersion !== undefined && originalExpectedVersion > 0
    ? context.ebayFamilyOperation : undefined
  const familyBefore = new Map<string, EbayListingVersion>()
  const familyScope = (parentId: string): EbayFamilyScope => ({ parentId, accountId: connFor.get('EBAY') ?? null,
    marketplace: ebayContext!.marketplace, aliasKey: ebayContext!.aliasKey ?? '', locale: ebayContext!.locale })
  const itemSpecificWrites = ebayContext ? validated.filter(v => {
    if (v.target !== 'channel' || !isCategoryAttrField(v.field) || isFulfilmentChange(v)) return false
    const store = storeFor(v.id, v.field.replace(/^attr_/, ''))
    return store?.kind === 'platformAttributes' && store.path[0] === 'itemSpecifics'
  }) : []
  if (ebayContext && itemSpecificWrites.length) {
    const accountId = connFor.get('EBAY') ?? null, aliasKey = ebayContext.aliasKey ?? ''
    // P1 review (10) — the listings the write contract already read (no second read), and the projections in parallel.
    const listings = ebayFamilyListings.filter(listing => listing.aliasKey === aliasKey)
    const parentOf = (id: string) => { const place = familyPlace.get(id); return place?.parentId ?? (place?.isParent ? id : null) }
    const parentIds = [...new Set(itemSpecificWrites.map(v => parentOf(v.id)).filter((id): id is string => !!id))]
    for (const [id, owner] of variationOwners) if (owner.parentId && parentIds.includes(owner.parentId)) familyChildren.set(owner.parentId, [...familyChildren.get(owner.parentId) ?? [], id])
    for (const parentId of parentIds) familyListingsOf.set(parentId, listings.filter(listing => listing.productId === parentId || listing.parentId === parentId))
    // The axes the publisher sends as variation specifics for this listing (its variation projection).
    const axesOf = new Map(await Promise.all(parentIds.filter(parentId => familyChildren.has(parentId)).map(async parentId =>
      [parentId, await loadEbayListingAxes({ parentId, market: ebayContext.marketplace, accountId, aliasKey, familyAxes: variationOwners.get(parentId)?.variationAxes })] as const)))
    for (const v of itemSpecificWrites) {
      const parentId = parentOf(v.id)
      const axes = parentId ? axesOf.get(parentId) : undefined
      if (!parentId || !axes) continue
      const key = v.field.replace(/^attr_/, '')
      const column = rowContract.get(v.id)?.get(key)
      if (!isEbayListingLevel({ store: storeFor(v.id, key), names: [key, column?.key, column?.label, column?.channelLabel] }, axes)) continue
      listingLevelFamily.set(`${v.id}\u0000${v.field}`, parentId)
      if (parentId === v.id) continue
      // P1 review (1) — moved to the parent only where eBay then reads it: the parent has a listing here, or this save
      // starts the family's draft (the row has none either, on the primary listing). Otherwise the value stays on the
      // row's own listing, where eBay reads it when the parent holds none: never removed without being written.
      const parentListed = listings.some(listing => listing.productId === parentId)
      const ownListed = listings.some(listing => listing.productId === v.id)
      if (parentListed || (!ownListed && aliasKey === '')) listingLevelParent.set(`${v.id}\u0000${v.field}`, parentId)
    }
  }
  const noOpKeys = new Set<string>()
  const acknowledgedFamilyClears = new Set<string>()
  let familyVersionConflict: number | undefined
  let familyGuardVersion: number | undefined
  let contentOwnerRead: { id: string; owner: 'channelListing'; version: number | undefined } | undefined
  // #689(1) — a request that changes nothing still answers with the row's
  // CURRENT version, so a caller holding a stale token learns it is behind
  // WITHOUT a 409 for a write that would have changed nothing. Read from the
  // row the equality pass already fetched: no extra query.
  let noOpCurrentVersion: number | null = null
  let noOpVersionOf: 'product' | 'channelListing' | null = null
  let noOpMasterCount = 0
  let noOpChannelCount = 0
  const batchListings: PlatformBulkPlan['listings'] = new Map()
  if ((expectedVersion !== undefined || prepareBatch) && validated.length > 0) {
    try {
      const ids = [...new Set(validated.map((v) => v.id))]
      const [prodRows, listingRows] = await Promise.all([
        prisma.product.findMany({ where: { id: { in: ids } } }),
        effectiveContexts.length > 0
          ? prisma.channelListing.findMany({
              where: {
                productId: { in: ids },
                channel: { in: effectiveContexts.map((c) => c.channel) as never },
                marketplace: { in: effectiveContexts.map((c) => c.marketplace) },
                OR: effectiveContexts.map(ctx => ({ channel: ctx.channel, marketplace: ctx.marketplace,
                  aliasKey: (ctx as { aliasKey?: string }).aliasKey ?? '', channelConnectionId: connFor.get(ctx.channel) ?? null })),
              },
              // #700(iii) — NO `select`. A mapped channel field lives in a real
              // COLUMN on ChannelListing (`title`, `description`), not in
              // `overrideData`; selecting the bag alone made every mapped
              // same-value write look like a change. The row carries the bag
              // too, so the attr_* path is unaffected.
            })
          : Promise.resolve([]),
      ])
      if (familyOperation && listingRows.length === 1 && validated.some(isChannelChange)) {
        const listing = listingRows[0]
        familyOperation.answerListingId = listing.id
        familyBefore.set(listing.id, { id: listing.id, version: listing.version })
        if (context.readContentOwner) contentOwnerRead = { id: validated[0].id, owner: 'channelListing',
          version: await context.readContentOwner(validated[0].id, 'channelListing') }
        const own = familyOperation.expectedVersion(listing, originalExpectedVersion!)
        if (own === 'conflict') familyVersionConflict = listing.version
        else if (own !== undefined) familyGuardVersion = own
      }
      if (prepareBatch) for (const listing of listingRows) if (listing.productId) batchListings.set(listing.productId, listing)
      const prodById = new Map(prodRows.map((p) => [p.id, p as unknown as Record<string, unknown>]))
      const listingFor = (pid: string) =>
        (listingRows.find((r) => r.productId === pid) ?? null) as Record<string, unknown> | null
      const bagFor = (pid: string) => {
        return (listingFor(pid)?.overrideData ?? {}) as Record<string, unknown>
      }
      const same = (a: unknown, b: unknown) => {
        if (a === b || (a === null && b === undefined) || (a === undefined && b === null)) return true
        // AM.1 — arrays and measures compare by VALUE, never by `String()` (which makes every
        // object `[object Object]` and every array its joined items).
        if ((a !== null && typeof a === 'object') || (b !== null && typeof b === 'object')) {
          return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
        }
        return String(a ?? '') === String(b ?? '')
      }
      for (const v of validated) {
        // Price equality includes inheritance and legacy keys; its owner decides below. So does an offer column's (a draft).
        // S9 — so does a listing's own SKU: its writer compares the stored value (and a draft's "follow" may still write).
        if (isPriceChange(v) || isAmazonOfferChange(v) || isQuantityChange(v) || isChannelSkuChange(v)) continue
        if (currentFormulaWrite(context.formulaWriteToken)?.operations) continue
        // Pin/reset changes provenance even when the displayed value stays the same. Comparing
        // one listing also cannot establish a no-op across several requested coordinates.
        if (v.reset || changes.some(c => c.id === v.id && c.intent === 'pin' &&
          (parseSlotField(c.field)?.base ?? c.field) === v.field)) continue
        if (isChannelChange(v) && effectiveContexts.length !== 1) continue
        const row = prodById.get(v.id)
        if (!row) continue
        let current: unknown
        if (isChannelChange(v)) {
          // #689 — the bag key is the WRITER's key, not the field name.
          // A prefixed channel field is stored stripped through
          // CHANNEL_FIELD_MAP (`amazon_title` → `title`, :2175); reading
          // `v.field` compared against a key the bag NEVER has, so `current`
          // was always undefined and no same-value `amazon_title`/`ebay_title`
          // write was ever skipped. Safe direction (it wrote where it could
          // have skipped), but #675 simply did not reach these fields.
          //
          // Keyed on the FIELD, not on `v.target`: the write routes on
          // `isChannelField(v.field)` alone (:2409), independent of `target`,
          // so the read must use the same test or the two disagree for a
          // caller that omits `target`. One map, never a mirror.
          // TWO stores behind one channel layer, measured 2026-09-02:
          //   attr_* + target:'channel' → the `overrideData` JSONB bag
          //   mapped/prefixed fields    → a real COLUMN (`title`,
          //                               `description`), written by
          //                               `updateChannelListings` as a column
          // Reading the bag for a mapped field returns undefined forever,
          // which is what #692 did — right key, wrong store.
          if (isCategoryAttrField(v.field)) {
            const stripped = v.field.replace(/^attr_/, '')
            const store = storeFor(v.id, stripped)
            if (store?.kind === 'listingColumn') {
              current = readStoredChannelValue(store, listingFor(v.id) ?? {}, [stripped, v.field])
            } else if (store?.kind === 'platformAttributes') {
              // AM.1 — the store this write LANDS on (rehearsal 2026-09-05: a `null` restore of an
              // eBay subtitle was swallowed as "unchanged" because the bag never held the key).
              const bag = listingFor(v.id)?.platformAttributes
              const val = readPath(bag, store.path)
              current = store.unitPath && v.value && typeof v.value === 'object' && !Array.isArray(v.value)
                ? { value: val ?? null, unit: readPath(bag, store.unitPath) ?? null }
                : val
              // P1 — a listing-level eBay value on a variation row lands on the parent listing: unchanged only when the
              // row holds no copy of its own (which the write removes) and the parent already holds this value.
              const familyOwner = listingLevelParent.get(`${v.id}\u0000${v.field}`)
              const family = listingLevelFamily.get(`${v.id}\u0000${v.field}`)
              if (familyOperation && family && v.value === null && familyOperation.cleared(familyScope(family), store.path, familyOwner ?? v.id)) {
                // This operation already performed the exact SET/inherit footprint. Its owner proof is checked above.
                current = null
                acknowledgedFamilyClears.add(`${v.id}:${v.field}`)
              }
              // P1 review (5) — a clear empties every copy on the listing: unchanged only when NO row of the family holds
              // a value (the parent may hold '' while a variation supplies what eBay gets).
              // No copy anywhere is NOT "unchanged": the shown value may come from a mapping, and a stored clear/reset is what
              // stops it (undefined skips the no-op test below, as for the empty bag of 2026-09-05; review 2026-09-30).
              else if (family && (v.reset || isBlankValue(v.value))) current = (familyListingsOf.get(family) ?? []).some(listing => !isBlankValue(readPath(listing.platformAttributes, store.path))) ? { copies: true } : undefined
              else if (familyOwner) current = val !== undefined ? { ownCopy: val } : readPath((familyListingsOf.get(familyOwner) ?? []).find(listing => listing.productId === familyOwner)?.platformAttributes, store.path)
            } else {
              current = bagFor(v.id)[stripped]
            }
          } else {
            current = listingFor(v.id)?.[CHANNEL_FIELD_MAP[v.field]]
          }
        }
        else if (isCategoryAttrField(v.field)) {
          current = ((row.categoryAttributes ?? {}) as Record<string, unknown>)[v.field.replace(/^attr_/, '')]
        } else current = row[v.field]
        // A SLOT change compares against its own position in the current list.
        if (v.slot !== undefined) current = (readListValue(current) ?? [])[v.slot - 1] ?? null
        if (isChannelChange(v) && current === undefined) continue
        if (same(current, v.value)) {
          noOpKeys.add(`${v.id}:${v.field}`)
          // Same predicate as the READ above and as the write at :2409 —
          // `isChannelField` OR an explicit channel target. Keying this on
          // `v.target` alone (as it first did) attributed a mapped
          // `amazon_title` no-op to the PRODUCT and handed back the product's
          // version for a cell that lives on the listing: the two tests
          // disagreed, which is how it was caught.
          if (isChannelChange(v)) noOpChannelCount++
          else noOpMasterCount++
        }
      }
      // Which row does the caller's token belong to? The same question the
      // 409 path answers at the bottom of this handler, and for the same
      // reason: a channel write CASes the LISTING, so handing back
      // `Product.version` gives a number from a different row (seen: 1 while
      // the listing was at 19) that no client can recover with. Mirror the
      // success path's choice rather than assuming 'product'.
      if (noOpKeys.size > 0) {
        if (noOpMasterCount === 0 && noOpChannelCount > 0 || acknowledgedFamilyClears.size > 0 && familyGuardVersion !== undefined) {
          // Only claim a listing version when exactly one listing is in
          // play; with several coordinates there is no single right answer,
          // and a wrong number is worse than none.
          if (listingRows.length === 1) {
            noOpCurrentVersion = (listingRows[0] as { version?: number }).version ?? null
            noOpVersionOf = 'channelListing'
          }
        } else {
          noOpCurrentVersion = (prodRows[0] as { version?: number } | undefined)?.version ?? null
          noOpVersionOf = 'product'
        }
      }
    } catch (error) {
      // Once a listing carries operation evidence, its BEFORE check is mandatory, not best-effort equality.
      if (familyOperation && (familyOperation.hasEffects || context.readContentOwner)) throw error
      // A comparison we cannot make is not a reason to refuse the write: fall
      // through and behave exactly as before. Skipping a real change would be
      // far worse than spending a version on a no-op.
    }
  }
  if (familyVersionConflict !== undefined) throw new ProductBulkError(409, {
    code: 'VERSION_CONFLICT', error: 'This row was already different before the family clear. Refresh the scope before saving it.',
    expectedVersion: originalExpectedVersion, currentVersion: familyVersionConflict, versionOf: 'channelListing',
  })
  if (noOpKeys.size > 0) {
    for (let i = validated.length - 1; i >= 0; i--) {
      if (noOpKeys.has(`${validated[i].id}:${validated[i].field}`)) validated.splice(i, 1)
    }
  }
  // A harmless master no-op cannot skip the BEFORE check or change the listing's reply owner.
  // Only surviving channel writes may use its proved effective token; never a Product mutation.
  if (familyGuardVersion !== undefined && validated.every(isChannelChange)) expectedVersion = familyGuardVersion

  if (primaryContext && ['AMAZON', 'EBAY', 'ETSY'].includes(primaryContext.channel)) {
    // A listing's own SKU is judged by its own writer (`setChannelSku`), not by the channel's information rules.
    const candidates = validated.filter(v => isChannelChange(v) && !isChannelSkuChange(v))
    if (candidates.length) {
      try {
        const { informationChangeErrors } = await import('../pim/information-validation.js')
        const listings = await prisma.channelListing.findMany({ where: { productId: { in: [...new Set(candidates.map(c => c.id))] },
          channel: primaryContext.channel, marketplace: primaryContext.marketplace, channelConnectionId: connFor.get(primaryContext.channel) ?? null, aliasKey: primaryContext.aliasKey ?? '' } })
        const issues = await informationChangeErrors({ ...primaryContext, accountId: connFor.get(primaryContext.channel), changes: candidates, listings, columns: rowContract })
        errors.push(...issues.errors)
        // The channel's own verdict on a cell replaces the column contract's sentence for it (one reason, not two).
        const judged = new Set(issues.warnings.map(issue => `${issue.id}\u0000${issue.field}`))
        for (let i = warnings.length - 1; i >= 0; i--) if (judged.has(`${warnings[i].id}\u0000${warnings[i].field}`)) warnings.splice(i, 1)
        warnings.push(...issues.warnings)
        // P1 — only the refused CELL leaves the save; the product's other changes are stored.
        const refused = new Set(issues.errors.map(issue => `${issue.id}\u0000${issue.field}`))
        for (let i = validated.length - 1; i >= 0; i--) if (isChannelChange(validated[i]) && refused.has(`${validated[i].id}\u0000${validated[i].field}`)) validated.splice(i, 1)
      } catch (error) {
        // The values were shape-checked above; the channel check runs again at publish. Stored, and said so.
        for (const candidate of candidates) warnings.push({ id: candidate.id, field: candidate.field, warning: `The channel check is unavailable (${error instanceof Error ? error.message : String(error)}); the value is saved and checked again at publish.` })
      }
    }
  }

  if (prepareBatch) {
    // Only independent children of one family. A parent, draft, listing-level value, or dependent formula must keep
    // the ordered row semantics. Validation above is shared with that path, including partial cells and no-ops.
    const families = new Set(changeIds.map(id => familyPlace.get(id)?.parentId))
    if (effectiveContexts.length !== 1 || families.size !== 1 || families.has(undefined) || families.has(null) ||
      listingLevelFamily.size || validated.some(change => isFulfilmentChange(change) || isAmazonOfferChange(change) || isQuantityChange(change) || change.slot !== undefined)) throw new UnsupportedPlatformBatch('This edit is not independent.')
    const formulas = await prisma.cellFormula.findFirst({ where: { OR: [{ productId: { in: changeIds } }, { product: { parentId: { in: changeIds } } }] }, select: { id: true } })
    if (formulas) throw new UnsupportedPlatformBatch('Dependent formulas use the synchronous row writer.')
    const mutations: PlatformBulkPlan['mutations'] = new Map()
    for (const change of validated) {
      const key = change.field.replace(/^attr_/, '')
      const store = storeFor(change.id, key)
      if (store?.kind !== 'platformAttributes') throw new UnsupportedPlatformBatch('This storage needs the row writer.')
      const mutation = channelValueMutation(store, [key, change.field], change.reset ? 'INHERIT' : 'SET', change.value)
      mutations.set(change.id, [...(mutations.get(change.id) ?? []), mutation])
    }
    return prepareBatch({ changes: validated, errors, warnings, normalizedChanges, noOpKeys, listings: batchListings, mutations,
      coordinate: effectiveContexts[0], accountId: connFor.get(effectiveContexts[0].channel) ?? null })
  }

  // ── DRY RUN — validation is done; nothing below this point may run ──
  // Placed ABOVE the empty-validation branch deliberately: that branch writes
  // a `BulkOperation` row, and a preview must not leave a job record behind.
  if (input?.dryRun === true) {
    // S9 — a listing's own SKU asks its writer the same questions in a preview, writing nothing (`dryRun`). A coordinate
    // with no listing yet would start a draft, which takes any SKU its account allows: that is checked when it is saved.
    const skuChecks = validated.filter(isChannelSkuChange)
    if (skuChecks.length) {
      const ctx = effectiveContexts[0]
      const rows = await prisma.channelListing.findMany({ where: { productId: { in: [...new Set(skuChecks.map(v => v.id))] }, channel: ctx.channel,
        marketplace: ctx.marketplace, channelConnectionId: connFor.get(ctx.channel) ?? null, aliasKey: ctx.aliasKey ?? '' }, select: { id: true, productId: true } })
      for (const change of skuChecks) {
        const row = rows.find(r => r.productId === change.id)
        if (!row) continue
        try {
          await setChannelSku(activeDatabaseTransaction()!, { listingId: row.id, sku: change.reset ? null : (change.value as string | null), actorId: null, dryRun: true })
        } catch (error) {
          if (!(error instanceof ChannelSkuError)) throw error
          errors.push({ id: change.id, field: change.field, error: error.message })
          validated.splice(validated.indexOf(change), 1)
        }
      }
    }
    return {
      dryRun: true,
      wouldUpdate: validated.length,
      errors,
      ...(warnings.length ? { warnings } : {}),
      ...(normalizedChanges.length ? { normalizedChanges } : {}),
      ...skuRenameReport(),
    }
  }

  // Refused/no-op facts no longer choose the owner. Advance a token only if content already checked
  // this same owner inside the transaction; otherwise preserve the caller's original precondition.
  if (expectedVersion !== undefined && validated.length && context.readContentOwner) {
    const owner = validated.every(isChannelChange) ? 'channelListing' : 'product'
    expectedVersion = (contentOwnerRead?.id === validated[0].id && contentOwnerRead.owner === owner
      ? contentOwnerRead.version : await context.readContentOwner(validated[0].id, owner)) ?? expectedVersion
  }

  // A listing a door already moved in this request → the version it holds now. Every later guard on that listing
  // reads this version instead of refusing the caller's token (named for the first door; the fulfilment door and a
  // draft started below join it too).
  const priceWrittenIds = new Map<string, number>()

  // Product-sheet create path, step 3 (the Owner's D1 = A and D2 = A, 2026-09-27; RESEARCH-2026-09-27.md §5). The FIRST
  // channel-scope save on a coordinate where a product has no listing starts its draft here, in this transaction and
  // before any door writes: `ensureDraftListings` is the one creator (parent and variants, inert through `syncPaused`),
  // and every writer below only UPDATEs. It creates only the primary listing; on a non-primary alias it returns the
  // rows or refuses by name, because an edit never creates an alias listing.
  //
  // Version 0 means "I saw no listing" (the projection's convention). Against a row that exists it is a conflict, and
  // the 409 hands back that row's version; against no row the draft is started and joins `priceWrittenIds` at its fresh
  // version. A refusal (no account, an inactive market) is that change's own error, never a 500.
  const createdListings: Array<{ productId: string; listingId: string }> = []
  const listingToken = expectedVersion !== undefined && validated.every(isChannelChange)
  for (const ctx of effectiveContexts) {
    const onCoordinate = validated.filter(v => isChannelChange(v) && (!channelOf(v.field) || channelOf(v.field) === ctx.channel))
    if (!onCoordinate.length) continue
    const productIds = [...new Set(onCoordinate.map(v => v.id))]
    const accountId = connFor.get(ctx.channel) ?? null
    const aliasKey = ctx.aliasKey ?? ''
    const existing = await prisma.channelListing.findMany({ where: { productId: { in: productIds }, channel: ctx.channel, marketplace: ctx.marketplace,
      channelConnectionId: accountId, aliasKey }, select: { id: true, productId: true, version: true } })
    if (listingToken && expectedVersion === 0 && existing.length) throw new ProductBulkError(409, {
      code: 'VERSION_CONFLICT', error: 'Another change landed first on this listing — refresh the scope to pick up the latest version.',
      expectedVersion: originalExpectedVersion, currentVersion: existing[0].version, listingId: existing[0].id, versionOf: 'channelListing',
    })
    const missing = productIds.filter(id => !existing.some(row => row.productId === id))
    if (!missing.length) continue
    if (context.startDrafts === false) {
      // SAFE-2 — the bulk page never starts a listing: each change on a product with no listing here is refused by name.
      const refusal = `No ${channelLabel(ctx.channel)} · ${ctx.marketplace} listing yet — start it in the product's studio. Nothing was changed here.`
      for (const v of onCoordinate.filter(change => missing.includes(change.id))) {
        errors.push({ id: v.id, field: v.field, error: refusal })
        validated.splice(validated.indexOf(v), 1)
      }
      continue
    }
    try {
      const ensured = await ensureDraftListings(activeDatabaseTransaction()!, { channel: ctx.channel, market: ctx.marketplace, accountId, aliasKey, productIds: missing, family: true })
      for (const row of ensured) {
        if (!row.created) continue
        createdListings.push({ productId: row.productId, listingId: row.id })
        if (missing.includes(row.productId)) priceWrittenIds.set(row.id, row.version)
      }
    } catch (error) {
      if (!(error instanceof DraftListingError)) throw error
      // Thrown after its insert: roll the whole save back rather than keep part of a family.
      if (error.code === 'COORDINATE_TAKEN') throw new ProductBulkError(409, { error: error.message })
      for (const v of onCoordinate.filter(change => missing.includes(change.id))) {
        errors.push({ id: v.id, field: v.field, error: error.message })
        validated.splice(validated.indexOf(v), 1)
      }
    }
  }
  /** The drafts this request started, each with the version it holds after the writes, so the sheet adopts them at once. */
  const createdListingsReadBack = async () => {
    if (!createdListings.length) return {}
    const rows = await prisma.channelListing.findMany({ where: { id: { in: createdListings.map(row => row.listingId) } }, select: { id: true, version: true } })
    return { createdListings: createdListings.map(row => ({ ...row, version: rows.find(r => r.id === row.listingId)?.version ?? null })) }
  }

  // Both mapped wire fields and schema-declared price columns use the same door. This is
  // still inside the bulk editor's outer transaction: a later failure rolls the price back too.
  const yes = Array.isArray(input.yes) && input.yes.includes('LOW') ? { yes: ['LOW'] as const } : {}
  const priceEdits = validated.filter(isPriceChange)
  if (priceEdits.length) {
    if (expectedVersion === undefined) throw new ProductBulkError(400, { error: 'Price edits require the listing expectedVersion.' })
    const destinations = priceEdits.flatMap(change => effectiveContexts
      .filter(ctx => !channelOf(change.field) || channelOf(change.field) === ctx.channel)
      .map(ctx => ({ change, channel: ctx.channel, marketplace: ctx.marketplace,
        channelConnectionId: connFor.get(ctx.channel) ?? null, aliasKey: ctx.aliasKey ?? '' })))
    const listings = await prisma.channelListing.findMany({ where: { OR: destinations.map(d => ({
      productId: d.change.id, channel: d.channel, marketplace: d.marketplace,
      channelConnectionId: d.channelConnectionId, aliasKey: d.aliasKey,
    })) }, select: { id: true, productId: true, channel: true, marketplace: true, channelConnectionId: true, aliasKey: true } })
    const targets = destinations.map(d => {
      const listing = listings.find(l => l.productId === d.change.id && l.channel === d.channel &&
        l.marketplace === d.marketplace && l.channelConnectionId === d.channelConnectionId && l.aliasKey === d.aliasKey)
      // Only a non-primary alias can get here (the draft step above starts every missing primary listing).
      if (!listing) throw new ProductBulkError(400, { error: `This listing alias has no ${channelLabel(d.channel)} listing on ${d.marketplace} for this product. An edit never creates an alias listing, so its price cannot be set here.` })
      return { listingId: listing.id, price: d.change.reset ? null : Number(d.change.value), expectedVersion: priceWrittenIds.get(listing.id) ?? expectedVersion }
    })
    const prices = await writeChannelPrices({ targets, actor: context.userId ?? 'system', source: 'MANUAL_OVERRIDE', reason: 'Product sheet', ...yes })
    for (const outcome of prices.results) {
      if (outcome.outcome === 'conflict') throw new ProductBulkError(409, {
        code: 'VERSION_CONFLICT', error: outcome.reason, expectedVersion: originalExpectedVersion, currentVersion: outcome.version, versionOf: 'channelListing',
      })
      // Several listings of one save can ask: one question with all of them. Nothing of the save is written before the yes.
      if (outcome.outcome === 'refused') throw new ProductBulkError(400, { error: outcome.reason, ...(outcome.ask ? { code: 'PRICE_ASK', ask: prices.results.flatMap((r) => r.ask ?? []).join('\n') } : {}) })
      if (outcome.outcome === 'applied') priceWrittenIds.set(outcome.listingId, outcome.version)
    }
    if (!currentFormulaWrite(context.formulaWriteToken)?.operations) for (const change of priceEdits) {
      if (destinations.every((d, i) => d.change !== change || prices.results[i].outcome === 'noop')) {
        noOpKeys.add(`${change.id}:${change.field}`)
        validated.splice(validated.indexOf(change), 1)
      }
    }
    if (prices.results.length === 1) {
      noOpCurrentVersion = prices.results[0].version
      noOpVersionOf = 'channelListing'
    }
  }

  // 2026-09-27 — the Amazon fulfilment method goes through its ONE door as well (`setFulfillmentMethod`): the typed
  // column and both mirrors in one write, CAS on the listing, FBA → FBM refused while FBA stock is on hand. The
  // generic path below would set only the nested code the guard reads, and leave the typed column and the flat
  // mirror saying something else — the two-store split that door exists to end. Inside this transaction, like
  // prices: a later failure rolls it back too. An applied row joins `priceWrittenIds` (= "a door already moved this
  // listing's version in this request"), so the later CAS checks read its new version instead of refusing it.
  const fulfilmentEdits = validated.filter(isFulfilmentChange)
  if (fulfilmentEdits.length) {
    const destinations = fulfilmentEdits.flatMap(change => effectiveContexts.filter(ctx => ctx.channel === 'AMAZON')
      .map(ctx => ({ change, marketplace: ctx.marketplace, channelConnectionId: connFor.get('AMAZON') ?? null, aliasKey: ctx.aliasKey ?? '' })))
    const listings = destinations.length ? await prisma.channelListing.findMany({ where: { OR: destinations.map(d => ({
      productId: d.change.id, channel: 'AMAZON', marketplace: d.marketplace, channelConnectionId: d.channelConnectionId, aliasKey: d.aliasKey,
    })) }, select: { id: true, productId: true, marketplace: true, channelConnectionId: true, aliasKey: true,
      // Amazon fulfilment conversion (2026-10-07): what tells a live listing, and its method now.
      fulfillmentMethod: true, platformAttributes: true, listingStatus: true, isPublished: true, externalListingId: true,
      product: { select: { fulfillmentMethod: true } }, offers: { where: { isActive: true, fulfillmentMethod: 'FBA' }, select: { id: true }, take: 1 } } }) : []
    const targets = destinations.map(d => {
      const listing = listings.find(l => l.productId === d.change.id && l.marketplace === d.marketplace &&
        l.channelConnectionId === d.channelConnectionId && l.aliasKey === d.aliasKey)
      // Only a non-primary alias can get here (the draft step above starts every missing primary listing).
      if (!listing) throw new ProductBulkError(400, { error: `This listing alias has no Amazon listing on ${d.marketplace} for this product. An edit never creates an alias listing, so its fulfillment method cannot be set here.` })
      const code = d.change.reset || d.change.value === null || d.change.value === undefined || d.change.value === '' ? null : String(d.change.value).toUpperCase()
      // FBA or FBM only (D3): Remote Fulfilment and every other Amazon code are set in Seller Central, never here.
      if (code !== null && !(AMAZON_FULFILMENT_CHOICES as readonly string[]).includes(code)) throw new ProductBulkError(400, {
        error: `Only FBA (AMAZON_EU) or FBM (DEFAULT) can be set here, not ${code}.${describeAmazonFulfilmentCode(code).kind === 'REMOTE' ? ` ${describeAmazonFulfilmentCode(code).readOnlyReason}` : ''}` })
      const method = code === null ? null : code === 'DEFAULT' ? 'FBM' as const : 'FBA' as const
      // A LIVE Amazon offer is converted on Amazon, never only in Nexus (Owner 2026-10-07): FBA ⇄ FBM goes through the
      // Matrix (the Fulfilment cell, or Edit… → Fulfilment), which sends the conversion and confirms it from Amazon's report. A draft keeps the
      // sheet's value (Publish sends it); a value that changes nothing still saves.
      const live = !isStillDraftListing(listing) && (listing.isPublished === true || !!listing.externalListingId)
      const now = effectiveFulfilment({ activeOfferMethod: (listing.offers ?? []).length ? 'FBA' : null, typed: listing.fulfillmentMethod, platformAttributes: listing.platformAttributes, productMethod: listing.product?.fulfillmentMethod ?? null })?.method ?? 'FBM'
      if (live && (method === null ? listing.fulfillmentMethod != null : method !== now)) throw new ProductBulkError(400, {
        error: `This listing is live on Amazon ${d.marketplace}: FBA ⇄ FBM is changed in the Matrix (the Fulfilment cell, or Edit… → Fulfilment), which converts the offer on Amazon and confirms it from Amazon's report. The product sheet does not send it, so nothing was saved.` })
      return { listingId: listing.id, method, expectedVersion: priceWrittenIds.get(listing.id) ?? expectedVersion }
    })
    const written = await setFulfillmentMethod({ targets, actor: context.userId ?? 'system' })
    for (const outcome of written.results) {
      if (outcome.outcome === 'conflict') throw new ProductBulkError(409, {
        code: 'VERSION_CONFLICT', error: outcome.reason, expectedVersion: originalExpectedVersion, currentVersion: outcome.version, versionOf: 'channelListing',
      })
      if (outcome.outcome === 'refused') throw new ProductBulkError(400, { error: outcome.reason })
      if (outcome.outcome === 'applied') priceWrittenIds.set(outcome.listingId, outcome.version)
    }
    if (!currentFormulaWrite(context.formulaWriteToken)?.operations) for (const change of fulfilmentEdits) {
      if (destinations.every((d, i) => d.change !== change || written.results[i].outcome === 'noop')) {
        noOpKeys.add(`${change.id}:${change.field}`)
        validated.splice(validated.indexOf(change), 1)
      }
    }
    if (written.results.length === 1) {
      noOpCurrentVersion = written.results[0].version
      noOpVersionOf = 'channelListing'
    }
  }

  // Amazon sheet gaps (design-sync §1.A) — a listing quantity typed, pasted, imported or written by a formula: a number pins
  // the listing at it, an empty cell or a reset follows the stock (the Matrix's Mode / Qty writes, EU targets, FBA and shared
  // stock refused with its sentence). One change at a time, so a refusal names its cell; a refusal or a lost CAS (409
  // `VERSION_CONFLICT`) rolls the whole save back. Never the generic path below.
  const quantityEdits = validated.filter(isQuantityChange)
  if (quantityEdits.length) {
    const door = { contexts: effectiveContexts, accountFor: (channel: string) => connFor.get(channel) ?? null, storeOf: quantityStoreOf,
      expectedVersion, originalExpectedVersion, moved: priceWrittenIds, actor: context.userId ?? 'system' }
    const outcomes: SheetQuantityOutcome[] = []
    for (const change of quantityEdits) {
      try {
        outcomes.push(...await applySheetQuantityChanges([{ id: change.id, field: change.field, value: change.value, reset: change.reset, target: change.target }], door))
      } catch (error) {
        if (error instanceof ProductBulkError && error.statusCode === 400) throw new ProductBulkError(400, { ...error.details, errors: [{ id: change.id, field: change.field, error: error.message }] })
        throw error
      }
    }
    if (!currentFormulaWrite(context.formulaWriteToken)?.operations) for (const change of quantityEdits) {
      if (outcomes.every(o => o.change.id !== change.id || o.change.field !== change.field || o.outcome === 'noop')) {
        noOpKeys.add(`${change.id}:${change.field}`)
        validated.splice(validated.indexOf(change), 1)
      }
    }
    if (new Set(outcomes.map(o => o.listingId)).size === 1) {
      noOpCurrentVersion = outcomes[outcomes.length - 1].version
      noOpVersionOf = 'channelListing'
    }
  }

  // Amazon sheet gaps (D4=B) — an Amazon offer column: a live listing saves an offer draft that Publish sends, a still-draft
  // writes the price / fulfilment doors as the Matrix does (`amazon-offer-writes.ts`). Never the generic path below.
  const offerEdits = validated.filter(isAmazonOfferChange)
  if (offerEdits.length) {
    if (expectedVersion === undefined) throw new ProductBulkError(400, { error: OFFER_VERSION_REQUIRED })
    const offers = await writeSheetOfferChanges({ changes: offerEdits.map(v => ({ productId: v.id, field: v.field, value: v.value, reset: v.reset })),
      contexts: effectiveContexts.filter(ctx => ctx.channel === 'AMAZON').map(ctx => ({ marketplace: ctx.marketplace, channelConnectionId: connFor.get('AMAZON') ?? null, aliasKey: ctx.aliasKey ?? '' })),
      expectedVersion, versionOf: id => priceWrittenIds.get(id), actor: context.userId ?? 'system', permissions: context.can ?? (() => true), ...yes })
    for (const outcome of offers.results) {
      if (outcome.outcome === 'conflict') throw new ProductBulkError(409, {
        code: 'VERSION_CONFLICT', error: outcome.reason, expectedVersion: originalExpectedVersion, currentVersion: outcome.version, versionOf: 'channelListing',
      })
      if (outcome.outcome === 'refused') throw new ProductBulkError(400, { error: outcome.reason, ...(outcome.ask ? { code: 'PRICE_ASK', ask: [...new Set(offers.results.flatMap((r) => r.ask ?? []))].join('\n') } : {}) })
      if (outcome.outcome === 'applied') priceWrittenIds.set(outcome.listingId, outcome.version)
    }
    if (!currentFormulaWrite(context.formulaWriteToken)?.operations) for (const change of offerEdits) {
      if (offers.results.every(r => r.change.productId !== change.id || r.change.field !== change.field || r.outcome === 'noop')) {
        noOpKeys.add(`${change.id}:${change.field}`)
        validated.splice(validated.indexOf(change), 1)
      }
    }
    if (new Set(offers.results.map(r => r.listingId)).size === 1) {
      noOpCurrentVersion = offers.results[0].version
      noOpVersionOf = 'channelListing'
    }
  }

  // S9 (per-channel SKU) — a listing's OWN SKU, through its one writer (`setChannelSku`): the `channel_sku` field of any
  // channel scope, and the Shopify sheet's SKU column. One listing per change (validation allows one context): that
  // channel, market, account and listing. CAS on the listing's version like every channel cell (a 409 hands back its
  // version); a refusal (characters, a SKU another product or account listing uses, a live listing that would move to
  // another SKU before Publish's move step) is that cell's own error, and the product's other changes are stored.
  const channelSkuEdits = validated.filter(isChannelSkuChange)
  if (channelSkuEdits.length) {
    const ctx = effectiveContexts[0]
    const rows = await prisma.channelListing.findMany({ where: { productId: { in: [...new Set(channelSkuEdits.map(v => v.id))] }, channel: ctx.channel,
      marketplace: ctx.marketplace, channelConnectionId: connFor.get(ctx.channel) ?? null, aliasKey: ctx.aliasKey ?? '' }, select: { id: true, productId: true } })
    const results: Array<{ listingId: string; version: number }> = []
    for (const change of channelSkuEdits) {
      const row = rows.find(r => r.productId === change.id)
      if (!row) {
        // Only a non-primary alias can get here (the draft step above starts every missing primary listing).
        errors.push({ id: change.id, field: change.field, error: `This listing alias has no ${channelLabel(ctx.channel)} listing on ${ctx.marketplace} for this product. An edit never creates an alias listing, so its SKU cannot be set here.` })
        validated.splice(validated.indexOf(change), 1)
        continue
      }
      try {
        const out = await setChannelSku(activeDatabaseTransaction()!, { listingId: row.id, sku: change.reset ? null : (change.value as string | null), actorId: context.userId ?? null,
          expectedVersion: priceWrittenIds.get(row.id) ?? (listingToken ? expectedVersion : undefined), reason: 'Product sheet' })
        results.push({ listingId: row.id, version: out.version })
        if (out.changed) priceWrittenIds.set(row.id, out.version)
        else if (!currentFormulaWrite(context.formulaWriteToken)?.operations) {
          noOpKeys.add(`${change.id}:${change.field}`)
          validated.splice(validated.indexOf(change), 1)
        }
      } catch (error) {
        if (!(error instanceof ChannelSkuError)) throw error
        if (error.code === 'VERSION_CONFLICT') throw new ProductBulkError(409, {
          code: 'VERSION_CONFLICT', error: 'Another change landed first on this listing — refresh the scope to pick up the latest version.',
          expectedVersion: originalExpectedVersion, currentVersion: error.currentVersion ?? null, listingId: row.id, versionOf: 'channelListing',
        })
        errors.push({ id: change.id, field: change.field, error: error.message })
        validated.splice(validated.indexOf(change), 1)
      }
    }
    if (new Set(results.map(r => r.listingId)).size === 1) {
      noOpCurrentVersion = results[results.length - 1].version
      noOpVersionOf = 'channelListing'
    }
  }

  // S9 — the SHARED SKU renames planned above: each product's rename and its listings' columns in one SAVEPOINT, so a
  // rename the shared-stock guard refuses (a product connected to another business's stock) is undone alone and
  // answered with one plain sentence, and the save's other changes are stored. Inside a savepoint already (a sheet
  // operation's row, `bulk-save.service.ts`) Prisma cannot open another: the rename runs directly, and a refusal is
  // that row's 409 with the same sentence — its own savepoint undoes the row.
  const renamedSkus = new Set<string>()
  for (const plan of skuRenamePlans) {
    const change = validated.find(v => v.field === 'sku' && v.id === plan.productId && !isChannelChange(v))
    if (!change) continue
    const rename = async () => {
      await prisma.product.update({ where: { id: plan.productId }, data: { sku: plan.to } })
      await applySkuRenamePlan(activeDatabaseTransaction()!, plan, context.userId ?? null)
    }
    const contained = !insideSavepoint()
    const done = contained ? await inSavepoint(rename) : await rename().then(() => ({ ok: true as const }), (error: unknown) => ({ ok: false as const, error }))
    if (done.ok) { renamedSkus.add(plan.productId); continue }
    // (`strictNullChecks` is off here, so the union does not narrow by itself.)
    const failure = (done as { error: unknown }).error
    if (failure instanceof SkuRenameConflict) throw new ProductBulkError(409, { code: 'VERSION_CONFLICT', error: failure.message })
    const refusal = skuRenameRefusal(failure)
      ?? ((failure as { code?: string } | null)?.code === 'P2002' ? `SKU "${plan.to}" is already used by another product` : null)
    if (!refusal) throw failure
    if (!contained) throw new ProductBulkError(409, { code: 'SKU_RENAME_REFUSED', error: refusal, errors: [{ id: plan.productId, field: 'sku', error: refusal }] })
    errors.push({ id: plan.productId, field: 'sku', error: refusal })
    validated.splice(validated.indexOf(change), 1)
  }
  skuRenamePlans = skuRenamePlans.filter(plan => renamedSkus.has(plan.productId))

  // #675 — everything was a no-op. This is a SUCCESS with nothing to do, not
  // a validation failure: the branch below returns 400 and writes a FAILED
  // BulkOperation row, which would tell an operator their save failed because
  // the value was already right. `updated: 0` with no `errors[]` is what the
  // client already paints as saved.
  if (validated.length === 0 && noOpKeys.size > 0 && (errors.length === 0 || acknowledgedFamilyClears.size > 0)) {
    // A door's no-op on a draft this request started still started it (e.g. clearing an empty price).
    const draftProductIds = [...new Set(createdListings.map(row => row.productId))]
    if (draftProductIds.length) await afterDatabaseCommitBatch('product-cache:bulk-edit', draftProductIds, ids => productReadCacheService.refreshMany(ids))
    return {
      success: true,
      updated: 0,
      unchanged: noOpKeys.size,
      ...(errors.length ? { errors } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(await createdListingsReadBack()),
      ...(normalizedChanges.length ? { normalizedChanges } : {}),
      cascadeCount: 0,
      affectedChildren: 0,
      elapsedMs: 0,
      ...(originalExpectedVersion !== undefined ? { expectedVersion: originalExpectedVersion } : {}),
      // Never the echoed token — that would tell a stale client it is current.
      ...(noOpCurrentVersion !== null && noOpVersionOf !== null
        ? { currentVersion: noOpCurrentVersion, versionOf: noOpVersionOf }
        : {}),
    }
  }

  // Nothing survived validation — do not open a transaction
  if (validated.length === 0) {
    await prisma.bulkOperation.create({
      data: {
        // SAFE-2 — who, and which bulk save operation (History lists by it).
        userId: context.userId ?? currentFormulaWrite(context.formulaWriteToken)?.userId ?? null,
        operationId: context.operationId ?? null,
        source: context.source ?? null,
        changeCount: changes.length,
        productCount: new Set(changes.map((c) => c.id)).size,
        changes: changes as any,
        status: 'FAILED',
        // P10 — the token the REQUEST carried, or null when it carried none.
        // Without it an audit row cannot say whether the write it records was
        // version-guarded: the token is a top-level request field, so
        // `changes` never held it, and a token this route could not parse used
        // to vanish without trace (AIREON, 2026-09-02).
        expectedVersion: originalExpectedVersion ?? null,
        errors: errors as any,
      },
    })
    throw new ProductBulkError(400, { errors })
  }

  // Apply survivors atomically. Per-row updates in a single
  // transaction (array form). With serverless max:1 connection and
  // sequential transactions, this is ~13ms per row.
  //
  // D.3c additions:
  //   - cascade=true: pre-fetches children for each cascading parent,
  //     adds extra updates for each child. cascadedFields gets the
  //     field name appended (deduped on read; allowing dups is fine
  //     and avoids an extra round-trip per child).
  //   - cascade=false on a child: removes the field from the child's
  //     cascadedFields array via raw SQL array_remove, so a direct
  //     edit cleanly overrides any prior cascade.
  try {
    const startTs = Date.now()
    const productIds = new Set(validated.map((v) => v.id))

    // Pre-fetch which validated targets are children (parentId set).
    // Used to decide whether to call array_remove on cascadedFields
    // when applying a non-cascade change.
    const targetIds = Array.from(productIds)
    // PES.5 — this findMany already runs; it now also carries the values the
    // audit trail needs for `before`, so capturing the previous value costs no
    // extra round-trip. The two JSONB bags are pulled ONLY on the
    // single-product path (`expectedVersion`/If-Match — how the Product Edit
    // Studio autosaves): a catalogue-wide bulk-op can span hundreds of
    // products, and reading two bags per row there would be real weight for a
    // log line. Multi-product bulk-ops keep exactly today's behaviour and log
    // no previous value, which the history API reports honestly rather than
    // rendering as "unchanged".
    const capturePrevious = expectedVersion !== undefined
    const targetProducts = await prisma.product.findMany({
      where: { id: { in: targetIds } },
      select: capturePrevious
        ? { id: true, parentId: true, isParent: true, categoryAttributes: true, localizedContent: true, name: true, description: true, brand: true, manufacturer: true, basePrice: true, bulletPoints: true, keywords: true,
            sku: true }
        : { id: true, parentId: true, isParent: true },
    })
    const priorById = new Map(targetProducts.map((p) => [p.id, p as Record<string, unknown>]))
    // S9 — a rename ran above (its savepoint), so the row now reads NEW: the history names the SKU it replaced.
    if (capturePrevious) for (const plan of skuRenamePlans) { const prior = priorById.get(plan.productId); if (prior) prior.sku = plan.from }
    const childIdSet = new Set(
      targetProducts.filter((p) => p.parentId).map((p) => p.id)
    )

    // ── AM.1 — slot writes → whole-array writes ─────────────────────
    // Read-modify-write on the layer the change lands on, SEEDED from what the cell showed: the
    // layer's own array when it has one, else the master's (own row, then parent) — so pinning
    // bullet 3 on a channel that inherited five bullets keeps the other four. Several slots of one
    // list in one request compose in order. Concurrency is the caller's CAS token, as for any write.
    const slotSnapshots = new Map<string, { id: string; version: number; updatedAt?: Date }>()
    const slotWrites = validated.filter((v) => v.slot !== undefined)
    if (slotWrites.length > 0) {
      const blank = (x: unknown) => x === null || x === undefined || String(x).trim() === ''
      const hasContent = (x: unknown) => (readListValue(x) ?? []).some((i) => !blank(i))
      const ids = [...new Set(slotWrites.map((v) => v.id))]
      const rows = await prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, parentId: true, categoryAttributes: true, bulletPoints: true, keywords: true },
      })
      const parentIds = [...new Set(rows.map((r) => r.parentId).filter((x): x is string => !!x))]
      const parents = parentIds.length
        ? await prisma.product.findMany({ where: { id: { in: parentIds } }, select: { id: true, categoryAttributes: true, bulletPoints: true, keywords: true } })
        : []
      const rowById = new Map(rows.map((r) => [r.id, r as Record<string, unknown>]))
      const parentById = new Map(parents.map((p) => [p.id, p as Record<string, unknown>]))
      const needsListing = slotWrites.some((v) => v.target === 'channel' || isChannelField(v.field))
      const slotListings = needsListing && effectiveContexts.length > 0
        ? await prisma.channelListing.findMany({
            where: {
              productId: { in: ids },
              OR: effectiveContexts.map((ctx) => ({ channel: ctx.channel, marketplace: ctx.marketplace, aliasKey: (ctx as { aliasKey?: string }).aliasKey ?? '', channelConnectionId: connFor.get(ctx.channel) ?? null })),
            },
            select: { id: true, version: true, updatedAt: true, productId: true, channel: true, marketplace: true, aliasKey: true, overrideData: true, platformAttributes: true, bulletPointsOverride: true, followMasterBulletPoints: true },
          })
        : []
      for (const listing of slotListings) slotSnapshots.set(listing.id, listing)
      const listingFor = (pid: string, channel: string | null) =>
        channel ? slotListings.find((l) => l.productId === pid && l.channel === channel) : undefined
      const pickMaster = (r: Record<string, unknown> | undefined, field: string): unknown => {
        if (!r) return undefined
        if (isCategoryAttrField(field)) return ((r.categoryAttributes ?? {}) as Record<string, unknown>)[field.replace(/^attr_/, '')]
        return r[field]
      }
      const masterSeed = (pid: string, field: string): unknown => {
        const row = rowById.get(pid)
        const own = pickMaster(row, field)
        if (hasContent(own)) return own
        const parent = row?.parentId ? parentById.get(String(row.parentId)) : undefined
        return pickMaster(parent, field)
      }
      // Inherited slots must be seeded from the same market mapping as the displayed grid,
      // including localization and transforms, rather than a raw Product array.
      const nativeListKey = (id: string, field: string) => {
        const base = field.replace(/^attr_/, '').replace(/^(amazon|ebay)_/, '')
        const facts = Object.values(rowContract.get(id)?.get(base)?.channels ?? {})[0]
        return facts?.key ?? facts?.attribute ?? null
      }
      let resolvedLists: Awaited<ReturnType<typeof import('../pim/mapping/resolve-batch.service.js').resolveBatch>> | undefined
      const inheritedChannelSeed = async (id: string, field: string): Promise<unknown> => {
        const key = nativeListKey(id, field)
        if (!key) throw new Error('List requirements are unavailable. Reload the channel schema before editing list positions.')
        if (!resolvedLists) {
          const { resolveBatch } = await import('../pim/mapping/resolve-batch.service.js')
          const ctx = effectiveContexts[0]
          resolvedLists = await resolveBatch({ channel: ctx.channel, marketplace: ctx.marketplace,
            aliasKey: (ctx as { aliasKey?: string }).aliasKey ?? '',
            channelConnectionId: connFor.get(ctx.channel) ?? null,
            productIds: ids, fieldKeys: [...new Set(slotWrites.map(v => nativeListKey(v.id, v.field)).filter((key): key is string => !!key))],
            includeCatalogue: false,
          })
        }
        const cell = resolvedLists.products.find(p => p.productId === id)?.cells[key]
        if (!cell) throw new Error('Could not resolve the current channel list. Reload the scope before editing its positions.')
        return cell.value
      }
      const seeds = new Map<string, unknown>()
      for (const v of slotWrites) {
        const prefixed = isChannelField(v.field)
        const ch = prefixed ? channelOf(v.field) : v.target === 'channel' ? (effectiveContexts[0]?.channel ?? null) : null
        const seedKey = `${v.id}|${v.field}|${v.target ?? ''}`
        let seed = seeds.get(seedKey)
        if (seed === undefined) {
          if (ch) {
            const column = prefixed ? CHANNEL_FIELD_MAP[v.field] : undefined
            const base = v.field.replace(/^attr_/, '')
            const store = column ? { kind: 'listingColumn' as const, column, followFlag: FOLLOW_FLAG_FOR_COLUMN[column] } : storeFor(v.id, base)
            const own = readStoredChannelValue(store, listingFor(v.id, ch), [base])
            try {
              seed = own !== undefined ? own : await inheritedChannelSeed(v.id, v.field)
            } catch (error) {
              context.logger.warn({ err: error }, 'Could not resolve list before slot edit')
              throw new ProductBulkError(503, { error: 'Could not load the current channel list. Reload the scope before editing its positions.' })
            }
          } else {
            seed = masterSeed(v.id, v.field)
          }
        }
        const next = withSlotValue(seed, v.slot as number, v.value)
        seeds.set(seedKey, next)
        v.value = next
        delete v.slot
      }
    }

    // Pre-fetch children for cascading parents.
    const cascadingParents = validated.filter((v) => v.cascade)
    const childrenByParent = new Map<string, string[]>()
    let totalAffectedChildren = 0
    const allAffectedChildIds = new Set<string>()
    if (cascadingParents.length > 0) {
      const parentIds = Array.from(
        new Set(cascadingParents.map((v) => v.id))
      )
      const kids = await prisma.product.findMany({
        where: { parentId: { in: parentIds } },
        select: { id: true, parentId: true },
      })
      for (const k of kids) {
        if (!k.parentId) continue
        let arr = childrenByParent.get(k.parentId)
        if (!arr) {
          arr = []
          childrenByParent.set(k.parentId, arr)
        }
        arr.push(k.id)
        allAffectedChildIds.add(k.id)
      }
      totalAffectedChildren = allAffectedChildIds.size
    }

    // Build the transaction's update list. One Prisma promise per
    // statement; runs serially in array-form $transaction.
    const updates: any[] = []
    /** One compare-and-swap per listing; a later `set` for the same listing replaces the earlier (the strongest wins). */
    const listingGuards = new Map<string, ListingGuard>()

    // Helper for a ChannelListing column write by (productId, channel,
    // marketplace). R.1 — fans out to every effectiveContext whose
    // channel matches the field's prefix, so one change targets all
    // selected markets in a single transaction. Returns an array of
    // Prisma promises (possibly empty) rather than a single one.
    // The listings a CHANNEL-targeted request writes to. Used to report the
    // version from the row that actually changed rather than from the product.
    const channelListingIdsTouched: string[] = [...priceWrittenIds.keys()]

    // #700(i)/(ii) — the listings a MAPPED channel write touches.
    //
    // The attr_* coordinate loop already CASes the LISTING and records what
    // it touched (see `siblings` below); the mapped path did neither, so a
    // mapped save was unguarded AND answered with no `currentVersion` at all.
    // PES.3 measured the consequence: without the recorded id the sheet
    // cannot advance `row.listing.version`, so the SECOND consecutive title
    // edit on a row sends a stale token and 409s. Fetched ONCE here, not per
    // context, and only when a token makes it meaningful.
    //
    // #703 — alias-aware. Every context carries its own `aliasKey` ('' = the
    // product's PRIMARY listing), and the CAS must land on the row the write
    // lands on, so the rows are matched per context below rather than
    // filtered to the primary here.
    const casProductId = expectedVersion !== undefined ? validated[0]?.id : undefined
    const mappedListings =
      casProductId !== undefined &&
      effectiveContexts.length > 0 &&
      validated.some((v) => isChannelField(v.field) || v.target === 'channel' && storeFor(v.id, v.field.replace(/^attr_/, ''))?.kind === 'listingColumn')
        ? await prisma.channelListing.findMany({
            where: {
              productId: casProductId,
              channel: { in: effectiveContexts.map((c) => c.channel) as never },
              marketplace: { in: effectiveContexts.map((c) => c.marketplace) },
              OR: effectiveContexts.map(ctx => ({ channel: ctx.channel, channelConnectionId: connFor.get(ctx.channel) ?? null })),
              aliasKey: {
                in: [...new Set(effectiveContexts.map((c) => (c as { aliasKey?: string }).aliasKey ?? ''))],
              },
            },
            select: { id: true, productId: true, channel: true, marketplace: true, aliasKey: true, version: true },
          })
        : []

    const updateChannelListings = (
      productId: string,
      field: string,
      value: any,
      reset = false,
      declaredStore?: Extract<ChannelStoreFact, { kind: 'listingColumn' }>,
    ) => {
      if (effectiveContexts.length === 0) return []
      const stripped = declaredStore?.column ?? CHANNEL_FIELD_MAP[field]
      if (!stripped) return []
      if (stripped === 'price') return [] // already persisted by writeChannelPrices, never a generic mutation
      if (stripped === 'quantity') return [] // already persisted by the quantity door (`applySheetQuantityChanges`)
      if (stripped === 'channelSku') return [] // already persisted by the channel-SKU door (`setChannelSku`, S9)
      const expected = channelOf(field)
      const targets = expected
        ? effectiveContexts.filter((ctx) => ctx.channel === expected)
        : effectiveContexts
      return targets.flatMap((ctx) => {
        // #703 — the CONTEXT's aliasKey, not a hardcoded primary. The client
        // sends it (PES.3's writer emits `aliasKey: 'alias-2'` for a row under
        // a non-primary alias and `''` for the primary); this path used to
        // overwrite that with `''`, so a mapped write from an alias row landed
        // on the PRIMARY listing — a silent wrong-row write, and with the
        // listing CAS it would also have guarded the wrong row's version.
        // The attr_* path already reads it this way (:2417).
        const ctxAliasKey = (ctx as { aliasKey?: string }).aliasKey ?? ''
        const stmts: unknown[] = []
        const keys = declaredStore ? [...new Set([stripped, field, field.replace(/^attr_/, ''),
          ...(stripped === 'title' ? ['name', 'item_name'] : [])])] : channelOverrideKeys(field)
        const mutation = channelValueMutation(declaredStore ?? { kind: 'listingColumn', column: stripped,
          followFlag: FOLLOW_FLAG_FOR_COLUMN[stripped] }, keys, reset ? 'INHERIT' : 'SET', value)
        const patch = mutation.columns
        // Only the row the caller's token addresses. A cascade to CHILDREN
        // calls this function too, and CASing a child against the parent's
        // token would refuse a write the token says nothing about.
        const hit =
          productId === casProductId
            ? mappedListings.find(
                (l) =>
                  l.channel === ctx.channel &&
                  l.marketplace === ctx.marketplace &&
                  l.aliasKey === ((ctx as { aliasKey?: string }).aliasKey ?? ''),
              )
            : undefined
        if (hit) {
          if (expectedVersion !== undefined && !priceWrittenIds.has(hit.id)) {
            // ⚠ VERIFY ONLY — do NOT bump. The update below already does
            // `version: { increment: 1 }`; bumping here too would advance
            // the row by TWO while the response reported ONE, and the next
            // write would 409 every time. A guard that matches no row fails
            // as P2025 (`guardListings`), which is its whole job. Same shape
            // as the attr_* CAS.
            listingGuards.set(hit.id, { id: hit.id, version: expectedVersion, at: new Date() })
          }
          // Recorded whether or not a token was sent: this is what makes the
          // response able to report the LISTING's version for a mapped write.
          channelListingIdsTouched.push(hit.id)
        }
        // UPDATE only. The row exists: it was there, or `ensureDraftListings` started it above (the one creator). A
        // cascade to a variant with no row on this coordinate writes nothing there: absence is exclusion, and an edit
        // never re-includes a variant. Matched by the coordinate, so an unattributed listing's null account matches too.
        stmts.push(prisma.channelListing.updateMany({
          where: { productId, channel: ctx.channel, marketplace: ctx.marketplace, aliasKey: ctxAliasKey, channelConnectionId: connFor.get(ctx.channel) ?? null },
          // #542(3) — EVERY ChannelListing write bumps the version.
          //
          // Measured: this path left version at 64 while the override-bag path
          // took it 64 → 65 on the same row. A CAS token that only half the
          // writers advance is not a concurrency guard, it is a guard that
          // fails exactly when two writers use different paths — which is the
          // case it exists for. A client holding v64 would have passed CAS
          // after this write and silently overwritten it.
          data: { ...patch, version: { increment: 1 } } as any,
        }))
        if (mutation.overrideRemove.length) {
          const keys = mutation.overrideRemove
          stmts.push(prisma.$executeRaw`
            UPDATE "ChannelListing" SET "overrideData" = COALESCE("overrideData", '{}'::jsonb) - ${keys}::text[]
            WHERE "productId" = ${productId} AND "channel" = ${ctx.channel} AND "marketplace" = ${ctx.marketplace}
              AND "aliasKey" = ${ctxAliasKey} AND "channelConnectionId" IS NOT DISTINCT FROM ${connFor.get(ctx.channel) ?? null}
          `)
        }
        return stmts
      })
    }

    // ── D.3e: pre-group attr_* changes per product ────────────────
    // We MERGE everything for one product into a single jsonb in
    // one UPDATE rather than emitting one statement per attr.
    // Map<productId, Record<strippedKey, value>> — separate maps
    // for direct vs cascade so cascade fan-out can read its own group.
    const attrDirectByProduct = new Map<string, Record<string, any>>()
    const attrResetByProduct = new Map<string, string[]>()
    const attrCascadeByProduct = new Map<string, Record<string, any>>()
    const attrCascadeFieldNames = new Map<string, string[]>() // for cascadedFields tracking

    // Phase 13d — basePrice and totalStock changes route through
    // dedicated services (MasterPriceService / applyStockMovement)
    // AFTER the bulk transaction commits, so the cascade to
    // ChannelListing fires atomically per product. We collect them
    // here, skip the direct prisma.product.update inside the bulk
    // transaction, and process them post-commit. Cascade fan-out to
    // children + cascadedFields markers stay inside the bulk
    // transaction (same place as other field cascades).
    type MasterDataDelta = { productId: string; newValue: number }
    const priceDeltas: MasterDataDelta[] = []
    const stockDeltas: MasterDataDelta[] = []
    const isMasterDataField = (f: string) =>
      f === 'basePrice' || f === 'totalStock'

    // ── PES.5 / #169 — channel-targeted attribute writes ────────────
    // `ChannelListing.overrideData` is the layer the resolver ALREADY reads
    // (attribute-resolver applies it as `channelOverride`, above master and
    // below the explicit *Override columns). Measured 2026-09-01: it is `{}`
    // on all 977 rows with exactly one writer in the API — the cascade was
    // built and never fed. This is the write side, nothing more.
    //
    // Keyed by coordinate so one operator edit fans out across the contexts
    // exactly as R.1 intends, and so each listing gets ONE merged jsonb write
    // rather than one per attribute.
    // The listings a CHANNEL-targeted request writes to. Used to report the
    // version from the row that actually changed rather than from the product.

    const channelAttrByCoord = new Map<
      string,
      { productId: string; channel: string; marketplace: string; aliasKey: string; patch: Record<string, unknown>; remove: string[] }
    >()
    // AM.1 — channel fields whose store is a `platformAttributes` PATH (eBay item specifics and
    // listing settings). Written as a JSON path set on the EXISTING listing — never created here.
    const platformPatchByCoord = new Map<
      string,
      // `fields`: the changes' own fields (`attr_brand`), so a refusal names the cell that asked, not the JSON path.
      // `reportAs`/`familyWrite`: a variation row's listing-level eBay value written to its parent listing (P1, below).
      { productId: string; channel: string; marketplace: string; aliasKey: string; fields: string[]; remove: string[]; sets: ChannelValueMutation['platform']; reportAs?: string; familyWrite?: boolean; optional?: boolean
        /** P1 review (1) — a variation's own copy removed because its value moves to the parent listing (keyed): dropped when that listing is missing. */
        needs?: Array<{ entryKey: string; remove: string[]; sets: ChannelValueMutation['platform'] }> }
    >()

    // P1 (report 5 I-1) — eBay takes ONE value per listing for an item specific that is not a variation axis, from the
    // parent listing (`buildSharedListingInput`). Written on a VARIATION row it is saved where eBay reads it: on the
    // parent's listing, and the row's own copy is removed, so the sheet shows on every row the value eBay receives.
    const familyWrites = new Map<string, { productId: string; channel: string; marketplace: string; aliasKey: string }>()

    for (const v of validated) {
      if (!isCategoryAttrField(v.field)) continue
      // Written through the fulfilment door / the offer router / the quantity door / the channel-SKU door above — never a
      // second time as a raw path (S9: the Shopify SKU column is the listing's own SKU, not `platformAttributes.sku`).
      if (isFulfilmentChange(v) || isAmazonOfferChange(v) || isQuantityChange(v) || isChannelSkuChange(v)) continue
      if (v.target === 'channel') {
        const stripped = v.field.replace(/^attr_/, '')
        const store = storeFor(v.id, stripped)
        if (store?.kind === 'listingColumn') {
          updates.push(...updateChannelListings(v.id, v.field, v.value, v.reset, store))
          continue
        }
        if (store?.kind === 'platformAttributes') {
          const familyOwner = listingLevelParent.get(`${v.id}\u0000${v.field}`)
          const family = listingLevelFamily.get(`${v.id}\u0000${v.field}`)
          // Clearing (or resetting) the listing's one value empties every row's copy too: eBay takes the first variation
          // that still holds one when the parent holds none, so a copy left behind would be what eBay receives.
          const clearing = !!family && (v.reset || isBlankValue(v.value))
          for (const ctx of effectiveContexts) {
            const aliasKey = (ctx as { aliasKey?: string }).aliasKey ?? ''
            const entryKey = (productId: string) => `${productId}|${ctx.channel}|${ctx.marketplace}|${aliasKey}`
            const mutate = (productId: string, action: 'SET' | 'INHERIT', family = false, optional = false, needs?: string) => {
              const key = entryKey(productId)
              let entry = platformPatchByCoord.get(key)
              if (!entry) {
                entry = { productId, channel: ctx.channel, marketplace: ctx.marketplace, aliasKey, fields: [], sets: [], remove: [], ...(family ? { reportAs: v.id, familyWrite: true } : {}), ...(optional ? { optional: true } : {}) }
                platformPatchByCoord.set(key, entry)
              }
              if (!entry.fields.includes(v.field)) entry.fields.push(v.field)
              const mutation = channelValueMutation(store, [stripped, v.field], action, v.value)
              if (needs) (entry.needs ??= []).push({ entryKey: needs, remove: mutation.overrideRemove, sets: mutation.platform })
              else { entry.remove.push(...mutation.overrideRemove); entry.sets.push(...mutation.platform) }
            }
            if (familyOwner && ctx.channel === 'EBAY') {
              // The row's own entry first: it is the listing this request's token and answer belong to. Its copy is
              // removed only if the parent's write lands (`needs`), so the value is never lost.
              mutate(v.id, 'INHERIT', false, false, entryKey(familyOwner))
              mutate(familyOwner, v.reset ? 'INHERIT' : 'SET', true)
              familyWrites.set(`${familyOwner}|${ctx.marketplace}|${aliasKey}`, { productId: familyOwner, channel: ctx.channel, marketplace: ctx.marketplace, aliasKey })
            } else mutate(v.id, v.reset ? 'INHERIT' : 'SET')
            if (clearing && family && ctx.channel === 'EBAY') for (const sibling of familyChildren.get(family) ?? []) {
              if (sibling === v.id) continue
              mutate(sibling, 'INHERIT', true, true)
              familyWrites.set(`${sibling}|${ctx.marketplace}|${aliasKey}`, { productId: sibling, channel: ctx.channel, marketplace: ctx.marketplace, aliasKey })
            }
          }
          continue
        }
        for (const ctx of effectiveContexts) {
          const aliasKey = (ctx as { aliasKey?: string }).aliasKey ?? ''
          const key = `${v.id}|${ctx.channel}|${ctx.marketplace}|${aliasKey}`
          let entry = channelAttrByCoord.get(key)
          if (!entry) {
            entry = { productId: v.id, channel: ctx.channel, marketplace: ctx.marketplace, aliasKey, patch: {}, remove: [] }
            channelAttrByCoord.set(key, entry)
          }
          const mutation = channelValueMutation(undefined, [stripped], v.reset ? 'INHERIT' : 'SET', v.value)
          for (const key of mutation.overrideRemove) { delete entry.patch[key]; if (!entry.remove.includes(key)) entry.remove.push(key) }
          for (const [key, value] of Object.entries(mutation.overrideSet)) {
            entry.remove = entry.remove.filter(removed => removed !== key)
            entry.patch[key] = value
          }
        }
        continue
      }
      const stripped = v.field.replace(/^attr_/, '')
      const target = v.cascade ? attrCascadeByProduct : attrDirectByProduct
      let bag = target.get(v.id)
      if (!bag) {
        bag = {}
        target.set(v.id, bag)
      }
      if (v.reset) {
        attrResetByProduct.set(v.id, [...(attrResetByProduct.get(v.id) ?? []), stripped])
        delete bag[stripped]
      } else bag[stripped] = v.value
      if (v.cascade) {
        let names = attrCascadeFieldNames.get(v.id)
        if (!names) {
          names = []
          attrCascadeFieldNames.set(v.id, names)
        }
        names.push(v.field)
      }
    }

    // attr_* writers — use jsonb merge: COALESCE ensures null becomes
    // empty object first; the || operator does shallow merge so
    // existing keys not in the patch are preserved.
    const writeAttrMerge = (productId: string, patch: Record<string, any>, remove: string[] = [], bumpVersion = true) => {
      const owner = variationOwners.get(productId)
      const axes = owner ? variationAttributePatch(owner, owner.variationAxes, patch, remove) : null
      // One atomic merge within the existing bulk transaction and Product CAS. Unedited axes and
      // unrelated attributes are read from the locked row, never replaced by a stale client bag.
      // A change moves `updatedAt` and `version` as the set-based merge does (`setBasedAttrMerges`).
      if (axes?.changed) {
        const attributes = Prisma.sql`((COALESCE("categoryAttributes", '{}'::jsonb) - ${remove}::text[]) || ${JSON.stringify(patch)}::jsonb)
              || jsonb_build_object('variations',
                ((CASE WHEN jsonb_typeof("categoryAttributes"->'variations') = 'object' THEN "categoryAttributes"->'variations' ELSE '{}'::jsonb END) - ${axes.unset}::text[]) || ${JSON.stringify(axes.set)}::jsonb)`
        const legacy = Prisma.sql`CASE WHEN jsonb_typeof("variantAttributes") = 'object' THEN "variantAttributes" - ${axes.legacyDrop}::text[] ELSE "variantAttributes" END`
        const changes = Prisma.sql`(${attributes}) IS DISTINCT FROM "categoryAttributes" OR (${legacy}) IS DISTINCT FROM "variantAttributes"`
        return prisma.$executeRaw`
        UPDATE "Product"
        SET "categoryAttributes" = ${attributes},
            -- R-23 (Step 2.6c-2): the legacy bag is never written; the touched axes leave it.
            "variantAttributes" = CASE WHEN jsonb_typeof("variantAttributes") = 'object' THEN "variantAttributes" - ${axes.legacyDrop}::text[] ELSE "variantAttributes" END,
            "version" = CASE WHEN ${bumpVersion}::boolean AND (${changes}) THEN "version" + 1 ELSE "version" END,
            "updatedAt" = CASE WHEN ${changes} THEN now() ELSE "updatedAt" END
        WHERE id = ${productId}
      `
      }
      const attributes = Prisma.sql`(COALESCE("categoryAttributes", '{}'::jsonb) - ${remove}::text[]) || ${JSON.stringify(patch)}::jsonb`
      return prisma.$executeRaw`
        UPDATE "Product"
        SET "categoryAttributes" = ${attributes},
            "version" = CASE WHEN ${bumpVersion}::boolean AND (${attributes}) IS DISTINCT FROM "categoryAttributes" THEN "version" + 1 ELSE "version" END,
            "updatedAt" = CASE WHEN (${attributes}) IS DISTINCT FROM "categoryAttributes" THEN now() ELSE "updatedAt" END
        WHERE id = ${productId}
      `
    }

    /**
     * PES.5 — merge an attribute patch into ONE listing's `overrideData`.
     *
     * An UPDATE of a row that exists: the sheet legitimately shows a coordinate
     * the family is not listed on yet, and an edit there must stick rather than
     * vanish, so the draft step before the price door starts that listing first
     * (`ensureDraftListings`, the one creator: DRAFT, `isPublished: false`,
     * `syncPaused: true`). Typing in a cell never produces something publishable.
     *
     * The coordinate names all five key columns including `aliasKey`, so the
     * merge lands on THE listing the cell belongs to and not on the primary.
     */

    for (const v of validated) {
      // Same function every reader calls. Behaviour-identical here: `attr_*`
      // hits `continue` two lines down before `isCh` is ever read, so this
      // reduces to `isChannelField(v.field)` exactly as before.
      const isCh = isChannelChange(v)
      const isAttr = isCategoryAttrField(v.field)

      // Skip individual attr_* loop iterations — handled in batched
      // writes below the main loop.
      if (isAttr) continue
      // S9 — renamed above, with its listings, in its own savepoint.
      if (!isCh && v.field === 'sku' && renamedSkus.has(v.id)) continue

      // Phase 13d — master-data fields (basePrice, totalStock) get
      // collected for post-commit service dispatch instead of being
      // pushed straight into the bulk transaction. The cascadedFields
      // bookkeeping for children stays in the bulk transaction; only
      // the actual master-data write is hoisted out so the service
      // can run its cascade as a single atomic transaction per
      // product.
      if (isMasterDataField(v.field)) {
        const collector = v.field === 'basePrice' ? priceDeltas : stockDeltas
        const numericValue =
          v.field === 'basePrice'
            ? Number(v.value)
            : Math.max(0, Math.floor(Number(v.value) || 0))
        if (v.field === 'basePrice' && (!Number.isFinite(numericValue) || numericValue < 0)) {
          errors.push({
            id: v.id,
            field: v.field,
            error: 'basePrice must be a non-negative number',
          })
          continue
        }
        if (v.cascade) {
          collector.push({ productId: v.id, newValue: numericValue })
          const kids = childrenByParent.get(v.id) ?? []
          for (const childId of kids) {
            collector.push({ productId: childId, newValue: numericValue })
            // cascadedFields marker for the child stays in the bulk
            // transaction so the visual "inheriting" state lands
            // atomically with the rest of the patch.
            updates.push(
              prisma.product.update({
                where: { id: childId },
                data: { cascadedFields: { push: v.field } } as any,
              }),
            )
          }
        } else if (childIdSet.has(v.id)) {
          // Direct edit on a child — service handles the value
          // write; cascadedFields removal stays here so the
          // "inherited" badge clears atomically.
          collector.push({ productId: v.id, newValue: numericValue })
          updates.push(
            prisma.$executeRaw`
              UPDATE "Product"
              SET "cascadedFields" = array_remove("cascadedFields", ${v.field})
              WHERE id = ${v.id}
            `,
          )
        } else {
          // Direct edit on a parent or standalone.
          collector.push({ productId: v.id, newValue: numericValue })
        }
        continue
      }

      if (v.cascade) {
        // Cascade applies to the parent itself + all its children.
        // For channel fields, each "update" is a ChannelListing
        // update in the active marketplace context. cascadedFields
        // tracking still goes on the Product row so children can be
        // visually distinguished as inheriting.
        if (isCh) {
          updates.push(...updateChannelListings(v.id, v.field, v.value, v.reset))
          const kids = childrenByParent.get(v.id) ?? []
          for (const childId of kids) {
            updates.push(
              ...updateChannelListings(childId, v.field, v.value),
            )
            // Track on Product.cascadedFields with the prefixed name
            updates.push(
              prisma.product.update({
                where: { id: childId },
                data: { cascadedFields: { push: v.field } } as any,
              })
            )
          }
        } else {
          updates.push(
            prisma.product.update({
              where: { id: v.id },
              data: { [v.field]: productColumnValue(v.field, v.value) } as any,
            })
          )
          // D11 — ONE statement for the whole fan-out, not one per child.
          // Every child receives the identical value and the identical
          // `cascadedFields` push, so `updateMany` expresses it exactly;
          // `ProductUpdateManyMutationInput.cascadedFields` takes the same
          // `{ push }` input as a single update (checked in the generated
          // client, not assumed). `$transaction([...])` runs its statements
          // SERIALLY, so this is the difference between 1 round trip and one
          // per child — on a 50-row family, 50 round trips become 2.
          const kids = childrenByParent.get(v.id) ?? []
          if (kids.length > 0) {
            updates.push(
              prisma.product.updateMany({
                where: { id: { in: kids } },
                data: {
                  [v.field]: productColumnValue(v.field, v.value),
                  cascadedFields: { push: v.field },
                } as any,
              })
            )
          }
        }
      } else if (isCh) {
        // Direct channel-field edit. With R.1 multi-targets this
        // updates one ChannelListing row per matching context. For
        // children, also remove the prefixed field from
        // cascadedFields so future renders don't show "inherited."
        updates.push(...updateChannelListings(v.id, v.field, v.value, v.reset))
        if (childIdSet.has(v.id)) {
          updates.push(
            prisma.$executeRaw`
              UPDATE "Product"
              SET "cascadedFields" = array_remove("cascadedFields", ${v.field})
              WHERE id = ${v.id}
            `
          )
        }
      } else if (childIdSet.has(v.id)) {
        // Direct edit on a child Product field — also remove the
        // field from cascadedFields if it's there (override).
        // 2026-10-01 — the value goes through the model update, as the parent's does: raw SQL sent a JS array to a Json
        // column as a Postgres array literal (22P02, Impact protectors on a variation never saved).
        updates.push(
          prisma.product.update({
            where: { id: v.id },
            data: { [v.field]: productColumnValue(v.field, v.value) } as any,
          }),
          prisma.$executeRaw`
            UPDATE "Product"
            SET "cascadedFields" = array_remove("cascadedFields", ${v.field})
            WHERE id = ${v.id}
          `
        )
      } else {
        // Direct edit on a parent or standalone Product field
        updates.push(
          prisma.product.update({
            where: { id: v.id },
            data: { [v.field]: productColumnValue(v.field, v.value) } as any,
          })
        )
      }
    }

    // ── D.3e: emit batched attr_* writes ───────────────────────────
    // Direct attr edits — one merged UPDATE per product. For children
    // we also array_remove the attr_* field names from cascadedFields
    // so a direct override clears the "inherited" marker (matching
    // the non-attr child override semantics above).
    // ── PES.5 / #169 — channel-targeted attribute writes ────────────
    // Connections resolved once per channel (`connFor`, the account the draft
    // step used), so the merge lands on the row that step found or started.
    // channelConnectionId is part of the unique key, so an unattributed row
    // is matched on its null account too.
    if (channelAttrByCoord.size > 0) {
      const coordProductIds = [...new Set([...channelAttrByCoord.values()].map((e) => e.productId))]
      const siblings = await prisma.channelListing.findMany({
        where: { productId: { in: coordProductIds }, OR: [...channelAttrByCoord.values()].map(e => ({
          channel: e.channel, marketplace: e.marketplace, aliasKey: e.aliasKey, channelConnectionId: connFor.get(e.channel) ?? null,
        })) },
        select: { id: true, productId: true, channel: true, marketplace: true, aliasKey: true, channelConnectionId: true, version: true },
      })

      for (const e of channelAttrByCoord.values()) {
        // CAS on the LISTING's own version, not the Product's (#171.3): a
        // channel write does not change the product, and CASing on
        // Product.version would make two operators on DIFFERENT channels
        // conflict for no reason. Prisma throws P2025 when no row matches,
        // which the existing catch already turns into a 409.
        if (expectedVersion !== undefined) {
          const hit = siblings.find(
            (l) => l.productId === e.productId && l.channel === e.channel &&
                   l.marketplace === e.marketplace && l.aliasKey === e.aliasKey,
          )
          // The row exists by now (the draft step started any missing one). A
          // draft started or a listing a door moved in THIS request is in
          // `priceWrittenIds`: its version is this transaction's own, not the
          // caller's token, so there is nothing to guard it against.
          if (hit && !priceWrittenIds.has(hit.id)) {
            // ⚠ VERIFY ONLY — do NOT bump here. `writeChannelOverrideMerge`
            // below already does `"version" = "version" + 1`, and bumping in
            // both made an accepted write advance the version by TWO while
            // the response reported ONE. Feeding the returned version into
            // the next write then 409'd every time — i.e. the sheet stops
            // saving after the first cell and blames the operator.
            // The guard still fails as P2025 when the version does not
            // match, which is the whole job of this check.
            listingGuards.set(hit.id, { id: hit.id, version: expectedVersion, at: new Date() })
          }
        }
        updates.push(writeChannelOverrideMerge(prisma, e, connFor.get(e.channel) ?? null))
        const touched = siblings.find(
          (l) => l.productId === e.productId && l.channel === e.channel &&
                 l.marketplace === e.marketplace && l.aliasKey === e.aliasKey,
        )
        if (touched) channelListingIdsTouched.push(touched.id)
      }
    }

    // ── AM.1 — platformAttributes path writes (eBay item specifics, listing settings) ──
    /** Owner 2026-10-05 — the eBay listings whose Image URLs list this write sets: settled into Product media after it. */
    const photoListingIds: string[] = []
    if (platformPatchByCoord.size > 0) {
      const entries = [...platformPatchByCoord.values()]
      const entryKeyOf = (e: (typeof entries)[number]) => `${e.productId}|${e.channel}|${e.marketplace}|${e.aliasKey}`
      const rows = await prisma.channelListing.findMany({
        where: {
          productId: { in: [...new Set(entries.map((e) => e.productId))] },
          OR: entries.map((e) => ({ channel: e.channel as never, marketplace: e.marketplace, aliasKey: e.aliasKey, channelConnectionId: connFor.get(e.channel) ?? null })),
        },
        select: { id: true, productId: true, channel: true, marketplace: true, aliasKey: true, version: true, updatedAt: true, platformAttributes: true },
      })
      if (familyOperation) for (const row of rows) if (!familyBefore.has(row.id)) familyBefore.set(row.id, { id: row.id, version: row.version })
      const rowOf = (e: (typeof entries)[number]) => rows.find((l) => l.productId === e.productId && l.channel === e.channel && l.marketplace === e.marketplace && l.aliasKey === e.aliasKey)
      /** The parent listings a variation's listing-level value was to move to and that are missing: its copy stays. */
      const missingTargets = new Set(entries.filter(e => e.familyWrite && !e.optional && !rowOf(e)).map(entryKeyOf))
      for (const e of entries) {
        for (const part of e.needs ?? []) if (!missingTargets.has(part.entryKey)) { e.remove.push(...part.remove); e.sets.push(...part.sets) }
        if (!e.sets.length && !e.remove.length && e.needs?.length) continue
        const row = rowOf(e)
        if (!row) {
          // A variation with no listing here holds no copy of a listing-level value: nothing to clear.
          if (e.optional) continue
          // One refusal per change, under the change's own field: the sheet matches errors by it,
          // and a refusal it cannot match is painted as saved.
          for (const field of e.fields) errors.push({ id: e.reportAs ?? e.productId, field, error: `No ${e.channel} listing on ${e.marketplace} yet — a listing field needs the listing to exist` })
          continue
        }
        // Replacing a JSON bag must guard the snapshot even for callers without a token. The parent listing a variation
        // row's listing-level value lands on is guarded by the snapshot this request read: the token is the row's own.
        listingGuards.set(row.id, { id: row.id, version: priceWrittenIds.has(row.id) || e.familyWrite ? row.version : expectedVersion ?? row.version,
          ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}), at: new Date() })
        const bag = applyPlatformMutations(row.platformAttributes, e.sets)
        updates.push(
          prisma.$executeRaw`
            UPDATE "ChannelListing"
            SET "platformAttributes" = ${JSON.stringify(bag)}::jsonb,
                "overrideData" = COALESCE("overrideData", '{}'::jsonb) - ${e.remove}::text[],
                "version" = "version" + 1,
                "updatedAt" = now()
            WHERE id = ${row.id}
          `,
        )
        // The answer's version is the edited row's own listing, never the parent a listing-level value moved to.
        if (!e.familyWrite) channelListingIdsTouched.push(row.id)
        if (setsImageUrls(e.channel, e.sets)) photoListingIds.push(row.id)
      }
    }

    // W1.2 — optimistic concurrency CAS. When the caller passed an
    // expectedVersion, prepend a Product.update keyed by (id,
    // version) so the database itself rejects the write when the
    // row has moved on. Prisma throws P2025 on the not-found CAS;
    // we catch it below and return 409 with the current version
    // so the client can refresh and retry.
    const targetId =
      expectedVersion !== undefined
        ? Array.from(productIds)[0]
        : undefined

    // PES.5 — a CHANNEL-targeted change does not touch the Product, so its
    // `expectedVersion` is the LISTING's token (guarded above), not the
    // product's. Running the product CAS as well would compare the listing's
    // number against `Product.version` and 409 on a conflict that never
    // happened: measured, 868 of 977 listings (89%) carry a version differing
    // from their product's, gaps up to 88. A spurious conflict is worse than
    // no CAS — it teaches an operator to dismiss the one message that must
    // always mean something.
    // #700 — the write's own predicate, restored now that it is SAFE to use.
    //
    // History, because the sequence is the whole lesson: keying this on
    // `isChannelChange` removed the product CAS from mapped channel writes,
    // and since the mapped path had NO listing CAS either, that left the
    // studio's title/description saves guarded by nothing — reverted 14:55:14.
    // The listing CAS added above is what makes the change safe: a mapped
    // write is now guarded on the row it actually touches. Restoring it here
    // also closes a second hole in the other direction — a MASTER column sent
    // with `target: 'channel'` (`'channel' !== 'channel'` is false) previously
    // took no CAS at all despite carrying a token.
    const hasMasterTargetedChange = validated.some((v) => !isChannelChange(v))
    // The one product this version check bumps. Its attribute merge below leaves the version to the check, so an
    // accepted write still advances it by exactly one; every other product whose attributes change is bumped by its merge.
    const versionCheckedProductId = expectedVersion !== undefined && targetId && hasMasterTargetedChange ? targetId : undefined

    // P2 (docs/attributes/PLAN.md §4.7) — the master attribute merges, collected IN ORDER (direct edits, then cascades:
    // the order the per-product statements used to run in) and written set-based below. Measured before this: one
    // UPDATE per product plus one per child per field (500 products → ~980 statements).
    const attrMerges: Array<{ id: string; patch: Record<string, any>; remove: string[] }> = []
    const cascadeRemovals = new Map<string, string[]>()
    const cascadePushes = new Map<string, string[]>()
    for (const [productId, patch] of attrDirectByProduct) {
      attrMerges.push({ id: productId, patch, remove: attrResetByProduct.get(productId) ?? [] })
      if (childIdSet.has(productId)) {
        const fields = cascadeRemovals.get(productId) ?? []
        for (const stripped of Object.keys(patch)) fields.push(`attr_${stripped}`)
        cascadeRemovals.set(productId, fields)
      }
    }

    // Cascade attr edits — merge into parent + every child, then
    // push the prefixed field names onto each child's cascadedFields.
    for (const [parentId, patch] of attrCascadeByProduct) {
      attrMerges.push({ id: parentId, patch, remove: [] })
      const kids = childrenByParent.get(parentId) ?? []
      const fieldNames = attrCascadeFieldNames.get(parentId) ?? []
      for (const childId of kids) {
        attrMerges.push({ id: childId, patch, remove: [] })
        if (fieldNames.length) cascadePushes.set(childId, [...(cascadePushes.get(childId) ?? []), ...fieldNames])
      }
    }
    updates.push(...setBasedAttrMerges(attrMerges, writeAttrMerge, variationOwners, versionCheckedProductId))
    // Direct edits leave the cascade (all removals), THEN cascades join it (all pushes) — the old statement order.
    updates.push(...setBasedCascadedFields(cascadeRemovals, 'remove'))
    updates.push(...setBasedCascadedFields(cascadePushes, 'push'))

    if (versionCheckedProductId) {
      updates.unshift(
        prisma.product.update({
          where: { id: versionCheckedProductId, version: expectedVersion },
          data: { version: { increment: 1 } },
        }),
      )
    }

    // A slot rewrites its sibling array. Guard the snapshot it used, including tokenless callers.
    // Apply this after collecting other guards so a later column write cannot weaken it.
    for (const snapshot of slotSnapshots.values()) {
      listingGuards.set(snapshot.id, { id: snapshot.id, version: priceWrittenIds.has(snapshot.id) ? snapshot.version : expectedVersion ?? snapshot.version,
        ...(snapshot.updatedAt ? { updatedAt: snapshot.updatedAt } : {}), at: new Date() })
      if (!channelListingIdsTouched.includes(snapshot.id)) channelListingIdsTouched.push(snapshot.id)
    }
    try {
      const formulaWrite = currentFormulaWrite(context.formulaWriteToken)
      if (formulaWrite && (validated.length !== 1 || validated[0].id !== formulaWrite.productId || validated[0].field !== formulaWrite.writeField)) throw new Error('Formula transaction does not match its value write.')
      const atomic = formulaWrite?.operations?.() ?? []
      // Every guard is checked before any write, as one statement: a family clear guards every family listing.
      await guardListings([...listingGuards.values()])
      const results = await prisma.$transaction([...updates, ...atomic], {
        isolationLevel: 'ReadCommitted',
      })
      if (formulaWrite) formulaWrite.results = atomic.length ? results.slice(-atomic.length) : []
    } catch (txErr: any) {
      if (
        ((expectedVersion !== undefined && targetId) || listingGuards.size > 0) &&
        txErr?.code === 'P2025'
      ) {
        // PES.5 — report the version of the row the caller was actually
        // CASing on. A channel write CASes the LISTING, so returning
        // `Product.version` handed back a number from a different row (seen:
        // 1 while the listing was at 19) that no client can recover with.
        const channelOnly = channelListingIdsTouched.length > 0 && !hasMasterTargetedChange
        const fresh = channelOnly
          ? await prisma.channelListing
              .findUnique({ where: { id: channelListingIdsTouched[0] }, select: { version: true } })
              .catch(() => null)
          : await prisma.product
              .findUnique({ where: { id: targetId }, select: { version: true } })
              .catch(() => null)
        throw new ProductBulkError(409, {
          code: 'VERSION_CONFLICT',
          error: channelOnly
            ? 'Another change landed first on this listing — refresh the scope to pick up the latest version.'
            : 'Another change landed first — refresh the product to pick up the latest version.',
          expectedVersion: originalExpectedVersion,
          currentVersion: fresh?.version ?? null,
          /** Which row `currentVersion` belongs to, so a client cannot apply it to the wrong one. */
          versionOf: channelOnly ? 'channelListing' : 'product',
        })
      }
      throw txErr
    }
    // Owner 2026-10-05 — Product media is the one photo source: an Image URLs list of library photos written above becomes
    // the listing's Product media in this same transaction, before readiness, the cache and the answer's version read it.
    await settleWrittenPhotos(photoListingIds)

    // Phase 13d — process master-data cascades after the bulk
    // transaction commits. Each call is its own transaction
    // (price service / stock movement) and runs the
    // ChannelListing fan-out + outbound queue + audit log
    // atomically per product. Failures here don't roll back the
    // bulk transaction (which already committed); they're
    // surfaced via the errors array so the client can highlight
    // the affected cells. ChannelListing and listings cascade
    // are still atomic per-product — the partial-failure window
    // is per-row, not per-listing.
    if (priceDeltas.length > 0) {
      // Pre-deduplicate: a product appearing twice in the same PATCH
      // (say cascade=true and a separate direct edit on the same
      // child) collapses to the last value, since the master-data
      // write is idempotent and we want the no-op short-circuit in
      // the service to do its job rather than enqueueing the same
      // sync twice.
      const dedup = new Map<string, number>()
      for (const d of priceDeltas) dedup.set(d.productId, d.newValue)
      for (const [productId, newValue] of dedup) {
        try {
          await masterPriceService.update(productId, newValue, {
            // The person acting, as this write's own audit rows name them (`auditActor` below): the price audit row
            // named nobody, so "who changed this price" had no answer for a bulk or sheet edit.
            actor: context.userId ?? currentFormulaWrite(context.formulaWriteToken)?.userId ?? null,
            reason: 'bulk-grid-patch',
            tx: activeDatabaseTransaction(),
            idempotencyKey: `bulk:${startTs}:${productId}:basePrice`,
          })
        } catch (err) {
          errors.push({
            id: productId,
            field: 'basePrice',
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
    }
    if (stockDeltas.length > 0) {
      const dedup = new Map<string, number>()
      for (const d of stockDeltas) dedup.set(d.productId, d.newValue)
      // Read all current totals in one query so we can compute deltas
      // without N round-trips. The values may have shifted between
      // the bulk commit and now (concurrent stock movement), but
      // applyStockMovement reads its own current value transactionally
      // before applying the delta, so this is just a starting point.
      const productIds = Array.from(dedup.keys())
      const currentRows = await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, totalStock: true },
      })
      const currentTotalById = new Map<string, number>(
        currentRows.map((r) => [r.id, r.totalStock ?? 0]),
      )
      for (const [productId, newValue] of dedup) {
        const current = currentTotalById.get(productId) ?? 0
        const delta = newValue - current
        if (delta === 0) continue
        try {
          await applyStockMovement({
            productId,
            change: delta,
            reason: 'MANUAL_ADJUSTMENT',
            notes: 'bulk grid edit',
            actor: undefined,
            tx: activeDatabaseTransaction(),
          })
        } catch (err) {
          errors.push({
            id: productId,
            field: 'totalStock',
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
    }

    const elapsedMs = Date.now() - startTs

    const overallStatus =
      errors.length === 0 ? 'SUCCESS' : 'PARTIAL'

    const bulkOp = await prisma.bulkOperation.create({
      data: {
        // SAFE-2 — who, and which bulk save operation (History lists by it).
        userId: context.userId ?? currentFormulaWrite(context.formulaWriteToken)?.userId ?? null,
        operationId: context.operationId ?? null,
        source: context.source ?? null,
        changeCount: changes.length,
        productCount: productIds.size,
        changes: validated as any,
        status: overallStatus,
        expectedVersion: originalExpectedVersion ?? null,
        errors: errors.length ? (errors as any) : undefined,
        cascadeCount: cascadingParents.length,
        affectedChildren: Array.from(allAffectedChildIds),
      },
    })

    // NN.4 — append-only audit log. One row per (productId, field)
    // touched in this PATCH so future audits can answer "who
    // changed price on SKU X last Tuesday." metadata pins the
    // bulkOperation id so the two tables join cleanly.
    // PES.5 — the trail gains the three things the Product Edit Studio's
    // per-cell history needs and this write never recorded: WHO (userId was
    // hardcoded null), the PREVIOUS value (`before` was JSON-null, so a diff
    // was impossible), and WHICH LAYER the edit landed on (no channel /
    // marketplace / alias / locale, so a channel edit was indistinguishable
    // from a master one). Approved 2026-09-01 as PES.5 §8 decision 2; the
    // endpoint's request/response contract is unchanged.
    const auditActor = context.userId ?? currentFormulaWrite(context.formulaWriteToken)?.userId ?? null
    // 2026-12-25 — a change that was refused (a price of 0, a stock below the reserved pieces) did not happen: the history does
    // not say so. The operation row above keeps it with its reason. With several places the refusal can be about one of them.
    const refused = new Set(errors.slice(wrongFromTheStart).map(e => `${e.id}\u0000${e.field}`))
    const happened = validated.filter(v => !refused.has(`${v.id}\u0000${v.field}`) || (v.target === 'channel' && effectiveContexts.length > 1))
    await writeBulkEditReceipts([{ operationId: bulkOp.id, changes: happened }], {
      userId: auditActor, ip: context.ip, capturePrevious, priorById, contexts: effectiveContexts, accounts: connFor,
    })

    // Phase 1 — refresh ProductReadCache synchronously for every product
    // this PATCH touched, so the /products grid (which reads the cache)
    // reflects the edit immediately. productEventService.emitMany above
    // also enqueues a debounced cache:refresh, but that worker only runs
    // when queue workers are enabled (ENABLE_QUEUE_WORKERS=1 + Redis) —
    // awaiting the rebuild here makes the edit consistent regardless of
    // worker health, matching how products-catalog.routes.ts already
    // refreshes after its direct PATCH. Runs after all post-commit
    // cascades (price/stock/content) so the cache captures their writes.
    // Every product whose draft this request started, too: the grid reads its listings from the cache.
    const cacheRefreshIds = Array.from(
      new Set<string>([...productIds, ...allAffectedChildIds, ...createdListings.map((row) => row.productId), ...[...familyWrites.values()].map(write => write.productId)]),
    )
    // Listing-only edits cannot affect another destination. Keep shared/mixed writes broad,
    // and use the same routing predicate and resolved account as the mutation above.
    const readinessScope = !hasMasterTargetedChange && effectiveContexts.length === 1
      ? { channel: effectiveContexts[0].channel, market: effectiveContexts[0].marketplace,
          accountId: connFor.get(effectiveContexts[0].channel) ?? null }
      : undefined
    // P2 (docs/attributes/PLAN.md §10.1) — one query for every touched family, then rebuilt inline (up to
    // INLINE_READINESS_MAX_FAMILIES, today's behaviour) or marked pending in this transaction and rebuilt after commit.
    // Before this, a loop rebuilt every family inside the transaction: 15+ families crossed the 60 s limit and the whole
    // edit was lost.
    // Editing speed (2026-10-13) — the product sheet's saves rebuild a whole family after their response.
    const readiness = context.readinessAfterResponse
      ? await produceReadinessForProducts(cacheRefreshIds, readinessScope, { afterResponse: true })
      : await produceReadinessForProducts(cacheRefreshIds, readinessScope)
    // One refresh per TRANSACTION, not per call: a bulk save runs this writer once per row in one transaction, and 250
    // separate refreshes each rewrote the same parent's cache row after commit (`afterDatabaseCommitBatch`).
    await afterDatabaseCommitBatch('product-cache:bulk-edit', cacheRefreshIds, ids => productReadCacheService.refreshMany(ids)).catch(err => {
      context.logger.warn({ err, productIds: cacheRefreshIds }, '[products/bulk] cache refresh failed')
    })

    // ── Owner design §1 — recalculation, in the writing request ────
    // Every formula whose `dependsOn` names a field this PATCH just wrote is
    // re-evaluated HERE, before the response is built, so "the value you see
    // is the value that was stored" survives a cascade.
    //
    // SKIPPED when this write is itself a cascade. The formula service's
    // `writeValue` reaches this very route through `fastify.inject` (that is
    // the point of #775 — one writer, not two), so re-entering would restart
    // the walk with a fresh visited-set and recurse. The guard is the
    // explicit header that one caller sets.
    const isFormulaCascade = context.formulaCascade
    const recalculated: Array<{
      productId: string
      fieldKey: string
      scope: string
      value: unknown
      error: string | null
      sourceField: string
    }> = []
    let recalcError: string | null = null
    if (!isFormulaCascade) {
      // The whole pass is fail-open, for the same reason `auditLogService` is:
      // by the time we get here the operator's write is COMMITTED. Letting a
      // cascade fault escape would answer 500 to a request that succeeded,
      // and the client would report a failed edit that is actually stored —
      // the worst of the available outcomes. Caught by
      // `products-bulk-noop.vitest.test.ts`, which mocks a prisma without
      // `cellFormula` and got eight 500s.
      try {
        const fieldsByProduct = new Map<string, typeof validated>()
        for (const c of validated) {
          const list = fieldsByProduct.get(c.id) ?? []
          list.push(c)
          fieldsByProduct.set(c.id, list)
        }
        // ONE query decides whether any of these products carries a formula
        // at all. Without it a bulk PATCH over 400 products paid 400 round
        // trips to be told "no formulas here" — the overwhelmingly common case.
        const withFormulas = new Set(
          (
            await prisma.cellFormula.findMany({
              where: { OR: [{ productId: { in: Array.from(fieldsByProduct.keys()) } }, { product: { parentId: { in: Array.from(fieldsByProduct.keys()) } } }] },
              select: { productId: true, product: { select: { parentId: true } } },
              distinct: ['productId'],
            })
          ).flatMap((r) => [r.productId, ...(r.product?.parentId ? [r.product.parentId] : [])]),
        )
        for (const [productId, changedFields] of fieldsByProduct) {
          if (!withFormulas.has(productId)) continue
          try {
            const destinations = new Map<string, { fields: string[]; coordinate?: { channel: string; marketplace: string; channelConnectionId?: string | null; aliasKey?: string | null; locale?: string | null } }>()
            for (const c of changedFields) {
              if (!isChannelChange(c)) {
                const destination = destinations.get('master') ?? { fields: [] }
                destination.fields.push(c.field); destinations.set('master', destination); continue
              }
              const contexts = effectiveContexts.filter(ctx => !channelOf(c.field) || channelOf(c.field) === ctx.channel)
              for (const ctx of contexts) {
                const coordinate = { channel: ctx.channel, marketplace: ctx.marketplace, channelConnectionId: connFor.get(ctx.channel) ?? null, aliasKey: ctx.aliasKey ?? '', locale: ctx.locale }
                const key = JSON.stringify(coordinate)
                const destination = destinations.get(key) ?? { fields: [], coordinate }
                destination.fields.push(c.field); destinations.set(key, destination)
              }
            }
            for (const destination of destinations.values()) {
              const rows = await reevaluateDependents({ productId, changedFields: [...new Set(destination.fields)],
                coordinate: destination.coordinate, updatedBy: auditActor, ip: context.ip ?? null })
              for (const r of rows) recalculated.push({ productId, ...r })
            }
          } catch (err) {
            // One product's cascade failing must not stop the others.
            context.logger.error(
              { err, productId },
              '[products/bulk] formula recalculation failed for one product',
            )
            recalculated.push({
              productId,
              fieldKey: '',
              scope: 'master',
              value: null,
              error: err instanceof Error ? err.message : String(err),
              sourceField: changedFields[0]?.field ?? '',
            })
          }
        }
      } catch (err) {
        // Reported, never swallowed: a silent skip would leave a dependent
        // cell stale behind a response that said "saved".
        recalcError = err instanceof Error ? err.message : String(err)
        context.logger.error({ err }, '[products/bulk] formula recalculation pass failed')
      }
    }

    // Read the next token only after all synchronous writes, including dependent formulas.
    // These are the same owners guarded by CAS above; a formula may have moved them again.
    const freshChannelVersion =
      expectedVersion !== undefined && channelListingIdsTouched.length > 0 && !hasMasterTargetedChange
        ? (await prisma.channelListing
            .findUnique({ where: { id: channelListingIdsTouched[0] }, select: { version: true } })
            .catch(() => null))?.version
        : undefined

    const freshMasterVersion =
      expectedVersion !== undefined && targetId && hasMasterTargetedChange
        ? (await prisma.product
            .findUnique({ where: { id: targetId }, select: { version: true } })
            .catch(() => null))?.version
        : undefined

    const familyListingVersions = familyWrites.size ? await prisma.channelListing.findMany({ where: { OR: [...familyWrites.values()].map(write => ({ productId: write.productId, channel: write.channel as never,
      marketplace: write.marketplace, aliasKey: write.aliasKey, channelConnectionId: connFor.get(write.channel) ?? null })) }, select: { id: true, productId: true, version: true } }) : []
    if (familyOperation) {
      const acceptedFamily = validated.filter(change => listingLevelFamily.has(`${change.id}\u0000${change.field}`)
        && !errors.some(error => error.id === change.id && error.field === change.field))
      const isFamilyClear = (change: Validated) => change.value === null && !change.reset
        && !changes.some(raw => raw.id === change.id && raw.field === change.field && raw.intent === 'pin')
      const startsProof = acceptedFamily.some(isFamilyClear)
      if (familyOperation.hasEffects || startsProof) {
        familyOperation.rememberOwners(familyBefore.values(), [...familyListingVersions,
          ...(freshChannelVersion !== undefined && familyOperation.answerListingId ? [{ id: familyOperation.answerListingId, version: freshChannelVersion }] : [])], startsProof)
        for (const change of acceptedFamily) {
          const key = change.field.replace(/^attr_/, ''), store = storeFor(change.id, key)
          if (store?.kind !== 'platformAttributes') continue
          familyOperation.rememberField(familyScope(listingLevelFamily.get(`${change.id}\u0000${change.field}`)!), store.path,
            isFamilyClear(change) ? listingLevelParent.get(`${change.id}\u0000${change.field}`) ?? change.id : null)
        }
      }
    }

    return {
      success: true,
      // NN.7 — surface the BulkOperation row id so the client can
      // show "operation id: bulk_xxx" in the failure toast and a
      // future "view audit log" panel can drill in. errors already
      // carry per-(id, field) attribution; the client maps them
      // into cell-level error highlights.
      operationId: bulkOp.id,
      updated: validated.length,
      ...(normalizedChanges.length ? { normalizedChanges } : {}),
      cascadeCount: cascadingParents.length,
      affectedChildren: totalAffectedChildren,
      errors: errors.length ? errors : undefined,
      // P1 — the stored values that carry a problem, each with its exact reason (`pim/value-verdict.ts`).
      ...(warnings.length ? { warnings } : {}),
      elapsedMs,
      // W1.2 — when the caller participated in optimistic
      // concurrency, surface the freshly-incremented version so
      // the client can keep its local copy in sync without a
      // round-trip back to GET /api/products/:id.
      // PES.5 — for a CHANNEL write, read the version BACK rather than
      // computing `expectedVersion + 1`. The computed form was right only
      // while exactly one statement bumped; when two did, the response said
      // 16 and the row held 17, and the next write 409'd. Reading the stored
      // value cannot drift from it whatever the statements do.
      // #600(6) — the MASTER token is READ BACK too, never computed.
      //
      // `expectedVersion + 1` is right only while the CAS bump is the only bump —
      // which is exactly the case this token exists to detect the absence of. The
      // channel half was fixed and the master half left computing, under a comment
      // explaining why computing is wrong.
      // Owner design §1 — what the cascade re-evaluated in this request.
      // Omitted entirely when nothing cascaded, so an unchanged response
      // stays byte-identical for every caller that never uses formulas.
      ...(recalculated.length ? { recalculated } : {}),
      ...(recalcError ? { recalcError } : {}),
      // P2 — present only when readiness was NOT rebuilt in this request: the number of families whose readiness is
      // being rebuilt in the background. Their readiness rows read "pending" until then.
      ...(readiness.pending ? { readinessPendingFamilies: readiness.pending } : {}),
      // S9 — each SHARED SKU rename and what it did on the channels (which listings keep OLD, which drafts follow NEW).
      ...skuRenameReport(),
      // Product-sheet create path — the drafts this save started (`{ productId, listingId, version }`), so the sheet
      // adopts each listing at once instead of waiting for its next read.
      ...(await createdListingsReadBack()),
      // P1 — the parent listings a variation row's listing-level eBay value was written to, with the version each holds
      // now, so the sheet can adopt the parent row's new token without a reload.
      ...(familyWrites.size ? { familyListings: familyListingVersions.map(row => ({ productId: row.productId, listingId: row.id, version: row.version })) } : {}),
      currentVersion: freshChannelVersion ?? freshMasterVersion ?? undefined,
      versionOf: freshChannelVersion !== undefined ? 'channelListing' : expectedVersion !== undefined ? 'product' : undefined,
    }
  } catch (error: any) {
    if (error instanceof ProductBulkError) throw error
    context.logger.error({ err: error }, '[products/bulk] transaction failed')
    await prisma.bulkOperation
      .create({
        data: {
          changeCount: changes.length,
          productCount: new Set(changes.map((c) => c.id)).size,
          changes: changes as any,
          status: 'FAILED',
          errors: [{ error: error?.message ?? String(error) }] as any,
          expectedVersion: originalExpectedVersion ?? null,
        },
      })
      .catch(() => {
        /* don't mask the real error with an audit-log failure */
      })
    throw new ProductBulkError(500, {
      error: 'Bulk update failed',
      message: error?.message ?? String(error),
    }, error)
  }

}
