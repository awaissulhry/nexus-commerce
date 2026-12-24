import type { FastifyPluginAsync } from 'fastify'
import { cancelScheduledChange, createScheduledChange, listScheduledChanges, resolveUnknownChange, ScheduledChangeError } from '../services/pricing/scheduled-price.service.js'
import { OPERATIONAL_IMPACT_TARGET_CAP, parseOperationalImpact, readHardDeletePreflight, readOperationalImpact } from '../services/products/operational-impact.service.js'
import { assertRequestPermission, requestUserId } from '../lib/auth/request-permission.js'
import prisma from '../db.js'
import { sizesLeftBehind } from '../services/products/purge-products.service.js'
import { MasterPricePermissionError, MasterPriceRefusedError, masterPriceService } from '../services/master-price.service.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'
import { BULK_FULFILMENT_REFUSAL } from '../lib/amazon-fulfillment.js'
import { COST_EDIT_REFUSAL } from '../services/products/bulk-edit.service.js'
import { FEATURES } from '@nexus/shared/permissions'
import { masterStatusService } from '../services/master-status.service.js'
import { applyStockMovement } from '../services/stock-movement.service.js'
import { enqueueContentSyncForProduct } from '../services/content-auto-publish.service.js'
import { listEtag, matches } from '../utils/list-etag.js'
import { TtlCache } from '../utils/ttl-cache.js'
import { ServerTiming } from '../utils/server-timing.js'
import { computeLocaleCompleteness } from '../services/translation-completeness.service.js'
import { deriveSyncStatus, ACTIVE_CHANNELS } from '../services/sync-status.service.js'
import { productReadCacheService } from '../services/product-read-cache.service.js'
import { logger } from '../utils/logger.js'
import { allowApiKeyScope } from '../lib/api-key-hook.js'
import savedViewPersistenceRoutes from './saved-view-persistence.routes.js'
import { addProductTags, createTag, listTags, removeProductTag } from '../services/products/tags.service.js'

// ProductReadCache (ES.3) mirrors Product into a flat row used by the
// /products grid. Every mutation here must refresh the affected rows
// or the grid renders stale data — the symptom that surfaced as
// "Duplicate doesn't work" (new Product was created, cache had no
// matching row, grid never showed it). Fire-and-forget with one
// upsert per id; failure logs but doesn't fail the operator action,
// because the DB write already succeeded.
// EH.4 — Per-product health response cache.
//
// Keyed by the listEtag (count + maxUpdatedAtMs + filter hash). Any
// product mutation bumps updatedAt → etag changes → key changes →
// next read repopulates. No manual invalidation needed.
//
// 30 s TTL is a belt-and-suspenders backstop in case something
// updates the underlying row without bumping updatedAt (shouldn't
// happen — Prisma auto-bumps on update — but the TTL keeps the
// cache honest). Cap at 2,000 entries so a busy day with ~hundreds
// of unique products still fits in single-digit MB of RAM.
const healthCache = new TtlCache<unknown>({
  ttlMs: 30_000,
  maxEntries: 2000,
})

async function refreshCacheRows(productIds: readonly string[]): Promise<void> {
  if (productIds.length === 0) return
  const unique = Array.from(new Set(productIds))
  await productReadCacheService.refreshMany(unique).catch((err) => {
    logger.warn('[products-catalog] cache refresh failed', {
      productIds: unique,
      error: err instanceof Error ? err.message : String(err),
    })
  })
}

// ─────────────────────────────────────────────────────────────────────
// PRODUCTS REBUILD C.2 — catalog browse extensions
//
// Facets        GET  /api/products/facets        distinct productTypes,
//                                                brands, fulfillment for
//                                                filter chips
// Health        GET  /api/products/:id/health    photos + listings + sync
// Tags          GET  /api/tags                   list + per-product counts
//               POST /api/tags
//               PATCH /api/tags/:id
//               DELETE /api/tags/:id
//               POST /api/products/:id/tags      attach
//               DELETE /api/products/:id/tags/:tagId
//               POST /api/products/bulk-tag      attach to N products
// Bundles       GET  /api/bundles                list with components
//               POST /api/bundles
//               GET  /api/bundles/:id
//               PATCH /api/bundles/:id
//               DELETE /api/bundles/:id
// Saved views   GET  /api/saved-views?surface=products
//               POST /api/saved-views
//               PATCH /api/saved-views/:id
//               DELETE /api/saved-views/:id
//               POST /api/saved-views/:id/set-default
// ─────────────────────────────────────────────────────────────────────

const userIdFor = requestUserId

const productsCatalogRoutes: FastifyPluginAsync = async (fastify) => {
  // ═══════════════════════════════════════════════════════════════════
  // FACETS
  // ═══════════════════════════════════════════════════════════════════
  fastify.get('/products/facets', async (request, reply) => {
    try {
      // Phase 10b ETag — facets are read by every page load + every
      // filter sidebar mount. The aggregate counts move slowly; the
      // 304 collapses repeat polls to ~50 bytes. Use Product as the
      // dominant freshness signal (most facets come from Product
      // table); ChannelListing-derived `marketplaces` accept up to
      // a Product write of staleness, which the existing 60s
      // Cache-Control already permits.
      const { etag } = await listEtag(prisma, {
        model: 'product',
        filterContext: { kind: 'facets' },
      })
      reply.header('ETag', etag)
      reply.header('Cache-Control', 'private, max-age=60')
      if (matches(request, etag)) {
        return reply.code(304).send()
      }
      // F.1 — facets reflect only active (non-soft-deleted) products.
      // The recycle-bin lens shows its own row count separately.
      const [productTypes, brands, fulfillment, statusCounts, marketplaceCounts, marketplaceLookup, channelCounts, hygieneCounts, families, unfamiliedCount, workflowStages, unstagedCount] = await Promise.all([
        prisma.product.groupBy({
          by: ['productType'],
          where: { parentId: null, productType: { not: null }, deletedAt: null },
          _count: true,
        }),
        prisma.product.groupBy({
          by: ['brand'],
          where: { parentId: null, brand: { not: null }, deletedAt: null },
          _count: true,
        }),
        prisma.product.groupBy({
          by: ['fulfillmentMethod'],
          where: { parentId: null, fulfillmentMethod: { not: null }, deletedAt: null },
          _count: true,
        }),
        prisma.product.groupBy({
          by: ['status'],
          where: { parentId: null, deletedAt: null },
          _count: true,
        }),
        // E.5b — distinct (channel, marketplace) pairs in actual use, with
        // counts of how many ChannelListing rows live there. Single
        // groupBy on the indexed (channel, marketplace) tuple — fast even
        // at 16K+ listing rows.
        prisma.channelListing.groupBy({
          by: ['channel', 'marketplace'],
          _count: true,
        }),
        // Static reference: per-marketplace human label + region. Small
        // table (~17 rows post-seed); cached at the facet response level.
        prisma.marketplace.findMany({
          where: { isActive: true },
          select: { channel: true, code: true, name: true, region: true },
        }),
        // Catalog hygiene rollup — counts of top-level products missing
        // each hygiene-relevant field. Drives the filter sidebar's
        // "234 missing description" hint. Single $queryRaw beats four
        // separate Prisma counts (the latter would each run their own
        // index scan; this one fuses them into a single FILTER pass).
        // P2 #20 — channel counts via unnest of syncChannels[]. One
        // row per (channel, count) so the /products Channels filter
        // can render "AMAZON (3,200)" inline. Top-level products
        // only — children inherit syncChannels from their parent.
        prisma.$queryRaw<Array<{ channel: string; count: bigint }>>`
          SELECT unnest("syncChannels") AS channel, count(*)::bigint AS count
          FROM "Product"
          WHERE "parentId" IS NULL AND "deletedAt" IS NULL
          GROUP BY unnest("syncChannels")
          ORDER BY count DESC
        `,
        prisma.$queryRaw<Array<{
          total: bigint
          missing_photos: bigint
          missing_description: bigint
          missing_brand: bigint
          missing_gtin: bigint
        }>>`
          SELECT
            count(*)::bigint AS total,
            count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "ProductImage" i WHERE i."productId" = p.id AND i."mediaType" = 'IMAGE'))::bigint AS missing_photos,
            count(*) FILTER (WHERE p.description IS NULL OR p.description = '')::bigint AS missing_description,
            count(*) FILTER (WHERE p.brand IS NULL OR p.brand = '')::bigint AS missing_brand,
            count(*) FILTER (WHERE p.gtin IS NULL OR p.gtin = '')::bigint AS missing_gtin
          FROM "Product" p
          WHERE p."parentId" IS NULL AND p."deletedAt" IS NULL
            AND p."productType" IS DISTINCT FROM 'EBAY_LISTING_SHELL'
        `,
        // W2.12 — Family facet. groupBy familyId on top-level non-soft-deleted
        // rows; null bucket counted separately so the FilterBar can show
        // "no family yet (213)" alongside the per-family rows.
        prisma.product.groupBy({
          by: ['familyId'],
          where: { parentId: null, deletedAt: null, familyId: { not: null } },
          _count: true,
        }),
        prisma.product.count({
          where: { parentId: null, deletedAt: null, familyId: null },
        }),
        // W3.9 — Workflow stage facet. Same shape as families: the
        // null bucket counted separately so "products not on any
        // workflow yet (213)" surfaces alongside per-stage counts.
        prisma.product.groupBy({
          by: ['workflowStageId'],
          where: { parentId: null, deletedAt: null, workflowStageId: { not: null } },
          _count: true,
        }),
        prisma.product.count({
          where: { parentId: null, deletedAt: null, workflowStageId: null },
        }),
      ])

      // W2.12 — fetch labels for the families that actually appear in
      // the facet rollup. Tiny secondary query (only families that have
      // products attached); cached behind the same ETag.
      const familyIds = families
        .map((f) => f.familyId)
        .filter((id): id is string => id !== null)
      const familyLookup = familyIds.length > 0
        ? await prisma.productFamily.findMany({
            where: { id: { in: familyIds } },
            select: { id: true, code: true, label: true },
          })
        : []
      const familyById = new Map(familyLookup.map((f) => [f.id, f]))

      // W3.9 — resolve labels for the workflow stages that appear
      // in the rollup. Joined with their workflow's label so the
      // FilterBar can show "Approved (Standard PIM)".
      const stageIds = workflowStages
        .map((s) => s.workflowStageId)
        .filter((id): id is string => id !== null)
      const stageLookup = stageIds.length > 0
        ? await prisma.workflowStage.findMany({
            where: { id: { in: stageIds } },
            select: {
              id: true,
              code: true,
              label: true,
              workflow: { select: { id: true, label: true } },
            },
          })
        : []
      const stageById = new Map(stageLookup.map((s) => [s.id, s]))

      const labelByKey = new Map(
        marketplaceLookup.map((m) => [`${m.channel}:${m.code}`, { name: m.name, region: m.region }]),
      )

      return {
        productTypes: productTypes
          .filter((p) => p.productType)
          .map((p) => ({ value: p.productType!, count: p._count }))
          .sort((a, b) => b.count - a.count),
        brands: brands
          .filter((b) => b.brand)
          .map((b) => ({ value: b.brand!, count: b._count }))
          .sort((a, b) => b.count - a.count),
        fulfillment: fulfillment
          .filter((f) => f.fulfillmentMethod)
          .map((f) => ({ value: f.fulfillmentMethod!, count: f._count })),
        statuses: statusCounts.map((s) => ({ value: s.status, count: s._count })),
        // P2 #20 — channel counts (top-level products with each
        // value in their syncChannels[] array). One row per channel
        // sorted by descending count.
        channels: channelCounts
          .filter((c) => c.channel)
          .map((c) => ({ value: c.channel, count: Number(c.count) })),
        // E.5b — facet shape mirrors the others: { value, count } plus
        // channel + label so the frontend can group/label without a
        // second roundtrip.
        marketplaces: marketplaceCounts
          .map((m) => {
            const meta = labelByKey.get(`${m.channel}:${m.marketplace}`)
            return {
              value: m.marketplace,
              channel: m.channel,
              label: meta?.name ?? `${m.channel} ${m.marketplace}`,
              region: meta?.region ?? null,
              count: m._count,
            }
          })
          .sort((a, b) => b.count - a.count),
        hygiene: {
          total: Number(hygieneCounts[0]?.total ?? 0),
          missingPhotos: Number(hygieneCounts[0]?.missing_photos ?? 0),
          missingDescription: Number(hygieneCounts[0]?.missing_description ?? 0),
          missingBrand: Number(hygieneCounts[0]?.missing_brand ?? 0),
          missingGtin: Number(hygieneCounts[0]?.missing_gtin ?? 0),
        },
        // W2.12 — Family facet. Per-family count + an "unfamilied"
        // row first so the operator can quickly find the backlog of
        // products that haven't been categorised yet.
        families: [
          {
            value: 'null',
            label: 'No family',
            code: null,
            count: unfamiliedCount,
          } as const,
          ...families
            .filter((f) => f.familyId !== null)
            .map((f) => {
              const meta = familyById.get(f.familyId!)
              return {
                value: f.familyId!,
                label: meta?.label ?? f.familyId!,
                code: meta?.code ?? null,
                count: f._count,
              }
            })
            .sort((a, b) => b.count - a.count),
        ],
        // W3.9 — Workflow stage facet. Same shape: 'null' bucket
        // first ("products not on any workflow yet"), then per-stage
        // rows sorted by descending count. Each row's label includes
        // the workflow name in parentheses so the operator can
        // distinguish "Approved (Standard PIM)" from "Approved (B2B)".
        workflowStages: [
          {
            value: 'null',
            label: 'No workflow',
            workflowLabel: null,
            count: unstagedCount,
          } as const,
          ...workflowStages
            .filter((s) => s.workflowStageId !== null)
            .map((s) => {
              const meta = stageById.get(s.workflowStageId!)
              return {
                value: s.workflowStageId!,
                label: meta
                  ? `${meta.label} (${meta.workflow.label})`
                  : s.workflowStageId!,
                workflowLabel: meta?.workflow.label ?? null,
                count: s._count,
              }
            })
            .sort((a, b) => b.count - a.count),
        ],
      }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // HEALTH (per product)
  // ═══════════════════════════════════════════════════════════════════
  fastify.get('/products/:id/health', async (request, reply) => {
    // EH.8 — Server-Timing breakdown so DevTools shows the
    // listEtag / cache / Prisma split per request.
    const tx = new ServerTiming()
    try {
      const { id } = request.params as { id: string }
      // Phase 10b ETag — health is polled aggressively (drawer + edit
      // page + status badges all read it). The score depends on the
      // product row + its image / listing counts, so the freshness key
      // tracks the product's updatedAt scoped by id.
      const { etag } = await tx.measure('listEtag', () =>
        listEtag(prisma, {
          model: 'product',
          where: { id },
          filterContext: { kind: 'health', id },
        }),
      )
      reply.header('ETag', etag)
      reply.header('Cache-Control', 'private, max-age=0, must-revalidate')
      if (matches(request, etag)) {
        tx.flag('etag304')
        const header = tx.toHeader()
        if (header) reply.header('Server-Timing', header)
        return reply.code(304).send()
      }

      // EH.4 — Server-side result cache, keyed by the freshness etag.
      // The etag already encodes (count + maxUpdatedAtMs + filter hash)
      // so any product mutation produces a new key automatically. This
      // path serves the warm-tab case (operator opens /recover after a
      // mount-warm prefetch, or two tabs racing) without re-running
      // the expensive findUnique + join + count cascade below.
      const cacheKey = `${id}::${etag}`
      const cached = healthCache.get(cacheKey)
      if (cached !== undefined) {
        tx.flag('cacheHit')
        const header = tx.toHeader()
        if (header) reply.header('Server-Timing', header)
        return cached
      }
      tx.flag('cacheMiss')

      // P.6 — extended select. The /health endpoint is the drawer's only
      // data source today (it was meant to also serve the per-product
      // health badge, but the drawer reuses it as its master fetch).
      // The select below covers BOTH consumers:
      //   - Health badge: score, photoCount, channel/draft/error counts
      //   - Drawer: full master fields, channelListings details, images
      // _count adds translations + relationsFrom (only outgoing — the
      // RelatedTab counts both directions but the badge is "outgoing
      // relations from this product" which matches the operator's
      // mental model of "what does this product link out to").
      // Cast to any after findUnique because the local Prisma client
      // type inference doesn't pick up the select shape correctly under
      // the v6/v7 mismatch (see TECH_DEBT #45). Runtime returns
      // exactly the selected fields including _count, images, and
      // channelListings — the cast just unblocks the local typecheck.
      const p = (await tx.measure('prisma', () =>
        prisma.product.findUnique({
        where: { id },
        select: {
          id: true, sku: true, name: true,
          basePrice: true, costPrice: true,
          totalStock: true, lowStockThreshold: true,
          description: true, bulletPoints: true, keywords: true,
          gtin: true, upc: true, ean: true, brand: true, productType: true,
          status: true, fulfillmentMethod: true,
          weightValue: true, weightUnit: true,
          isParent: true, parentId: true,
          amazonAsin: true, ebayItemId: true,
          createdAt: true, updatedAt: true, version: true,
          _count: {
            select: {
              images: true,
              channelListings: true,
              variations: true,
              translations: true,
              relationsFrom: true,
              // P.8 — count of child Products (parentId self-relation).
              // Drives the Variations tab badge in the drawer for
              // parent products. Distinct from `variations` which
              // counts the deprecated ProductVariation relation.
              children: true,
            },
          },
          images: {
            select: { url: true, type: true },
            orderBy: { createdAt: 'asc' },
          },
          channelListings: {
            select: {
              id: true, channel: true, marketplace: true, listingStatus: true,
              syncStatus: true, lastSyncStatus: true, lastSyncError: true,
              lastSyncedAt: true,
              isPublished: true, validationStatus: true, validationErrors: true,
              // F9 — drift signals. masterPrice/masterQuantity are
              // the snapshots Phase 13 maintains. Compared against
              // price/quantity, these tell us whether the listing has
              // diverged from the master (followMasterPrice=false +
              // values different = drift).
              price: true, masterPrice: true, followMasterPrice: true,
              quantity: true, masterQuantity: true, followMasterQuantity: true,
              externalListingId: true, title: true, description: true,
              platformAttributes: true,
            },
          },
        },
        }),
      )) as any
      if (!p) return reply.code(404).send({ error: 'Product not found' })

      // Build a list of issues with severity
      const issues: Array<{ severity: 'error' | 'warning' | 'info'; message: string; channel?: string; marketplace?: string }> = []

      // Master-data warnings
      if (!p.description) issues.push({ severity: 'warning', message: 'Missing description' })
      if (!p.bulletPoints || p.bulletPoints.length === 0) issues.push({ severity: 'warning', message: 'No bullet points' })
      if (!p.gtin && !p.upc && !p.ean) issues.push({ severity: 'warning', message: 'No GTIN/UPC/EAN' })
      if (!p.brand) issues.push({ severity: 'info', message: 'No brand set' })
      if (!p.productType) issues.push({ severity: 'info', message: 'No productType set' })
      if (p._count.images === 0) issues.push({ severity: 'error', message: 'No images uploaded' })
      else if (p._count.images < 3) issues.push({ severity: 'warning', message: `Only ${p._count.images} image(s) — channels typically require 3+` })

      // Stock warnings
      if (p.totalStock === 0) issues.push({ severity: 'error', message: 'Out of stock' })
      else if (p.totalStock <= p.lowStockThreshold) issues.push({ severity: 'warning', message: `Low stock (${p.totalStock} left)` })

      // Per-channel-listing issues
      let liveCount = 0, draftCount = 0, errorCount = 0
      for (const cl of p.channelListings) {
        if (cl.listingStatus === 'ACTIVE' && cl.isPublished) liveCount++
        else if (cl.listingStatus === 'DRAFT') draftCount++
        if (cl.listingStatus === 'ERROR' || cl.lastSyncStatus === 'FAILED' || cl.syncStatus === 'FAILED') {
          errorCount++
          issues.push({
            severity: 'error',
            message: cl.lastSyncError ?? `${cl.channel} sync failed`,
            channel: cl.channel,
            marketplace: cl.marketplace,
          })
        }
        if (cl.validationStatus === 'ERROR' && cl.validationErrors && cl.validationErrors.length > 0) {
          for (const ve of cl.validationErrors.slice(0, 3)) {
            issues.push({ severity: 'warning', message: ve, channel: cl.channel, marketplace: cl.marketplace })
          }
        }
      }

      // Composite score 0..100. Each error -10, each warning -3, each info -1, capped at 0.
      const score = Math.max(
        0,
        100 -
          issues.filter((i) => i.severity === 'error').length * 10 -
          issues.filter((i) => i.severity === 'warning').length * 3 -
          issues.filter((i) => i.severity === 'info').length * 1,
      )

      // P.6 — return shape extended for the drawer. Original health
      // badge consumers still get everything they had (productId, sku,
      // score, *Count fields, issues). Drawer additionally gets the
      // master product fields it was silently missing before this
      // commit — name, description, bullets, channelListings, images,
      // etc. were declared in the drawer's TS type but never returned
      // by this endpoint, so the drawer rendered empty Description /
      // Listings cards on every open. Now they populate.
      const payload = {
        productId: p.id,
        // Backward-compat health-badge fields
        sku: p.sku,
        score,
        photoCount: p._count.images,
        channelCount: p._count.channelListings,
        variantCount: p._count.variations,
        translationCount: p._count.translations,
        relationCount: p._count.relationsFrom,
        liveCount,
        draftCount,
        errorCount,
        issues,
        // Master product fields the drawer needs
        id: p.id,
        name: p.name,
        basePrice: p.basePrice ? p.basePrice.toString() : null,
        costPrice: p.costPrice ? p.costPrice.toString() : null,
        totalStock: p.totalStock,
        lowStockThreshold: p.lowStockThreshold,
        description: p.description,
        bulletPoints: p.bulletPoints,
        keywords: p.keywords,
        gtin: p.gtin,
        upc: p.upc,
        ean: p.ean,
        brand: p.brand,
        productType: p.productType,
        status: p.status,
        fulfillmentMethod: p.fulfillmentMethod,
        weightValue: p.weightValue,
        weightUnit: p.weightUnit,
        isParent: p.isParent,
        parentId: p.parentId,
        amazonAsin: p.amazonAsin,
        ebayItemId: p.ebayItemId,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        version: p.version,
        // Mirror _count for the frontend's `data._count.X` access
        // pattern (the drawer's TS type expects this shape).
        _count: {
          images: p._count.images,
          channelListings: p._count.channelListings,
          variations: p._count.variations,
          translations: p._count.translations,
          relationsFrom: p._count.relationsFrom,
          children: p._count.children,
        },
        images: p.images,
        channelListings: p.channelListings,
      }

      // EH.4 — Cache under the etag-derived key. The 30 s TTL acts as a
      // safety net; the etag-keyed invalidation does the real work.
      healthCache.set(cacheKey, payload)
      const header = tx.toHeader()
      if (header) reply.header('Server-Timing', header)
      return payload
    } catch (err: any) {
      fastify.log.error({ err }, '[products/:id/health] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // TAGS
  // ═══════════════════════════════════════════════════════════════════
  fastify.get('/tags', async (_request, reply) => {
    try {
      // MCP full control P3: read by services/products/tags.service.ts.
      return await listTags()
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.post('/tags', async (request, reply) => {
    try {
      const body = request.body as { name?: string; color?: string; icon?: string | null }
      if (!body.name?.trim()) return reply.code(400).send({ error: 'name required' })
      // MCP full control P7: written by services/products/tags.service.ts.
      return await createTag({ name: body.name, color: body.color, icon: body.icon })
    } catch (err: any) {
      if (err?.code === 'P2002') return reply.code(409).send({ error: 'Tag name already exists' })
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.patch('/tags/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = request.body as { name?: string; color?: string | null; icon?: string | null }
      // Only touch what was SENT. This read `color: body.color ?? null`, so renaming a tag
      // without resending its colour silently stripped it — the caller asked to change one
      // field and lost another. `undefined` now means "leave alone" and an explicit `null`
      // still clears it, which is the distinction the old expression could not make.
      const tag = await prisma.tag.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.color !== undefined ? { color: body.color } : {}),
          ...(body.icon !== undefined ? { icon: body.icon } : {}),
        },
      })
      return tag
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.delete('/tags/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      await prisma.tag.delete({ where: { id } })
      return { ok: true }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.post('/products/:id/tags', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = request.body as { tagIds?: string[] }
      const tagIds = Array.isArray(body.tagIds) ? body.tagIds : []
      // MCP full control P7: written by services/products/tags.service.ts.
      return { tags: await addProductTags(id, tagIds) }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.delete('/products/:id/tags/:tagId', async (request, reply) => {
    try {
      const { id, tagId } = request.params as { id: string; tagId: string }
      await removeProductTag(id, tagId)
      return { ok: true }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.post('/products/bulk-tag', async (request, reply) => {
    try {
      const body = request.body as {
        productIds?: string[]
        tagIds?: string[]
        mode?: 'add' | 'remove'
        /**
         * Apply to the VARIATIONS of any parent in `productIds` as well.
         *
         * A tag is a merchandising idea — "Clearance", "Summer 2026" — and a variation is the
         * same product in another size. Tag a parent without this and filtering by that tag
         * inside the family view returns nothing, which is exactly where someone would look.
         * Opt-in rather than automatic, because some tags genuinely are variation-level
         * ("damaged", "discontinued size") and the caller is the only one who knows which.
         */
        includeChildren?: boolean
      }
      const productIds = Array.isArray(body.productIds) ? body.productIds : []
      const tagIds = Array.isArray(body.tagIds) ? body.tagIds : []
      const mode = body.mode === 'remove' ? 'remove' : 'add'
      if (productIds.length === 0 || tagIds.length === 0) {
        return reply.code(400).send({ error: 'productIds[] + tagIds[] required' })
      }

      let targetIds = productIds
      if (body.includeChildren) {
        const kids = await prisma.product.findMany({
          where: { parentId: { in: productIds }, deletedAt: null },
          select: { id: true },
        })
        targetIds = [...new Set([...productIds, ...kids.map((k) => k.id)])]
      }

      // Set-at-a-time, not a nested loop. This ran one upsert per (product × tag): a 40-variation
      // family against 3 tags was 123 sequential round trips, and with `includeChildren` that is
      // the normal case rather than the extreme one.
      let touched = 0
      // What this press really changes, so an Undo puts back exactly that: a size that had the tag already keeps it.
      const had = await prisma.productTag.findMany({ where: { productId: { in: targetIds }, tagId: { in: tagIds } }, select: { productId: true, tagId: true } })
      let changes = had
      if (mode === 'add') {
        const rows = targetIds.flatMap((productId) => tagIds.map((tagId) => ({ productId, tagId })))
        const held = new Set(had.map((t) => `${t.productId} ${t.tagId}`))
        changes = rows.filter((r) => !held.has(`${r.productId} ${r.tagId}`))
        const res = await prisma.productTag.createMany({ data: rows, skipDuplicates: true })
        touched = res.count
      } else {
        const res = await prisma.productTag.deleteMany({
          where: { productId: { in: targetIds }, tagId: { in: tagIds } },
        })
        touched = res.count
      }
      // `products` is what the caller asked for expanded to what was actually written, so a
      // client can say "tagged 41 products" instead of guessing.
      return { ok: true, mode, touched, products: targetIds.length, changes }
    } catch (err: any) {
      fastify.log.error({ err }, '[products/bulk-tag] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // BUNDLES
  // ═══════════════════════════════════════════════════════════════════
  fastify.get('/bundles', async (_request, reply) => {
    try {
      const bundles = await prisma.bundle.findMany({
        include: {
          components: {
            include: {
              // No FK to Product on BundleComponent — fetch product details manually below
            } as any,
          },
        },
        orderBy: { updatedAt: 'desc' },
      })
      // Hydrate component products
      const allProductIds = new Set<string>()
      for (const b of bundles) {
        allProductIds.add(b.productId)
        for (const c of b.components) allProductIds.add(c.productId)
      }
      const productList = await prisma.product.findMany({
        where: { id: { in: Array.from(allProductIds) } },
        select: { id: true, sku: true, name: true, basePrice: true, totalStock: true },
      })
      const productMap = new Map(productList.map((p) => [p.id, p]))

      return {
        items: bundles.map((b) => ({
          id: b.id,
          productId: b.productId,
          name: b.name,
          description: b.description,
          isActive: b.isActive,
          computedCostCents: b.computedCostCents,
          wrapperProduct: productMap.get(b.productId) ?? null,
          components: b.components.map((c) => ({
            id: c.id,
            productId: c.productId,
            quantity: c.quantity,
            unitCostCents: c.unitCostCents,
            product: productMap.get(c.productId) ?? null,
          })),
          // Computed available stock = min over components of (stock / qty)
          availableStock: b.components.length === 0
            ? 0
            : Math.min(...b.components.map((c) => {
                const p = productMap.get(c.productId)
                return Math.floor((p?.totalStock ?? 0) / Math.max(1, c.quantity))
              })),
          createdAt: b.createdAt,
          updatedAt: b.updatedAt,
        })),
      }
    } catch (err: any) {
      fastify.log.error({ err }, '[bundles list] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.post('/bundles', async (request, reply) => {
    try {
      const body = request.body as {
        productId?: string
        name?: string
        description?: string
        components?: Array<{ productId: string; quantity?: number; unitCostCents?: number }>
      }
      if (!body.productId || !body.name) return reply.code(400).send({ error: 'productId + name required' })
      const components = Array.isArray(body.components) ? body.components : []

      const bundle = await prisma.bundle.create({
        data: {
          productId: body.productId,
          name: body.name,
          description: body.description ?? null,
          components: {
            create: components.map((c) => ({
              productId: c.productId,
              quantity: c.quantity ?? 1,
              unitCostCents: c.unitCostCents ?? null,
            })),
          },
        },
        include: { components: true },
      })
      return bundle
    } catch (err: any) {
      if (err?.code === 'P2002') return reply.code(409).send({ error: 'Product is already a bundle' })
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.get('/bundles/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const bundle = await prisma.bundle.findUnique({
      where: { id },
      include: { components: true },
    })
    if (!bundle) return reply.code(404).send({ error: 'Bundle not found' })
    return bundle
  })

  fastify.patch('/bundles/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = request.body as {
        name?: string
        description?: string
        isActive?: boolean
        components?: Array<{ productId: string; quantity?: number; unitCostCents?: number }>
      }
      const updates: any = {}
      if (body.name != null) updates.name = body.name
      if (body.description != null) updates.description = body.description
      if (body.isActive != null) updates.isActive = body.isActive
      if (body.components) {
        // Replace components atomically
        await prisma.bundleComponent.deleteMany({ where: { bundleId: id } })
        updates.components = {
          create: body.components.map((c) => ({
            productId: c.productId,
            quantity: c.quantity ?? 1,
            unitCostCents: c.unitCostCents ?? null,
          })),
        }
      }
      const bundle = await prisma.bundle.update({
        where: { id },
        data: updates,
        include: { components: true },
      })
      return bundle
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.delete('/bundles/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      await prisma.bundle.delete({ where: { id } })
      return { ok: true }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // SAVED VIEWS
  // ═══════════════════════════════════════════════════════════════════
  await fastify.register(savedViewPersistenceRoutes)

  // ═══════════════════════════════════════════════════════════════════
  // BULK CATALOG ACTIONS — promote to parent / attach as child / set status
  // (Bulk publish to channels uses /api/listings/bulk-action which already
  // exists; this is for product-level actions.)
  // ═══════════════════════════════════════════════════════════════════
  /**
   * Commit 0 — route through MasterStatusService.
   *
   * Was: raw `prisma.product.updateMany` that silently bypassed the
   * cascade. Listings on Amazon/eBay stayed visible while the seller
   * had marked the products INACTIVE in Nexus — buyers placed orders
   * on rows the seller thought were off-shelf.
   *
   * Now: per-product call to `masterStatusService.update()` inside a
   * single outer `$transaction` so the whole batch is atomic, and
   * each call cascades to ChannelListing.listingStatus + enqueues an
   * OutboundSyncQueue STATUS_UPDATE row + writes an AuditLog. The
   * service auto-skips the post-commit BullMQ enqueue when ctx.tx is
   * supplied (would queue jobs against rolled-back rows otherwise) —
   * the cron drain (~60s) picks up PENDING rows from the DB, which is
   * the source of truth.
   *
   * Per-product errors (terminal listing states, missing rows,
   * etc.) are surfaced in errors[] so the caller's bulk-edit grid
   * can render per-row feedback. The outer tx still commits the
   * successful subset on partial failure — only an exception
   * thrown OUT of the callback rolls back.
   */
  fastify.post('/products/bulk-status', async (request, reply) => {
    try {
      const body = request.body as { productIds?: string[]; status?: string; includeChildren?: boolean }
      const productIds = Array.isArray(body.productIds) ? body.productIds : []
      const status = (body.status ?? '').toUpperCase() as
        | 'ACTIVE'
        | 'DRAFT'
        | 'INACTIVE'
      if (productIds.length === 0) {
        return reply.code(400).send({ error: 'productIds[] required' })
      }
      if (!['ACTIVE', 'DRAFT', 'INACTIVE'].includes(status)) {
        return reply.code(400).send({ error: 'status must be ACTIVE | DRAFT | INACTIVE' })
      }
      const actor = userIdFor(request)

      const errors: Array<{ id: string; error: string }> = []
      let updated = 0
      let cascadedListings = 0
      // The status each changed product had, so an Undo puts back exactly that (a size may have had another one).
      const changes: Array<{ id: string; from: string | null }> = []
      const queuedSyncIds: string[] = []

      // Cap N to keep one transaction reasonable. With 50 products at
      // ~5 listings each we're at 250 ChannelListing updates per tx
      // — well within Postgres comfort.
      if (productIds.length > 200) {
        return reply.code(400).send({
          error: `max 200 products per bulk-status call (got ${productIds.length})`,
        })
      }

      // A parent whose variations keep their old status is a contradiction, not a preference:
      // measured on this database, AIR-MESH-JACKET-MEN is INACTIVE while all 6 of its variations
      // differ. The status cascaded to ChannelListing but never to the child PRODUCTS.
      const targetIds = await expandToFamily(productIds, body.includeChildren)
      if (targetIds.length > FAMILY_MAX) {
        return reply.code(400).send({
          error: `that selection expands to ${targetIds.length} products — work in smaller batches`,
        })
      }

      await prisma.$transaction(async (tx) => {
        for (const id of targetIds) {
          try {
            const r = await masterStatusService.update(id, status, {
              tx,
              actor,
              reason: 'bulk-status',
            })
            if (r.changed) {
              updated++
              changes.push({ id, from: r.oldStatus })
              cascadedListings += r.cascadedListingIds.length
              queuedSyncIds.push(...r.queuedSyncIds)
            }
          } catch (err) {
            errors.push({
              id,
              error: err instanceof Error ? err.message : String(err),
            })
          }
        }
      })

      // Cron drain (~60s) picks up the OutboundSyncQueue PENDING rows
      // and pushes to channels. We don't fire BullMQ here because (a)
      // it'd be a separate detached await per queueId and (b) the cron
      // is the source of truth for retries anyway.
      // Cache mirror — refresh every id we touched (errors[] is small).
      await refreshCacheRows(
        targetIds.filter((id) => !errors.some((e) => e.id === id)),
      )
      return {
        ok: errors.length === 0,
        updated,
        changes,
        cascadedListings,
        queuedSyncCount: queuedSyncIds.length,
        errors: errors.length > 0 ? errors : undefined,
      }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.post('/products/bulk-duplicate', async (request, reply) => {
    try {
      const body = request.body as { productIds?: string[]; includeChildren?: boolean }
      const productIds = Array.isArray(body.productIds) ? body.productIds : []
      if (productIds.length === 0) return reply.code(400).send({ error: 'productIds[] required' })

      const sources = await prisma.product.findMany({ where: { id: { in: productIds } } })
      // Children of the selected PARENTS, so a family can be cloned as a family. Fetched up
      // front so the cap below counts what will actually be written, not what was selected.
      const kids = body.includeChildren
        ? await prisma.product.findMany({
            where: { parentId: { in: sources.filter((p) => p.parentId === null).map((p) => p.id) }, deletedAt: null },
          })
        : []
      if (sources.length + kids.length > 50) {
        return reply.code(400).send({
          error: `that would create ${sources.length + kids.length} products — max 50 per call`,
        })
      }

      const stampFor = () => `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`
      // One shape for both passes, so a clone of a variation and a clone of a parent cannot
      // drift apart in what they carry.
      const cloneData = (src: typeof sources[number], parentId: string | null) => ({
        sku: `${src.sku}-COPY-${stampFor()}`,
        name: `${src.name} (copy)`,
        basePrice: src.basePrice,
        totalStock: 0,
        status: 'DRAFT' as const,
        brand: src.brand,
        productType: src.productType,
        fulfillmentMethod: src.fulfillmentMethod,
        description: src.description,
        bulletPoints: src.bulletPoints,
        keywords: src.keywords,
        categoryAttributes: (src.categoryAttributes as any) ?? null,
        // Both were dropped before, so duplicating a parent produced a standalone product that
        // was not even flagged as a parent — the copy could never hold variations, and a copied
        // VARIATION was silently promoted out of its family.
        isParent: src.isParent,
        parentId,
        // What makes the copy of a family a family: its axes, each size's own values, its product family. Without them the
        // copy had sizes that nobody could tell apart (2026-12-24).
        variationTheme: src.variationTheme,
        variationAxes: src.variationAxes,
        variationAxisCodes: src.variationAxisCodes,
        variationValueOrder: (src.variationValueOrder as any) ?? undefined,
        variantAttributes: (src.variantAttributes as any) ?? undefined,
        familyId: src.familyId,
      })

      const cloned = []
      const newIdBySourceParent = new Map<string, string>()
      // Parents first: a child clone needs its new parent's id to point at.
      for (const src of sources) {
        const row = await prisma.product.create({ data: cloneData(src, src.parentId) })
        if (src.parentId === null) newIdBySourceParent.set(src.id, row.id)
        cloned.push(row)
      }
      for (const kid of kids) {
        const newParent = newIdBySourceParent.get(kid.parentId as string)
        if (!newParent) continue
        cloned.push(await prisma.product.create({ data: cloneData(kid, newParent) }))
      }
      // F.1 — keep ProductReadCache in sync so the new rows appear
      // on /products immediately. Without this the create commits but
      // the grid (which reads from cache) keeps showing the old list.
      await refreshCacheRows(cloned.map((c) => c.id))
      return { ok: true, created: cloned.length, products: cloned.map((c) => ({ id: c.id, sku: c.sku })) }
    } catch (err: any) {
      fastify.log.error({ err }, '[bulk-duplicate] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // PATCH /api/products/:id — small whitelisted update for inline
  // quick-edit cells in the Grid lens. Avoids re-using the heavy
  // /products/bulk endpoint which is geared at the bulk-operations grid.
  //
  // Phase 13c → P0/B4 — basePrice, totalStock, and direct-field
  // updates all run inside ONE outer $transaction so a request like
  // { basePrice: 100, totalStock: 50, name: "X" } either commits
  // every change or rolls back every change. Previously each call
  // opened its own transaction; a failure on stock left the
  // already-committed basePrice + cascade visible to the next read.
  //
  //   basePrice  → MasterPriceService.update(..., { tx })
  //   totalStock → applyStockMovement({ ..., tx })  (B4 added tx support)
  //   other      → tx.product.update(...)
  //
  // BullMQ enqueue for cascade is suppressed when we pass tx into the
  // services — we add the jobs after the outer commit lands so we
  // never queue work for a transaction that may roll back.
  fastify.patch('/products/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = (request.body ?? {}) as any
      const actor = userIdFor(request)
      const reason = 'inline-grid-edit'

      // Prefetch — confirm product exists once, get current totalStock for
      // the stock-delta computation, and surface a clean 404 before any
      // service call mutates anything.
      const current = await prisma.product.findUnique({
        where: { id },
        select: { id: true, totalStock: true, version: true, updatedAt: true },
      })
      if (!current) {
        return reply.code(404).send({ error: 'Product not found' })
      }

      // Commit 0 — optimistic concurrency. The caller may pass the
      // version they read with via If-Match header (preferred) or
      // body.expectedVersion (fallback for clients that can't set
      // headers). If supplied, we CAS-bump version inside the tx; on
      // mismatch we return 409 with the current version so the
      // client can refresh and retry. Without a hint the server
      // unconditionally bumps version so every successful PATCH
      // moves it forward — keeping the field useful as a freshness
      // signal even for callers that don't yet send If-Match.
      const ifMatch = request.headers['if-match']
      const headerVersion =
        typeof ifMatch === 'string' && /^\d+$/.test(ifMatch)
          ? Number(ifMatch)
          : undefined
      const bodyVersion =
        typeof body.expectedVersion === 'number' &&
        Number.isFinite(body.expectedVersion)
          ? Number(body.expectedVersion)
          : undefined
      const expectedVersion = headerVersion ?? bodyVersion

      // Validate basePrice up front so we fail fast outside the tx.
      let newBasePrice: number | undefined
      if (body.basePrice !== undefined) {
        const v = Number(body.basePrice)
        if (!Number.isFinite(v) || v < 0) {
          return reply
            .code(400)
            .send({ error: 'basePrice must be a non-negative number' })
        }
        newBasePrice = v
      }
      // Compute stock delta up front so the outer tx body is purely write.
      let stockDelta = 0
      if (body.totalStock !== undefined) {
        const newTotal = Math.max(0, Math.floor(Number(body.totalStock) || 0))
        stockDelta = newTotal - (current.totalStock ?? 0)
      }
      // Pre-collect direct field updates so the in-tx code is simple.
      const directFields = [
        'name',
        'lowStockThreshold',
        'status',
        'fulfillmentMethod',
        'brand',
        'productType',
        'description',
      ] as const
      const directData: any = {}
      let directDirty = false
      for (const k of directFields) {
        if (body[k] === undefined) continue
        if (k === 'lowStockThreshold') {
          directData[k] = Math.max(0, Math.floor(Number(body[k]) || 0))
        } else if (k === 'fulfillmentMethod') {
          directData[k] = body[k] || null
        } else {
          directData[k] = body[k]
        }
        directDirty = true
      }
      const hasMutations =
        newBasePrice !== undefined || stockDelta !== 0 || directDirty

      // No-op PATCH (empty body). Return the current state without bumping
      // version — caller may be polling with no actual change to write.
      if (!hasMutations) {
        // The version is checked here too: answering the version read now to a caller whose If-Match is older would
        // tell it that a change it never saw was its own (the product grid sends its next cell at what it is answered).
        if (expectedVersion !== undefined && expectedVersion !== current.version) {
          return reply.code(409).send({
            error: 'Product version mismatch — another change landed first',
            code: 'VERSION_CONFLICT',
            expectedVersion,
            currentVersion: current.version,
            currentUpdatedAt: current.updatedAt.toISOString(),
          })
        }
        return {
          id,
          version: current.version,
          basePrice: undefined,
          noop: true,
        }
      }

      // P0/B4 — single outer transaction. masterPriceService and
      // applyStockMovement both honour the supplied tx (and suppress
      // their post-commit BullMQ enqueue when given one — see service
      // docstrings). Version bump owns the lock so the field updates
      // below don't double-increment.
      // The version THIS edit wrote, from its own version bump inside the transaction (the field writes below never
      // bump it again). The read after the commit may already carry someone else's next write; answering with it would
      // let the caller count that write as its own and send its next change over it unseen.
      let writtenVersion: number | null = null
      try {
        await prisma.$transaction(async (tx) => {
          if (expectedVersion !== undefined) {
            // CAS version bump — Prisma throws P2025 if the row whose
            // (id, version) tuple we asked for doesn't exist. We catch
            // and rethrow as VERSION_CONFLICT so the outer handler can
            // map it to a 409 with the fresh version attached.
            try {
              writtenVersion = (await tx.product.update({
                where: { id, version: expectedVersion },
                data: { version: { increment: 1 } },
                select: { version: true },
              })).version
            } catch (err: any) {
              if (err?.code === 'P2025') {
                throw Object.assign(
                  new Error(
                    'Product version mismatch — another change landed first',
                  ),
                  { code: 'VERSION_CONFLICT' },
                )
              }
              throw err
            }
          } else {
            // No CAS — still bump version so the field is a useful
            // freshness signal even for callers that don't send If-Match.
            writtenVersion = (await tx.product.update({
              where: { id },
              data: { version: { increment: 1 } },
              select: { version: true },
            })).version
          }

          if (newBasePrice !== undefined) {
            await masterPriceService.update(id, newBasePrice, {
              actor,
              reason,
              tx,
              can: permissionCheckerFor(request),
            })
          }
          if (stockDelta !== 0) {
            await applyStockMovement({
              productId: id,
              change: stockDelta,
              reason: 'MANUAL_ADJUSTMENT',
              notes: 'inline grid edit',
              actor,
              tx,
            })
          }
          if (directDirty) {
            // Note: NO version increment here — version was bumped at the
            // top of the tx so this update is just the field changes.
            await tx.product.update({
              where: { id },
              data: directData,
            })

            // SCT.6c — fulfillment method CASCADES to variants. The AIREON
            // FBA→FBM conversion stalled because the edit page changed the
            // MASTER while all 24 variants kept fulfillmentMethod='FBA', and
            // the fail-closed FBA guard reads the VARIANT — with no UI path
            // to fix it. Going FBM, a variant with LIVE FBA evidence (FBA
            // stock on hand or an active FBA offer) is held back fail-closed;
            // going FBA cascades plainly (locking harder is always safe).
            if (directData.fulfillmentMethod !== undefined) {
              const kids = await tx.product.findMany({
                where: { parentId: id, deletedAt: null },
                select: { id: true },
              })
              if (kids.length > 0) {
                let targetIds = kids.map((k) => k.id)
                if (String(directData.fulfillmentMethod).toUpperCase() === 'FBM') {
                  const held = new Set<string>()
                  const fbaStock = await tx.stockLevel.findMany({
                    where: { productId: { in: targetIds }, location: { code: 'AMAZON-EU-FBA' }, quantity: { gt: 0 } },
                    select: { productId: true },
                  })
                  for (const r of fbaStock) held.add(r.productId)
                  const fbaOffers = await tx.offer.findMany({
                    where: { channelListing: { productId: { in: targetIds } }, fulfillmentMethod: 'FBA', isActive: true },
                    select: { channelListing: { select: { productId: true } } },
                  }).catch(() => [] as Array<{ channelListing: { productId: string } | null }>)
                  for (const o of fbaOffers) if (o.channelListing?.productId) held.add(o.channelListing.productId)
                  targetIds = targetIds.filter((kid) => !held.has(kid))
                  if (held.size > 0) {
                    request.log.warn({ productId: id, held: held.size }, 'fulfillmentMethod cascade: variants with live FBA evidence held back')
                  }
                }
                if (targetIds.length > 0) {
                  await tx.product.updateMany({
                    where: { id: { in: targetIds } },
                    data: { fulfillmentMethod: directData.fulfillmentMethod },
                  })
                }
              }
            }
          }
        })
      } catch (err: any) {
        // A master price the product's own rules refuse (not above 0, outside its floor/ceiling): one plain sentence.
        if (err instanceof MasterPriceRefusedError) return reply.code(400).send({ error: err.message, code: err.code })
        // S1 (F5) — a person without products.price.edit: refused, and the whole edit rolled back with it.
        if (err instanceof MasterPricePermissionError) return reply.code(403).send({ error: err.message, code: err.code })
        if (err?.code === 'VERSION_CONFLICT') {
          // Read the latest version so the client can refresh + retry.
          const latest = await prisma.product.findUnique({
            where: { id },
            select: { version: true, updatedAt: true },
          })
          return reply.code(409).send({
            error: err.message,
            code: 'VERSION_CONFLICT',
            expectedVersion,
            currentVersion: latest?.version ?? null,
            currentUpdatedAt: latest?.updatedAt?.toISOString() ?? null,
          })
        }
        throw err
      }

      // Return the post-update view. Single round-trip, fresh values,
      // matches the prior response shape so frontend callers don't
      // need to change.
      const updated = await prisma.product.findUnique({
        where: { id },
        select: {
          id: true,
          sku: true,
          name: true,
          basePrice: true,
          totalStock: true,
          lowStockThreshold: true,
          status: true,
          fulfillmentMethod: true,
          brand: true,
          productType: true,
          version: true,
          updatedAt: true,
        },
      })
      if (!updated) {
        // Edge case: product deleted between our prefetch and now.
        return reply.code(404).send({ error: 'Product not found' })
      }

      // Content auto-publish: if name or description changed, enqueue
      // FULL_SYNC for listings that follow master title and have auto-publish on.
      if (body.name !== undefined || body.description !== undefined) {
        void enqueueContentSyncForProduct(id)
      }

      await refreshCacheRows([id])

      return {
        ...updated,
        version: writtenVersion ?? updated.version,
        basePrice: Number(updated.basePrice),
      }
    } catch (err: any) {
      if (err?.code === 'P2025') return reply.code(404).send({ error: 'Product not found' })
      fastify.log.error({ err }, '[PATCH /products/:id] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // F3 — GET /api/products/:id/activity
  // Surfaces the AuditLog timeline for a product. Newest-first,
  // paginated, ETag-cached so the drawer's polling collapses to 304s
  // when nothing has happened.
  //
  // Filters AuditLog rows where entityType='Product' AND entityId=:id.
  // Returns slim before/after diffs (writers already trim to changed
  // fields per AuditLogService's contract) plus metadata + actor +
  // timestamp.
  fastify.get<{
    Params: { id: string }
    Querystring: { limit?: string; offset?: string }
  }>('/products/:id/activity', async (request, reply) => {
    try {
      const { id } = request.params
      const limit = Math.min(
        Math.max(parseInt(request.query.limit ?? '50', 10) || 50, 1),
        200,
      )
      const offset = Math.max(parseInt(request.query.offset ?? '0', 10) || 0, 0)

      // ETag: count + max(createdAt) for this entity. The listEtag
      // helper supports a custom timestamp field for AuditLog (which
      // has only createdAt — no updatedAt).
      const { etag } = await listEtag(prisma, {
        model: 'auditLog',
        where: { entityType: 'Product', entityId: id },
        filterContext: { kind: 'product-activity', id, limit, offset },
        timestampField: 'createdAt',
      })
      reply.header('ETag', etag)
      reply.header('Cache-Control', 'private, max-age=0, must-revalidate')
      if (matches(request, etag)) {
        return reply.code(304).send()
      }

      const [total, rows] = await Promise.all([
        prisma.auditLog.count({
          where: { entityType: 'Product', entityId: id },
        }),
        prisma.auditLog.findMany({
          where: { entityType: 'Product', entityId: id },
          orderBy: { createdAt: 'desc' },
          take: limit,
          skip: offset,
          select: {
            id: true,
            action: true,
            userId: true,
            before: true,
            after: true,
            metadata: true,
            createdAt: true,
          },
        }),
      ])
      return { total, items: rows }
    } catch (err: any) {
      fastify.log.error({ err }, '[products/:id/activity] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // POST /api/products/bulk-set-stock — set absolute totalStock for N
  // products (and/or update lowStockThreshold).
  //
  // P0/B3 — totalStock writes route through applyStockMovement so the
  // StockLevel ledger, ChannelListing cascade (Phase 13b), and audit
  // trail all fire. Previous direct prisma.product.updateMany() left
  // every channel listing's masterQuantity stale, never enqueued an
  // outbound sync, and never wrote a StockMovement audit row. At
  // scale that's silent inventory drift.
  //
  // lowStockThreshold has no cascade — direct updateMany is correct.
  // We separate the two paths so each takes the right route.
  //
  // Per-product partial failures (e.g. negative-stock guard rejecting
  // a single product) are surfaced via the errors[] array rather than
  // collapsing the whole request — the bulk-edit grid relies on this
  // to render per-cell error highlighting.
  fastify.post('/products/bulk-set-stock', async (request, reply) => {
    try {
      const body = request.body as {
        productIds?: string[]
        totalStock?: number
        lowStockThreshold?: number
      }
      const productIds = Array.isArray(body.productIds) ? body.productIds : []
      if (productIds.length === 0) {
        return reply.code(400).send({ error: 'productIds[] required' })
      }
      const actor = userIdFor(request)
      const reason = 'bulk-set-stock'

      const errors: Array<{ id: string; field: string; error: string }> = []
      let stockUpdated = 0
      let thresholdUpdated = 0

      // Threshold path — atomic, cheap, no cascade.
      if (typeof body.lowStockThreshold === 'number') {
        const newThreshold = Math.max(0, Math.floor(body.lowStockThreshold))
        const r = await prisma.product.updateMany({
          where: { id: { in: productIds } },
          data: {
            lowStockThreshold: newThreshold,
            version: { increment: 1 },
          },
        })
        thresholdUpdated = r.count
      }

      // Stock path — one applyStockMovement per product so each gets a
      // StockMovement row + ChannelListing cascade. Read current totals
      // in one findMany; loop computes delta = newTotal - current and
      // skips no-ops. Fails per-product without aborting the batch.
      if (typeof body.totalStock === 'number') {
        const newTotal = Math.max(0, Math.floor(body.totalStock))
        const currentRows = await prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, totalStock: true },
        })
        const currentByid = new Map(currentRows.map((r) => [r.id, r.totalStock ?? 0]))
        // Pre-flight: surface ids that don't exist as errors so callers
        // can highlight them rather than silently dropping.
        for (const id of productIds) {
          if (!currentByid.has(id)) {
            errors.push({ id, field: 'totalStock', error: 'Product not found' })
          }
        }
        for (const id of currentByid.keys()) {
          const current = currentByid.get(id) ?? 0
          const delta = newTotal - current
          if (delta === 0) {
            stockUpdated++ // count as "applied" — caller asked for newTotal, it already matches
            continue
          }
          try {
            await applyStockMovement({
              productId: id,
              change: delta,
              reason: 'MANUAL_ADJUSTMENT',
              notes: 'bulk-set-stock',
              actor,
            })
            stockUpdated++
          } catch (err) {
            errors.push({
              id,
              field: 'totalStock',
              error: err instanceof Error ? err.message : String(err),
            })
          }
        }
      }

      await refreshCacheRows(
        productIds.filter((id) => !errors.some((e) => e.id === id)),
      )
      return {
        ok: errors.length === 0,
        updated: Math.max(stockUpdated, thresholdUpdated),
        stockUpdated,
        thresholdUpdated,
        errors: errors.length > 0 ? errors : undefined,
        reason,
      }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // F.1 — SOFT DELETE
  //
  // POST /api/products/bulk-soft-delete  body: { productIds: string[] }
  //
  // Soft-delete sets Product.deletedAt = now() on each id and writes one
  // AuditLog row each, so the list of deleted products can say who and
  // when. The way back is `POST /api/products/bulk-restore`
  // (products-deleted.routes.ts). Cascading channel teardown is
  // intentionally NOT triggered here — operators may restore within
  // minutes; we keep ChannelListings dormant rather than tearing
  // them down + needing to recreate. A deleted product stays until a
  // person deletes it for good; nothing removes it by itself.
  //
  // Cap: 200 ids per call, mirroring bulk-status.
  // ═══════════════════════════════════════════════════════════════════
  /**
   * Expand parents to include their variations.
   *
   * The grid selects a parent as ONE row — the checkbox answers "which rows", not "how deep" —
   * so the reach of an action is declared by the action, not by the selection. Every bulk route
   * that can sensibly apply to a family takes `includeChildren` and calls this.
   *
   * Measured on this catalogue: 14 parents expand to 315 products, so the expansion is routinely
   * larger than the 200-id input cap and needs its own, larger ceiling rather than the same one.
   */
  const expandToFamily = async (productIds: string[], includeChildren?: boolean) => {
    if (!includeChildren) return productIds
    const kids = await prisma.product.findMany({
      where: { parentId: { in: productIds }, deletedAt: null },
      select: { id: true },
    })
    return [...new Set([...productIds, ...kids.map((k) => k.id)])]
  }

  /** Ceiling for the EXPANDED set. One transaction of this size is comfortable; beyond it the
   *  caller should work in batches rather than have us silently do a partial job. */
  const FAMILY_MAX = 1000

  const softDelete = async (
    productIds: string[],
    target: Date,
    request: any,
    reply: any,
    maxProducts = 200,
  ) => {
    if (productIds.length === 0) {
      return reply.code(400).send({ error: 'productIds[] required' })
    }
    if (productIds.length > maxProducts) {
      return reply.code(400).send({
        error: `max ${maxProducts} products per call (got ${productIds.length})`,
      })
    }
    const actor = userIdFor(request)

    const result = await prisma.$transaction(async (tx) => {
      // Read the current state so the AuditLog before/after snapshot
      // captures what actually flipped (skips no-op rows where the
      // bin state already matches the target).
      const rows = await tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, sku: true, deletedAt: true },
      })
      const eligible = rows.filter((r) => r.deletedAt === null)
      if (eligible.length === 0) {
        await productReadCacheService.refreshInTransaction(tx, productIds)
        return { changed: 0, skipped: rows.length }
      }
      const updated = await tx.product.updateMany({
        where: { id: { in: eligible.map((r) => r.id) } },
        data: { deletedAt: target },
      })
      // AuditLog one row per product so the recycle bin can render a
      // per-row "deleted by X at Y" footer cheaply.
      await tx.auditLog.createMany({
        data: eligible.map((r) => ({
          userId: actor,
          entityType: 'Product',
          entityId: r.id,
          action: 'soft-delete',
          before: { deletedAt: null },
          after: { deletedAt: target.toISOString() },
          metadata: { sku: r.sku, source: 'products-bulk' },
        })),
      })
      // Commit the bin state and its grid projection together. Parallel per-row refreshes
      // conflicted and left deleted rows visible while the live count had already shrunk.
      await productReadCacheService.refreshInTransaction(tx, productIds)
      return { changed: updated.count, skipped: rows.length - updated.count }
    }, { timeout: 30_000 })

    return result
  }

  fastify.post('/products/bulk-soft-delete', {
    preHandler: allowApiKeyScope('products:write'),
  }, async (request, reply) => {
    try {
      const body = request.body as { productIds?: string[]; includeChildren?: boolean }
      const productIds = Array.isArray(body.productIds) ? body.productIds : []
      if (productIds.length > 200) return reply.code(400).send({ error: 'max 200 selected products per call' })
      // Without this a soft-deleted parent leaves its variations alive but unreachable: the grid
      // lists `parentId: null` only, so they vanish from view while still existing, still
      // counted, still syncing. Zero such rows exist today, which is luck rather than design.
      const targetIds = await expandToFamily(productIds, body.includeChildren)
      if (targetIds.length > FAMILY_MAX) {
        return reply.code(400).send({
          error: `that selection expands to ${targetIds.length} products — work in smaller batches`,
        })
      }
      const r = await softDelete(targetIds, new Date(), request, reply, FAMILY_MAX)
      // The helper sends its own 400 on validation; if we got here with
      // an undefined return, the reply is already mailed.
      if (r === undefined) return
      return { ok: true, ...r }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // F.1 — "Delete for good" from the recycle bin, operator-initiated.
  // Two safety rails: (1) row must already be in the bin —
  // either Product.deletedAt is set, or it's a ghost cache row whose
  // Product was already purged but the ProductReadCache entry leaked;
  // (2) the same 200-id cap as the other bulk endpoints.
  //
  // ProductReadCache wipe is part of the cascade — the /products bin
  // UI reads from the cache, and historic cache drift (a Product
  // purged without its cache row) caused the original "still see them
  // after delete" symptom.
  // ═══════════════════════════════════════════════════════════════════
  // D.3 — Hard-delete pre-flight. Reports the operational warnings the
  // confirm modal needs to render before the operator picks a
  // channelAction. Read-only; no state changes.
  //
  // GET /api/products/hard-delete-preflight?ids=id1,id2,...
  //   → {
  //       channelListings: [{ productId, channel, marketplace, externalListingId }, ...],
  //       openOrders:      [{ productId, orderId, channelOrderId, channel, status }, ...],
  //       activeBundles:   [{ productId, bundleId, role: 'master' | 'component' }, ...],
  //       fbaInventory:    [{ productId, marketplaceId, fulfillmentCenterId, quantity }, ...],
  //     }
  // ═══════════════════════════════════════════════════════════════════
  fastify.post('/products/operational-impact', {
    preHandler: async request => { await assertRequestPermission(request, 'products.view') },
  }, async (request, reply) => {
    try {
      return reply.send(await readOperationalImpact(parseOperationalImpact(request.body)))
    } catch (err: any) {
      return reply.code(err?.statusCode ?? 500).send({ error: err?.code ?? 'impact_read_failed', refusal: err?.message ?? String(err) })
    }
  })

  fastify.get('/products/hard-delete-preflight', async (request, reply) => {
    try {
      const q = request.query as { ids?: string }
      const ids = (q.ids ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      if (ids.length === 0) {
        return reply.code(400).send({ error: 'ids query param required (comma-separated)' })
      }
      if (ids.length > OPERATIONAL_IMPACT_TARGET_CAP) {
        return reply.code(400).send({ error: `max ${OPERATIONAL_IMPACT_TARGET_CAP} ids per call (got ${ids.length})` })
      }
      return reply.send(await readHardDeletePreflight(ids))
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.post('/products/bulk-hard-delete', {
    preHandler: async (request) => assertRequestPermission(request, 'products.delete'),
  }, async (request, reply) => {
    try {
      const body = request.body as {
        productIds?: string[]
        /** D.1 — what to do with each channel listing as part of the
         *  cascade. 'none' = local-only delete, channel listings stay
         *  in place (but their parent Product is gone, so they cascade
         *  via FK). 'unpublish' = pause the offer on each channel but
         *  keep the listing record (Amazon: discontinued; eBay: end
         *  listing; Shopify: set status=DRAFT). 'delete' = best-effort
         *  remove the listing on each channel. Default 'none' for
         *  back-compat with callers that haven't been updated. */
        channelAction?: 'none' | 'unpublish' | 'delete'
      }
      const productIds = Array.isArray(body.productIds) ? body.productIds : []
      const channelAction: 'none' | 'unpublish' | 'delete' = body.channelAction ?? 'none'
      if (productIds.length === 0) {
        return reply.code(400).send({ error: 'productIds[] required' })
      }
      if (productIds.length > 200) {
        return reply.code(400).send({
          error: `max 200 products per call (got ${productIds.length})`,
        })
      }
      const actor = userIdFor(request)

      // 🔴 PLAN Step 1.3 (R-39) — an eBay unpublish sets quantity 0, which only HIDES the item while
      // the seller's out-of-stock control is on; off, it would END the ItemID. The guard below must
      // know which before it deletes anything, so the preference is read here — once per account,
      // bounded, BEFORE the transaction (a network call never holds it open). Unknown = refused.
      const ebayOutOfStock = new Map<string, import('../services/channel-delist.service.js').EbayOutOfStockControl>()
      if (channelAction === 'unpublish') {
        const { whereDelistTargets } = await import('../services/outbound-enqueue.js')
        const { readEbayOutOfStockPreference } = await import('../services/channel-delist.service.js')
        const ebayTargets = (await prisma.channelListing.findMany({
          where: { ...whereDelistTargets(productIds), channel: 'EBAY' },
          select: { channel: true, channelConnectionId: true, marketplace: true, region: true },
        })).filter((row) => row.channel === 'EBAY' && row.channelConnectionId)
        const markets = new Map<string, string>()
        for (const row of ebayTargets) if (!markets.has(row.channelConnectionId!)) markets.set(row.channelConnectionId!, row.marketplace ?? row.region ?? '')
        await Promise.all([...markets].map(async ([accountId, market]) => {
          ebayOutOfStock.set(accountId, await readEbayOutOfStockPreference(accountId, market))
        }))
      }

      // RT.2 — delist rows created inside the tx; instant-lane jobs fired
      // post-commit (see below).
      const delistFireEntries: Array<{ id: string; productId: string | null; syncType: string; holdUntil?: Date | null }> = []
      const result = await prisma.$transaction(async (tx) => {
        // Rows still present in Product, in the bin (deletedAt != null).
        const eligible = await tx.product.findMany({
          where: { id: { in: productIds }, deletedAt: { not: null } },
          select: { id: true, sku: true, name: true, deletedAt: true },
        })
        const eligibleSet = new Set(eligible.map((r) => r.id))

        // Ghost cache rows: present in ProductReadCache (which is what
        // the bin UI reads) but missing from Product or not in the
        // bin scope. These accumulate from earlier purges that didn't
        // sync the cache. Wipe them too so the operator's selection
        // actually disappears from the UI.
        const ghostCacheRows = await tx.productReadCache.findMany({
          where: {
            id: {
              in: productIds.filter((id) => !eligibleSet.has(id)),
            },
          },
          select: { id: true, sku: true, name: true },
        })

        if (eligible.length === 0 && ghostCacheRows.length === 0) {
          return {
            purged: 0,
            ghostCacheRemoved: 0,
            skipped: productIds.length,
            // Step 1.2 — the same keys on every path, so a caller never has to test for their
            // presence to know whether anything was refused.
            refused: 0,
            outcomes: [] as Array<{ productId: string; sku: string | null; outcome: 'deleted' | 'refused'; reasons: string[] }>,
            channelCascadeEnqueued: 0,
            channelSkipped: [],
            dependents: {
              productImages: 0,
              marketplaceSyncs: 0,
              listings: 0,
              stockLogs: 0,
              fbaShipmentItems: 0,
              cacheRows: 0,
            },
          }
        }

        // ══════════════════════════════════════════════════════════════
        // 🔴 PLAN Step 1.2 — never orphan a live listing.
        //
        // Before today this route deleted the product and ASKED the channel afterwards. When the
        // adapter refused — which Amazon and eBay both do for `unpublish`, and Shopify does for
        // both actions — the listing kept selling with no product row left to manage it. The
        // modal even preselects `unpublish` whenever a live listing exists
        // (BulkActionBar.tsx: `setChannelAction(data.channelListings.length === 0 ? 'none' : 'unpublish')`),
        // so the orphaning path was the DEFAULT path, not an edge case.
        //
        // The system already knew: GET /products/hard-delete-preflight lists exactly these
        // listings and the modal shows them. Nothing enforced it. This is the enforcement.
        //
        // Both rules are read from their owners rather than restated here — `whereDelistTargets`
        // from the enqueue (the same rows the cascade would act on) and `delistCapability` from
        // the delist service (the same table the adapters refuse by). When Step 1.3 lands
        // reversible unpublish, that table changes and this refusal lifts with it.
        const { whereDelistTargets } = await import('../services/outbound-enqueue.js')
        const { delistCapability } = await import('../services/channel-delist.service.js')
        const { hardDeleteOrphanReason } = await import('../services/delist-error-codes.js')
        const { sellingRisk } = await import('@nexus/shared/listing-risk')

        const eligibleIds = eligible.map((r) => r.id)
        const delistTargets = eligibleIds.length > 0
          ? await tx.channelListing.findMany({
              where: whereDelistTargets(eligibleIds),
              select: {
                productId: true, channel: true, marketplace: true, region: true, externalListingId: true,
                // PLAN Step 1.3 — the facts an unpublish depends on: FBA (as isFbaCoordinate reads it)
                // and the eBay account whose out-of-stock preference was read above.
                channelConnectionId: true, fulfillmentMethod: true, platformAttributes: true,
                product: { select: { fulfillmentMethod: true } },
                offers: { select: { fulfillmentMethod: true, isActive: true } },
              },
            })
          : []

        /** One entry per coordinate this delete would leave selling with nothing managing it. */
        const orphanWould: Array<{ productId: string; reason: string }> = []
        for (const listing of delistTargets) {
          if (!sellingRisk(listing)) continue
          // 'none' sends nothing at all, so no channel can remove anything.
          const capability = channelAction === 'none' ? null : delistCapability(listing.channel, channelAction, {
            amazonListing: listing,
            amazonFbaEvidence: { hasActiveFbaOffer: (listing.offers ?? []).some((o) => o.isActive !== false && String(o.fulfillmentMethod ?? '').toUpperCase() === 'FBA') },
            ebayOutOfStockControl: listing.channelConnectionId ? ebayOutOfStock.get(listing.channelConnectionId) ?? 'UNKNOWN' : 'UNKNOWN',
          })
          if (capability?.removes === true) continue
          if (!listing.productId) continue
          orphanWould.push({
            productId: listing.productId,
            reason: hardDeleteOrphanReason({
              channel: listing.channel,
              marketplace: listing.marketplace ?? listing.region,
              externalListingId: listing.externalListingId,
              cause: capability === null ? null : capability.errorCode,
            }),
          })
        }

        const refusedReasons = new Map<string, string[]>()
        // Deleting a main product deletes its sizes too (the key cascades): one with sizes that are not going stays.
        const goingNow = eligibleIds.filter((id) => !orphanWould.some((entry) => entry.productId === id))
        for (const [productId, reason] of await sizesLeftBehind(goingNow, tx)) orphanWould.push({ productId, reason })
        for (const entry of orphanWould) {
          const existing = refusedReasons.get(entry.productId)
          if (existing) existing.push(entry.reason)
          else refusedReasons.set(entry.productId, [entry.reason])
        }

        // 15.10 — outcomes, not a throw. A bulk delete of 500 that meets a live listing on row 14
        // must still report the other 499, each by name, instead of dying partway with no record.
        const refusedProducts = eligible.filter((r) => refusedReasons.has(r.id))
        const deletable = eligible.filter((r) => !refusedReasons.has(r.id))

        const ids = deletable.map((r) => r.id)
        const productIdFilter = { productId: { in: ids } }

        // D.1 — Channel cascade. Capture coordinate/SKU/guards before purge;
        // the held jobs intentionally have no Product or ChannelListing FK.
        let channelCascadeEnqueued = 0
        let channelSkipped: import('../services/outbound-enqueue.js').DelistSkippedCoordinate[] = []
        if (channelAction !== 'none' && ids.length > 0) {
          const { enqueueDelistCascade } = await import('../services/outbound-enqueue.js')
          const cascade = await enqueueDelistCascade(tx, ids, channelAction, actor)
          delistFireEntries.push(...cascade.entries)
          channelCascadeEnqueued = cascade.channelCascadeEnqueued
          channelSkipped = cascade.channelSkipped
        }

        // One AuditLog row per affected row (both real + ghost) BEFORE
        // the cascade so the trail survives the actual deletion
        // (AuditLog has no FK to Product).
        await tx.auditLog.createMany({
          data: [
            // Step 1.2 — `deletable`, not `eligible`. A refused product is NOT hard-deleted, and an
            // audit row saying it was would be a false record of a destructive act.
            ...deletable.map((r) => ({
              userId: actor,
              entityType: 'Product',
              entityId: r.id,
              action: 'hard-delete',
              before: {
                sku: r.sku,
                name: r.name,
                deletedAt: r.deletedAt?.toISOString() ?? null,
              },
              after: null,
              metadata: {
                source: 'products-bulk-hard-delete',
                channelAction,
              },
            })),
            ...ghostCacheRows.map((r) => ({
              userId: actor,
              entityType: 'Product',
              entityId: r.id,
              action: 'hard-delete-ghost-cache',
              before: { sku: r.sku, name: r.name },
              after: null,
              metadata: {
                source: 'products-bulk-hard-delete',
                note: 'cache-only row; Product already absent',
              },
            })),
          ],
        })

        let productImages = 0
        let marketplaceSyncs = 0
        let listings = 0
        let stockLogs = 0
        let fbaShipmentItems = 0
        let listingWizards = 0
        if (ids.length > 0) {
          productImages = (
            await tx.productImage.deleteMany({ where: productIdFilter })
          ).count
          marketplaceSyncs = (
            await tx.marketplaceSync.deleteMany({ where: productIdFilter })
          ).count
          listings = (await tx.listing.deleteMany({ where: productIdFilter }))
            .count
          stockLogs = (await tx.stockLog.deleteMany({ where: productIdFilter }))
            .count
          fbaShipmentItems = (
            await tx.fBAShipmentItem.deleteMany({ where: productIdFilter })
          ).count
          // ListingWizard has onDelete:Cascade in the Prisma schema, but
          // an inconsistency in production showed orphan wizard rows
          // after Product hard-deletes (cause: DB FK ON DELETE NO ACTION
          // due to migration drift, or a SQL path that bypassed the
          // FK). Explicit deleteMany here is belt-and-braces — if the
          // cascade fires it's a no-op; if not, we kill the wizard
          // rows before /products/drafts trips on a required-relation
          // include returning null.
          listingWizards = (
            await tx.listingWizard.deleteMany({ where: productIdFilter })
          ).count
        }
        const products =
          ids.length > 0
            ? await tx.product.deleteMany({ where: { id: { in: ids } } })
            : { count: 0 }

        // Wipe the targeted cache rows — for purged Products and for any ghost rows whose Product
        // was already gone.
        //
        // 🔴 Step 1.2 — NOT `productIds`. A product refused for orphan risk still exists, and
        // wiping its cache row would remove it from the bin UI (which reads ProductReadCache) while
        // the Product row survives — invisible and undeletable. It must stay listed so the operator
        // can act on the reason they were given.
        const cacheRows = await tx.productReadCache.deleteMany({
          where: { id: { in: [...ids, ...ghostCacheRows.map((r) => r.id)] } },
        })

        return {
          purged: products.count,
          ghostCacheRemoved: ghostCacheRows.length,
          // `skipped` keeps its original meaning — ids that matched no bin row and no ghost row —
          // so existing callers read the same number. A refusal is NOT folded in here: it is a
          // different thing from "not found", and hiding it in this count is the silent skip R4
          // forbids.
          skipped:
            productIds.length - eligible.length - ghostCacheRows.length,
          // 🔴 Step 1.2 / 15.10 — per-row outcomes. "487 deleted · 13 refused" with every refused
          // coordinate named, instead of one throw on row 14 that says nothing about the other 499.
          refused: refusedProducts.length,
          outcomes: [
            ...deletable.map((r) => ({ productId: r.id, sku: r.sku, outcome: 'deleted' as const, reasons: [] as string[] })),
            ...refusedProducts.map((r) => ({
              productId: r.id,
              sku: r.sku,
              outcome: 'refused' as const,
              reasons: refusedReasons.get(r.id) ?? [],
            })),
          ],
          channelCascadeEnqueued,
          channelSkipped,
          dependents: {
            productImages,
            marketplaceSyncs,
            listings,
            stockLogs,
            fbaShipmentItems,
            listingWizards,
            cacheRows: cacheRows.count,
          },
        }
      })

      // Presence W1.7 — read surviving queue rows after commit before dispatch.
      const { dispatchCommittedDelistRows } = await import('../services/outbound-enqueue.js')
      const channelCascade = await dispatchCommittedDelistRows(prisma, delistFireEntries)
      return { ok: true, ...result, ...channelCascade }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // F.3 — SCHEDULED PRODUCT CHANGES
  //
  // POST /api/products/:id/scheduled-changes  body: { kind, payload, scheduledFor }
  // GET  /api/products/:id/scheduled-changes
  // POST /api/products/scheduled-changes/:id/cancel
  //
  // The cron worker (`scheduled-changes.cron.ts`, every 60s) picks
  // up PENDING rows whose scheduledFor <= now() and applies them
  // via the same master*Service.update path as live PATCHes.
  //
  // kind === 'STATUS': payload.status ∈ {ACTIVE, DRAFT, INACTIVE}
  // kind === 'PRICE':  payload.basePrice (absolute) OR
  //                    payload.adjustPercent (relative to current)
  //
  // Cancel = soft cancel: sets status=CANCELLED. The row stays in
  // the table for audit. Already-applied rows reject the cancel
  // with 409.
  // ═══════════════════════════════════════════════════════════════════
  fastify.post<{
    Params: { id: string }
    Body: {
      kind?: string
      payload?: Record<string, unknown>
      scheduledFor?: string
    }
  }>('/products/:id/scheduled-changes', async (request, reply) => {
    try {
      const created = await createScheduledChange(request.params.id, request.body ?? {}, userIdFor(request))
      return reply.code(201).send({ ok: true, change: created })
    } catch (err: any) {
      if (err instanceof ScheduledChangeError) return reply.code(err.status).send({ error: err.message })
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  fastify.get<{ Params: { id: string } }>(
    '/products/:id/scheduled-changes',
    async (request, reply) => {
      try {
        return { ok: true, changes: await listScheduledChanges(request.params.id) }
      } catch (err: any) {
        return reply.code(500).send({ error: err?.message ?? String(err) })
      }
    },
  )

  fastify.post<{ Params: { id: string } }>(
    '/products/scheduled-changes/:id/cancel',
    async (request, reply) => {
      try {
        return { ok: true, change: await cancelScheduledChange(request.params.id) }
      } catch (err: any) {
        if (err instanceof ScheduledChangeError) return reply.code(err.status).send({ error: err.message })
        return reply.code(500).send({ error: err?.message ?? String(err) })
      }
    },
  )

  // 08 S12 — a scheduled change whose run died while applying it (UNKNOWN): the person who checked says applied or retry.
  fastify.post<{ Params: { id: string }; Body: { outcome?: string } }>(
    '/products/scheduled-changes/:id/resolve',
    async (request, reply) => {
      try {
        return { ok: true, change: await resolveUnknownChange(request.params.id, String(request.body?.outcome ?? ''), userIdFor(request)) }
      } catch (err: any) {
        if (err instanceof ScheduledChangeError) return reply.code(err.status).send({ error: err.message })
        return reply.code(500).send({ error: err?.message ?? String(err) })
      }
    },
  )

  // ═══════════════════════════════════════════════════════════════════
  // U.28 — BULK SET FIELD
  //
  // POST /api/products/bulk-set-field
  //   Body: { productIds, field, value }
  //
  // Generic single-field bulk update. Closes the loop the
  // HygieneStrip opens: operator filters to "missing brand", selects
  // the page, applies "Xavia" → 100 rows fixed in one shot.
  //
  // Whitelist of editable fields. Each entry maps to a Prisma field
  // and a value coercer; anything outside the whitelist returns 400.
  // Fulfilment (SAFE-1) and the product type (SAFE-2) are refused with
  // their own sentence; costPrice and minMargin need pricing.costs.edit.
  // Status / totalStock / basePrice are intentionally excluded — they
  // already have dedicated endpoints (bulk-status, bulk-set-stock,
  // master-price) that handle ChannelListing cascades + AuditLog +
  // outbound queue. This endpoint is for "plain field set" with no
  // downstream wiring.
  // ═══════════════════════════════════════════════════════════════════
  const BULK_SET_COST_FIELDS = new Set(['costPrice', 'minMargin'])
  /** SAFE-2 — the product type decides a product's category attributes: never a bulk change (C9, the never-write list). */
  const BULK_PRODUCT_TYPE_REFUSAL = 'A bulk change never sets the product type. Change it in the product\'s studio.'
  fastify.post('/products/bulk-set-field', async (request, reply) => {
    try {
      const body = request.body as {
        productIds?: string[]
        field?: string
        value?: string | number | null
      }
      const productIds = Array.isArray(body.productIds)
        ? body.productIds
        : []
      const field = body.field
      const rawValue = body.value
      if (productIds.length === 0) {
        return reply.code(400).send({ error: 'productIds[] required' })
      }
      if (productIds.length > 200) {
        return reply.code(400).send({
          error: `max 200 products per bulk-set-field call (got ${productIds.length})`,
        })
      }

      const fieldHandlers: Record<
        string,
        (v: unknown) => string | number | null
      > = {
        brand: (v) => {
          if (v === null || v === '' || v === undefined) return null
          if (typeof v !== 'string') throw new Error('brand must be string')
          return v.trim() || null
        },
        manufacturer: (v) => {
          if (v === null || v === '' || v === undefined) return null
          if (typeof v !== 'string')
            throw new Error('manufacturer must be string')
          return v.trim() || null
        },
        description: (v) => {
          if (v === null || v === undefined) return null
          if (typeof v !== 'string')
            throw new Error('description must be string')
          return v
        },
        lowStockThreshold: (v) => {
          if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
            throw new Error('lowStockThreshold must be non-negative number')
          return Math.floor(v)
        },
        costPrice: (v) => {
          if (v === null || v === undefined) return null
          if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
            throw new Error('costPrice must be non-negative number or null')
          return Math.round(v * 100) / 100
        },
        minMargin: (v) => {
          if (v === null || v === undefined) return null
          if (typeof v !== 'number' || !Number.isFinite(v))
            throw new Error('minMargin must be number or null')
          return v
        },
      }
      // SAFE-1 (Bulk Operations) — fulfilment is never bulk-written: FBA ⇄ FBM is the Matrix's confirmed verb, which
      // converts the offer on Amazon. Clearing `fulfillmentMethod` here could flip the FBA verdict and send a merchant
      // quantity that turns an FBA offer into FBM.
      if (field === 'fulfillmentMethod' || field === 'fulfillmentChannel') {
        return reply.code(400).send({ code: 'FULFILMENT_NOT_BULK', error: BULK_FULFILMENT_REFUSAL })
      }
      if (field === 'productType') {
        return reply.code(400).send({ code: 'PRODUCT_TYPE_NOT_BULK', error: BULK_PRODUCT_TYPE_REFUSAL })
      }
      if (!field || !(field in fieldHandlers)) {
        return reply.code(400).send({
          error: `field must be one of: ${Object.keys(fieldHandlers).join(', ')}`,
        })
      }
      // SAFE-1 — a cost or a margin floor is the cost permission's, as in the bulk sheet writer (`bulkEditPermissionRefusal`).
      if (BULK_SET_COST_FIELDS.has(field) && !permissionCheckerFor(request)(FEATURES.pricingCostsEdit)) {
        return reply.code(403).send({ code: 'COST_PERMISSION', error: COST_EDIT_REFUSAL })
      }

      let coerced: string | number | null
      try {
        coerced = fieldHandlers[field](rawValue)
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) })
      }

      const actor = userIdFor(request)

      const result = await prisma.$transaction(async (tx) => {
        // Snapshot before-values for AuditLog diff per row.
        const rows = await tx.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, sku: true, [field]: true } as any,
        })
        const updated = await tx.product.updateMany({
          where: { id: { in: productIds } },
          data: {
            [field]: coerced as any,
            version: { increment: 1 },
          },
        })
        await tx.auditLog.createMany({
          data: rows.map((r: any) => ({
            userId: actor,
            entityType: 'Product',
            entityId: r.id,
            action: 'update',
            before: { [field]: r[field] ?? null },
            after: { [field]: coerced },
            metadata: { sku: r.sku, source: 'bulk-set-field' },
          })),
        })
        return { changed: updated.count, snapshotted: rows.length }
      })

      await refreshCacheRows(productIds)
      return { ok: true, ...result }
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ═══════════════════════════════════════════════════════════════════
  // COMMAND MATRIX — hierarchical catalog grid
  //
  // GET /api/products/command-matrix
  //
  // Returns master products (parentId=null) with their variant children
  // as `subRows`. Each node includes:
  //   - Core PIM fields (for inline editing parity with /bulk-operations)
  //   - locales: per-locale translation completion % (master only;
  //     variants get null so the grid renders "--")
  //   - channels: derived SyncStatus per active channel (AMAZON DE,
  //     EBAY UK, SHOPIFY); both master and variant rows get per-channel
  //     status; parents roll up on the client side
  // ═══════════════════════════════════════════════════════════════════
  fastify.get('/products/command-matrix', async (request, reply) => {
    try {
      const masters = await prisma.product.findMany({
        where: { parentId: null, deletedAt: null },
        orderBy: [{ updatedAt: 'desc' }],
        select: {
          id: true, workspaceId: true, sku: true, name: true, description: true, bulletPoints: true, keywords: true,
          basePrice: true, totalStock: true, lowStockThreshold: true,
          status: true, isParent: true, parentId: true,
          brand: true, manufacturer: true,
          upc: true, ean: true, gtin: true,
          weightValue: true, weightUnit: true,
          dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true,
          fulfillmentMethod: true, productType: true,
          categoryAttributes: true,
          amazonAsin: true, ebayItemId: true,
          updatedAt: true,
          costPrice: true,
          minMargin: true,
          minPrice: true,
          maxPrice: true,
          images: {
            where: { type: 'MAIN' },
            select: { url: true },
            take: 1,
          },
          translations: true,
          channelListings: {
            select: {
              channel: true, region: true, marketplace: true,
              listingStatus: true, lastSyncStatus: true,
              isPublished: true,
              followMasterTitle: true, followMasterDescription: true,
              followMasterPrice: true, followMasterQuantity: true,
              followMasterImages: true, followMasterBulletPoints: true,
            },
          },
          children: {
            where: { deletedAt: null },
            orderBy: { sku: 'asc' },
            select: {
              id: true, sku: true, name: true,
              basePrice: true, totalStock: true, lowStockThreshold: true,
              status: true, isParent: true, parentId: true,
              brand: true, manufacturer: true,
              upc: true, ean: true, gtin: true,
              weightValue: true, weightUnit: true,
              dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true,
              fulfillmentMethod: true, productType: true,
              categoryAttributes: true,
              amazonAsin: true, ebayItemId: true,
              updatedAt: true,
              costPrice: true,
              minMargin: true,
              minPrice: true,
              maxPrice: true,
              images: {
                where: { type: 'MAIN' },
                select: { url: true },
                take: 1,
              },
              // Variants don't have their own translations (masters own the content).
              channelListings: {
                select: {
                  channel: true, region: true, marketplace: true,
                  listingStatus: true, lastSyncStatus: true,
                  isPublished: true,
                  followMasterTitle: true, followMasterDescription: true,
                  followMasterPrice: true, followMasterQuantity: true,
                  followMasterImages: true, followMasterBulletPoints: true,
                },
              },
            },
          },
        },
      })

      function buildChannels(
        channelListings: Array<{
          channel: string; region: string; marketplace: string;
          listingStatus: string; lastSyncStatus: string | null;
          isPublished: boolean;
          followMasterTitle: boolean; followMasterDescription: boolean;
          followMasterPrice: boolean; followMasterQuantity: boolean;
          followMasterImages: boolean; followMasterBulletPoints: boolean;
        }>,
      ) {
        const result: Record<string, string> = {}
        for (const { key, channel, region } of ACTIVE_CHANNELS) {
          const listing = channelListings.find((cl) => {
            if (cl.channel !== channel) return false
            if (region === null) return true // Shopify: any region
            return cl.region === region || cl.marketplace === region
          })
          result[key] = listing ? deriveSyncStatus(listing) : 'UNLISTED'
        }
        return result
      }

      function shapeNode(
        p: any,
        isMaster: boolean,
        subRows?: any[],
      ) {
        return {
          id: p.id,
          isMaster,
          name: p.name,
          sku: p.sku,
          thumbnailUrl: p.images?.[0]?.url ?? null,
          // Core PIM fields (editor surface)
          basePrice: p.basePrice !== undefined ? Number(p.basePrice) : null,
          costPrice: p.costPrice !== undefined ? Number(p.costPrice) : null,
          minMargin: p.minMargin !== undefined ? Number(p.minMargin) : null,
          minPrice: p.minPrice !== undefined ? Number(p.minPrice) : null,
          maxPrice: p.maxPrice !== undefined ? Number(p.maxPrice) : null,
          totalStock: p.totalStock,
          lowStockThreshold: p.lowStockThreshold,
          status: p.status,
          isParent: p.isParent,
          parentId: p.parentId,
          brand: p.brand,
          manufacturer: p.manufacturer,
          upc: p.upc,
          ean: p.ean,
          gtin: p.gtin,
          weightValue: p.weightValue !== undefined && p.weightValue !== null ? Number(p.weightValue) : null,
          weightUnit: p.weightUnit,
          dimLength: p.dimLength !== undefined && p.dimLength !== null ? Number(p.dimLength) : null,
          dimWidth: p.dimWidth !== undefined && p.dimWidth !== null ? Number(p.dimWidth) : null,
          dimHeight: p.dimHeight !== undefined && p.dimHeight !== null ? Number(p.dimHeight) : null,
          dimUnit: p.dimUnit,
          fulfillmentChannel: p.fulfillmentMethod,
          productType: p.productType,
          categoryAttributes: p.categoryAttributes,
          amazonAsin: p.amazonAsin,
          ebayItemId: p.ebayItemId,
          updatedAt: p.updatedAt?.toISOString?.() ?? p.updatedAt,
          syncChannels: [],
          variantAttributes: null,
          // Matrix columns
          locales: isMaster
            ? computeLocaleCompleteness(p)
            : null, // variants show '--' in locale columns
          channels: buildChannels(p.channelListings ?? []),
          subRows: subRows,
        }
      }

      const tree = masters.map((master) => {
        const variants = (master.children ?? []).map((child: any) =>
          shapeNode(child, false, undefined),
        )
        return shapeNode(master, true, variants.length > 0 ? variants : undefined)
      })

      return reply.send(tree)
    } catch (err: any) {
      fastify.log.error({ err }, '[GET /products/command-matrix] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })
}

export default productsCatalogRoutes
