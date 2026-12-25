import type { PublicationFacts } from './studio-publication-plan.js'
import type { StudioChannelIssue, StudioPublishFieldWrite, StudioPublishIssue } from '@nexus/shared/studio-publication'
import { object } from './studio-publication-plan.js'
import { buildRow, COCKPIT_EXPANDED_FIELDS } from '../amazon/cockpit-publish-row.js'
import { AmazonFlatFileService, normalizeVariationTheme } from '../amazon/flat-file.service.js'
import { CategorySchemaService } from '../categories/schema-sync.service.js'
import { AmazonService } from '../marketplaces/amazon.service.js'
import prisma from '../../db.js'
import { applyResolvedMappingToAmazonFeed } from '../amazon/mapping-payload.js'
import { loadAmazonSpec } from './channel-specs/index.js'
import { buildAmazonContentAttributes, buildAmazonContentEntries, resolvePublishContent } from './amazon-content-payload.js'
import { ContentReviewRequired } from './publish-review-gate.js'
import { configuredAmazonMarketplaceId } from '../categories/marketplace-ids.js'
import { getAmazonSellerId, getAmazonSpClient } from '../../lib/amazon-sp-client.js'
import { AmazonSpApiClient } from '../../clients/amazon-sp-api.client.js'
import { getAmazonRegion } from '../../lib/amazon-sp-client.js'
import { attributesFromCells } from './mapping/schema-requirements.js'
import { shapeAmazonStudioAttributes, type AmazonFamilyRow } from './studio-publication-amazon-shape.js'
import { loadStoredVariationProjection } from './stored-variation-projection.js'
import { resolveVariationProjection, variationReadinessItems } from './variation-rules.service.js'
import { publicationImages } from './studio-publication-media.js'
import type { ResolveBatchResult, ResolvedCell, ResolvedProduct } from './mapping/resolve-batch.service.js'
import { amazonImageSlots } from '@nexus/shared/amazon-media'
import { readAmazonMedia, desiredAmazonImages } from '../images/amazon-media-workspace.service.js'
import { loadSyncLedgers } from '../stock-pool/sync-ledgers.js'
import { amazonExcludedRoots, amazonRootOf, pushExclusionsCache } from '../channel-mapping/push.js'
import { liveChannelSku, wantedChannelSku } from '../listings/channel-sku.pure.js'
import { isStillDraftListing } from '@nexus/shared/push-lock'
import { amazonMainRowMove, amazonMoveNoAsin } from '@nexus/shared/publish-actions'
import { CONTENT_ROOTS, OUT_OF_SCOPE_ROOTS, STRUCTURE_ROOTS } from '../channel-drift/amazon-content-compare.js'
import { languageTag } from './market-languages.js'
import { effectiveFulfilment } from './matrix-cells.js'
import { isOnMediaPlan } from '../images/media-plan-switch.js'
import { followsMainListingPhotos } from '@nexus/shared/product-media'
import { mediaLayoutFor } from '../images/media-plan.service.js'
import { amazonSlotsFor, type AmazonMediaLayout } from '@nexus/shared/media-plan-channels'
import { NO_LISTING_PRICE_FACTS, currencyCode, listingSendPrice } from './follower-price.js'
import { assertNoMerchantQuantityForFba } from '../../lib/amazon-fba-boundary.js'
import { describeAmazonFulfilmentCode, isFbaFulfilmentCode } from '../../lib/amazon-fulfilment-programme.js'
import { readAmazonOfferFacts } from '../amazon/offer-facts.js'
import { amazonFulfillmentAvailability, amazonPurchasableOffer, amazonSellerBoundsRefusal } from '../amazon/offer-attributes.js'
import { amazonSendQuantity, readEuIntentRows, type SendQuantity } from '../amazon/send-quantity.js'
import { AMAZON_EU_SHARED_MARKETS } from '../amazon-eu-quantity-guard.js'
import { loadChannelPolicies, policyFor } from '../sync-control-policy.service.js'
import { masterCurrency } from '../fx-rate.service.js'
import { priceBoundsOf, priceBoundsRefusal } from '../price-bounds.service.js'
import type { ProductLedger } from '../stock-pool/sync-ledgers.js'
import { readSaleWindows, type SaleWindow } from './sale-window.js'
import type { AmazonOfferJournal } from './studio-publication-amazon-offer.js'

export interface AmazonPublication {
  kind: 'amazon'
  sellerId: string
  marketplaceId: string
  products: Array<{ productId: string; sku: string }>
  fieldWrites?: Record<string, StudioPublishFieldWrite[]>
  /** Amazon sheet gaps — per product, the offer leaves the message carries (the journal's `request.offer`). */
  offers?: Record<string, AmazonOfferJournal>
  feed: { header: Record<string, unknown>; messages: Array<{ messageId: number; sku: string; operationType: string; productType: string; requirements?: string; attributes?: Record<string, unknown>; patches?: any[] }> }
  /**
   * Build shape v2 — the rows reviewed as Full update (existing listings only), each with the attribute roots Nexus
   * MANAGES for it: a column of the sheet resolves it (a mapped cell, blank or not), it is not left out by the mapping
   * version, and it is not price, offer, stock, photos or the family structure. Only these may be removed by a Full
   * update. Never part of the feed: a compiled selection carries no `full`.
   */
  full?: Record<string, { managedRoots: string[] }>
  /**
   * Problems this builder found without stopping (`blockingIssues` decides what each one blocks, Owner 2026-10-19):
   * the family's variation checks (a deprecated theme, a missing axis value — field `variation_theme`), a live row's
   * missing price (`purchasable_offer`) or photos (`photos`), unreviewed machine text, and a SKU it could not build at
   * all (no field: that SKU is left out, the others are built).
   */
  issues?: StudioPublishIssue[]
  /**
   * S10 (per-channel SKU, Owner D2 = A) — the live rows this publication MOVES to a new seller SKU: NEW (the listing's own
   * SKU) is created whole as a new offer on the same ASIN; OLD (the SKU Amazon holds now) is deleted in this market only
   * after Amazon accepts NEW (`studio-publication-amazon-move.ts`). Absent when nothing moves.
   */
  moves?: AmazonSkuMove[]
}

/** S10 — one live Amazon row moved from the SKU Amazon holds (`from`) to the listing's own SKU (`to`), in one market. */
export interface AmazonSkuMove {
  productId: string
  listingId: string
  from: string
  to: string
  /** The ASIN the live listing is on; NEW is created on it (`merchant_suggested_asin`). */
  asin: string
  /** Amazon fulfils the row (FBA): NEW starts with no FBA units; Amazon's stay under OLD. */
  fba: boolean
}

type MoveFacts = Pick<PublicationFacts, 'parent' | 'products' | 'listings' | 'destination'>

/**
 * The products this publication SENDS: every included one but the rows it sends nothing for (`facts.unsent`: held by
 * Not listed, deleted, unlinked, or being deleted — `unsentRows`). Such a row gets no message, no move and no check.
 */
function sentProducts<T extends { id: string }>(facts: { products: T[]; unsent?: ReadonlySet<string> }): T[] {
  return facts.unsent?.size ? facts.products.filter(product => !facts.unsent!.has(product.id)) : facts.products
}

/**
 * S3 (per-channel SKU) — THE seller-SKU rule (`wantedChannelSku`, channel-sku.pure.ts): the listing's own SKU when set;
 * else the one active offer or stored identity; else the product SKU. Its refusals are word for word the ones this rule
 * had (more than one active offer, two identities, an alias with none of its own). The alias is the destination's.
 * Throws the refusal by name.
 */
export function amazonSellerSkus(facts: MoveFacts): Map<string, string> {
  const { parent, products, listings } = facts
  const identityProducts = products.some(product => product.id === parent.id) ? products : [parent, ...products]
  const sellerSkus = new Map(identityProducts.map(product => {
    const listing = listings.find(l => l.productId === product.id)
    const wanted = wantedChannelSku({ ...(listing ?? {}), channel: 'AMAZON', aliasKey: facts.destination.aliasKey ?? '' }, product.sku)
    if (wanted.sku === null) throw new Error(wanted.conflict.sentence)
    return [product.id, wanted.sku]
  }))
  if (new Set(sellerSkus.values()).size !== identityProducts.length) throw new Error('Included products share an Amazon seller SKU. Reconcile their listing identities before publishing.')
  return sellerSkus
}

/**
 * S10 (per-channel SKU, Owner D2 = A) — a row Amazon holds under another seller SKU than the one this publication sends
 * (its own SKU, set in the channel view) MOVES: NEW is created whole on the same ASIN, and OLD is deleted here once
 * Amazon accepts NEW. A family's main row cannot move (its variations hang under the old parent SKU), and NEW cannot be
 * created on the same product while Nexus does not know the ASIN: both are refused by name (thrown). A listing Amazon
 * holds under two SKUs names no OLD: the resolver's sentence refuses it. Only a row with its OWN SKU (`channelSku`, the
 * one writer: a channel-scope SKU edit) moves; a row without one publishes exactly as before (parity). `fba` is the
 * listing's own fulfilment (`effectiveFulfilment`, the rule the row builder reads first).
 */
export function amazonSkuMoves(facts: MoveFacts, sellerSkus: ReadonlyMap<string, string>): AmazonSkuMove[] {
  const { parent, products, listings } = facts
  const moves: AmazonSkuMove[] = []
  for (const product of products) {
    const listing = listings.find(l => l.productId === product.id)
    if (!listing || isStillDraftListing(listing) || !listing.channelSku?.trim()) continue
    const held = liveChannelSku({ ...listing, channel: 'AMAZON', aliasKey: facts.destination.aliasKey ?? '' }, product.sku)
    const to = sellerSkus.get(product.id)!
    if (!held || held.sku === to) continue
    if (held.sku === null) throw new Error(held.conflict.sentence)
    if (product.id === parent.id && (product.isParent || products.length > 1)) throw new Error(amazonMainRowMove(held.sku, to))
    const asin = listing.externalListingId?.trim()
    if (!asin) throw new Error(amazonMoveNoAsin(held.sku, to))
    const fulfillment = effectiveFulfilment({ activeOfferMethod: listing.offers?.find(o => o.isActive)?.fulfillmentMethod, typed: listing.fulfillmentMethod,
      platformAttributes: listing.platformAttributes, productMethod: product.fulfillmentMethod })?.method
    moves.push({ productId: product.id, listingId: listing.id, from: held.sku, to, asin, fba: fulfillment === 'FBA' })
  }
  return moves
}

/**
 * Browser check 2026-10-05 (F5) — the moves of a review whose Amazon publication could not be prepared (a problem the
 * review lists already: a variation axis that binds to nothing, a schema Nexus cannot read, …). Nothing can be sent until
 * those are fixed, but the review still says what Publish WILL do to each row (create NEW, then delete OLD) and still
 * says what the move deletes: hiding the move behind an unrelated problem read as a Partial update. The move's own
 * refusal (a family's main row, no ASIN, two SKUs), when there is one, is returned as a sentence; it never throws.
 */
export async function amazonMovesWithoutPublication(facts: MoveFacts & Pick<PublicationFacts, 'scope'> & { unsent?: ReadonlySet<string> }): Promise<{ marketplaceId: string | null; moves: AmazonSkuMove[]; refusal: string | null }> {
  let moves: AmazonSkuMove[] = []
  let refusal: string | null = null
  // A row this publication sends nothing for never moves (`sentProducts`).
  try { moves = amazonSkuMoves({ ...facts, products: sentProducts(facts) }, amazonSellerSkus(facts)) }
  catch (error) { refusal = error instanceof Error ? error.message : String(error) }
  const marketplaceId = moves.length ? await configuredAmazonMarketplaceId(facts.scope.marketplace).catch(() => null) : null
  return { marketplaceId: marketplaceId ?? null, moves, refusal }
}

/**
 * The catalogue a row was resolved against: its own category's (`resolveBatch` `catalogues`, keyed by the channel category,
 * `''` = none), as one family can mix product types; else the batch's one `catalogue`.
 */
const rowCatalogue = (result: Pick<ResolveBatchResult, 'catalogue' | 'catalogues'> | undefined, row: Pick<ResolvedProduct, 'category'> | undefined) =>
  result?.catalogues?.[row?.category.channelCategoryId ?? ''] ?? result?.catalogue ?? null

/** Sources whose values the Amazon builder does not take from the sheet cells (price, stock, photos, channel reads). */
const NOT_FROM_CELLS = ['Pricing', 'Inventory', 'Media', 'Product media', 'Channel-reported data']

/**
 * `inactiveProductIds` (New listings, ND1 A, Owner 2026-10-04): the NEW rows created Inactive — sent WITHOUT this
 * market's offer (no `purchasable_offer`, no merchant quantity; an FBA row keeps only its fulfilment channel code, never
 * a quantity). Their price is still checked, so Resume can put the offer back. The settle step marks them as a paused
 * Amazon row once Amazon accepts them (studio-publication-settle.ts).
 *
 * A row this publication sends nothing for (`facts.unsent`, Owner 2026-10-19: a row being deleted, a deleted row left Not
 * listed, …) is not built: no message, so no price, fulfilment or photo refusal of its own, and it is not an included
 * variant of the family's projection. The family keeps its theme and relationships: the projection is still made for the
 * whole family, and every sent row names its parent's seller SKU.
 */
export async function prepareAmazonPublication(facts: PublicationFacts, options: { fullProductIds?: ReadonlySet<string>; inactiveProductIds?: ReadonlySet<string> } = {}): Promise<AmazonPublication> {
  const { scope, parent, products: included, listings, resolved } = facts
  const products = sentProducts(facts)
  const marketplaceId = await configuredAmazonMarketplaceId(scope.marketplace)
  if (!marketplaceId) throw new Error('The Amazon marketplace identifier is unavailable.')
  const sellerId = await getAmazonSellerId(scope.accountId)
  if (!products.length) return { kind: 'amazon', sellerId, marketplaceId, products: [], feed: { header: { sellerId, version: '2.0' }, messages: [] } }
  const service = new AmazonFlatFileService(prisma, new CategorySchemaService(prisma, new AmazonService()))
  const rootListing = listings.find(l => l.productId === parent.id)
  // Images rebuild P2e — a family on the media plan: new listings take their slots from the plan's Amazon layout; an
  // existing listing sends no image attributes here (the Amazon photo review owns them), so the two paths never collide.
  const planMedia = await isOnMediaPlan(parent.id)
    ? await mediaLayoutFor({ productId: parent.id, channel: 'AMAZON', marketplace: scope.marketplace, accountId: scope.accountId, includedIds: products.map(p => p.id) }) : null
  if (planMedia && planMedia.layout.channel !== 'AMAZON') throw new Error('This product\'s photo plan changed. Review again.')
  const planLayout = planMedia?.layout as (AmazonMediaLayout & { channel: 'AMAZON' }) | undefined
  // Owner 2026-10-05 — Amazon keeps ONE photo set per product: images belong to the ASIN in every market, whatever SKU sends
  // them (Listings API FAQ). An alias row on its Main listing's product page (`followsMainListingPhotos`, the one rule: its
  // ASIN is the Main row's; with none yet, its alias root row's is the Main root row's, or the root has none) never sends
  // photos of its own. A NEW row, or one whose Main listing is not live, is sent the
  // Main listing's photos (its Images draft, else its Product media, else the Shared photos), so the photos its cell shows
  // reach Amazon. A row whose Main listing is live sends no image attribute: the page already shows the Main listing's,
  // a second send is only a second contribution to it (and its ~48 h image processing), and leaving the roots out removes
  // nothing (a Partial update sends only what it names; a Full update never manages image roots, `managedRoots` below).
  // An alias row on its own ASIN (another product page) keeps its own photos, as before.
  const aliasKey = planMedia ? '' : facts.destination.aliasKey ?? ''
  const mains = aliasKey ? await prisma.channelListing.findMany({ where: { productId: { in: [parent.id, ...products.map(p => p.id)] }, channel: 'AMAZON',
    marketplace: scope.marketplace, channelConnectionId: scope.accountId, aliasKey: '' }, select: { id: true, productId: true, version: true, externalListingId: true, isPublished: true, platformAttributes: true } }) : []
  const mainOf = (productId: string) => mains.find(l => l.productId === productId)
  const followsMain = (productId: string) => !!aliasKey && followsMainListingPhotos({ channel: 'AMAZON', aliasKey,
    asin: listings.find(l => l.productId === productId)?.externalListingId, mainAsin: mainOf(productId)?.externalListingId,
    aliasRootAsin: rootListing?.externalListingId, mainRootAsin: mainOf(parent.id)?.externalListingId })
  const mainLive = (productId: string) => !!mainOf(productId)?.externalListingId?.trim() && mainOf(productId)!.isPublished
  const mainRoot = mainOf(parent.id)
  const mainGallery = mainRoot && products.some(p => followsMain(p.id)) && object(mainRoot.platformAttributes)._amazonMediaWorkspace
    ? await readAmazonMedia({ ...facts.destination, aliasKey: '', productId: parent.id, listing: { id: mainRoot.id, productId: parent.id, aliasKey: '', version: mainRoot.version } }) : null
  // This destination's own Images draft: the Main listing's, or an alias's on its own ASIN.
  const gallery = !planMedia && object(rootListing?.platformAttributes)._amazonMediaWorkspace && rootListing && products.some(p => !followsMain(p.id))
    ? await readAmazonMedia({ ...facts.destination, productId: parent.id, listing: { id: rootListing.id, productId: parent.id, aliasKey: rootListing.aliasKey, version: rootListing.version } }) : null
  // Shared stock — each product's ledger: its own warehouses, or the pool it sells from.
  const ledgers = await loadSyncLedgers(prisma, products.map(p => p.id))
  const saleWindows = await readSaleWindows(prisma as never, listings.filter(l => !l.externalListingId).map(l => l.id))
  const sellerSkus = amazonSellerSkus(facts)
  const moves = amazonSkuMoves({ ...facts, products }, sellerSkus)
  const moveOf = (productId: string) => moves.find(move => move.productId === productId)
  const issues: StudioPublishIssue[] = []
  let projection: ReturnType<typeof resolveVariationProjection> | undefined
  let variationInput: Awaited<ReturnType<typeof loadStoredVariationProjection>>['input'] | undefined
  if (included.length > 1 || included.some(product => product.id !== parent.id)) {
    const stored = await loadStoredVariationProjection({ productId: parent.id, channel: scope.channel, market: scope.marketplace, accountId: scope.accountId, aliasKey: facts.destination.aliasKey ?? '' })
    variationInput = stored.input
    variationInput.family.variants = variationInput.family.variants?.map(v => {
      const row = resolved[0]?.products.find(p => p.productId === v.id)
      const cells = row?.cells ?? {}
      // A family can mix product types: each variant's axis field is its own type's.
      const catalogue = rowCatalogue(resolved[0], row)
      const axisValues = { ...v.axisValues }
      for (const axis of stored.cell.axes.filter(a => a.included)) {
        const field = catalogue?.fields.find(f => f.sheetKey === axis.axisKey || f.fieldKey === axis.target)
        const value = field ? cells[field.fieldKey]?.value : undefined
        if (value !== undefined) axisValues[axis.familyKey] = value == null ? '' : String(value)
      }
      // Only a variant this publication sends is included: a held one's empty axis value blocks nothing.
      return { ...v, axisValues, included: products.some(p => p.id === v.id) }
    })
    projection = resolveVariationProjection(variationInput)
    const errors = variationReadinessItems(projection, `AMAZON ${scope.marketplace}`).filter(i => i.severity === 'error')
    // Owner 2026-10-17/19 — the family's variation checks block only what carries the family's shape (every create, a
    // Full update, a change of the theme or relationship: field `variation_theme`); a Partial update of its live rows'
    // other attributes still goes.
    for (const item of errors) issues.push({ severity: 'error', field: 'variation_theme', message: item.message })
    if (!projection.theme && !errors.length) issues.push({ severity: 'error', field: 'variation_theme', message: 'Set the Amazon variation theme in Information before publishing.' })
  }
  const feed: AmazonPublication['feed'] = { header: {}, messages: [] }
  const full: NonNullable<AmazonPublication['full']> = {}
  // Round 6 — the currency this publication sends its prices in (the destination market's): a follower is sent its rule's
  // price only in the master currency, never the master number into another currency (`listingSendPrice`).
  const marketCur = currencyCode(facts.destination.currency)
  const exclusionsFor = pushExclusionsCache()
  // CHMAP M7 (B2) — the row builder's own maps know five markets and fall back to Italy; give it this market's own.
  const market = { marketplaceId, languageTag: facts.languages[0] ? languageTag(facts.languages[0], scope.marketplace) : '' }
  // Owner 2026-10-19 (option A) — a SKU this builder cannot build is left out by its own problem (no field: every change of
  // it), and the others are built; a live SKU's problem with one part (its price, its photos, its text) is named on that
  // part and the rest of its message is built.
  const unbuilt = new Set<string>()
  for (const product of products) try {
    const listing = listings.find(l => l.productId === product.id)
    const data = resolved[0]?.products.find(p => p.productId === product.id)
    if (!data) throw new Error(`${product.sku} could not be resolved.`)
    // A family can mix product types: the row is judged against the catalogue of its own category, the one resolveBatch
    // resolved it against — never the first row's.
    const own = rowCatalogue(resolved[0], data)
    const ledger = ledgers.get(product.id)
    const live = !!listing?.externalListingId && !moveOf(product.id)
    const problem = (field: string, error: unknown) => issues.push({ productId: product.id, sku: product.sku, field, severity: 'error',
      message: withSku(product.sku, error instanceof Error ? error.message : String(error)) })
    // Round 6 — THE send price (`listingSendPrice`): a pin's own price, a follower's rule price from the current master in
    // the master currency, else the price the listing holds. It sent a follower the master price: "master +10%" went live
    // at the master, and Amazon UK was sent the EUR number as pounds. Nothing to send is refused for that SKU, by name: a
    // new SKU is not built; a live one is built without it (only its offer lines need it).
    const send = listingSendPrice(listing ?? NO_LISTING_PRICE_FACTS, { masterPrice: product.basePrice, marketCurrency: marketCur, where: `Amazon ${scope.marketplace}` })
    if (send.price == null && !product.isParent) {
      if (!live) throw new Error(`${product.sku}: ${send.reason}`)
      problem('purchasable_offer', send.reason)
    }
    // Amazon sheet gaps — the quantity is the offer builder's (a new listing, below) or the stock job's: never the row's.
    const current = { ...listing, priceOverride: send.price, quantityOverride: null, quantity: null }
    // `data.category` is resolveBatch's answer for this listing (the #82 rule); the row builder takes it, no second read.
    const row = buildRow({ listing: current, product, marketplace: scope.marketplace, parentSku: sellerSkus.get(parent.id), productType: data.category.channelCategoryId })
    // Condition belongs to its own attribute, not the purchasable_offer object.
    // The legacy row builder can otherwise stringify an attribute envelope here.
    delete row.purchasable_offer__condition_type
    row.purchasable_offer__currency = facts.destination.currency
    row.item_sku = sellerSkus.get(product.id)
    // S10 — a moved row is a create of NEW (whole, with its offer), on the ASIN the live listing is on.
    const move = moveOf(product.id)
    row._isNew = !listing?.externalListingId || !!move
    if (move) { row.external_product_id = move.asin; row.external_product_id_type = 'ASIN' }
    row.record_action = row._isNew ? 'full_update' : 'partial_update'
    if (projection?.theme) row.variation_theme = projection.theme.code
    const activeOffer = listing?.offers.find(o => o.isActive)
    // 2026-09-27 — the ONE rule the sheet cell and the Matrix show (`effectiveFulfilment`): Amazon's reported code and
    // the flat mirror now sit above the product flag, so an FBA listing is never sent as FBM because of that flag.
    const fulfillment = effectiveFulfilment({ activeOfferMethod: activeOffer?.fulfillmentMethod, typed: listing?.fulfillmentMethod,
      platformAttributes: listing?.platformAttributes, productMethod: product.fulfillmentMethod })?.method
      ?? describeAmazonFulfilmentCode(row.fulfillment_availability__fulfillment_channel_code).method ?? undefined
    if (row._isNew && !product.isParent && !fulfillment) throw new Error(`${product.sku}: choose a fulfillment method before publishing.`)
    if (move) move.fba = fulfillment === 'FBA'
    // A live listing's fulfilment root is the offer lane's (never a code from here, never AMAZON_<region>): see below.
    delete row.fulfillment_availability__fulfillment_channel_code
    const rowPhotos = () => {
      if (planMedia && planLayout) {
        for (const slot of amazonImageSlots) delete row[slot.attribute]
        if (row._isNew) {
          const errors = planLayout.checks.filter(c => c.severity === 'error').map(c => c.message)
          if (errors.length) throw new Error(`${product.sku}: ${errors.join('; ')}`)
          // The main product of a family whose photos all belong to a colour has none of its own: it shows the first size's main photo.
          const first = product.id === parent.id ? planLayout.items.find(item => item.slots.MAIN)?.slots.MAIN : undefined
          const slots = amazonSlotsFor(planLayout, product.id) ?? (first ? { MAIN: first } : null)
          if (!slots?.MAIN) throw new Error(`${product.sku}: choose a main photo on the Media page before publishing.`)
          for (const slot of amazonImageSlots) { const id = slots[slot.code as keyof typeof slots]; if (id) row[slot.attribute] = planMedia.url(id) }
        }
      } else if (followsMain(product.id) && !row._isNew && mainLive(product.id)) {
        // An alias offer Amazon holds, on the live Main listing's product page: no image attribute (above).
        for (const slot of amazonImageSlots) delete row[slot.attribute]
      } else if (followsMain(product.id)) {
        // The Main listing's photos (above): its Images draft for its row of this product, else its Product media.
        for (const slot of amazonImageSlots) delete row[slot.attribute]
        const main = mainOf(product.id)
        if (mainGallery) {
          const { desired, problems } = desiredAmazonImages(mainGallery, main?.id ?? '')
          if (problems.length) throw new Error(`${product.sku}: ${problems.join('; ')} (on the Main listing)`)
          if (!desired.MAIN) throw new Error(`${product.sku}: choose a main image in Images on the Main listing before publishing.`)
          for (const slot of amazonImageSlots) if (desired[slot.code]) row[slot.attribute] = desired[slot.code]
        } else {
          const images = publicationImages(facts, product, main ?? null)
          if (!images.length) throw new Error(`${product.sku}: add a product image on the Main listing before publishing.`)
          if (images.length > 9) throw new Error(`${product.sku}: choose at most nine images for the Amazon product gallery on the Main listing.`)
          row.main_product_image_locator = images[0]
          for (let i = 1; i < images.length; i++) row[`other_product_image_locator_${i}`] = images[i]
        }
      } else if (gallery && listing) {
        const { desired, problems } = desiredAmazonImages(gallery, listing.id)
        if (problems.length) throw new Error(`${product.sku}: ${problems.join('; ')}`)
        if (!desired.MAIN) throw new Error(`${product.sku}: choose a main image in Images before publishing.`)
        for (const slot of amazonImageSlots) {
          delete row[slot.attribute]
          if (desired[slot.code]) row[slot.attribute] = desired[slot.code]
        }
      } else if (row._isNew || object(listing?.platformAttributes)._productMediaLocales) {
        const images = publicationImages(facts, product)
        if (!images.length) throw new Error(`${product.sku}: add a product image before publishing.`)
        if (images.length > 9) throw new Error(`${product.sku}: choose at most nine images for the Amazon product gallery.`)
        row.main_product_image_locator = images[0]
        for (let i = 1; i < images.length; i++) row[`other_product_image_locator_${i}`] = images[i]
      } else {
        // A partial content update has no gallery edit to publish. The shared
        // asset library can include several colours and is not a selected gallery.
        for (const slot of amazonImageSlots) delete row[slot.attribute]
      }
    }
    // A live row whose photos cannot be built sends none from here (its photo lines are left out by the problem).
    try { rowPhotos() } catch (error) {
      if (row._isNew) throw error
      for (const slot of amazonImageSlots) delete row[slot.attribute]
      problem('photos', error)
    }
    const hints = await service.getFeedSchemaHints(scope.marketplace, String(row.product_type))
    const legacy = service.buildJsonFeedBody([row as any], scope.marketplace, sellerId, COCKPIT_EXPANDED_FIELDS, market.languageTag ? { ...hints, market } : hints)
    const spec = await loadAmazonSpec(scope.marketplace, String(row.product_type), scope.accountId)
    // CHMAP M4 — fields the Owner chose not to send in the ACTIVE mapping version are left out (an omission is never a clear).
    const excluded = await exclusionsFor('AMAZON', scope.marketplace, String(row.product_type))
    const excludedRoots = amazonExcludedRoots(excluded)
    const base = JSON.parse(legacy)
    const cells = data.cells as Record<string, ResolvedCell>
    const values = Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, cell.value]))
    for (const axis of projection?.axes.filter(a => a.included) ?? []) {
      const variant = variationInput?.family.variants?.find(v => v.id === product.id)
      if (variant && axis.target) values[axis.target] = variant.axisValues[axis.familyKey]
    }
    // Preserve the owning pricing/inventory/media builder; serialize the other
    // saved listing settings with their schema paths, including policies.
    const ownedKeys = new Set(own?.fields.filter(f => f.sourceOwner && !['Pricing', 'Inventory', 'Media', 'Product media', 'Channel-reported data'].includes(f.sourceOwner.label)).map(f => f.fieldKey))
    // RRP is a saved pricing fact; serialize it without changing selling prices.
    for (const field of spec.fields.filter(f => f.attribute === 'list_price')) ownedKeys.add(field.key)
    const owned = attributesFromCells(spec, Object.fromEntries(Object.entries(values).filter(([key]) => ownedKeys.has(key))))
    // The family shape is not a saved cell: the shared variation resolver is authoritative (`shapeAmazonStudioAttributes`).
    delete owned.child_parent_sku_relationship
    delete owned.variation_theme
    Object.assign(base.messages[0].attributes, owned)
    // 2026-10-03 — every family row carries its relationship and the theme (the parent's spelling, normalised as the legacy
    // builder normalises it); every row, standalone included, drops a `marketplace_id` the schema does not declare.
    const family: AmazonFamilyRow | null = projection?.theme ? { theme: normalizeVariationTheme(projection.theme.code, hints.enumCodeMap?.variation_theme ?? {}),
      ...(product.id === parent.id ? { role: 'parent' as const } : { role: 'child' as const, parentSku: sellerSkus.get(parent.id)! }) } : null
    base.messages[0].attributes = shapeAmazonStudioAttributes(spec, base.messages[0].attributes, family, { familyMember: !!(product.isParent || product.parentId) })
    const mappedCells = Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, { ...cell, value: values[key] }]))
    const catalogue = own && excludedRoots.size ? { ...own, fields: own.fields.filter(f => !excludedRoots.has(amazonRootOf(f.fieldKey))) } : own
    const mapped = applyResolvedMappingToAmazonFeed(JSON.stringify(base), { ...resolved[0], catalogue, products: [{ ...data, cells: mappedCells }] }, spec)
    const envelope = JSON.parse(mapped)
    const message = envelope.messages[0]
    // A live row without a send price (its problem is named above) carries no offer from here: never the row builder's
    // fallback (the master number, in another currency).
    if (send.price == null && !product.isParent) {
      if (message.attributes) delete message.attributes.purchasable_offer
      if (message.patches) message.patches = message.patches.filter((p: any) => p.path !== '/attributes/purchasable_offer')
    }
    // S10 — NEW goes on the live listing's ASIN, whatever the product ID cell says (a barcode would let Amazon pick).
    if (move && message.attributes) {
      delete message.attributes.externally_assigned_product_identifier
      message.attributes.merchant_suggested_asin = [{ value: move.asin, marketplace_id: marketplaceId }]
    }
    // Amazon sheet gaps — a new listing's two offer roots from the one builder, over whatever the row and the mapping
    // wrote (an old sheet value in `overrideData` never leaks into them). A parent has none.
    if (row._isNew && message.attributes) {
      const roots = await newListingOfferRoots({ sku: String(row.item_sku), product, listing, ledger, method: fulfillment, sendPrice: send.price,
        saleWindow: listing ? saleWindows.get(listing.id) ?? null : null, marketplace: scope.marketplace, marketplaceId, currency: facts.destination.currency, accountId: scope.accountId,
        inactive: !!options.inactiveProductIds?.has(product.id) })
      for (const [root, value] of Object.entries(roots)) {
        if (value) message.attributes[root] = value
        else delete message.attributes[root]
      }
    }
    // The content resolver owns every supported language, including reviewed pins. Unreviewed machine text is named on its
    // own field (a create of this SKU, or that text line, is left out by it); the message is built as it reads.
    const contentInput = { product: product as any, parent: product.id === parent.id ? null : parent as any, listing, marketplace: scope.marketplace, marketplaceId }
    let content: Record<string, any[]>
    try { content = await buildAmazonContentAttributes(contentInput) } catch (error) {
      if (!(error instanceof ContentReviewRequired)) throw error
      // The same shape (and key order) as the review's own content problem, so the review lists it once.
      for (const issue of error.issues) issues.push({ productId: product.id, sku: product.sku, field: issue.field, message: issue.message, severity: 'error' })
      content = buildAmazonContentEntries(await resolvePublishContent(contentInput), contentInput)
    }
    if (message.attributes) {
      for (const key of CONTENT_ROOTS) delete message.attributes[key]
      Object.assign(message.attributes, content)
    } else {
      const contentKeys = new Set(CONTENT_ROOTS.map(k => `/attributes/${k}`))
      message.patches = [...(message.patches ?? []).filter((p: any) => !contentKeys.has(p.path)),
        ...Object.entries(content).map(([key, value]) => ({ op: 'replace', path: `/attributes/${key}`, value }))]
    }
    for (const root of excludedRoots) {
      if (message.attributes) delete message.attributes[root]
      if (message.patches) message.patches = message.patches.filter((p: any) => p.path !== `/attributes/${root}`)
    }
    if (options.fullProductIds?.has(product.id) && listing?.externalListingId && !move) {
      const fields = (own?.fields ?? []) as Array<{ fieldKey: string; sourceOwner?: { label: string } | null }>
      const mapped = new Set(fields.filter(f => !f.sourceOwner || !NOT_FROM_CELLS.includes(f.sourceOwner.label))
        .filter(f => cells[f.fieldKey]?.status === 'mapped').map(f => amazonRootOf(f.fieldKey)))
      const schemaRoots = new Set(Object.keys(object(spec.validationSchema?.properties)))
      full[product.id] = { managedRoots: [...mapped].filter(root => schemaRoots.has(root) && !excludedRoots.has(root) && !OUT_OF_SCOPE_ROOTS.has(root)
        && !STRUCTURE_ROOTS.has(root) && !(CONTENT_ROOTS as readonly string[]).includes(root) && !amazonImageSlots.some(slot => slot.attribute === root)).sort() }
    }
    feed.header = envelope.header
    feed.messages.push({ ...message, messageId: feed.messages.length + 1 })
  } catch (error) {
    unbuilt.add(product.id)
    delete full[product.id]
    issues.push({ productId: product.id, sku: product.sku, severity: 'error', message: withSku(product.sku, error instanceof Error ? error.message : String(error)) })
  }
  const built = products.filter(product => !unbuilt.has(product.id))
  const kept = moves.filter(move => !unbuilt.has(move.productId))
  return { kind: 'amazon', sellerId, marketplaceId, feed, products: built.map(product => ({ productId: product.id, sku: sellerSkus.get(product.id)! })),
    ...(Object.keys(full).length ? { full } : {}), ...(kept.length ? { moves: kept } : {}), ...(issues.length ? { issues } : {}) }
}

/** A builder's sentence with its SKU in front, once ("GALE-M: choose a fulfillment method…"). */
const withSku = (sku: string, message: string) => message.startsWith(`${sku}:`) || message.startsWith(`${sku} `) ? message : `${sku}: ${message}`

type PublicationListing = PublicationFacts['listings'][number]
type PublicationProduct = PublicationFacts['products'][number]

/**
 * Amazon sheet gaps (bug 3) — THE quantity a new listing is created with: the stock job's rule (`amazonSendQuantity`:
 * FBA → none, the committed or resolved number, the routed oversell clamp, the EU shared-quantity guard), never the
 * buffer taken off a pin nor stock routed to another market. Publish refuses any paused listing but a still-draft, whose
 * pause only keeps it inert until this send, so the pause does not hold its quantity here.
 */
async function newListingQuantity(input: { sku: string; product: PublicationProduct; listing: PublicationListing | undefined; ledger: ProductLedger | undefined;
  marketplace: string; accountId: string }): Promise<SendQuantity> {
  const { product, listing } = input
  const [fbaStock, policies] = await Promise.all([
    prisma.stockLevel.aggregate({ where: { productId: product.id, location: { code: 'AMAZON-EU-FBA' } }, _sum: { quantity: true } }),
    loadChannelPolicies(prisma as never),
  ])
  let euRows: Awaited<ReturnType<typeof readEuIntentRows>> | null = null, euRowsError: string | null = null
  if (AMAZON_EU_SHARED_MARKETS.has(input.marketplace.toUpperCase())) {
    try { euRows = await readEuIntentRows(prisma, product.id, input.sku) } catch (error) { euRowsError = error instanceof Error ? error.message : String(error) }
  }
  return amazonSendQuantity({ sku: input.sku, listing: listing ? { ...listing, syncPaused: false } : null, marketplace: input.marketplace,
    product: { id: product.id, fulfillmentMethod: product.fulfillmentMethod ?? null }, ledger: input.ledger,
    evidence: { fbaStockQty: fbaStock._sum.quantity ?? null, hasActiveFbaOffer: !!listing?.offers.some(o => o.isActive && o.fulfillmentMethod === 'FBA') },
    channelPolicy: policyFor(policies, 'AMAZON', input.marketplace, input.accountId), euRows, euRowsError })
}

/**
 * A new listing's `purchasable_offer` and `fulfillment_availability` (null = leave the root out), from the one builder:
 * the send price inside the product's floor and ceiling and Amazon's minimum and maximum, Nexus's sale with both dates,
 * the offer settings Nexus holds, and the stock job's quantity. FBA evidence on a listing set to FBM is refused by
 * name — never re-coded, never sent a merchant quantity.
 */
async function newListingOfferRoots(input: { sku: string; product: PublicationProduct; listing: PublicationListing | undefined; ledger: ProductLedger | undefined;
  method: 'FBA' | 'FBM' | undefined; sendPrice: number | null; saleWindow: SaleWindow | null; marketplace: string; marketplaceId: string; currency: string; accountId: string
  /** New listings (ND1 A): created without this market's offer. */
  inactive?: boolean }) {
  if (input.product.isParent) return { purchasable_offer: null, fulfillment_availability: null }
  const facts = readAmazonOfferFacts({ ...(input.listing ?? {}), marketplace: input.marketplace, saleWindow: input.saleWindow }, 'publish', { followPrice: input.sendPrice })
  const sale = facts.values.sale?.start && facts.values.sale.end ? facts.values.sale.price : null
  const priceRefusal = input.sendPrice == null ? null
    : priceBoundsRefusal({ price: input.sendPrice, bounds: priceBoundsOf(input.product), channel: 'Amazon', sku: input.sku, currency: currencyCode(input.currency), masterCurrency: masterCurrency() })
      ?? amazonSellerBoundsRefusal({ price: input.sendPrice, salePrice: sale, min: facts.values.minimum_seller_allowed_price, max: facts.values.maximum_seller_allowed_price, sku: input.sku })
  if (priceRefusal) throw new Error(priceRefusal)
  const fbaCode = async () => `AMAZON_${({ eu: 'EU', na: 'NA', fe: 'JP' } as const)[await getAmazonRegion(input.accountId)]}`
  // New listings (ND1 A, Owner 2026-10-04) — Inactive: no offer in this market and no merchant quantity (never 0 as a
  // pause: Amazon EU keeps one quantity for every EU market). An FBA row keeps its channel code only, never a quantity.
  if (input.inactive) {
    if (input.method !== 'FBA' && facts.fbaByCode)
      throw new Error(`${input.sku}: Amazon fulfils this product (FBA), but this listing is set to FBM. Choose FBA for it before publishing.`)
    return { purchasable_offer: null, fulfillment_availability: input.method === 'FBA'
      ? amazonFulfillmentAvailability({ facts, fba: true, live: false, fbaCode: await fbaCode() }) : null }
  }
  const quantity = await newListingQuantity(input)
  if (input.method !== 'FBA' && (quantity.fba || facts.fbaByCode))
    throw new Error(`${input.sku}: Amazon fulfils this product (FBA), but this listing is set to FBM. Nexus never sends it a merchant quantity: choose FBA for it, or move its stock out of FBA, before publishing.`)
  if (input.method !== 'FBA' && quantity.quantity == null) throw new Error(`${input.sku}: ${quantity.refusal ?? 'No quantity was worked out for this listing.'}`)
  const fbaCodeValue = await fbaCode()
  const fulfilment = amazonFulfillmentAvailability({ facts, fba: input.method === 'FBA', live: false, quantity: input.method === 'FBA' ? undefined : quantity.quantity, fbaCode: fbaCodeValue })
  if (!fulfilment) {
    const kept = facts.fulfilmentCodes.map(describeAmazonFulfilmentCode).find(p => p.readOnlyReason)
    throw new Error(`${input.sku}: ${kept?.readOnlyReason ?? 'its fulfilment could not be built.'}`)
  }
  return { purchasable_offer: amazonPurchasableOffer({ marketplaceId: input.marketplaceId, currency: input.currency, facts, sendPrice: input.sendPrice }), fulfillment_availability: fulfilment }
}

export type AmazonFeedMessage = AmazonPublication['feed']['messages'][number]
export interface AmazonFeedRequest { feedType: string; marketplaceIds: string[]; feed: AmazonPublication['feed'] }

/**
 * Amazon's own dry run (Listings Items VALIDATION_PREVIEW) for each message. The first refusal throws `notSent`: nothing
 * was submitted. `onChecked` is told after each message (a batch keeps its heartbeat with it).
 */
export async function validateAmazonMessages(plan: Pick<AmazonPublication, 'sellerId' | 'marketplaceId'> & { feed: { messages: AmazonFeedMessage[] } },
  accountId: string, onChecked?: () => Promise<unknown> | void) {
  try {
    // FBA boundary first: a merchant quantity for an FBA SKU refuses the whole feed before any preview or upload.
    await assertNoMerchantQuantityForFba(plan.feed, accountId)
    const client = new AmazonSpApiClient({ id: accountId, region: await getAmazonRegion(accountId) })
    for (const message of plan.feed.messages) {
      const checked = await client.validateListing({ sellerId: plan.sellerId, marketplaceId: plan.marketplaceId,
        sku: message.sku, productType: message.productType, requirements: message.requirements,
        ...(message.operationType === 'UPDATE' ? { attributes: message.attributes ?? {} } : { patches: message.patches ?? Object.entries(message.attributes ?? {}).map(([key, value]) => ({ op: 'replace' as const, path: `/attributes/${key}`, value })) }) })
      if (!checked.available || !checked.ok) throw Object.assign(new Error(`${message.sku}: ${checked.available ? checked.errors : 'Amazon validation is unavailable. Nothing was submitted.'}`), { notSent: true })
      await onChecked?.()
    }
  } catch (error) { throw Object.assign(error instanceof Error ? error : new Error(String(error)), { notSent: true }) }
}

/**
 * Upload one JSON_LISTINGS_FEED and create it. `beforeSend` runs first (the publication journal is written before any
 * byte leaves). Anything that fails before `createFeed` throws `notSent`; a `createFeed` failure does not (Amazon may
 * have it). Returns Amazon's feed id.
 */
export async function submitAmazonFeed(plan: { marketplaceId: string; feed: AmazonPublication['feed'] }, accountId: string,
  beforeSend?: (request: AmazonFeedRequest) => Promise<void>) {
  const request: AmazonFeedRequest = { feedType: 'JSON_LISTINGS_FEED', marketplaceIds: [plan.marketplaceId], feed: plan.feed }
  let documentId: string
  let sp: Awaited<ReturnType<typeof getAmazonSpClient>>
  try {
    // The FBA boundary again at the upload itself: a feed shared by several publications (a batch) is checked whole,
    // so no path to `createFeedDocument` can carry a merchant quantity for an FBA SKU.
    await assertNoMerchantQuantityForFba(plan.feed, accountId)
    sp = await getAmazonSpClient(accountId)
    await beforeSend?.(request)
    const document = await sp.callAPI({ operation: 'createFeedDocument', endpoint: 'feeds', body: { contentType: 'application/json; charset=UTF-8' } })
    // gateway-exempt: pre-signed feed document on Amazon's storage; the feed itself goes through the gateway
    const uploaded = await fetch(document.url, { method: 'PUT', headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(plan.feed), signal: AbortSignal.timeout(60_000) })
    if (!uploaded.ok) throw new Error(`Amazon feed upload failed (${uploaded.status}).`)
    documentId = document.feedDocumentId
  } catch (error) { throw Object.assign(error instanceof Error ? error : new Error(String(error)), { notSent: true }) }
  const feed = await sp.callAPI({ operation: 'createFeed', endpoint: 'feeds', body: { feedType: request.feedType, marketplaceIds: request.marketplaceIds, inputFeedDocumentId: documentId } })
  if (typeof object(feed).feedId !== 'string') throw new Error('Amazon did not return a feed identifier. Check submission history before retrying.')
  return feed.feedId as string
}

/** Validate the complete family before submitting its single feed. An acknowledgement is not live status. */
export async function sendAmazonPublication(plan: AmazonPublication, accountId: string, beforeSend?: (request: AmazonFeedRequest) => Promise<void>) {
  await validateAmazonMessages(plan, accountId)
  return submitAmazonFeed(plan, accountId, beforeSend)
}

/** Where one publication's products sit in a feed: the message ids Amazon reports issues against. */
export interface AmazonFeedMessageRef { messageId: number; sku: string }
export interface AmazonFeedReadOptions {
  /** This publication's messages in the feed. Absent: messages 1..n in SKU order (a feed of one publication). */
  messages?: AmazonFeedMessageRef[]
  /** How many messages the feed holds in all. Absent: this publication's own count. */
  feedTotal?: number
}

/** A feed's processing state and report, read once. `text` is null while there is no report document. */
interface AmazonFeedRead { status: string; completedAt: Date | null; text: string | null }

/**
 * Step 6 — several publications of one batch can share a feed; the result sweep settles each of them, one after another
 * in the same tick. A SHARED feed's finished report is read once and kept for a minute, so it costs one getFeed +
 * getFeedDocument per tick, not one per publication. Only a finished read is kept (a finished report never changes);
 * a feed still processing, and a failed read, are never kept. A feed of one publication is read fresh every time.
 */
const FEED_READ_TTL_MS = 60_000
const feedReads = new Map<string, { at: number; read: AmazonFeedRead }>()
const finishedRead = (read: AmazonFeedRead) => read.status === 'CANCELLED' || ((read.status === 'DONE' || read.status === 'FATAL') && read.text != null)

async function readFeedOnce(feedId: string, accountId: string, keep: boolean, now = Date.now()): Promise<AmazonFeedRead> {
  for (const [key, entry] of feedReads) if (now - entry.at > FEED_READ_TTL_MS) feedReads.delete(key)
  const key = `${accountId}\u0000${feedId}`
  const kept = keep ? feedReads.get(key) : undefined
  if (kept) return kept.read
  const read = await (async (): Promise<AmazonFeedRead> => {
    const sp = await getAmazonSpClient(accountId)
    const feed = await sp.callAPI({ operation: 'getFeed', endpoint: 'feeds', path: { feedId } })
    // When Amazon finished processing: the as-of of every issue the report carries (not the time somebody read it).
    const completedAt = typeof feed.processingEndTime === 'string' && !Number.isNaN(Date.parse(feed.processingEndTime)) ? new Date(feed.processingEndTime) : null
    if (feed.processingStatus !== 'DONE' && feed.processingStatus !== 'FATAL') return { status: String(feed.processingStatus), completedAt, text: null }
    if (!feed.resultFeedDocumentId) return { status: String(feed.processingStatus), completedAt, text: null }
    const document = await sp.callAPI({ operation: 'getFeedDocument', endpoint: 'feeds', path: { feedDocumentId: feed.resultFeedDocumentId } })
    // gateway-exempt: pre-signed feed document on Amazon's storage; the feed itself goes through the gateway
    const response = await fetch(document.url, { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) throw new Error(`Amazon processing report is unavailable (${response.status}).`)
    const { decodeReportBytes } = await import('../amazon-flat-file-feed.service.js')
    return { status: String(feed.processingStatus), completedAt, text: decodeReportBytes(Buffer.from(await response.arrayBuffer()), document.compressionAlgorithm) }
  })()
  if (keep && finishedRead(read)) feedReads.set(key, { at: now, read })
  return read
}

/** Test seam: forget every kept feed read. */
export function clearAmazonFeedReads() { feedReads.clear() }

/**
 * PURE. The part of a SHARED feed's report that is about one publication: its own messages' issues, plus any issue
 * that names no message and no SKU (it concerns the whole feed). Null while the report does not cover every message.
 * `everyInvalid` = Amazon refused every message of the feed (a feed-level failure).
 */
export function sharedFeedReport(text: string, skus: string[], messages: AmazonFeedMessageRef[], feedTotal: number): { text: string; everyInvalid: boolean } | null {
  let report: any
  try { report = JSON.parse((text ?? '').trim()) } catch { return null }
  if (!report || !Array.isArray(report.issues) || !Number.isFinite(Number(report.summary?.messagesProcessed))) return null
  if (Number(report.summary.messagesProcessed) !== feedTotal) return null
  const ids = new Set(messages.map(message => message.messageId))
  const own = new Set(skus)
  const issues = report.issues.filter((issue: any) => {
    const messageId = Number(issue?.messageId)
    if (issue?.messageId != null && Number.isSafeInteger(messageId)) return ids.has(messageId)
    if (typeof issue?.sku === 'string' && issue.sku) return own.has(issue.sku)
    return true
  })
  return { text: JSON.stringify({ issues, summary: { messagesProcessed: messages.length } }), everyInvalid: Number(report.summary.messagesInvalid) === feedTotal }
}

/**
 * PURE. One publication's result from a processing report: per SKU, failed or not, with each issue kept apart.
 * Null while the report is not final for every one of its messages.
 */
export async function amazonReportResults(text: string, skus: string[], options: AmazonFeedReadOptions = {}) {
  const messages = options.messages?.length ? options.messages : skus.map((sku, index) => ({ messageId: index + 1, sku }))
  const feedTotal = options.feedTotal ?? messages.length
  const shared = feedTotal > messages.length ? sharedFeedReport(text, skus, messages, feedTotal) : null
  if (feedTotal > messages.length && !shared) return null
  const { parseProcessingReport } = await import('../amazon-flat-file-feed.service.js')
  const report = parseProcessingReport(shared ? shared.text : text, skus, messages)
  if (report.pending || (!report.feedError && skus.some(sku => !report.perSku.some(row => row.sku === sku)))) return null
  if (report.summary.messagesProcessed !== skus.length
    || report.summary.messagesSuccessful + report.summary.messagesWithError !== skus.length) return null
  const submitted = new Set(skus)
  const mappedFailures = report.perSku.filter(row => submitted.has(row.sku) && row.status === 'error').length
  const allMessagesFailed = shared?.everyInvalid === true || report.summary.messagesWithError === skus.length
  if (!allMessagesFailed && mappedFailures !== report.summary.messagesWithError) return null
  return skus.map(sku => {
    const row = report.perSku.find(r => r.sku === sku)
    const failed = allMessagesFailed || row?.status === 'error'
    // Each issue kept apart with its code and the attributes Amazon named, so the result sweep can file them on the
    // exact listing and a sheet row can point at the column (sheet publish parity, step 2).
    const issues: StudioChannelIssue[] = (row?.issues ?? []).map(issue => ({ code: String(issue.code ?? ''), severity: issue.severity, message: issue.message,
      attributeNames: [...(issue.attributeNames ?? [])].map(String) }))
    return { sku, failed, issues, message: row?.issues.map(i => i.message).join('; ') || (failed ? report.feedError : undefined) || 'Amazon processed this product.' }
  })
}

/**
 * Poll with the reviewed account; processing success does not prove storefront visibility. A publication that shares
 * its feed with others of a batch passes its own `messages` and the feed's `feedTotal` (step 6); one without them is
 * read as a feed of its own, messages 1..n, as before.
 */
export async function readAmazonPublication(feedId: string, accountId: string, skus: string[], options: AmazonFeedReadOptions = {}) {
  const shared = (options.feedTotal ?? 0) > (options.messages?.length ?? skus.length)
  const read = await readFeedOnce(feedId, accountId, shared)
  if (!['DONE', 'CANCELLED', 'FATAL'].includes(read.status)) return null
  const { completedAt } = read
  if (read.status === 'CANCELLED') return { failed: true, completedAt, results: skus.map(sku => ({ sku, failed: true, issues: [] as StudioChannelIssue[], message: 'Amazon feed cancelled.' })) }
  if (read.text == null) return null
  const results = await amazonReportResults(read.text, skus, options)
  if (!results) return null
  return { failed: results.every(result => result.failed), completedAt, results }
}
