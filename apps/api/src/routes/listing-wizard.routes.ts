import { marketLanguages } from '../services/pim/market-languages.js'
/**
 * What is left of the old list wizard (its page closed on 29 December 2026): the four doors that other pages use.
 *
 *   GET  /api/listing-wizard/connection-status     which channels are connected, with their markets (Channels › Listing presets)
 *   GET  /api/listing-wizard/product-types         the product types of a channel by a search word (the picker of the product type)
 *   POST /api/listing-wizard/drafts/bulk-delete    throws a listing away that was started there (Products › Not finished)
 *   …    /api/products/:id/…                       the fields, the texts and the bar code state of one product at one place
 *
 * Its planned publishes stand in the list of plans (services/publish-plan/old-plans.ts); nothing makes new ones.
 */

import type { FastifyPluginAsync } from 'fastify'
import prisma from '../db.js'
import { bulkActorOf } from '../services/bulk-action-actor.js'
import { DeleteProductsError, moveProductsToDeleted } from '../services/products/soft-delete-products.service.js'
import { AmazonService } from '../services/marketplaces/amazon.service.js'
import { CategorySchemaService } from '../services/categories/schema-sync.service.js'
import { ProductTypesService } from '../services/listing-wizard/product-types.service.js'
import { SchemaParserService } from '../services/listing-wizard/schema-parser.service.js'
import { writeWizardEvent } from '../services/listing-wizard/telemetry.service.js'
import {
  EbayCategoryService,
  type EbayAspectRich,
} from '../services/ebay-category.service.js'
import { ListingContentService, type ContentField } from '../services/ai/listing-content.service.js'
import { listActiveConnections } from '../services/connection-resolver.service.js'
import { resolveListingCategory } from '../services/pim/mapping/category-mapping.service.js'

const amazonService = new AmazonService()
const categorySchemaService = new CategorySchemaService(
  prisma as any,
  amazonService,
)
const productTypesService = new ProductTypesService(
  prisma as any,
  amazonService,
  categorySchemaService,
)
const schemaParserService = new SchemaParserService(
  prisma as any,
  categorySchemaService,
)
const listingContentService = new ListingContentService()
const ebayCategoryService = new EbayCategoryService()

/** Z.2 — convert eBay's per-category aspect schema into the same
 *  UnionField shape the bulk grid + per-product editor render Amazon
 *  fields with. Mode/dataType/cardinality map to FieldKind:
 *    SELECTION_ONLY        → 'enum'
 *    NUMBER + FREE_TEXT    → 'number'
 *    STRING + FREE_TEXT    → 'text' (or 'longtext' when maxLength > 80)
 *    cardinality MULTI     → 'string_array' (eBay supports multi-value
 *                            aspects for things like Material, Pattern)
 *  Required → required for the active channelKey (we only ever pass a
 *  single channel into this endpoint, so requiredFor has at most one
 *  entry). currentValue seeds from baseAttributes for edit-page
 *  inheritance.
 */
function ebayAspectsToUnionFields(
  aspects: EbayAspectRich[],
  baseAttributes: Record<string, unknown>,
  channelKey: string,
): Array<{
  id: string
  label: string
  description?: string
  kind: string
  required: boolean
  wrapped: boolean
  options?: Array<{ value: string; label: string }>
  defaultValue?: string | number | boolean
  examples?: string[]
  maxLength?: number
  minLength?: number
  unsupportedReason?: string
  maxItems?: number
  requiredFor: string[]
  optionalFor: string[]
  notUsedIn: string[]
  currentValue?: string | number | boolean
  overrides: Record<string, string | number | boolean>
  divergent?: boolean
  variantEligible: boolean
}> {
  return aspects.map((a) => {
    const id = aspectIdFromName(a.name)
    let kind: string
    if (a.cardinality === 'MULTI' && a.dataType === 'STRING') {
      kind = 'string_array'
    } else if (a.mode === 'SELECTION_ONLY' && a.values.length > 0) {
      kind = 'enum'
    } else if (a.dataType === 'NUMBER') {
      kind = 'number'
    } else if (typeof a.maxLength === 'number' && a.maxLength > 80) {
      kind = 'longtext'
    } else {
      kind = 'text'
    }
    const cur = baseAttributes[id]
    return {
      id,
      label: a.name,
      // English translation shown as the field description when the
      // marketplace language differs from English.
      description: a.englishName ?? undefined,
      kind,
      required: a.required,
      wrapped: false,
      options:
        a.values.length > 0
          ? a.values.map((v) => ({ value: v, label: v }))
          : undefined,
      maxLength: a.maxLength,
      maxItems: a.cardinality === 'MULTI' ? 20 : undefined,
      requiredFor: a.required ? [channelKey] : [],
      optionalFor: a.required ? [] : [channelKey],
      notUsedIn: [],
      currentValue:
        typeof cur === 'string' ||
        typeof cur === 'number' ||
        typeof cur === 'boolean'
          ? cur
          : undefined,
      overrides: {},
      variantEligible: a.variantEligible,
    }
  })
}

/** Convert "Brand Name" → "brand_name" so eBay aspects use the same
 *  shape (snake_case ids) as Amazon attributes. The user-facing label
 *  stays as the localised aspect name. */
function aspectIdFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

interface MarketplaceOption {
  code: string
  label: string
}

interface PlatformStatus {
  platform: 'AMAZON' | 'EBAY' | 'SHOPIFY' | 'WOOCOMMERCE'
  connected: boolean
  reason?: 'not_implemented' | 'no_credentials' | 'inactive' | 'error'
  marketplaces: MarketplaceOption[]
}

const AMAZON_MARKETPLACES: MarketplaceOption[] = [
  { code: 'IT', label: 'Italy' },
  { code: 'DE', label: 'Germany' },
  { code: 'FR', label: 'France' },
  { code: 'ES', label: 'Spain' },
  { code: 'UK', label: 'United Kingdom' },
  { code: 'US', label: 'United States' },
  { code: 'CA', label: 'Canada' },
  { code: 'MX', label: 'Mexico' },
]

const EBAY_MARKETPLACES: MarketplaceOption[] = [
  { code: 'IT', label: 'Italy' },
  { code: 'DE', label: 'Germany' },
  { code: 'FR', label: 'France' },
  { code: 'ES', label: 'Spain' },
  { code: 'UK', label: 'United Kingdom' },
  { code: 'US', label: 'United States' },
]

const listingWizardRoutes: FastifyPluginAsync = async (fastify) => {
  // ── Phase B — Step 1 connection-status surface ────────────────
  // GET /api/listing-wizard/connection-status
  //
  // Which platforms are usable + which marketplaces are valid
  // per platform. Honest about state: Amazon = env-var driven, eBay =
  // ChannelConnection.isActive, Shopify/Woo = not_implemented.
  fastify.get('/listing-wizard/connection-status', async (_request, reply) => {
    try {
      // Amazon: configured if any of the SP-API credential env vars
      // are set. Use the same "isConfigured" check the AmazonService
      // does internally so this stays in sync.
      const amazonConnected = (await amazonService.isConfigured())

      // eBay: any active account counts. MAP.3 — a readiness check is genuinely
      // account-agnostic; it goes through the resolver so "active" means one thing.
      const ebayActive = (await listActiveConnections('EBAY')).length
      const ebayConnected = ebayActive > 0

      const platforms: PlatformStatus[] = [
        {
          platform: 'AMAZON',
          connected: amazonConnected,
          reason: amazonConnected ? undefined : 'no_credentials',
          marketplaces: AMAZON_MARKETPLACES,
        },
        {
          platform: 'EBAY',
          connected: ebayConnected,
          reason: ebayConnected ? undefined : 'inactive',
          marketplaces: EBAY_MARKETPLACES,
        },
        {
          platform: 'SHOPIFY',
          connected: false,
          reason: 'not_implemented',
          marketplaces: [{ code: 'GLOBAL', label: 'Shopify Store' }],
        },
        {
          platform: 'WOOCOMMERCE',
          connected: false,
          reason: 'not_implemented',
          marketplaces: [{ code: 'GLOBAL', label: 'WooCommerce Store' }],
        },
      ]
      return { platforms }
    } catch (err) {
      fastify.log.error(
        { err },
        '[listing-wizard] connection-status failed',
      )
      return reply.code(500).send({
        error: err instanceof Error ? err.message : String(err),
      })
    }
  })

  // ── C.3 — POST /api/listing-wizard/drafts/bulk-delete ─────────
  // Bulk-deletes a mixed batch of drafts. Wizards are soft-deleted
  // (status='DISCARDED' + wizard_discarded telemetry) so the event
  // trail survives. Products go to Deleted (the bin) with their sizes,
  // never past it: "Draft" is a word of Nexus only, such a product can be
  // live on a channel and can have orders. `POST /api/products/bulk-restore`
  // with `deletedProductIds` brings them back. A product with another
  // status than Draft stays and is counted in `productsSkipped`.
  fastify.post<{
    Body: { wizardIds?: string[]; productIds?: string[] }
  }>('/listing-wizard/drafts/bulk-delete', async (request, reply) => {
    const wizardIds = Array.isArray(request.body?.wizardIds)
      ? request.body.wizardIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        )
      : []
    const productIds = Array.isArray(request.body?.productIds)
      ? request.body.productIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        )
      : []
    if (wizardIds.length === 0 && productIds.length === 0) {
      return reply.code(400).send({
        error: 'wizardIds or productIds is required.',
      })
    }
    if (wizardIds.length + productIds.length > 200) {
      return reply.code(400).send({
        error: 'Bulk-delete capped at 200 entries per request.',
      })
    }

    let wizardsDiscarded = 0
    let productsDeleted = 0
    let sizesDeleted = 0
    let productsSkipped = 0
    let deletedProductIds: string[] = []

    if (wizardIds.length > 0) {
      const wizards = await prisma.listingWizard.findMany({
        where: { id: { in: wizardIds }, status: 'DRAFT' },
        select: {
          id: true,
          productId: true,
          currentStep: true,
          createdAt: true,
        },
      })
      // Telemetry first; cascade-on-delete would erase events, but
      // soft-delete preserves them — write before to keep ordering
      // consistent with the per-wizard DELETE handler.
      for (const w of wizards) {
        void writeWizardEvent({
          wizardId: w.id,
          productId: w.productId,
          type: 'wizard_discarded',
          step: w.currentStep,
          durationMs: Math.max(
            0,
            Date.now() - w.createdAt.getTime(),
          ),
          errorContext: {
            fromStep: w.currentStep,
            reason: 'bulk_discard',
          },
        })
      }
      const u = await prisma.listingWizard.updateMany({
        where: { id: { in: wizards.map((w) => w.id) } },
        data: { status: 'DISCARDED', expiresAt: null },
      })
      wizardsDiscarded = u.count
    }

    if (productIds.length > 0) {
      try {
        const deleted = await moveProductsToDeleted(productIds, { withSizes: true, actor: bulkActorOf(request as never), onlyDrafts: true })
        deletedProductIds = deleted.moved
        productsDeleted = deleted.moved.length
        sizesDeleted = deleted.changed - deleted.moved.length
        productsSkipped = deleted.notDrafts
      } catch (error) {
        if (error instanceof DeleteProductsError) return reply.code(error.status).send({ error: error.message, wizardsDiscarded })
        throw error
      }
    }

    return reply.code(200).send({
      success: true,
      wizardsDiscarded,
      productsDeleted,
      sizesDeleted,
      productsSkipped,
      deletedProductIds,
    })
  })

  // ── Step 3 — Product Type picker ──────────────────────────────
  // GET /api/listing-wizard/product-types?channel=AMAZON&marketplace=IT&search=jacket
  //
  // Returns a candidate list. Live SP-API results when configured;
  // bundled fallback otherwise so the picker works pre-keys.
  fastify.get('/listing-wizard/product-types', async (request, reply) => {
    const q = request.query as {
      channel?: string
      marketplace?: string
      search?: string
      refresh?: string
    }
    if (!q.channel) {
      return reply.code(400).send({ error: 'channel is required' })
    }
    try {
      const items = await productTypesService.listProductTypes({
        channel: q.channel,
        marketplace: q.marketplace ?? null,
        search: q.search,
        forceRefresh: q.refresh === '1' || q.refresh === 'true',
      })
      return { items, count: items.length }
    } catch (err) {
      // HH — classify the error so the picker UI can render the
      // right CTA. 'auth_missing' / 'auth_failed' point to Settings;
      // 'upstream' is an eBay outage retry; 'unknown' falls through
      // to a generic message.
      const msg = err instanceof Error ? err.message : String(err)
      let code: 'auth_missing' | 'auth_failed' | 'upstream' | 'unknown' =
        'unknown'
      let httpStatus = 500
      if (
        msg.includes('No eBay credentials') ||
        msg.includes('EBAY_APP_ID')
      ) {
        code = 'auth_missing'
        httpStatus = 502
      } else if (msg.startsWith('auth:') || /\b401\b|\b403\b/.test(msg)) {
        code = 'auth_failed'
        httpStatus = 502
      } else if (
        msg.startsWith('network:') ||
        msg.startsWith('eBay 5') ||
        /\b5\d{2}\b/.test(msg)
      ) {
        code = 'upstream'
        httpStatus = 502
      }
      fastify.log.error({ err, code }, '[listing-wizard] product-types failed')
      return reply.code(httpStatus).send({ error: msg, code })
    }
  })

  // Q.2 — single-channel schema for the product-edit page. Same shape
  // as /listing-wizard/:id/required-fields but scoped to one product +
  // channel + marketplace; baseAttributes seed comes from the existing
  // ChannelListing (title → item_name, description → product_description,
  // bulletPointsOverride → bullet_point JSON, plus everything in
  // platformAttributes.attributes).
  fastify.get<{
    Params: { id: string; channel: string; marketplace: string }
    Querystring: { refresh?: string; all?: string }
  }>(
    '/products/:id/listings/:channel/:marketplace/schema',
    async (request, reply) => {
      const { id, channel, marketplace } = request.params
      const { refresh, all } = request.query

      const product = await prisma.product.findUnique({
        where: { id },
        select: {
          name: true,
          brand: true,
          description: true,
          productType: true,
          bulletPoints: true,
        },
      })
      if (!product) {
        return reply.code(404).send({ error: `Product ${id} not found` })
      }

      const listing = await prisma.channelListing.findFirst({
        where: { productId: id, channel, marketplace },
      })

      // Q.5 — per-listing productType override stored in
      // platformAttributes.productType wins over the master product's
      // productType. Lets sellers list the same product under different
      // Amazon categories per marketplace.
      //
      // IMPORTANT: for eBay the productType IS the numeric eBay category ID
      // (e.g. "15724"). The master product.productType is an Amazon type string
      // (e.g. "OUTERWEAR") which is meaningless to eBay. Never fall back to it
      // for eBay channels or the taxonomy API will return 400 errorId 62005.
      const platformAttrs =
        (listing?.platformAttributes as Record<string, any> | null) ?? null
      const listingProductType =
        platformAttrs && typeof platformAttrs.productType === 'string'
          ? platformAttrs.productType
          : null

      const isEbay = channel.toUpperCase() === 'EBAY'

      // eBay category IDs are always numeric ("15724"). If the stored value is
      // an Amazon type string like "OUTERWEAR" (written before this guard was
      // added), treat it as if no category is set so the taxonomy API is never
      // called with a non-numeric ID (which causes errorId 62005).
      const isValidEbayCategoryId = (v: string) => /^\d+$/.test(v.trim())

      // Amazon: the ONE product-type rule (#82) — this market's listing, else the product's own listings in the
      // region's other markets, else the category mapping, else Product.productType. So a new listing here gets
      // COAT when the product is COAT everywhere else, not its own OUTERWEAR. The GTIN-status route below asks the same.
      const productType = isEbay
        ? (listingProductType && isValidEbayCategoryId(listingProductType)
            ? listingProductType
            : '')
        : channel.toUpperCase() === 'AMAZON'
          ? ((await resolveListingCategory({ productId: id, channel: 'AMAZON', marketplace, platformAttributes: platformAttrs })).channelCategoryId ?? '')
          : (listingProductType || product.productType || '')

      if (!productType) {
        const [msg, code] = isEbay
          ? ['No eBay category set for this listing.', 'no_ebay_category']
          : ['No product type set. Pick one in the Channel Setup above.', 'no_product_type']
        return reply.code(409).send({ error: msg, code })
      }

      // Seed baseAttributes from the existing listing so the editor
      // shows what's currently saved.
      const baseAttributes: Record<string, unknown> = {}
      const storedAttrs =
        platformAttrs && typeof platformAttrs.attributes === 'object'
          ? (platformAttrs.attributes as Record<string, unknown>)
          : {}

      // Unwrap SP-API array-of-objects format → plain primitive.
      // The flat file writes e.g. item_name: [{value:"X", language_tag:"…"}]
      // but schemaParserService expects currentValue to be a Primitive.
      function unwrapSpApiValue(fieldId: string, raw: unknown): string | number | boolean | undefined {
        if (raw === null || raw === undefined) return undefined
        if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return raw
        if (!Array.isArray(raw) || raw.length === 0) return undefined
        const first = raw[0] as Record<string, any>
        if (!first || typeof first !== 'object') return undefined
        if (fieldId === 'purchasable_offer') {
          const price = first?.our_price?.[0]?.schedule?.[0]?.value_with_tax
          return typeof price === 'number' ? price : undefined
        }
        if (fieldId === 'fulfillment_availability') {
          const qty = first?.quantity
          return typeof qty === 'number' ? qty : undefined
        }
        if (fieldId === 'bullet_point') {
          const bullets = (raw as any[])
            .map((el: any) => (typeof el?.value === 'string' ? el.value : null))
            .filter(Boolean) as string[]
          return bullets.length > 0 ? JSON.stringify(bullets) : undefined
        }
        // image_locator_* fields use media_location instead of value
        if (typeof first.media_location === 'string') return first.media_location
        // Generic single-value wrapped: [{value: "...", ...}]
        const v = first.value
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
        return undefined
      }

      for (const [k, v] of Object.entries(storedAttrs)) {
        const unwrapped = unwrapSpApiValue(k, v)
        if (unwrapped !== undefined) baseAttributes[k] = unwrapped
      }
      // Direct listing columns — overwrite only when platformAttributes didn't have the value
      if (listing?.title && baseAttributes['item_name'] === undefined) {
        baseAttributes['item_name'] = listing.title
      }
      if (listing?.description && baseAttributes['product_description'] === undefined) {
        baseAttributes['product_description'] = listing.description
      }
      if (
        Array.isArray(listing?.bulletPointsOverride) &&
        listing!.bulletPointsOverride.length > 0 &&
        baseAttributes['bullet_point'] === undefined
      ) {
        baseAttributes['bullet_point'] = JSON.stringify(listing!.bulletPointsOverride)
      }
      // Master product fallbacks — used when neither platformAttributes nor the
      // listing's direct columns have a value (common for child variant listings
      // where shared content lives on the master product record, not per-variant).
      if (!baseAttributes['item_name'] && product.name) baseAttributes['item_name'] = product.name
      if (!baseAttributes['brand'] && product.brand) baseAttributes['brand'] = product.brand
      if (!baseAttributes['product_description'] && product.description) {
        baseAttributes['product_description'] = product.description
      }
      if (!baseAttributes['bullet_point'] && Array.isArray(product.bulletPoints) && product.bulletPoints.length > 0) {
        baseAttributes['bullet_point'] = JSON.stringify(product.bulletPoints)
      }

      // Z.2 — eBay branch. eBay's per-category aspects are the
      // equivalent of Amazon's CategorySchema; they describe required
      // + recommended fields with data types and enum values, which
      // we adapt into the same UnionField/UnionManifest shape so the
      // frontend renders eBay tabs with the same editor it uses for
      // Amazon.
      const upperChannel = channel.toUpperCase()
      if (upperChannel === 'EBAY') {
        try {
          // GG.1 — fetch aspects + condition policy in parallel; the
          // condition is a synthesized field on top of the per-category
          // aspect schema so the user gets a category-correct dropdown.
          const marketplaceId = `EBAY_${marketplace.toUpperCase()}`
          const [aspects, conditions] = await Promise.all([
            ebayCategoryService.getCategoryAspectsRich(
              productType,
              marketplace,
              {
                forceRefresh: refresh === '1' || refresh === 'true',
                throwOnError: true,
              },
            ),
            ebayCategoryService
              .getItemConditionPolicies(productType, marketplaceId)
              .catch(() => []),
          ])
          const channelKey = `${upperChannel}:${marketplace.toUpperCase()}`

          // Universal eBay listing fields — always required regardless of
          // category. The taxonomy API never returns these; they map to
          // ChannelListing columns via the same fieldId→column aliases that
          // the Amazon editor uses (item_name→title, etc.) so the existing
          // flush() save path works unchanged.
          const ebayBaseField = (
            id: string,
            label: string,
            kind: string,
            opts: { required?: boolean; maxLength?: number; maxItems?: number } = {},
          ) => ({
            id,
            label,
            kind,
            required: opts.required ?? true,
            wrapped: false,
            maxLength: opts.maxLength,
            maxItems: opts.maxItems,
            requiredFor: (opts.required ?? true) ? [channelKey] : [],
            optionalFor: (opts.required ?? true) ? [] : [channelKey],
            notUsedIn: [],
            currentValue: (() => {
              const v = baseAttributes[id]
              return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
                ? v : undefined
            })(),
            overrides: {},
            variantEligible: false,
          })

          const baseFields = [
            ebayBaseField('item_name', 'Title', 'text', { maxLength: 80 }),
            ebayBaseField('product_description', 'Description', 'longtext'),
            ebayBaseField('bullet_point', 'Key features (bullet points)', 'string_array', {
              required: false,
              maxItems: 5,
            }),
          ]

          const aspectFields = ebayAspectsToUnionFields(
            aspects,
            baseAttributes,
            channelKey,
          )
          const conditionField =
            conditions.length > 0
              ? [
                  {
                    id: 'condition',
                    label: 'Condition',
                    kind: 'enum',
                    required: true,
                    wrapped: false,
                    options: conditions.map((c) => ({
                      value: c.conditionId,
                      label: c.conditionDescription,
                    })),
                    requiredFor: [channelKey],
                    optionalFor: [],
                    notUsedIn: [],
                    currentValue:
                      typeof baseAttributes['condition'] === 'string' ||
                      typeof baseAttributes['condition'] === 'number'
                        ? (baseAttributes['condition'] as string | number)
                        : undefined,
                    overrides: {},
                    variantEligible: false,
                  },
                ]
              : []

          // Deduplicate: if an aspect happens to have the same id as a base
          // field (rare but possible), the base field wins.
          const baseIds = new Set(baseFields.map((f) => f.id))
          const filteredAspects = aspectFields.filter((f) => !baseIds.has(f.id))

          const fields = [...baseFields, ...conditionField, ...filteredAspects]
          return {
            channels: [
              { platform: upperChannel, marketplace, productType },
            ],
            schemaVersionByChannel: {
              [channelKey]: 'ebay-aspects-v1',
            },
            fetchedAtByChannel: {
              [channelKey]: new Date().toISOString(),
            },
            fields,
            channelsMissingSchema: aspects.length === 0
              ? [
                  {
                    channelKey,
                    reason: 'fetch_failed',
                    detail:
                      'eBay returned no aspects for this category. Either link an eBay account in /settings/channels (preferred) or set real EBAY_APP_ID + EBAY_CERT_ID env vars, and confirm the categoryId is a leaf node for this marketplace.',
                  },
                ]
              : [],
            variations: [],
            optionalFieldCount: fields.filter(
              (f) => !f.requiredFor.includes(channelKey),
            ).length,
            includesAllOptional: true,
          }
        } catch (err) {
          // HH — same error classification as the product-types route
          // so the wizard's Step 4 surfaces a Connect-eBay CTA on auth
          // problems instead of a blank manifest.
          const msg = err instanceof Error ? err.message : String(err)
          let code:
            | 'auth_missing'
            | 'auth_failed'
            | 'upstream'
            | 'unknown' = 'unknown'
          let httpStatus = 500
          if (
            msg.includes('No eBay credentials') ||
            msg.includes('EBAY_APP_ID')
          ) {
            code = 'auth_missing'
            httpStatus = 502
          } else if (msg.startsWith('auth:') || /\b401\b|\b403\b/.test(msg)) {
            code = 'auth_failed'
            httpStatus = 502
          } else if (
            msg.startsWith('network:') ||
            msg.startsWith('eBay 5') ||
            /\b5\d{2}\b/.test(msg)
          ) {
            code = 'upstream'
            httpStatus = 502
          }
          fastify.log.error(
            { err, code },
            '[products/listings/schema EBAY] failed',
          )
          return reply.code(httpStatus).send({ error: msg, code })
        }
      }

      try {
        const manifest = await schemaParserService.getMultiChannelRequiredFields({
          channels: [{ platform: channel, marketplace }],
          productTypeByChannel: {
            [`${channel.toUpperCase()}:${marketplace.toUpperCase()}`]: productType,
          },
          fallbackProductType: productType,
          product: {
            name: product.name,
            brand: product.brand,
            description: product.description,
            productType: product.productType,
          },
          baseAttributes,
          overridesByChannel: {},
          productId: id,
          includeAllOptional: all === '1' || all === 'true',
          forceRefresh: refresh === '1' || refresh === 'true',
        })
        return manifest
      } catch (err) {
        fastify.log.error(
          { err },
          '[products/listings/schema] failed',
        )
        const msg = err instanceof Error ? err.message : String(err)
        const isAuth = /SP-API not configured|credentials|auth/i.test(msg)
        return reply.code(isAuth ? 503 : 500).send({ error: msg })
      }
    },
  )

  // Q.9 — product-scoped content generation for the edit page.
  // Mirrors /listing-wizard/:id/generate-content but takes the
  // (productId, channel, marketplace) tuple directly so the
  // ChannelFieldEditor's Translate button has a place to call.
  // Response shape matches the wizard endpoint for frontend reuse:
  //   { groups: [{ result, channelKeys, ... }], byChannel: {...} }
  fastify.post<{
    Params: { id: string }
    Body: {
      fields?: string[]
      channel?: string
      marketplace?: string
      variant?: number
    }
  }>(
    '/products/:id/generate-content',
    {
      // NN.11 — same per-route cap as the wizard's generate-content
      // endpoint. AI calls cost real money; 30/min/IP is generous
      // for legit use and blocks runaway clients.
      config: {
        rateLimit: { max: 200, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      if (!listingContentService.isConfigured()) {
        return reply.code(503).send({
          error:
            'Gemini API not configured — set GEMINI_API_KEY on the API server.',
        })
      }
      const { id } = request.params
      const channel = (request.body?.channel ?? '').toUpperCase()
      const marketplace = (request.body?.marketplace ?? '').toUpperCase()
      if (!channel || !marketplace) {
        return reply.code(400).send({
          error: 'channel and marketplace are required',
        })
      }
      const ALLOWED_FIELDS = new Set<ContentField>([
        'title',
        'bullets',
        'description',
        'keywords',
      ])
      const requested = (request.body?.fields ?? []).filter(
        (f): f is ContentField => ALLOWED_FIELDS.has(f as ContentField),
      )
      if (requested.length === 0) {
        return reply.code(400).send({
          error: `fields must include one or more of ${Array.from(
            ALLOWED_FIELDS,
          ).join(', ')}`,
        })
      }
      const product = await prisma.product.findUnique({
        where: { id },
        select: {
          id: true,
          sku: true,
          name: true,
          brand: true,
          description: true,
          bulletPoints: true,
          keywords: true,
          weightValue: true,
          weightUnit: true,
          dimLength: true,
          dimWidth: true,
          dimHeight: true,
          dimUnit: true,
          productType: true,
          variantAttributes: true,
          categoryAttributes: true,
        },
      })
      if (!product) {
        return reply.code(404).send({ error: `Product ${id} not found` })
      }
      const channelKey = `${channel}:${marketplace}`
      const language = (await marketLanguages(channel, marketplace))[0]
      const variant =
        typeof request.body?.variant === 'number'
          ? Math.max(0, Math.min(4, request.body.variant))
          : 0
      try {
        const terminology = await prisma.terminologyPreference.findMany({
          where: {
            marketplace,
            OR: [{ brand: product.brand }, { brand: null }],
          },
          select: { preferred: true, avoid: true, context: true },
          orderBy: [{ brand: 'desc' }, { preferred: 'asc' }],
        })
        const result = await listingContentService.generate({
            channel: channel,
          product: {
            id: product.id,
            sku: product.sku,
            name: product.name,
            brand: product.brand,
            description: product.description,
            bulletPoints: product.bulletPoints,
            keywords: product.keywords,
            weightValue: product.weightValue ? Number(product.weightValue) : null,
            weightUnit: product.weightUnit,
            dimLength: product.dimLength ? Number(product.dimLength) : null,
            dimWidth: product.dimWidth ? Number(product.dimWidth) : null,
            dimHeight: product.dimHeight ? Number(product.dimHeight) : null,
            dimUnit: product.dimUnit,
            productType: product.productType,
            variantAttributes: product.variantAttributes,
            categoryAttributes: product.categoryAttributes,
          },
          marketplace,
          fields: requested,
          variant,
          terminology,
        })
        const group = {
          groupKey: `${language}:${channel}`,
          platform: channel,
          language,
          marketplaces: [marketplace],
          channelKeys: [channelKey],
          result,
        }
        return {
          groups: [group],
          byChannel: { [channelKey]: result },
        }
      } catch (err) {
        fastify.log.error(
          { err },
          '[products/generate-content] failed',
        )
        return reply.code(500).send({
          error: err instanceof Error ? err.message : String(err),
        })
      }
    },
  )

  // Q.7 — single-channel GTIN status for the product-edit page. Same
  // resolution rules as /listing-wizard/:id/gtin-status but scoped to
  // one (productId, channel, marketplace) — non-Amazon channels return
  // needed=false.
  fastify.get<{
    Params: { id: string; channel: string; marketplace: string }
  }>(
    '/products/:id/listings/:channel/:marketplace/gtin-status',
    async (request, reply) => {
      const { id, channel, marketplace } = request.params
      if (channel.toUpperCase() !== 'AMAZON') {
        return { needed: false, reason: 'non_amazon_channel' }
      }
      const product = await prisma.product.findUnique({
        where: { id },
        select: { id: true, brand: true, gtin: true, upc: true, ean: true },
      })
      if (!product) {
        return reply.code(404).send({ error: `Product ${id} not found` })
      }
      const hasIdentifier = !!(product.gtin || product.upc || product.ean)
      if (hasIdentifier) {
        return {
          needed: false,
          reason: 'has_gtin',
          identifier: product.gtin ?? product.upc ?? product.ean ?? null,
        }
      }
      if (!product.brand) {
        return { needed: true, reason: 'needed' }
      }
      // The schema endpoint above's product type: the same listing and the same call (#82 rule), so an exemption is
      // checked against the type that endpoint shows and the listing is created with.
      const listing = await prisma.channelListing.findFirst({
        where: { productId: id, channel, marketplace },
        select: { platformAttributes: true },
      })
      const productType = (await resolveListingCategory({ productId: id, channel: 'AMAZON', marketplace, platformAttributes: listing?.platformAttributes })).channelCategoryId
      if (!productType) {
        return { needed: true, reason: 'no_product_type' }
      }

      const exemptions = await prisma.gtinExemptionApplication.findMany({
        where: {
          brandName: product.brand,
          marketplace,
        },
        orderBy: { updatedAt: 'desc' },
      })

      const approved = exemptions.find(
        (e) =>
          e.status === 'APPROVED' &&
          (e.productType === null || e.productType === productType),
      )
      if (approved) {
        return {
          needed: false,
          reason: 'existing_exemption',
          applicationId: approved.id,
        }
      }
      const pending = exemptions.find(
        (e) =>
          (e.productType === null || e.productType === productType) &&
          (e.status === 'SUBMITTED' ||
            e.status === 'PACKAGE_READY' ||
            e.status === 'DRAFT'),
      )
      if (pending) {
        return {
          needed: true,
          reason: 'in_progress',
          applicationId: pending.id,
          status: pending.status,
        }
      }
      return { needed: true, reason: 'needed' }
    },
  )

}

export default listingWizardRoutes
