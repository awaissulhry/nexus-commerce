import { variationBag } from '../../services/pim/shared-variation-values.js'
import { saveGalleryAssignments, normalizeScopeFields, type ListingImageUpsert, type ImageScope } from '../../services/images/gallery-assignment.service.js'
import { resolveWorkspaceDestination, WorkspaceScopeError } from '../../services/pim/workspace-destination.js'
/**
 * IM.2 — Images workspace route.
 *
 * Single payload for the new ImagesTab — everything the UI needs in
 * one request:
 *
 *   GET /api/products/:productId/images-workspace
 *   → {
 *       product: { id, sku, name, productType, imageAxisPreference,
 *                  amazonAsin, ebayItemId, shopifyProductId },
 *       master:  ProductImage[],
 *       listing: ListingImage[],              (all scopes / platforms)
 *       variants: VariantSummary[],           (with per-channel IDs)
 *       availableAxes: string[],              (union of variantAttributes +
 *                                              categoryAttributes.variations keys
 *                                              + multi-valued eBay itemSpecifics
 *                                              keys, synonym-deduped — EFX P5/P5.1)
 *       axisValueCounts: Record<string,number> (distinct values per axis)
 *       amazonJobs: AmazonImageFeedJob[],     (last 5 per marketplace)
 *     }
 *
 *   PATCH /api/products/:productId/images-workspace/axis
 *     Body: { axis: string }
 *     Persists the operator's chosen grouping axis to Product.imageAxisPreference.
 *
 *   POST /api/products/:productId/images-workspace/bulk-save
 *     Body: { upserts: ListingImageUpsert[], deletes: string[] }
 *     Batch save of pending changes from the UI's dirty state.
 *     Upsert = create-or-update by (productId, variationId, scope,
 *     platform, marketplace, amazonSlot, variantGroupKey, variantGroupValue).
 *
 *   POST /api/products/:productId/images-workspace/copy-scope
 *     Body: { fromScope, fromPlatform?, fromMarketplace?,
 *             toScope,   toPlatform?,   toMarketplace? }
 *     Copies all ListingImages from one bucket to another
 *     (e.g. "apply Master → Amazon IT", "clone IT → DE").
 */

import type { FastifyPluginAsync } from 'fastify'
import prisma from '../../db.js'
import { ebayMediaWorkspaceRoutes } from './ebay-media-workspace.routes.js'
import { amazonMediaWorkspaceRoutes } from './amazon-media-workspace.routes.js'
import { shopifyContentRoutes } from './shopify-content.routes.js'
import { shopifyLinkedProductsRoutes } from './shopify-linked-products.routes.js'
import { shopifyColourProductsRoutes } from './shopify-colour-products.routes.js'
import { productMediaRoutes } from './product-media.routes.js'
import { mediaPlanRoutes } from './media-plan.routes.js'
import { mediaPhotosRoutes } from './media-photos.routes.js'
import { resolveSlotTaxonomy } from '../../services/images/amazon-slot-taxonomy.service.js'
import { deriveWorkspaceAxes } from '../../services/images/ebay-image-axis.pure.js'
import { resolveFamilyAxes } from '../../services/ebay-family-axes.service.js'

const imagesWorkspaceRoutes: FastifyPluginAsync = async (fastify) => {
  await fastify.register(ebayMediaWorkspaceRoutes)
  await fastify.register(amazonMediaWorkspaceRoutes)
  await fastify.register(shopifyContentRoutes)
  await fastify.register(shopifyLinkedProductsRoutes)
  await fastify.register(shopifyColourProductsRoutes)
  await fastify.register(productMediaRoutes)
  await fastify.register(mediaPlanRoutes)
  await fastify.register(mediaPhotosRoutes)
  // ── GET /api/products/:productId/images-workspace ─────────────────
  fastify.get<{
    Params: { productId: string }
  }>(
    '/products/:productId/images-workspace',
    async (request, reply) => {
      const { productId } = request.params
      const q = request.query as { channel?: string; market?: string; accountId?: string; listingId?: string; scope?: string }
      let destination: Awaited<ReturnType<typeof resolveWorkspaceDestination>> | null = null
      if (q.channel) {
        try { destination = await resolveWorkspaceDestination({ productId, channel: q.channel, marketplace: q.market ?? '', accountId: q.accountId, listingId: q.listingId }) }
        catch (error) { return reply.code(error instanceof WorkspaceScopeError ? error.statusCode : 400).send({ error: error instanceof Error ? error.message : 'The selected destination is unavailable.' }) }
      }
      const scopedWorkspace = q.scope !== undefined || destination !== null
      const mediaListing = destination?.channel === 'EBAY' && destination.aliasKey !== null ? await prisma.channelListing.findFirst({ where: {
        productId, channel: 'EBAY', marketplace: destination.marketplace, channelConnectionId: destination.accountId, aliasKey: destination.aliasKey ?? '',
      }, select: { externalListingId: true } }) : null

      const product = await prisma.product.findUnique({
        where: { id: productId },
        select: {
          id: true,
          sku: true,
          name: true,
          // IE.7 — brand surfaces in WorkspaceProduct so the master
          // panel can pre-scope the DAM picker to "same brand"
          // matches (cross-product image reuse).
          brand: true,
          productType: true,
          imageAxisPreference: true,
          amazonAsin: true,
          ebayItemId: true,
          shopifyProductId: true,
          isParent: true,
        },
      })
      if (!product) return reply.code(404).send({ error: 'Product not found' })

      const [master, listing, childProducts, pvRecords, recentJobs, liveImages, childEbayListings] = await Promise.all([
        prisma.productImage.findMany({
          where: { productId },
          orderBy: { sortOrder: 'asc' },
        }),

        prisma.listingImage.findMany({
          where: { productId, ...(destination ? { OR: [
            { scope: 'GLOBAL' as const, platform: null, marketplace: null },
            { scope: 'PLATFORM' as const, platform: destination.channel, marketplace: null },
            { scope: 'MARKETPLACE' as const, platform: destination.channel, marketplace: destination.marketplace },
          ] } : {}) },
          orderBy: [
            { scope: 'asc' },
            { platform: 'asc' },
            { marketplace: 'asc' },
            { position: 'asc' },
          ],
        }),

        // Always query child Products (parentId) — covers both isParent=true
        // and cases where the flag was not set correctly.
        prisma.product.findMany({
          where: { parentId: productId },
          orderBy: { sku: 'asc' },
          select: {
            id: true,
            sku: true,
            name: true,
            variantAttributes: true,
            categoryAttributes: true,
            amazonAsin: true,
          },
        }),

        // Also query ProductVariation records (legacy path / WooCommerce import).
        prisma.productVariation.findMany({
          where: { productId },
          orderBy: { sku: 'asc' },
          select: {
            id: true,
            sku: true,
            variationAttributes: true,
            amazonAsin: true,
            ebayVariationId: true,
            shopifyVariantId: true,
          },
        }),

        scopedWorkspace ? Promise.resolve([]) : prisma.amazonImageFeedJob.findMany({
          where: { productId },
          orderBy: { submittedAt: 'desc' },
          take: 10,
          select: {
            id: true,
            marketplace: true,
            feedId: true,
            status: true,
            skus: true,
            errorMessage: true,
            resultSummary: true,
            submittedAt: true,
            completedAt: true,
          },
        }),

        // IE.4 — read-replica of what each channel is currently
        // serving. Powers the IE.5 live strip + drift detector. Stays
        // empty until the operator (or IE.4b cron) calls /refresh.
        scopedWorkspace ? Promise.resolve([]) : prisma.channelLiveImage.findMany({
          where: { productId },
          orderBy: [
            { channel: 'asc' },
            { marketplace: 'asc' },
            { externalSku: 'asc' },
            { sortOrder: 'asc' },
          ],
        }),

        // EFX P5.1 — children's eBay listings: platformAttributes.itemSpecifics
        // is a THIRD axis source. Some families carry their per-variant values
        // ONLY there (AIREON's 'Tipo di prodotto': Giacca/Pantaloni) — neither
        // variantAttributes nor categoryAttributes.variations has the key, so
        // the picker never offered the operator's most important axis. Relation
        // filter keeps this a single query independent of the child fetch; the
        // legacy ProductVariation path (no child Products) matches nothing and
        // skips the source gracefully. Ordered by marketplace so the per-child
        // pick below is deterministic (keys are market-stable anyway).
        scopedWorkspace && (destination?.channel !== 'EBAY' || destination.aliasKey === null) ? Promise.resolve([]) : prisma.channelListing.findMany({
          where: { product: { parentId: productId }, channel: 'EBAY', ...(destination ? { channelConnectionId: destination.accountId, marketplace: destination.marketplace, aliasKey: destination.aliasKey ?? '' } : {}) },
          orderBy: { marketplace: 'asc' },
          select: { productId: true, marketplace: true, platformAttributes: true },
        }),
      ])

      // Incident #37 — EXTRA-LISTING SHELLS have no product children and no
      // master images of their own: their variants are pool products linked
      // via SharedListingMemberships, and their natural master-image source is
      // the POOL family. Source both so the images drawer works on shells
      // exactly like on real families (curation still saves under the shell,
      // publishing still targets the shell's own listing).
      let effectiveMaster = master
      let effectiveChildren = childProducts
      if (product.productType === 'EBAY_LISTING_SHELL' && childProducts.length === 0) {
        try {
          const memberships = await prisma.sharedListingMembership.findMany({
            where: { parentSku: product.sku ?? '', ...(scopedWorkspace ? { channelConnectionId: destination?.accountId ?? null, marketplace: destination?.marketplace ?? '__unselected__', itemId: mediaListing?.externalListingId ?? '__unselected__' } : {}) },
            select: { productId: true },
          })
          const poolIds = [...new Set(memberships.map((mm) => mm.productId).filter((v): v is string => Boolean(v)))]
          if (poolIds.length > 0) {
            const poolChildren = await prisma.product.findMany({
              where: { id: { in: poolIds }, deletedAt: null },
              orderBy: { sku: 'asc' },
              select: {
                id: true,
                sku: true,
                name: true,
                variantAttributes: true,
                categoryAttributes: true,
                amazonAsin: true,
                parentId: true,
              },
            })
            if (poolChildren.length > 0) {
              effectiveChildren = poolChildren.map(({ parentId: _p, ...rest }) => rest) as typeof childProducts
              const poolParentId = poolChildren.find((c) => c.parentId)?.parentId
              if (poolParentId && effectiveMaster.length === 0) {
                effectiveMaster = await prisma.productImage.findMany({
                  where: { productId: poolParentId },
                  orderBy: { sortOrder: 'asc' },
                })
              }
            }
          }
        } catch (err) {
          request.log.warn({ err, productId }, 'images-workspace: shell pool resolution failed (drawer shows own data)')
        }
      }


      // Prefer child Products if they exist; fall back to ProductVariation records.
      const rawVariants = effectiveChildren.length > 0
        ? effectiveChildren.map((c) => {
            // R-23 (Step 2.6c) — the one store (`categoryAttributes.variations`) first; a legacy
            // `variantAttributes` key only for an axis the store lacks. This was `VA ?? VAR`, so a stale
            // legacy value (AIR-MESH-JACKET-MEN-XXL-BLACK: XS) beat the store's XXL on every image screen.
            const bag = variationBag(c) as Record<string, string>
            const attrs = Object.keys(bag).length ? bag : null
            return {
              id: c.id,
              sku: c.sku,
              name: c.name ?? c.sku,
              variantAttributes: attrs,
              amazonAsin: c.amazonAsin,
              ebayVariationId: null as string | null,
              shopifyVariantId: null as string | null,
            }
          })
        : pvRecords.map((v) => ({
            id: v.id,
            sku: v.sku,
            name: v.sku,
            variantAttributes: v.variationAttributes as Record<string, string> | null,
            amazonAsin: v.amazonAsin,
            ebayVariationId: v.ebayVariationId,
            shopifyVariantId: v.shopifyVariantId,
          }))

      // EFX P5 — availableAxes = union of child variantAttributes keys AND
      // categoryAttributes.variations keys, synonym-deduped (Colore ≡ Color)
      // with first-seen casing. Axes that live ONLY in
      // categoryAttributes.variations (legacy bulk-create, custom axes like
      // "Tipo di prodotto") now reach the picker instead of forcing operators
      // onto colour. axisValueCounts (additive) lets the client annotate
      // single-valued axes ("1 value — publishes as shared gallery").
      //
      // EFX P5.1 — third source: each child's eBay itemSpecifics (one listing
      // per child — the first market that actually carries specs). Only keys
      // whose values VARY across the family become axes; single-valued
      // itemSpecifics keys are static aspects (Marca, Materiale, …) and are
      // excluded entirely (see deriveWorkspaceAxes).
      const ebaySpecsByChild = new Map<string, Record<string, unknown>>()
      for (const l of childEbayListings) {
        if (ebaySpecsByChild.has(l.productId)) continue // first market with specs wins
        const specs = (l.platformAttributes as Record<string, unknown> | null)?.itemSpecifics
        if (specs && typeof specs === 'object' && !Array.isArray(specs)) {
          ebaySpecsByChild.set(l.productId, specs as Record<string, unknown>)
        }
      }
      const { availableAxes, axisValueCounts } = deriveWorkspaceAxes(
        effectiveChildren.length > 0
          ? effectiveChildren.map((c) => ({
              variantAttributes: c.variantAttributes as Record<string, unknown> | null,
              categoryAttributes: c.categoryAttributes,
              ebayItemSpecifics: ebaySpecsByChild.get(c.id) ?? null,
            }))
          : pvRecords.map((v) => ({
              variantAttributes: v.variationAttributes as Record<string, unknown> | null,
            })),
      )

      // IR.7.2 — Map productImage.id → DigitalAsset.id for master rows
      // that are mirrored in the DAM library. Single batched query
      // keyed on Cloudinary publicId, so the FE can render "Linked to
      // DAM" badges + disable Push-to-DAM when already pushed.
      const publicIds = effectiveMaster
        .map((m) => m.publicId)
        .filter((v): v is string => !!v)
      const damLinks: Record<string, string> = {}
      // MM.8 — productImageIds whose linked DAM asset URL no longer matches the
      // product image (asset replaced/re-derived in the DAM → drift).
      const damDrift: string[] = []
      // Normalize away harmless URL differences (protocol, Cloudinary version
      // segment) so drift only flags a genuinely different asset.
      const normDamUrl = (u: string) => u.replace(/^https?:/i, '').replace(/\/v\d+\//, '/')
      if (publicIds.length > 0) {
        const assets = await prisma.digitalAsset.findMany({
          where: { storageProvider: 'cloudinary', storageId: { in: publicIds } },
          select: { id: true, storageId: true, url: true },
        })
        const byStorageId = new Map(assets.map((a) => [a.storageId, a]))
        for (const m of master) {
          if (m.publicId) {
            const asset = byStorageId.get(m.publicId)
            if (asset) {
              damLinks[m.id] = asset.id
              if (asset.url && m.url && normDamUrl(asset.url) !== normDamUrl(m.url)) damDrift.push(m.id)
            }
          }
        }
      }

      // M6 — schema-discovered Amazon slot taxonomy (MAIN/PT../PS../SWCH) so
      // the Images tab renders the real slots incl. Product-Safety (GPSR),
      // not a hardcoded 10. Slot codes are market-agnostic; the cached
      // resolver makes this ~free.
      const amazonTaxonomy = await resolveSlotTaxonomy(
        destination?.marketplace ?? q.market ?? 'IT', (product as { productType?: string | null })?.productType ?? 'PRODUCT')
      const amazonSlotTaxonomy = amazonTaxonomy.slots
      /**
       * Which set the slots came from — Amazon's own schema, or the legacy fallback.
       *
       * The array alone cannot say: a FALLBACK is also a non-empty list of slots, so a client that
       * infers "we have slots, therefore the schema answered" will present the legacy ten as
       * authoritative. That is the falsely-clean shape — a surface stating something it has not
       * been told. `source` is already on the taxonomy object; it was simply dropped here.
       */
      const amazonSlotTaxonomySource = amazonTaxonomy.source

      // EFX Layer A (additive) — the ONE theme-authoritative axis catalog from
      // the shared server helper (mirrors the push). The picker + buckets can
      // render exactly `resolvedAxes.values` so picker-count == bucket-count and
      // ghosts (Team Name, Athlete) are gone — while `availableAxes` /
      // `axisValueCounts` above are left untouched this pass. Marketplace picks
      // the family's first eBay market (labels/value-order are per-market),
      // defaulting to IT (primary market). Best-effort — never fails the load.
      const axisMarketplace = destination?.marketplace ?? childEbayListings[0]?.marketplace ?? 'IT'
      let resolvedAxes: Awaited<ReturnType<typeof resolveFamilyAxes>>['axes'] = []
      let resolvedAxisWarnings: string[] = []
      let resolvedAxisSuppressed: string[] = []
      try {
        const r = scopedWorkspace && (destination?.channel !== 'EBAY' || destination.aliasKey === null) ? { axes: [], warnings: [], suppressed: [] } : await resolveFamilyAxes(productId, axisMarketplace, destination ? { channelConnectionId: destination.accountId, aliasKey: destination.aliasKey ?? '' } : undefined)
        resolvedAxes = r.axes
        resolvedAxisWarnings = r.warnings
        resolvedAxisSuppressed = r.suppressed
      } catch (err) {
        request.log?.warn?.({ err }, '[images-workspace] resolveFamilyAxes failed')
      }

      return {
        product: scopedWorkspace ? { ...product, amazonAsin: null, ebayItemId: mediaListing?.externalListingId ?? null, shopifyProductId: null } : product,
        master: effectiveMaster,
        listing: scopedWorkspace ? listing.map(row => ({ ...row, publishStatus: 'UNATTRIBUTED', publishedAt: null, publishError: null })) : listing,
        variants: scopedWorkspace ? rawVariants.map(row => ({ ...row, amazonAsin: null, ebayVariationId: null, shopifyVariantId: null })) : rawVariants,
        availableAxes,
        axisValueCounts,
        amazonJobs: recentJobs,
        damLinks,
        damDrift,
        channelLiveImages: liveImages,
        amazonSlotTaxonomy,
        amazonSlotTaxonomySource,
        // EFX Layer A — additive, theme-authoritative:
        resolvedAxes,
        resolvedAxisWarnings,
        resolvedAxisSuppressed,
      }
    },
  )

  // ── PATCH /api/products/:productId/images-workspace/axis ──────────
  fastify.patch<{
    Params: { productId: string }
    Body: { axis: string; marketplace?: string }
  }>(
    '/products/:productId/images-workspace/axis',
    async (request, reply) => {
      const { productId } = request.params
      const { axis, marketplace } = request.body ?? ({} as any)
      if (typeof axis !== 'string' || axis.trim().length === 0) {
        return reply.code(400).send({ error: 'axis required' })
      }
      // PER-MARKET: eBay varies pictures by ONE axis and the operator picks it.
      // This used to write a single global Product column, so choosing an axis
      // on IT also changed DE/FR/ES — last pick won everywhere. With a
      // marketplace the pick is stored on THAT market's listing; without one
      // (or when the market has no listing yet) it falls back to the global
      // column, so a choice is never silently dropped.
      const { writeImageAxisPreference } = await import('../../services/ebay-image-axis-preference.service.js')
      const result = await writeImageAxisPreference(productId, axis, marketplace)
      return { id: productId, imageAxisPreference: result.axis, ...result }
    },
  )

  // ── POST /api/products/:productId/images-workspace/bulk-save ──────
  fastify.post<{
    Params: { productId: string }
    Body: {
      upserts?: ListingImageUpsert[]
      deletes?: string[]
    }
  }>(
    '/products/:productId/images-workspace/bulk-save',
    async (request, reply) => {
      const { productId } = request.params
      const { upserts = [], deletes = [] } = request.body ?? ({} as any)

      try { return await saveGalleryAssignments(productId, upserts, deletes) }
      catch (error) {
        if (error instanceof WorkspaceScopeError) return reply.code(error.statusCode).send({ error: error.message })
        throw error
      }
    },
  )

  // ── POST /api/products/:productId/images-workspace/copy-scope ─────
  fastify.post<{
    Params: { productId: string }
    Body: {
      fromScope: ImageScope
      fromPlatform?: string | null
      fromMarketplace?: string | null
      toScope: ImageScope
      toPlatform?: string | null
      toMarketplace?: string | null
      onlySlots?: string[]    // restrict to specific amazonSlots
      overwrite?: boolean     // default false = skip slots that already exist at target
    }
  }>(
    '/products/:productId/images-workspace/copy-scope',
    async (request, reply) => {
      const { productId } = request.params
      const body = request.body ?? ({} as any)

      const from = normalizeScopeFields(body.fromScope, body.fromPlatform, body.fromMarketplace)
      const to = normalizeScopeFields(body.toScope, body.toPlatform, body.toMarketplace)
      const overwrite = body.overwrite ?? false

      const sourceImages = await prisma.listingImage.findMany({
        where: {
          productId,
          scope: body.fromScope,
          platform: from.platform,
          marketplace: from.marketplace,
          ...(body.onlySlots?.length ? { amazonSlot: { in: body.onlySlots } } : {}),
        },
      })

      if (sourceImages.length === 0) {
        return { copied: 0, skipped: 0 }
      }

      let copied = 0
      let skipped = 0

      for (const src of sourceImages) {
        // Check if target already has an image for the same (variationId, slot/position)
        if (!overwrite) {
          const existing = await prisma.listingImage.findFirst({
            where: {
              productId,
              variationId: src.variationId,
              scope: body.toScope,
              platform: to.platform,
              marketplace: to.marketplace,
              amazonSlot: src.amazonSlot,
            },
          })
          if (existing) { skipped++; continue }
        }

        await prisma.listingImage.create({
          data: {
            productId,
            variationId: src.variationId,
            scope: body.toScope,
            platform: to.platform,
            marketplace: to.marketplace,
            amazonSlot: src.amazonSlot,
            variantGroupKey: src.variantGroupKey,
            variantGroupValue: src.variantGroupValue,
            url: src.url,
            filename: src.filename,
            role: src.role,
            position: src.position,
            sourceProductImageId: src.sourceProductImageId ?? src.id,
            width: src.width,
            height: src.height,
            fileSize: src.fileSize,
            mimeType: src.mimeType,
            hasWhiteBackground: src.hasWhiteBackground,
            publishStatus: 'DRAFT',
          },
        })
        copied++
      }

      return { copied, skipped }
    },
  )

  // ── POST /api/products/:productId/images-workspace/lock ──────────
  // BE.4 — bulk lock / unlock images. A locked image is skipped by bulk
  // Delete / Clear-override and won't be overwritten by cross-market Copy.
  // UI safety only — does NOT affect Publish (the mirror still publishes all).
  fastify.post<{
    Params: { productId: string }
    Body: { ids: string[]; locked: boolean }
  }>(
    '/products/:productId/images-workspace/lock',
    async (request, reply) => {
      const { productId } = request.params
      const { ids, locked } = request.body
      if (!Array.isArray(ids) || ids.length === 0) {
        return reply.code(400).send({ error: 'ids required' })
      }
      const result = await prisma.listingImage.updateMany({
        where: { id: { in: ids }, productId },
        data: { locked: Boolean(locked) },
      })
      return { updated: result.count, locked: Boolean(locked) }
    },
  )
}

export default imagesWorkspaceRoutes
