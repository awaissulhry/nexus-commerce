import { workspaceKey } from '@nexus/database/workspace-context'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import prisma from '../db.js'
import { assertRequestPermission, sessionActor } from '../lib/auth/request-permission.js'
import { seesPart } from '../lib/auth/sees-money.js'
import { databaseAnswer, FAILED_WORDS } from '../lib/busy-answer.js'
import { businessPlace, dayOf } from '../services/numbers/period.js'
import { matchLayers, MATCH_MAX, readLayerCheck, undoMatches, type MatchAsk } from '../services/stock/layer-check.service.js'
import { allocationGaps } from '../services/stock/allocation-gaps.service.js'
import { applyStockMovement, ProtectedLocationError } from '../services/stock-movement.service.js'
import { readStockAsOf, StockQueryError } from '../services/stock/stock-as-of.service.js'
import { exportStockMovements, listStockMovementsPage, MovementsExportTooLarge, stockMovementDays, stockMovementPeople } from '../services/stock/stock-movement-query.service.js'
import { LocationAdjustmentError } from '../services/location-adjustment.js'
import { listStockLocations, listStockReservations, listStockRows, listStockTransfers, readProductStock } from '../services/stock/stock-read.service.js'
import { adjustOneLocation, adjustReasonOf, changeLevelChecked, isAllowedAdjustReason, levelNow, NoLocationError, pauseOwnStock, PauseTooLargeError } from '../services/stock/location-adjust.service.js'
import { BulkMoveDestinationError, bulkMoveStock } from '../services/stock/bulk-transfer.service.js'
import { CaseCountError } from '../services/stock/stock-cases.service.js'
import type { CaseCount } from '@nexus/shared/stock-cases'
import { failedPushSkus } from '../services/stock/push-problems.js'
import { HoldRefusal, placeHold, PooledHoldRefusal, releaseHold } from '../services/stock/stock-hold.service.js'
import { createStockLocation, deactivateStockLocation, LocationWriteError, updateStockLocation } from '../services/stock/location-write.service.js'
import {
  resolveRows,
  previewImport,
  beginApplyImport,
  ensureDraftImportJob,
  recoverStuckImportJobs,
  revertImport,
  RevertNotAllowedError,
  ImportAlreadyAppliedError,
  normalizeAlias,
  bulkCreateAliases,
  invalidateResolutionIndex,
  type ImportRow,
  type ImportMode,
  type ImportTarget,
} from '../services/stock-import.service.js'
import {
  trackImportStart,
  updateImportProgress,
  finishImport,
  getImportState,
  requestImportCancel,
  isImportCancelRequested,
} from '../services/stock-import-progress.js'
import { buildAllStockExport, buildCsv, buildXlsx, buildJobResultsExport, buildStockExport } from '../services/stock-import-export.js'
import { detectFileKind, parseCsv, parseJson, parseXlsx, sniffDelimiterSmart } from '../services/import/parsers.js'
import { transferStock } from '../services/stock-level.service.js'
import { amazonInventoryService } from '../services/amazon-inventory.service.js'
import { CRON_JOBS, readCronCard, summaryCount } from '../services/runtime-status/cron-status.service.js'
import * as abcService from '../services/abc-classification.service.js'
import { deriveFulfillmentMethod } from '../services/fulfillment-derivation.service.js'
import { loadPagePoolSources, loadPoolSources, pooledStockRisk, summarizePoolSources } from '../services/stock-pool/pool-sources.js'
import { stockBuckets, type BucketLevel } from '../services/stock-summary.js'
import { isStockStatus, STOCK_IDS_TOO_MANY, stockIdsParam, stockStatusWhere, withParentsOf } from '../services/stock/stock-status.js'
import { PRODUCT_PHOTO } from '../services/stock/product-photo.js'
import { readStockKpis } from '../services/stock/stock-kpis.service.js'
import { readWriteOffs } from '../services/stock/write-offs.service.js'
import { writeOffMarks } from '../services/stock/write-off-marks.service.js'
import { inTransitForRows } from '../services/stock/stock-transfer.service.js'
import { brandOf, PARENT_WORDS_SELECT, VARIANT_WORDS_SELECT, variantWords } from '../services/stock/variant-words.js'
import { listLayers, recomputeWac } from '../services/cost-layers.service.js'
import {
  computeYearEndValuation,
  readYearEndSnapshot,
  snapshotYearEndValuation,
  yearEndBeside,
  yearEndSaved,
  YearKeptError,
} from '../services/year-end-snapshot.service.js'
import { NothingKeptError, yearEndDownload } from '../services/year-end/year-end-download.js'
import {
  createLot,
  traceLotForward,
  traceLotBackward,
  openRecall,
  closeRecall,
  listRecalls,
  getRecall,
  releaseReservationsForRecall,
  listLots,
} from '../services/lot.service.js'
import {
  createSerial,
  bulkCreateSerials,
  reserveSerial,
  shipSerial,
  returnSerial,
  restoreSerial,
  disposeSerial,
  traceSerial,
  listSerials,
} from '../services/serial.service.js'
import {
  createBin,
  updateBin,
  deactivateBin,
  listBinsForLocation,
  listBinUnitsForProduct,
  listUnbinnedAtLocation,
  moveStockBetweenBins,
} from '../services/bin.service.js'
import { updateWarehouse } from '../services/warehouse.service.js'
import * as shopifyLocations from '../services/shopify-locations.service.js'
import {
  createMCFShipment,
  syncMCFStatus,
  cancelMCFShipment,
  McfCancelError,
  listMCFShipments,
  mcfStatusCounts,
  resolveMcfAdapter,
  type MCFAdapter,
} from '../services/amazon-mcf.service.js'
import {
  getPanEuSnapshot,
  getAgedInventory,
  getUnfulfillable,
} from '../services/fba-pan-eu.service.js'

// S.24 / FCF.5 — production adapter resolves to the wired SP-API client
// (when AMAZON_MCF_LIVE=1) or the unconfigured stub. Delegates to the
// centralised resolver in amazon-mcf.service so the route, the status-sync
// cron and the SQS poller all share one definition.
function resolveMCFAdapter(): MCFAdapter {
  return resolveMcfAdapter()
}

// ─────────────────────────────────────────────────────────────────────
// H.2 — Stock API surface for /fulfillment/stock rebuild.
//
//   GET    /api/stock                 — paginated StockLevel list
//   GET    /api/stock/locations       — every StockLocation + summary
//   GET    /api/stock/movements       — audit log with filters
//   GET    /api/stock/movements/export.csv — the same filtered rows as CSV
//   GET    /api/stock/as-of           — on hand at the end of a past day (ledger)
//   PATCH  /api/stock/:id             — adjust quantity at a StockLevel
//   POST   /api/stock/transfer        — between locations
//   POST   /api/stock/reserve         — allocate to an order
//   POST   /api/stock/release/:rid    — release a reservation
//   POST   /api/stock/sync            — manual FBA cron trigger
//
// The legacy /api/fulfillment/stock endpoints stay live for the current
// /fulfillment/stock UI; Commit 3 swaps the page over to /api/stock.
// ─────────────────────────────────────────────────────────────────────

function safeNum(v: unknown, fallback?: number): number | undefined {
  if (v == null) return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/**
 * The absolute values of one set-on-hand change. Without `cases` (null or absent) the value is read exactly as before
 * (`Number(value)`: a missing one is refused INVALID_VALUE). With `cases` (Step 3, the sealed count) the value may be
 * left out — a case-only count; a `cases` that is not a number is refused INVALID_CASES by the service.
 * `expected` — the on-hand the person saw (checkSeenOnHand): a sale since then refuses the change STALE_ON_HAND.
 */
function adjustValuesOf(raw: { value?: unknown; cases?: unknown; expected?: unknown }): { value?: number; expected?: number; cases?: CaseCount[] } {
  const seen = raw?.expected == null ? {} : { expected: Number(raw.expected) }
  if (raw?.cases == null) return { value: Number(raw?.value), ...seen }
  // Step 3 — the sealed counts per size: [{ unitsPerCase, cases }]. Anything else reads as an invalid count
  // (INVALID_CASES from the shared rule), never as "no change".
  const list = Array.isArray(raw.cases) ? raw.cases : [raw.cases]
  const cases = list.map((c) => {
    const o = (c ?? {}) as { unitsPerCase?: unknown; cases?: unknown }
    return {
      unitsPerCase: typeof o.unitsPerCase === 'number' ? o.unitsPerCase : Number.NaN,
      cases: typeof o.cases === 'number' ? o.cases : Number.NaN,
    }
  })
  return { ...(raw.value == null ? {} : { value: Number(raw.value) }), ...seen, cases }
}

/** A refusal's answer: its words and code, and the current on-hand when the refusal is STALE_ON_HAND. */
const refusalOf = (error: LocationAdjustmentError | NoLocationError | CaseCountError) => ({
  error: error.message,
  code: error.code,
  ...(error instanceof LocationAdjustmentError && error.current !== undefined ? { current: error.current } : {}),
})

/**
 * ISR v2 SK-4a1 — who opened, closed or released a recall: the signed-in person, from the session. A name the request
 * body carries (`openedBy`, `closedBy`, `actor`) is never trusted: anyone could write any name into the recall record.
 * No session (a coarse API key) records no name.
 */
export function recallActor(request: { authUser?: { displayName?: string | null; email?: string | null } | null }): string | null {
  const user = request.authUser
  return user?.displayName?.trim() || user?.email?.trim() || null
}

const stockRoutes: FastifyPluginAsync = async (fastify) => {
  // ── GET /api/stock/products ──────────────────────────────────────
  // Product-hierarchy view for the stock table. Mirrors /api/products:
  //   ?parentId omitted / 'null'  → top-level products (parentId IS NULL)
  //   ?parentId=<id>              → direct children of that product
  // Each row is a Product with aggregated StockLevel totals. Parent rows
  // (isParent=true) aggregate stock from all leaf descendants (up to 3
  // levels deep). Leaf rows carry their individual stockLevels[].
  //   ?ids=a,b (≤ 200, SK-4b)     → only those leaf products, and the parents that hold one of them (unknown ids
  //                                 match nothing; absent = no filter). The supply filter hands its ids here.
  fastify.get('/stock/products', async (request, reply) => {
    try {
      const q = request.query as any
      const ids = stockIdsParam(q.ids)
      if (ids === 'TOO_MANY') return reply.code(400).send({ error: STOCK_IDS_TOO_MANY, code: 'BAD_QUERY' })
      const rawParentId = q.parentId
      const parentId = rawParentId && rawParentId !== 'null' ? rawParentId : null
      const page = Math.max(1, parseInt(q.page ?? '1', 10) || 1)
      const pageSize = Math.min(200, Math.max(1, parseInt(q.pageSize ?? '50', 10) || 50))
      const skip = (page - 1) * pageSize

      // Base where: mirror /api/products top-level / child scope
      const where: any = { parentId, deletedAt: null }

      if (q.search?.trim()) {
        const s = q.search.trim()
        const words = { OR: [
          { sku: { contains: s, mode: 'insensitive' as const } },
          { name: { contains: s, mode: 'insensitive' as const } },
          { amazonAsin: { contains: s, mode: 'insensitive' as const } },
        ] }
        // The family itself, or one of its sizes: the SKU on a label is a size's, and it answered "No products match" (2026-12-25).
        where.AND = [...(where.AND ?? []), { OR: [words, withParentsOf(words)] }]
      }

      // Status filter (breach #8): judged per PRODUCT on its own WAREHOUSE on hand (or its pool), never per
      // location — before, any location at 0 (an empty FBA row) made a product with 50 on the shelf "out of
      // stock". A parent shows only when a child or grandchild is in that status.
      if (isStockStatus(q.status)) {
        where.AND = [...(where.AND ?? []), withParentsOf(await stockStatusWhere(prisma, q.status))]
      }
      if (ids) where.AND = [...(where.AND ?? []), withParentsOf({ id: { in: ids } })]

      // Location filters: include parent rows always; filter leaf rows by location.
      if (q.locationCode) {
        const loc = await prisma.stockLocation.findUnique({ where: { workspace_code: workspaceKey({ code: q.locationCode }) }, select: { id: true } })
        if (!loc) return { items: [], total: 0, page, pageSize, totalPages: 0 }
        where.AND = [
          ...(where.AND ?? []),
          { OR: [{ isParent: true }, { stockLevels: { some: { locationId: loc.id } } }] },
        ]
      }
      if (q.locationType) {
        where.AND = [
          ...(where.AND ?? []),
          { OR: [{ isParent: true }, { stockLevels: { some: { location: { type: q.locationType } } } }] },
        ]
      }

      // FP.5 — ABC class + fulfillment-method filters surface in the
      // shared FilterPopover. Parents pass through (operator still
      // needs to see them to drill into children).
      if (q.abcClass) {
        const classes = q.abcClass.split(',').filter(Boolean)
        if (classes.length > 0) {
          where.AND = [
            ...(where.AND ?? []),
            { OR: [{ isParent: true }, { abcClass: { in: classes } }] },
          ]
        }
      }
      if (q.fulfillmentMethod) {
        const methods = q.fulfillmentMethod.split(',').filter(Boolean)
        if (methods.length > 0) {
          where.AND = [
            ...(where.AND ?? []),
            { OR: [{ isParent: true }, { fulfillmentMethod: { in: methods } }] },
          ]
        }
      }

      const [total, products] = await Promise.all([
        prisma.product.count({ where }),
        prisma.product.findMany({
          where,
          select: {
            id: true, sku: true, name: true, amazonAsin: true,
            isParent: true, parentId: true,
            productType: true,
            abcClass: true, lowStockThreshold: true, costPrice: true, basePrice: true,
            fulfillmentMethod: true, fulfillmentChannel: true,
            images: { select: { url: true }, take: 1 },
            _count: { select: { children: true } },
            stockLevels: {
              include: {
                location: { select: { id: true, code: true, name: true, type: true } },
              },
              orderBy: { quantity: 'desc' },
            },
          },
          orderBy: [{ isParent: 'desc' }, { sku: 'asc' }],
          skip,
          take: pageSize,
        }),
      ])

      // Pull active offers for every product on the page (parents + leaves)
      // so the derived fulfillment method matches /products. Single query;
      // grouped client-side into FBA / FBM presence sets per productId.
      const pageProductIds = products.map((p) => p.id)
      const offerMethodsByProduct = new Map<string, Set<'FBA' | 'FBM'>>()
      if (pageProductIds.length > 0) {
        const offerRows = await prisma.offer.findMany({
          where: {
            isActive: true,
            channelListing: { productId: { in: pageProductIds } },
          },
          select: {
            fulfillmentMethod: true,
            channelListing: { select: { productId: true } },
          },
        })
        for (const o of offerRows) {
          const pid = o.channelListing.productId
          const s = offerMethodsByProduct.get(pid) ?? new Set<'FBA' | 'FBM'>()
          s.add(o.fulfillmentMethod as 'FBA' | 'FBM')
          offerMethodsByProduct.set(pid, s)
        }
      }

      // Aggregate stock for parent products from all leaf descendants.
      // Handles up to 3-level hierarchy (grandparent → intermediate → leaf).
      const parentProductIds = products.filter((p) => p.isParent).map((p) => p.id)
      const parentAgg = new Map<string, { levels: BucketLevel[]; lastUpdatedAt: Date | null }>()
      // Unique locations per parent — for location badge display in the table.
      const parentLocations = new Map<string, Map<string, { id: string; code: string; name: string; type: string }>>()

      if (parentProductIds.length > 0) {
        const descendantLevels = await prisma.stockLevel.findMany({
          where: {
            product: {
              OR: [
                { parentId: { in: parentProductIds }, isParent: false },
                { isParent: false, parent: { parentId: { in: parentProductIds } } },
              ],
            },
          },
          select: {
            quantity: true, reserved: true, available: true, lastUpdatedAt: true,
            location: { select: { id: true, code: true, name: true, type: true } },
            product: {
              select: {
                parentId: true,
                parent: { select: { parentId: true } },
              },
            },
          },
        })

        for (const sl of descendantLevels) {
          const topId =
            parentProductIds.includes(sl.product.parentId ?? '')
              ? sl.product.parentId!
              : sl.product.parent?.parentId ?? null
          if (!topId) continue
          const cur = parentAgg.get(topId) ?? { levels: [], lastUpdatedAt: null }
          cur.levels.push({ locationType: sl.location.type, quantity: sl.quantity, reserved: sl.reserved, available: sl.available })
          if (!cur.lastUpdatedAt || sl.lastUpdatedAt > cur.lastUpdatedAt) {
            cur.lastUpdatedAt = sl.lastUpdatedAt
          }
          parentAgg.set(topId, cur)
          // Collect unique locations for badge rendering
          if (!parentLocations.has(topId)) parentLocations.set(topId, new Map())
          parentLocations.get(topId)!.set(sl.location.id, sl.location)
        }
      }

      // Shared stock step 5 — the pool a product sells from, beside its own numbers (never added to
      // them). A parent row sums its pooled variations.
      const { sources: poolSources, childrenOf } = await loadPagePoolSources(prisma, pageProductIds, parentProductIds)
      // W2-7 — units a Stock transfer shipped and nobody received yet; its own number (plan §2), never added to the
      // row's on hand / available. A parent sums its variations.
      const inTransit = await inTransitForRows(prisma, pageProductIds)

      // A family that is here because of a size, not by its own words: the page opens it and shows that size.
      const typed = q.search?.trim().toLowerCase() ?? ''
      const bySize = (p: { isParent: boolean; sku: string; name: string; amazonAsin: string | null }) =>
        typed !== '' && p.isParent && ![p.sku, p.name, p.amazonAsin].some((word) => word?.toLowerCase().includes(typed))

      return {
        search: q.search?.trim() || null,
        items: products.map((p) => {
          const agg = parentAgg.get(p.id)
          const lastUpdated  = agg?.lastUpdatedAt
            ?? (p.stockLevels[0]?.lastUpdatedAt ?? null)
          // Plan §2 (breach #7): the row's on hand / reserved / available are own WAREHOUSE shelves only;
          // FBA and the channel mirrors come back apart and are never summed in (a parent: its leaves).
          const buckets = stockBuckets(agg?.levels ?? p.stockLevels.map((sl) => ({
            locationType: sl.location.type, quantity: sl.quantity, reserved: sl.reserved, available: sl.available,
          })))
          const fbaQty = buckets.fba.onHand
          // Non-FBA (warehouse + channel mirrors) only feeds the fulfilment-method derivation below, so a
          // Shopify-only product still reads as FBM. The FBM number itself is own WAREHOUSE (W1-9, Owner D2).
          const nonFbaQty = buckets.own.onHand + buckets.mirror.onHand

          // Derive fulfillment method: offers > stock locations > raw field.
          // Matches /products and /api/products. nonFbaQty covers WAREHOUSE +
          // SHOPIFY_LOCATION + CHANNEL_RESERVED so eBay/Shopify products
          // surface as FBM.
          const explicitMethod = (p.fulfillmentMethod ?? p.fulfillmentChannel) as 'FBA' | 'FBM' | null
          const fulfillmentMethod = deriveFulfillmentMethod({
            offerMethods: offerMethodsByProduct.get(p.id),
            stock: { fba: fbaQty, non: nonFbaQty },
            fallback: explicitMethod,
          })

          return {
            id: p.id,
            sku: p.sku,
            name: p.name,
            amazonAsin: p.amazonAsin,
            isParent: p.isParent,
            parentId: p.parentId,
            productType: p.productType,
            abcClass: p.abcClass,
            lowStockThreshold: p.lowStockThreshold,
            costPrice: p.costPrice == null ? null : Number(p.costPrice),
            basePrice: p.basePrice == null ? null : Number(p.basePrice),
            thumbnailUrl: p.images?.[0]?.url ?? null,
            childCount: p._count.children,
            ...(bySize(p) ? { bySize: true } : {}),
            fulfillmentMethod,
            totalStock:     buckets.own.onHand,
            totalReserved:  buckets.own.reserved,
            totalAvailable: buckets.own.available,
            inTransit: inTransit.get(p.id) ?? 0,
            fba: buckets.fba,
            mirror: buckets.mirror,
            fbaStock: fbaQty,
            // W1-9 (Owner D2): FBM = own WAREHOUSE on hand, the same base setFbmOnHand compares with.
            fbmStock: buckets.own.onHand,
            poolSource: p.isParent ? summarizePoolSources(childrenOf.get(p.id) ?? [], poolSources) : (poolSources.get(p.id) ?? null),
            lastUpdatedAt: lastUpdated ? lastUpdated.toISOString() : null,
            // Parent rows carry location stubs for badge rendering (no qty detail).
            // Leaf rows carry full StockLevel data for drawer + bulk ops.
            stockLevels: p.isParent
              ? Array.from(parentLocations.get(p.id)?.values() ?? []).map((loc) => ({
                  id: loc.id,
                  location: loc,
                  quantity: 0, reserved: 0, available: 0,
                  reorderThreshold: null, reorderQuantity: null,
                  syncStatus: 'SYNCED', lastUpdatedAt: new Date().toISOString(), lastSyncedAt: null,
                }))
              : p.stockLevels.map((sl) => ({
              id: sl.id,
              location: sl.location,
              quantity: sl.quantity,
              reserved: sl.reserved,
              available: sl.available,
              reorderThreshold: sl.reorderThreshold,
              reorderQuantity: sl.reorderQuantity,
              syncStatus: sl.syncStatus,
              lastUpdatedAt: sl.lastUpdatedAt.toISOString(),
              lastSyncedAt: sl.lastSyncedAt?.toISOString() ?? null,
            })),
          }
        }),
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/products] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock ──────────────────────────────────────────────
  // Paginated, filtered StockLevel list joined with product + location.
  // Supported filters:
  //   locationCode       'IT-MAIN' | 'AMAZON-EU-FBA' | ...
  //   status             'IN_STOCK' | 'LOW' | 'CRITICAL' | 'OUT_OF_STOCK'
  //   search             SKU, product name, ASIN
  //   page, pageSize
  fastify.get('/stock', async (request, reply) => {
    try {
      return await listStockRows(request.query as any)
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock] list failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/sync-status ───────────────────────────────────
  // Sync engine health, derived from observable signals — no separate
  // tracking table. Powers the sync indicator badge in the page header.
  //
  //   amazonFbaCron   — last successful reconciliation (any delta) +
  //                     whether the cron is currently configured
  //   reservationSweep — scheduled in the scheduler process + last recorded run (CronRun)
  //   outboundQueue   — counts of QUANTITY_UPDATE rows by syncStatus
  //                     (PENDING / SYNCING / FAILED) — proves the
  //                     Phase 13 cascade fan-out is draining
  //   recentReconciliations — last 24h count for trend signal
  fastify.get('/stock/sync-status', async (_request, reply) => {
    try {
      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000)

      const [
        lastFbaReconciliation,
        recentReconciliationCount,
        outboundQueueByStatus,
        oldestPendingOutbound,
        failedSkus,
      ] = await Promise.all([
        prisma.stockMovement.findFirst({
          where: { reason: 'SYNC_RECONCILIATION', actor: 'system:amazon-inventory-cron' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true, change: true },
        }),
        prisma.stockMovement.count({
          where: { reason: 'SYNC_RECONCILIATION', createdAt: { gte: since24h } },
        }),
        prisma.outboundSyncQueue.groupBy({
          by: ['syncStatus'],
          where: { syncType: 'QUANTITY_UPDATE' },
          _count: { syncStatus: true },
        }),
        prisma.outboundSyncQueue.findFirst({
          where: { syncType: 'QUANTITY_UPDATE', syncStatus: 'PENDING' },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
        failedPushSkus(),
      ])

      const outboundCounts: Record<string, number> = {}
      for (const r of outboundQueueByStatus) {
        outboundCounts[r.syncStatus] = r._count.syncStatus
      }

      // T.2/T.1 — surface Pan-EU + eBay configuration health so the
      // SyncIndicator can warn the operator when an integration is
      // wired but disabled (silent failure mode).
      const panEuLive = process.env.AMAZON_FBA_PAN_EU_LIVE === '1'
      const ebayCredsPresent = !!(
        process.env.EBAY_APP_ID && process.env.EBAY_CERT_ID &&
        process.env.EBAY_DEV_ID && process.env.EBAY_TOKEN
      )
      const ebayRealApi = process.env.NEXUS_EBAY_REAL_API === 'true'

      return {
        amazonFbaCron: {
          configured: (await amazonInventoryService.isConfigured()),
          enabled: process.env.NEXUS_ENABLE_AMAZON_INVENTORY_CRON === '1',
          lastReconciliationAt: lastFbaReconciliation?.createdAt ?? null,
          lastReconciliationDelta: lastFbaReconciliation?.change ?? null,
        },
        panEu: {
          enabledIntent: panEuLive,
          adapterWired: false, // adapter is the unconfigured stub today
          // When intent is set but the adapter isn't wired, the cron
          // silently skips. This flag lets the UI warn explicitly.
          silentSkipRisk: panEuLive,
        },
        ebay: {
          credentialsConfigured: ebayCredsPresent,
          realApiEnabled: ebayRealApi,
          // The dangerous combo: creds present but real-API opt-in
          // not set. eBay sync attempts will fail-loud in production
          // (T.1 — better than silent overselling).
          silentDriftRisk: ebayCredsPresent && !ebayRealApi,
        },
        reservationSweep: await readCronCard(CRON_JOBS.reservationSweep, {
          fieldPrefix: 'reservationSweep.',
          fields: (status) => ({ lastReleasedCount: summaryCount(status.lastSuccess?.outputSummary, 'released') }),
        }),
        outboundQueue: {
          pending: outboundCounts.PENDING ?? 0,
          syncing: outboundCounts.SYNCING ?? 0,
          // SKUs, as the Push health list counts them (stock/push-problems.ts).
          failed: failedSkus,
          synced: outboundCounts.SYNCED ?? 0,
          oldestPendingAt: oldestPendingOutbound?.createdAt ?? null,
        },
        recentReconciliationCount,
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/sync-status] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/insights ──────────────────────────────────────
  // Three smart-feature roll-ups consumed by the Insights panel on
  // /fulfillment/stock. Each category caps results to a small N so the
  // panel stays scannable; the user clicks through to the drawer or
  // /fulfillment/replenishment for the full list.
  //
  //   stockoutRisk    — products at zero, plus products with
  //                     daysOfStock < leadTime + 7 (when sales data exists)
  //   allocationGaps  — one own warehouse has a healthy surplus while another
  //                     is at zero or critical (transfer candidate; WAREHOUSE only)
  //   syncConflicts   — recent SYNC_RECONCILIATION movements (last 24h)
  //                     where the FBA cron found a delta vs Nexus
  // `?gaps=<n>` asks for more moves between warehouses than the 8 that the Overview's panel shows (Transfers › Suggested moves).
  fastify.get('/stock/insights', async (request, reply) => {
    try {
      const STOCKOUT_LIMIT = 10
      const ALLOC_LIMIT = 8
      const MOST_GAPS = 200
      const CONFLICT_LIMIT = 10
      const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000)

      // ── Stockout risk ───────────────────────────────────────────
      // Pull buyables at risk: totalStock=0 OR totalStock <= threshold.
      // When DailySalesAggregate has signal we'd refine to days-of-stock
      // < leadTime+7, but with zero rows in the aggregate today the
      // threshold-based heuristic carries the load.
      // Shared stock: a product that sells from a pool is judged by the pool (pooledStockRisk), not by
      // its own shelf, which is empty by design in a borrowing business.
      const ownAtRisk = await prisma.product.findMany({
        where: {
          isParent: false,
          status: { not: 'INACTIVE' },
          stockPoolLinks: { none: { status: 'active' } },
          OR: [
            { totalStock: 0 },
            { totalStock: { gt: 0, lte: 5 } },
          ],
        },
        select: {
          id: true, sku: true, name: true, amazonAsin: true,
          totalStock: true, lowStockThreshold: true, costPrice: true,
          images: { select: { url: true }, take: 1 },
        },
        orderBy: [{ totalStock: 'asc' }, { name: 'asc' }],
        take: STOCKOUT_LIMIT,
      })
      const atRisk = [...ownAtRisk.map((p) => ({ ...p, poolLenderName: null as string | null })), ...(await pooledStockRisk(prisma, STOCKOUT_LIMIT))]
        .sort((a, b) => a.totalStock - b.totalStock || a.name.localeCompare(b.name))
        .slice(0, STOCKOUT_LIMIT)

      // ── Allocation gaps ─────────────────────────────────────────
      const gaps = await allocationGaps(Math.min(MOST_GAPS, Math.max(1, Math.floor(safeNum((request.query as { gaps?: string }).gaps, ALLOC_LIMIT) ?? ALLOC_LIMIT))))

      // ── Sync conflicts ──────────────────────────────────────────
      // Recent SYNC_RECONCILIATION rows from the FBA cron — these mean
      // Amazon's getInventorySummaries returned a fulfillableQuantity
      // that disagreed with our cached StockLevel. The change column
      // is the delta (positive = Amazon had more units than we knew).
      const conflicts = await prisma.stockMovement.findMany({
        where: {
          reason: 'SYNC_RECONCILIATION',
          createdAt: { gte: since24h },
        },
        select: {
          id: true, productId: true, change: true,
          quantityBefore: true, balanceAfter: true,
          notes: true, createdAt: true, locationId: true,
          location: { select: { code: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: CONFLICT_LIMIT,
      })

      // Resolve product info for the conflict rows in one batched query
      // (StockMovement has productId but no Prisma `product` relation).
      const conflictProductIds = Array.from(new Set(conflicts.map((c) => c.productId)))
      const productsForConflicts = conflictProductIds.length === 0
        ? []
        : await prisma.product.findMany({
            where: { id: { in: conflictProductIds } },
            select: { id: true, sku: true, name: true, amazonAsin: true },
          })
      const productById = new Map(productsForConflicts.map((p) => [p.id, p]))

      return {
        stockoutRisk: atRisk.map((p) => ({
          ...p,
          costPrice: p.costPrice == null ? null : Number(p.costPrice),
          thumbnailUrl: p.images?.[0]?.url ?? null,
        })),
        allocationGaps: gaps,
        syncConflicts: conflicts.map((c) => {
          const p = productById.get(c.productId)
          return {
            id: c.id,
            productId: c.productId,
            sku: p?.sku ?? null,
            name: p?.name ?? null,
            asin: p?.amazonAsin ?? null,
            locationCode: c.location?.code ?? null,
            change: c.change,
            quantityBefore: c.quantityBefore,
            balanceAfter: c.balanceAfter,
            notes: c.notes,
            createdAt: c.createdAt,
          }
        }),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/insights] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/write-offs ────────────────────────────────────
  // What was written off since ?from=YYYY-MM-DD, by reason; its value only for a person who may see costs.
  fastify.get('/stock/write-offs', async (request, reply) => {
    try {
      return await readWriteOffs(request.query as Record<string, unknown>, { costs: seesPart(request, FIELDS.financialsCostsView) })
    } catch (error: any) {
      if (error instanceof StockQueryError) return reply.code(400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/write-offs] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/write-off-marks ───────────────────────────────
  // The products somebody marked for write-off on Stock › Insights, with who, when and why.
  fastify.get('/stock/write-off-marks', async (_request, reply) => {
    try {
      return { marks: await writeOffMarks() }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/write-off-marks] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/by-product ────────────────────────────────────
  // Pivoted view: one row per product with stockLevels[] nested for
  // every location. Powers the matrix + cards views which need the
  // per-location breakdown alongside each product. Search + status
  // filters apply at the product level; locationCode is intentionally
  // ignored here (matrix shows all locations as columns).
  // ISR v2 SK-2a — `locationId` (the Location chip): only products with a stock level at that location; each product
  // still carries all its levels (the matrix columns). Omitted = every product, as before.
  // ISR v2 SK-4b — `ids=a,b` (≤ 200): only those products (the supply filter's ids); unknown ids match nothing.
  fastify.get('/stock/by-product', async (request, reply) => {
    try {
      const q = request.query as any
      const ids = stockIdsParam(q.ids)
      if (ids === 'TOO_MANY') return reply.code(400).send({ error: STOCK_IDS_TOO_MANY, code: 'BAD_QUERY' })
      const page = Math.max(1, Math.floor(safeNum(q.page, 1) ?? 1))
      const pageSize = Math.min(200, Math.max(1, Math.floor(safeNum(q.pageSize, 50) ?? 50)))
      const skip = (page - 1) * pageSize

      const where: any = { isParent: false }
      const locationId = typeof q.locationId === 'string' && q.locationId.trim() ? q.locationId.trim() : null
      if (locationId) where.stockLevels = { some: { locationId } }

      // Status per product, pool-aware, LOW against the product's own threshold (stock-status.ts).
      if (isStockStatus(q.status)) where.AND = [await stockStatusWhere(prisma, q.status)]
      if (ids) where.id = { in: ids }
      // The same two filters, by the same fields, as the Table (GET /stock/products).
      const listOf = (v: unknown) => (typeof v === 'string' ? v.split(',').filter(Boolean) : [])
      if (listOf(q.abcClass).length) where.abcClass = { in: listOf(q.abcClass) }
      if (listOf(q.fulfillmentMethod).length) where.fulfillmentMethod = { in: listOf(q.fulfillmentMethod) }

      if (q.search?.trim()) {
        const s = q.search.trim()
        where.OR = [
          { sku: { contains: s, mode: 'insensitive' } },
          { name: { contains: s, mode: 'insensitive' } },
          { amazonAsin: { contains: s, mode: 'insensitive' } },
        ]
      }

      const [total, products, locations] = await Promise.all([
        prisma.product.count({ where }),
        prisma.product.findMany({
          where,
          select: {
            id: true, sku: true, name: true, amazonAsin: true,
            totalStock: true, lowStockThreshold: true,
            costPrice: true, basePrice: true,
            ...VARIANT_WORDS_SELECT,
            parent: { select: PARENT_WORDS_SELECT },
            images: { select: { url: true }, take: 1 },
            stockLevels: {
              select: {
                id: true, locationId: true,
                quantity: true, reserved: true, available: true,
                lastUpdatedAt: true,
              },
            },
          },
          orderBy: [{ totalStock: 'asc' }, { name: 'asc' }],
          skip,
          take: pageSize,
        }),
        prisma.stockLocation.findMany({
          where: { isActive: true },
          select: { id: true, code: true, name: true, type: true },
          orderBy: [{ type: 'asc' }, { code: 'asc' }],
        }),
      ])

      // Shared stock step 5 — the pool a product sells from, beside its own numbers.
      const poolSources = await loadPoolSources(prisma, products.map((p) => p.id))
      return {
        locations,
        products: products.map((p) => ({
          id: p.id,
          sku: p.sku,
          name: p.name,
          amazonAsin: p.amazonAsin,
          // ISR v2 K (SK-4a) — brand (own, else the parent's) and the variant words ("Black · L"); null when none.
          brand: brandOf(p, p.parent),
          variantWords: variantWords(p, p.parent),
          totalStock: p.totalStock,
          poolSource: poolSources.get(p.id) ?? null,
          lowStockThreshold: p.lowStockThreshold,
          costPrice: p.costPrice == null ? null : Number(p.costPrice),
          basePrice: p.basePrice == null ? null : Number(p.basePrice),
          thumbnailUrl: p.images?.[0]?.url ?? null,
          stockLevels: p.stockLevels.map((sl) => ({
            id: sl.id,
            locationId: sl.locationId,
            quantity: sl.quantity,
            reserved: sl.reserved,
            available: sl.available,
            lastUpdatedAt: sl.lastUpdatedAt,
          })),
        })),
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        ...(locationId ? { locationId } : {}),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/by-product] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/kpis ──────────────────────────────────────────
  // Roll-ups for the KPI strip on /fulfillment/stock: own WAREHOUSE numbers, FBA apart (plan §2).
  fastify.get('/stock/kpis', async (_request, reply) => {
    try {
      return await readStockKpis()
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/kpis] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/locations ────────────────────────────────────
  // Every location + roll-up: total quantity, reserved, available,
  // SKU count. Powers the location selector in the rebuilt page.
  fastify.get('/stock/locations', async (_request, reply) => {
    try {
      return await listStockLocations()
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/locations] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/locations ────────────────────────────────────
  // Create a new StockLocation (WAREHOUSE or AMAZON_FBA only — Shopify
  // locations are discovered via their own discovery endpoint).
  fastify.post<{
    Body: {
      name: string
      code: string
      type: 'WAREHOUSE' | 'AMAZON_FBA'
      servesMarketplaces: string[]
      isActive?: boolean
      // A WAREHOUSE also makes its Warehouse row with this address (location-write.service).
      address?: { street?: string; street2?: string; city?: string; postcode?: string; country?: string }
    }
  }>('/stock/locations', async (request, reply) => {
    try {
      const loc = await createStockLocation(request.body ?? {})
      return reply.code(201).send({ location: loc })
    } catch (error: any) {
      if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
      fastify.log.error({ err: error }, '[POST /stock/locations] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── PATCH /api/stock/locations/:id ───────────────────────────────
  // Update a location's mutable fields. Code is immutable once set.
  fastify.patch<{
    Params: { id: string }
    Body: {
      name?: string
      servesMarketplaces?: string[]
      isActive?: boolean
      address?: { street?: string; street2?: string; city?: string; postcode?: string; country?: string } | null
    }
  }>('/stock/locations/:id', async (request, reply) => {
    try {
      const { id } = request.params
      const updated = await updateStockLocation(id, request.body ?? {})
      return reply.send({ location: updated })
    } catch (error: any) {
      if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
      fastify.log.error({ err: error }, '[PATCH /stock/locations/:id] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── PATCH /api/stock/warehouses/:id ──────────────────────────────
  // Settings › Locations › Edit warehouse: name, address, postcode, city, country, default (exactly one default, in
  // one transaction — warehouse.service). The carrier fields stay on PATCH /fulfillment/warehouses/:id.
  fastify.patch<{
    Params: { id: string }
    Body: {
      name?: string
      addressLine1?: string | null
      addressLine2?: string | null
      postalCode?: string | null
      postcode?: string | null
      city?: string | null
      country?: string
      isDefault?: boolean
    }
  }>('/stock/warehouses/:id', async (request, reply) => {
    try {
      const warehouse = await updateWarehouse(request.params.id, request.body ?? {})
      return reply.send({ warehouse })
    } catch (error: any) {
      if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
      fastify.log.error({ err: error }, '[PATCH /stock/warehouses/:id] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── DELETE /api/stock/locations/:id ──────────────────────────────
  // Soft-delete: sets isActive=false. Cannot hard-delete locations
  // that have StockLevel rows (would break historical movements).
  fastify.delete<{ Params: { id: string } }>(
    '/stock/locations/:id',
    async (request, reply) => {
      try {
        const { id } = request.params
        await deactivateStockLocation(id)
        return reply.send({ ok: true })
      } catch (error: any) {
        if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
        fastify.log.error({ err: error }, '[DELETE /stock/locations/:id] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── GET /api/stock/product/:productId ────────────────────────────
  // One-shot bundle for the multi-location drawer. Returns:
  //   - product header
  //   - per-location StockLevel breakdown
  //   - per-channel listing sync status
  //   - recent movements (last 50)
  //   - sales velocity (last 30d totals + 90d daily history)
  //   - ATP (lead time + open inbound)
  //   - active reservations
  fastify.get('/stock/product/:productId', async (request, reply) => {
    try {
      const { productId } = request.params as { productId: string }
      const q = request.query as any
      const bundle = await readProductStock(productId, { family: q.family === 'true' })
      if (!bundle) return reply.code(404).send({ error: 'Product not found' })
      return bundle
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/product/:id] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/transfers ────────────────────────────────────
  // S.13 — surface completed inter-location transfers as a list.
  // Each transfer shows up in StockMovement as a pair: TRANSFER_OUT
  // at the source + TRANSFER_IN at the destination, linked via the
  // IN row's referenceId pointing at the OUT row's id (set by
  // stock-level.service.transferStock). We collapse the pair so each
  // transfer renders as a single row with from/to/quantity/timestamps.
  fastify.get('/stock/transfers', async (request, reply) => {
    try {
      return await listStockTransfers(request.query as any)
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/transfers] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/reservations ─────────────────────────────────
  // S.13 — surface every StockReservation row (active + settled) so
  // operators can see the full lifecycle without drilling into a
  // product drawer first. Status filter:
  //   active    — releasedAt IS NULL AND consumedAt IS NULL
  //   consumed  — consumedAt IS NOT NULL
  //   released  — releasedAt IS NOT NULL
  //   all       — no filter (default)
  // Newest hold first; `cursor` = the previous page's `nextCursor` (a bad one → 400). Page 1 carries `total`.
  // Each row includes StockLevel.location + Product so the table can
  // render SKU, location code, and stock context in one query.
  fastify.get('/stock/reservations', async (request, reply) => {
    try {
      return await listStockReservations(request.query as any)
    } catch (error: any) {
      if (error instanceof StockQueryError) return reply.code(400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/reservations] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/analytics/turnover ───────────────────────────
  // S.14 — stock turnover ratio + Days-of-Inventory (DoH).
  //
  // Definitions (industry standard):
  //   COGS over period   = Σ (unitsSold × costPrice) per product, summed
  //   Avg inventory value = (current totalStock × costPrice) — single
  //                         snapshot today (we don't yet track historical
  //                         StockLevel snapshots; would refine to
  //                         (begin + end) / 2 once we do)
  //   Turnover ratio     = COGS / Avg inventory value, annualized
  //                      = (cogsInWindow / windowDays) × 365 / avgInvValue
  //   Days of Inventory  = 365 / turnoverRatio
  //                      ≈ avgInvValue × windowDays / cogsInWindow
  //
  // Per-product rows return null for turnover/DoH when avg inventory
  // is zero (can't divide) or COGS is zero (not selling — DoH is
  // effectively infinite).
  //
  // Sales window default 30 days; supports 7/30/60/90/180/365 via
  // `days` query param. Cap at 365 to keep DailySalesAggregate scans
  // bounded.
  fastify.get('/stock/analytics/turnover', async (request, reply) => {
    try {
      const q = request.query as any
      const requestedDays = safeNum(q.days, 30) ?? 30
      const days = Math.min(365, Math.max(1, Math.floor(requestedDays)))
      const windowStart = new Date()
      windowStart.setUTCDate(windowStart.getUTCDate() - days)
      windowStart.setUTCHours(0, 0, 0, 0)

      // Pull every buyable + their cost. Variants would inflate this
      // count; we keep `isParent=false` matching how /api/stock works.
      const products = await prisma.product.findMany({
        where: { isParent: false },
        select: {
          id: true, sku: true, name: true, amazonAsin: true,
          totalStock: true, costPrice: true,
          images: { select: { url: true }, take: 1 },
        },
      })

      // ISR v2 ST-11b — the units Amazon holds (FBA levels), so an "all stock" turnover has the same scope as
      // COGS: units sold on every channel (Amazon FBA sales included) ÷ own warehouses + Amazon FBA at cost.
      // totalStock alone is own stock: COGS of all channels ÷ own value overstates turnover. Shopify mirrors are
      // not counted (they mirror own stock). Read only: nothing here writes an FBA quantity.
      const fbaRows = products.length === 0
        ? []
        : await prisma.stockLevel.groupBy({
            by: ['productId'],
            where: { productId: { in: products.map((p) => p.id) }, location: { type: 'AMAZON_FBA' } },
            _sum: { quantity: true },
          })
      const fbaByProduct = new Map(fbaRows.map((r) => [r.productId, r._sum.quantity ?? 0]))

      const skus = products.map((p) => p.sku)
      const sales = skus.length === 0
        ? []
        : await prisma.dailySalesAggregate.findMany({
            where: {
              sku: { in: skus },
              day: { gte: windowStart },
            },
            select: { sku: true, channel: true, marketplace: true,
              unitsSold: true, grossRevenue: true, ordersCount: true },
          })

      // Index sales by SKU for the per-product roll-up.
      const salesBySku = new Map<string, { units: number; revenueCents: number }>()
      const salesByChannel = new Map<string, { channel: string; marketplace: string; units: number; revenueCents: number; orders: number }>()
      for (const s of sales) {
        const cur = salesBySku.get(s.sku) ?? { units: 0, revenueCents: 0 }
        cur.units += s.unitsSold
        cur.revenueCents += Math.round(Number(s.grossRevenue) * 100)
        salesBySku.set(s.sku, cur)
        const channelKey = `${s.channel}_${s.marketplace}`
        const ch = salesByChannel.get(channelKey) ?? {
          channel: s.channel, marketplace: s.marketplace,
          units: 0, revenueCents: 0, orders: 0,
        }
        ch.units += s.unitsSold
        ch.revenueCents += Math.round(Number(s.grossRevenue) * 100)
        ch.orders += s.ordersCount
        salesByChannel.set(channelKey, ch)
      }

      // Per-product roll-up. cogsCents = unitsSold × costPrice (in cents).
      // avgInventoryValueCents = current totalStock × costPrice. Single
      // snapshot today; future commits can refine with begin/end avg.
      let totalUnitsSold = 0
      let totalCogsCents = 0
      let totalCurrentInvValueCents = 0
      let totalAllInvValueCents = 0
      let totalFbaUnits = 0
      const byProduct = products.map((p) => {
        const sale = salesBySku.get(p.sku) ?? { units: 0, revenueCents: 0 }
        const costCents = p.costPrice == null ? 0 : Math.round(Number(p.costPrice) * 100)
        const cogsCents = sale.units * costCents
        const currentInvValueCents = p.totalStock * costCents
        const fbaStock = Math.max(0, fbaByProduct.get(p.id) ?? 0)
        const allInvValueCents = (p.totalStock + fbaStock) * costCents
        totalUnitsSold += sale.units
        totalCogsCents += cogsCents
        totalCurrentInvValueCents += currentInvValueCents
        totalAllInvValueCents += allInvValueCents
        totalFbaUnits += fbaStock
        const allTurnover = allInvValueCents > 0 ? (cogsCents / days) * 365 / allInvValueCents : null

        const turnoverRatio = currentInvValueCents > 0
          ? (cogsCents / days) * 365 / currentInvValueCents
          : null
        const daysOfInventory = (turnoverRatio != null && turnoverRatio > 0)
          ? 365 / turnoverRatio
          : (sale.units > 0 ? null : Infinity)

        return {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          amazonAsin: p.amazonAsin,
          thumbnailUrl: p.images?.[0]?.url ?? null,
          unitsSold: sale.units,
          revenueCents: sale.revenueCents,
          costPriceCents: costCents,
          totalStock: p.totalStock,
          currentInventoryValueCents: currentInvValueCents,
          cogsCents,
          fbaStock,
          allInventoryValueCents: allInvValueCents,
          allTurnoverRatio: allTurnover == null ? null : Math.round(allTurnover * 100) / 100,
          allDaysOfInventory: allTurnover != null && allTurnover > 0 ? Math.min(9999, Math.round(365 / allTurnover)) : null,
          turnoverRatio: turnoverRatio == null ? null : Math.round(turnoverRatio * 100) / 100,
          // Cap reported DoH at 9999 so the UI doesn't render Infinity.
          daysOfInventory: daysOfInventory == null
            ? null
            : daysOfInventory === Infinity
              ? null
              : Math.min(9999, Math.round(daysOfInventory)),
        }
      })

      // Overall numbers across the catalog.
      const overallTurnoverRatio = totalCurrentInvValueCents > 0
        ? (totalCogsCents / days) * 365 / totalCurrentInvValueCents
        : null
      const overallDoh = (overallTurnoverRatio != null && overallTurnoverRatio > 0)
        ? Math.min(9999, Math.round(365 / overallTurnoverRatio))
        : null
      const overallAllRatio = totalAllInvValueCents > 0
        ? (totalCogsCents / days) * 365 / totalAllInvValueCents
        : null

      return {
        windowDays: days,
        windowStart: windowStart.toISOString(),
        overall: {
          unitsSold: totalUnitsSold,
          cogsCents: totalCogsCents,
          currentInventoryValueCents: totalCurrentInvValueCents,
          turnoverRatio: overallTurnoverRatio == null ? null : Math.round(overallTurnoverRatio * 100) / 100,
          daysOfInventory: overallDoh,
          productsTracked: products.length,
          // Same scope as COGS (every channel): own warehouses + Amazon FBA at cost.
          fbaUnits: totalFbaUnits,
          allInventoryValueCents: totalAllInvValueCents,
          allTurnoverRatio: overallAllRatio == null ? null : Math.round(overallAllRatio * 100) / 100,
          allDaysOfInventory: overallAllRatio != null && overallAllRatio > 0 ? Math.min(9999, Math.round(365 / overallAllRatio)) : null,
        },
        byProduct,
        byChannel: Array.from(salesByChannel.values()).sort((a, b) => b.units - a.units),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/analytics/turnover] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/analytics/eoq ─────────────────────────────────
  // S.19 — Economic Order Quantity (EOQ) + Reorder Point (ROP)
  // recommendations per StockLevel. The classical Wilson formula:
  //
  //   EOQ = sqrt( 2 × annualDemand × orderCost / annualHoldingCost )
  //   ROP = leadTimeDays × dailyDemand + safetyStock
  //   safetyStock = Z × σ_demand × sqrt(leadTimeDays)
  //
  // Inputs sourced as follows:
  //   annualDemand   = (unitsSold in window) × 365 / windowDays
  //   orderCost      = Product.orderingCostCents (fallback €25)
  //   holdingCost    = costPrice × Product.carryingCostPctYear
  //                    (fallback 25% per year, industry common)
  //   leadTimeDays   = Product.leadTimeDays fallback 14d (DEFAULT_LEAD_TIME_DAYS)
  //   serviceLevel   = Product.serviceLevelPercent (fallback 95%)
  //                    Z-score: 90%=1.28, 95%=1.65, 97.5%=1.96, 99%=2.33
  //
  // Returns per-product current StockLevel.reorderThreshold +
  // StockLevel.reorderQuantity alongside the recommendation, so the
  // operator can see what would change at a glance.
  fastify.get('/stock/analytics/eoq', async (request, reply) => {
    try {
      const q = request.query as any
      const days = Math.min(365, Math.max(7, Math.floor(safeNum(q.days, 90) ?? 90)))
      const cutoff = new Date()
      cutoff.setUTCDate(cutoff.getUTCDate() - days)

      // Pull all StockLevel rows + their product cost / cost params.
      const levels = await prisma.stockLevel.findMany({
        include: {
          product: {
            select: {
              id: true, sku: true, name: true, amazonAsin: true,
              costPrice: true,
              orderingCostCents: true,
              carryingCostPctYear: true,
              serviceLevelPercent: true,
              // leadTimeDays lives on Supplier (per supplier-product
              // relationship), not Product. The atp.service has the
              // resolution chain; here we use a flat default and let
              // operators tune via Product overrides later.
              images: { select: { url: true }, take: 1 },
            },
          },
          location: { select: { id: true, code: true, name: true, type: true } },
        },
      })
      if (levels.length === 0) {
        return { windowDays: days, recommendations: [], generatedAt: new Date() }
      }

      // Sales aggregate keyed by SKU for the window. Single query.
      const skus = Array.from(new Set(levels.map((l) => l.product.sku)))
      const sales = await prisma.dailySalesAggregate.findMany({
        where: { sku: { in: skus }, day: { gte: cutoff } },
        select: { sku: true, day: true, unitsSold: true },
      })
      // Per-SKU: total units + per-day map (for σ).
      const totalBySku = new Map<string, number>()
      const perDayBySku = new Map<string, Map<string, number>>()
      for (const s of sales) {
        totalBySku.set(s.sku, (totalBySku.get(s.sku) ?? 0) + s.unitsSold)
        if (!perDayBySku.has(s.sku)) perDayBySku.set(s.sku, new Map())
        const dayKey = s.day.toISOString().slice(0, 10)
        const m = perDayBySku.get(s.sku)!
        m.set(dayKey, (m.get(dayKey) ?? 0) + s.unitsSold)
      }

      // Z-score from service level (linear interp for the standard
      // 90/95/97.5/99 levels; clamp outside).
      function zFromServiceLevel(pct: number): number {
        if (pct <= 90) return 1.28
        if (pct <= 95) return 1.65
        if (pct <= 97.5) return 1.96
        return 2.33
      }

      const DEFAULT_ORDER_COST_CENTS = 2500       // €25 per PO
      const DEFAULT_CARRYING_PCT = 0.25            // 25% per year
      const DEFAULT_SERVICE_LEVEL = 95
      const DEFAULT_LEAD_TIME = 14

      const recommendations = levels.map((sl) => {
        const p = sl.product
        const totalUnits = totalBySku.get(p.sku) ?? 0
        const annualDemand = totalUnits === 0 ? 0 : (totalUnits * 365) / days
        const dailyDemand = totalUnits / days
        const costCents = p.costPrice == null ? 0 : Math.round(Number(p.costPrice) * 100)
        const orderCostCents = p.orderingCostCents ?? DEFAULT_ORDER_COST_CENTS
        const carryingPct = p.carryingCostPctYear == null
          ? DEFAULT_CARRYING_PCT
          : Number(p.carryingCostPctYear) / 100
        const annualHoldingCostCents = costCents * carryingPct
        const leadTimeDays = DEFAULT_LEAD_TIME
        const serviceLevel = p.serviceLevelPercent == null
          ? DEFAULT_SERVICE_LEVEL
          : Number(p.serviceLevelPercent)
        const z = zFromServiceLevel(serviceLevel)

        // EOQ — only meaningful when we have demand AND holding cost.
        let recommendedEoq: number | null = null
        if (annualDemand > 0 && annualHoldingCostCents > 0) {
          const eoq = Math.sqrt((2 * annualDemand * orderCostCents) / annualHoldingCostCents)
          recommendedEoq = Math.max(1, Math.round(eoq))
        }

        // σ_demand: stddev of daily units. With sparse aggregates we
        // approximate σ via simple variance over the window. Days
        // with no sales count as 0 (correct: no sale = no demand).
        let stddev = 0
        if (totalUnits > 0) {
          const days_ = perDayBySku.get(p.sku) ?? new Map()
          const mean = dailyDemand
          let acc = 0
          // Walk the entire window length, defaulting missing days to 0
          for (let i = 0; i < days; i++) {
            const d = new Date(cutoff)
            d.setUTCDate(d.getUTCDate() + i)
            const key = d.toISOString().slice(0, 10)
            const u = days_.get(key) ?? 0
            acc += (u - mean) ** 2
          }
          stddev = Math.sqrt(acc / days)
        }
        const safetyStock = totalUnits > 0
          ? Math.ceil(z * stddev * Math.sqrt(leadTimeDays))
          : 0
        const recommendedRop = totalUnits > 0
          ? Math.ceil(leadTimeDays * dailyDemand + safetyStock)
          : null

        return {
          stockLevelId: sl.id,
          productId: p.id,
          sku: p.sku,
          name: p.name,
          amazonAsin: p.amazonAsin,
          thumbnailUrl: p.images?.[0]?.url ?? null,
          location: sl.location,
          currentQuantity: sl.quantity,
          currentReorderThreshold: sl.reorderThreshold,
          currentReorderQuantity: sl.reorderQuantity,
          inputs: {
            unitsSoldInWindow: totalUnits,
            annualDemand: Math.round(annualDemand * 100) / 100,
            dailyDemand: Math.round(dailyDemand * 1000) / 1000,
            costCents,
            orderCostCents,
            carryingPct,
            annualHoldingCostCents: Math.round(annualHoldingCostCents),
            leadTimeDays,
            serviceLevel,
            z,
            stddev: Math.round(stddev * 100) / 100,
          },
          recommendation: {
            eoq: recommendedEoq,
            rop: recommendedRop,
            safetyStock,
          },
        }
      })

      // Sort: gap-from-recommendation first (rows where current
      // setting is most off get attention), with no-recommendation
      // rows sinking to the bottom.
      recommendations.sort((a, b) => {
        const ag = a.recommendation.rop != null && a.currentReorderThreshold != null
          ? Math.abs(a.recommendation.rop - a.currentReorderThreshold)
          : -1
        const bg = b.recommendation.rop != null && b.currentReorderThreshold != null
          ? Math.abs(b.recommendation.rop - b.currentReorderThreshold)
          : -1
        return bg - ag
      })

      return { windowDays: days, generatedAt: new Date(), recommendations }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/analytics/eoq] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/analytics/eoq/apply ─────────────────────────
  // S.19 — apply a recommendation back to the StockLevel row
  // (reorderThreshold + reorderQuantity). Body is an array so the
  // operator can apply multiple rows at once. No StockMovement is
  // emitted; threshold updates aren't quantity changes.
  fastify.post<{
    Body: { items: Array<{ stockLevelId: string; reorderThreshold?: number | null; reorderQuantity?: number | null }> }
  }>('/stock/analytics/eoq/apply', async (request, reply) => {
    try {
      const items = request.body?.items ?? []
      if (!Array.isArray(items) || items.length === 0) {
        return reply.code(400).send({ error: 'items required (non-empty array)' })
      }
      let applied = 0
      const errors: Array<{ stockLevelId: string; error: string }> = []
      for (const it of items) {
        try {
          const data: any = {}
          if (it.reorderThreshold !== undefined) {
            const v = it.reorderThreshold
            if (v !== null && (!Number.isFinite(Number(v)) || Number(v) < 0)) {
              throw new Error('reorderThreshold must be null or a non-negative integer')
            }
            data.reorderThreshold = v === null ? null : Math.floor(Number(v))
          }
          if (it.reorderQuantity !== undefined) {
            const v = it.reorderQuantity
            if (v !== null && (!Number.isFinite(Number(v)) || Number(v) < 0)) {
              throw new Error('reorderQuantity must be null or a non-negative integer')
            }
            data.reorderQuantity = v === null ? null : Math.floor(Number(v))
          }
          if (Object.keys(data).length === 0) continue
          await prisma.stockLevel.update({ where: { id: it.stockLevelId }, data })
          applied++
        } catch (err: any) {
          errors.push({ stockLevelId: it.stockLevelId, error: err?.message ?? String(err) })
        }
      }
      return { applied, requested: items.length, errors }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/analytics/eoq/apply] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/analytics/abc ─────────────────────────────────
  // S.16 — read the materialized ABC snapshot. Cheap because the
  // recompute happens weekly via the abc-classification cron; this
  // endpoint just reads Product.abcClass for the band counts +
  // returns top-N samples per band for the analytics card.
  fastify.get('/stock/analytics/abc', async (_request, reply) => {
    try {
      const snapshot = await abcService.getSnapshot({ perBandLimit: 10 })
      return snapshot
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/analytics/abc] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/analytics/abc/recompute ──────────────────────
  // S.16 — force a full recompute. Useful in development and during
  // catalog migrations; production normally relies on the weekly cron.
  fastify.post('/stock/analytics/abc/recompute', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as {
        windowDays?: number
        metric?: 'revenue' | 'units' | 'margin'
        bandA?: number
        bandB?: number
      }
      const result = await abcService.recompute(body)
      return result
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/analytics/abc/recompute] failed')
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/analytics/dead-stock ─────────────────────────
  // S.15 — dead-stock + slow-moving identification.
  //
  // Two thresholds:
  //   `days`  — products with *no* operator-driven StockMovement in
  //             the last N days qualify as dead stock. Default 90.
  //   `slow`  — products with movements but unitsSold/day below this
  //             velocity over the same window are slow-moving.
  //
  // We exclude migration-only reasons (PARENT_PRODUCT_CLEANUP,
  // STOCKLEVEL_BACKFILL, SYNC_RECONCILIATION) when checking for
  // "movement" — backfills don't represent operator activity, and
  // the FBA reconciliation cron writes a row even when nothing
  // physically moved. Counting them would mask actual deadness.
  //
  // Returns SKUs with totalStock > 0 only — zero-stock isn't
  // "dead stock", it's just absent inventory.
  fastify.get('/stock/analytics/dead-stock', async (request, reply) => {
    try {
      const q = request.query as any
      const days = Math.min(365, Math.max(7, Math.floor(safeNum(q.days, 90) ?? 90)))
      const slowVelocity = Math.max(0, safeNum(q.slow, 0.1) ?? 0.1)

      const cutoff = new Date()
      cutoff.setUTCDate(cutoff.getUTCDate() - days)

      // Products with positive stock — only candidates for dead/slow.
      const products = await prisma.product.findMany({
        where: { isParent: false, totalStock: { gt: 0 } },
        select: {
          id: true, sku: true, name: true, amazonAsin: true,
          totalStock: true, costPrice: true,
          images: { select: { url: true }, take: 1 },
        },
      })
      if (products.length === 0) {
        return { windowDays: days, slowVelocityThreshold: slowVelocity, dead: [], slow: [] }
      }
      const productIds = products.map((p) => p.id)

      // Last *operator-driven* movement per product. groupBy with max
      // would be cleaner but Prisma doesn't accept WHERE on groupBy
      // easily for the reason filter; do a findMany then reduce.
      const movements = await prisma.stockMovement.findMany({
        where: {
          productId: { in: productIds },
          reason: {
            notIn: ['PARENT_PRODUCT_CLEANUP', 'STOCKLEVEL_BACKFILL', 'SYNC_RECONCILIATION'] as any,
          },
        },
        orderBy: { createdAt: 'desc' },
        select: { productId: true, createdAt: true, reason: true },
      })
      const lastMovementByProduct = new Map<string, { createdAt: Date; reason: string }>()
      for (const m of movements) {
        if (!lastMovementByProduct.has(m.productId)) {
          lastMovementByProduct.set(m.productId, { createdAt: m.createdAt, reason: m.reason })
        }
      }

      // Sales over the window — used to label SLOW vs DEAD when
      // movement exists but velocity is low.
      const skus = products.map((p) => p.sku)
      const sales = await prisma.dailySalesAggregate.findMany({
        where: { sku: { in: skus }, day: { gte: cutoff } },
        select: { sku: true, unitsSold: true },
      })
      const unitsBySku = new Map<string, number>()
      for (const s of sales) {
        unitsBySku.set(s.sku, (unitsBySku.get(s.sku) ?? 0) + s.unitsSold)
      }

      const dead: any[] = []
      const slow: any[] = []
      const now = Date.now()
      for (const p of products) {
        const last = lastMovementByProduct.get(p.id)
        const lastMs = last ? last.createdAt.getTime() : 0
        const daysSince = last ? Math.floor((now - lastMs) / 86400000) : null
        const costCents = p.costPrice == null ? 0 : Math.round(Number(p.costPrice) * 100)
        const valueAtRiskCents = p.totalStock * costCents
        const unitsSoldInWindow = unitsBySku.get(p.sku) ?? 0
        const dailyVelocity = unitsSoldInWindow / days
        const row = {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          amazonAsin: p.amazonAsin,
          thumbnailUrl: p.images?.[0]?.url ?? null,
          totalStock: p.totalStock,
          costPriceCents: costCents,
          valueAtRiskCents,
          unitsSoldInWindow,
          dailyVelocity: Math.round(dailyVelocity * 1000) / 1000,
          daysSinceLastMovement: daysSince,
          lastMovementReason: last?.reason ?? null,
        }
        // DEAD: no operator-driven movement in window. lastMs===0
        // covers products that have never had a movement (e.g.
        // initial seed). daysSince > days means past the threshold.
        if (last == null || daysSince! >= days) {
          dead.push(row)
        } else if (dailyVelocity < slowVelocity) {
          slow.push(row)
        }
      }

      // Sort by value at risk (biggest hit first); ties by days-since.
      dead.sort((a, b) => b.valueAtRiskCents - a.valueAtRiskCents
        || (b.daysSinceLastMovement ?? 9999) - (a.daysSinceLastMovement ?? 9999))
      slow.sort((a, b) => b.valueAtRiskCents - a.valueAtRiskCents
        || a.dailyVelocity - b.dailyVelocity)

      return {
        windowDays: days,
        slowVelocityThreshold: slowVelocity,
        dead,
        slow,
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/analytics/dead-stock] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/year-end-valuation ────────────────────────────
  // T.8 — Italian "rimanenze finali" closing-stock valuation.
  //
  // Returns the inventory value at a point in time, broken down by:
  //   - location (Riccione / FBA / others)
  //   - costing method (FIFO / LIFO / WAC) per Codice Civile Art. 2426
  //   - currency mix (T.6: EUR-equivalent vs original currency)
  //   - VAT treatment (T.7: net vs gross capitalised)
  //
  // Source: open StockCostLayer rows (unitsRemaining > 0) joined to
  // their products. Each layer's contribution is unitsRemaining ×
  // unitCost, converted to EUR-net at exchangeRateOnReceive.
  //
  // Limitations (documented for the accountant):
  //   - the cost layers of a past day cannot be read again: a closed year is the row that Nexus kept when it ended
  //     (jobs/year-end-snapshot.job.ts), the year that runs is read live.
  //   - Layers without exchangeRateOnReceive (legacy EUR-only rows)
  //     are reported in EUR at face value — same behaviour as before
  //     T.6, no regression.
  //   - vatRate when null is treated as "unknown VAT" and reported
  //     in the `unknownVat` bucket so the accountant can reconcile.
  //
  // Query params:
  //   year (optional, defaults to current year — informational label)
  //   locationId (optional, filter to one location)
  //
  // Costs: only for a person who may see them (financials.costs.view); warehouse people and viewers do not.
  const seesCosts = { preHandler: async (request: FastifyRequest) => assertRequestPermission(request, FIELDS.financialsCostsView) }
  fastify.get('/stock/year-end-valuation', seesCosts, async (request, reply) => {
    try {
      const q = request.query as any
      const currentYear = Number(dayOf(new Date(), (await businessPlace()).timeZone).slice(0, 4))
      const year = Math.floor(safeNum(q.year, currentYear) ?? currentYear)
      const locationFilter = typeof q.locationId === 'string' && q.locationId.length > 0
        ? q.locationId
        : null

      // T.8 part 2 — when the operator queries a closed year, prefer
      // the persisted snapshot (point-in-time fixity for tax filings).
      // Fall back to live compute only when no snapshot exists.
      // Location filter forces live compute since snapshots are
      // captured at the all-locations level.
      if (year < currentYear && !locationFilter) {
        const snapshot = await readYearEndSnapshot(year)
        if (snapshot) return { ...snapshot, ...(await yearEndBeside(snapshot)) }
      }

      const live = await computeYearEndValuation({
        year,
        asOf: new Date(),
        locationId: locationFilter ?? undefined,
      })
      // Of one warehouse there is no check: a layer keeps the warehouse it came in to, also after a transfer.
      return locationFilter ? live : { ...live, saved: await yearEndSaved(year), ...(await yearEndBeside(live)) }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/year-end-valuation] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/year-end-valuation/files?year= ────────────────
  // Everything of a year for the accountant in one ZIP, made of what was kept when the year ended (services/year-end/year-end-files.ts).
  // The year that runs: a try of this moment, named so.
  fastify.get<{ Querystring: { year?: string } }>('/stock/year-end-valuation/files', seesCosts, async (request, reply) => {
    try {
      const currentYear = Number(dayOf(new Date(), (await businessPlace()).timeZone).slice(0, 4))
      const year = request.query.year === undefined ? currentYear : Number(request.query.year)
      if (!Number.isInteger(year) || year < 2000) return reply.code(400).send({ error: 'Name a year, for example 2026.' })
      const pack = await yearEndDownload(year)
      reply.header('Content-Type', 'application/zip').header('Content-Disposition', `attachment; filename="${pack.name}"`).header('Cache-Control', 'no-store')
      return reply.send(pack.content)
    } catch (error: any) {
      if (error instanceof NothingKeptError) return reply.code(error.statusCode).send({ error: error.message })
      fastify.log.error({ err: error }, '[stock/year-end-valuation/files] failed')
      return reply.code(500).send({ error: 'The files could not be made. Nothing that was kept is lost: try again.' })
    }
  })

  // ── POST /api/stock/year-end-valuation/snapshot ──────────────────
  // A person keeps a year by hand, for a year that nobody kept: { year, notes? }. Nexus does it by itself when the year ends, and
  // what was kept then is never written over: 409.
  fastify.post<{
    Body: { year?: number; notes?: string | null }
  }>('/stock/year-end-valuation/snapshot', seesCosts, async (request, reply) => {
    try {
      const body = request.body ?? {}
      const currentYear = Number(dayOf(new Date(), (await businessPlace()).timeZone).slice(0, 4))
      const year = Math.floor(safeNum(body.year, currentYear) ?? currentYear)
      if (!Number.isFinite(year) || year < 2000 || year > currentYear + 1) {
        return reply.code(400).send({ error: `year must be in [2000, ${currentYear + 1}]` })
      }
      const result = await snapshotYearEndValuation(year, { notes: body.notes ?? null, by: sessionActor(request) ?? null, once: true })
      return result
    } catch (error: any) {
      if (error instanceof YearKeptError) return reply.code(409).send({ error: error.message, code: 'YEAR_KEPT' })
      fastify.log.error({ err: error }, '[stock/year-end-valuation/snapshot] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── "Nexus says / the layers say" (services/stock/layer-check.service.ts) ──
  //   GET  /stock/layer-check         products whose cost layers hold another number of pieces than their shelves
  //   POST /stock/layer-check/match   { rows: [{ productId, shelf, way, layers }] } — the numbers the person saw; each row by itself
  //   POST /stock/layer-check/undo    { repairIds: [] }
  // Never by itself, never a change of a piece: only what the pieces cost.
  fastify.get('/stock/layer-check', seesCosts, async (_request, reply) => {
    try {
      return await readLayerCheck()
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/layer-check] failed')
      return reply.code(500).send({ error: 'The cost layers could not be compared. Try again.' })
    }
  })
  const layerWords = (error: unknown) => {
    fastify.log.error({ err: error }, '[stock/layer-check] one product failed')
    return databaseAnswer(error)?.body.error ?? FAILED_WORDS
  }
  fastify.post<{ Body: { rows?: unknown } }>('/stock/layer-check/match', seesCosts, async (request, reply) => {
    const rows = request.body?.rows
    const whole = (v: unknown): v is number => Number.isInteger(v)
    if (!Array.isArray(rows) || rows.length === 0 || !rows.every((r) => typeof r?.productId === 'string' && whole(r.shelf) && whole(r.way) && whole(r.layers))) {
      return reply.code(400).send({ error: '`rows` must name products with the numbers you saw', code: 'MISSING_FIELDS' })
    }
    if (rows.length > MATCH_MAX) return reply.code(400).send({ error: `At most ${MATCH_MAX} products at a time.`, code: 'TOO_MANY' })
    return { results: await matchLayers(rows as MatchAsk[], sessionActor(request) ?? null, layerWords) }
  })
  fastify.post<{ Body: { repairIds?: unknown } }>('/stock/layer-check/undo', seesCosts, async (request, reply) => {
    const ids = request.body?.repairIds
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MATCH_MAX || !ids.every((id) => typeof id === 'string' && id)) {
      return reply.code(400).send({ error: '`repairIds` must be a list of steps', code: 'MISSING_FIELDS' })
    }
    return { results: await undoMatches(ids as string[], sessionActor(request) ?? null, layerWords) }
  })

  // ── GET /api/stock/lots ──────────────────────────────────────────
  // L.3 — list lots. Filters:
  //   productId (string)        — restrict to one product
  //   expiringWithinDays (int)  — only lots with expiresAt within N days
  //   activeOnly (bool, default true) — unitsRemaining > 0
  //   limit (int, default 100, max 500)
  // Returns lots in (expiresAt ASC NULLS LAST, receivedAt ASC) order.
  fastify.get('/stock/lots', async (request, reply) => {
    try {
      const q = request.query as any
      const productId = typeof q.productId === 'string' ? q.productId : undefined
      const expiringWithinDays = q.expiringWithinDays != null
        ? Math.max(0, Math.min(3650, Math.floor(safeNum(q.expiringWithinDays, 0) ?? 0)))
        : null
      const activeOnly = q.activeOnly !== '0' && q.activeOnly !== 'false'
      const limit = Math.min(500, Math.max(1, Math.floor(safeNum(q.limit, 100) ?? 100)))

      const lots = await listLots({ productId, activeOnly, expiringWithinDays, limit })
      return { items: lots, total: lots.length, limit }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/lots] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/lots/:id/trace ────────────────────────────────
  // L.3 — full forward + backward trace for a single lot. Drives the
  // recall workflow's affected-orders report.
  //   direction=forward|backward|both (default 'both')
  fastify.get<{
    Params: { id: string }
    Querystring: { direction?: 'forward' | 'backward' | 'both' }
  }>('/stock/lots/:id/trace', async (request, reply) => {
    try {
      const { id } = request.params
      const direction = request.query.direction ?? 'both'
      const result: any = { lotId: id }
      if (direction === 'forward' || direction === 'both') {
        result.forward = await traceLotForward(id)
      }
      if (direction === 'backward' || direction === 'both') {
        result.backward = await traceLotBackward(id)
      }
      if (!result.forward && !result.backward) {
        return reply.code(404).send({ error: 'Lot not found' })
      }
      return result
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/lots/:id/trace] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/lots ─────────────────────────────────────────
  // L.3 — manual lot creation. Inbound-receive endpoints already pass
  // lot info to createLot directly; this endpoint covers backfill /
  // standalone receives the operator records by hand.
  fastify.post<{
    Body: {
      productId: string
      variationId?: string | null
      lotNumber: string
      unitsReceived: number
      receivedAt?: string
      expiresAt?: string | null
      originPoId?: string | null
      originInboundShipmentId?: string | null
      supplierLotRef?: string | null
      notes?: string | null
    }
  }>('/stock/lots', async (request, reply) => {
    try {
      const b = request.body
      if (!b?.productId || !b?.lotNumber?.trim() || !(b.unitsReceived > 0)) {
        return reply.code(400).send({ error: 'productId, lotNumber, unitsReceived (>0) are required' })
      }
      const lot = await createLot({
        productId: b.productId,
        variationId: b.variationId ?? null,
        lotNumber: b.lotNumber,
        unitsReceived: b.unitsReceived,
        receivedAt: b.receivedAt ? new Date(b.receivedAt) : undefined,
        expiresAt: b.expiresAt ? new Date(b.expiresAt) : null,
        originPoId: b.originPoId ?? null,
        originInboundShipmentId: b.originInboundShipmentId ?? null,
        supplierLotRef: b.supplierLotRef ?? null,
        notes: b.notes ?? null,
      })
      return lot
    } catch (error: any) {
      // Unique violation = lotNumber already exists for this product.
      if (error?.code === 'P2002') {
        return reply.code(409).send({ error: `Lot number already exists for this product` })
      }
      fastify.log.error({ err: error }, '[stock/lots POST] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/serials ───────────────────────────────────────
  // SR.3 — list with filters: productId, status, lotId, locationId, search
  fastify.get('/stock/serials', async (request, reply) => {
    try {
      const q = request.query as any
      const limit = Math.min(500, Math.max(1, Math.floor(safeNum(q.limit, 100) ?? 100)))
      const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
      const items = await listSerials({
        productId: text(q.productId), status: text(q.status), lotId: text(q.lotId), locationId: text(q.locationId), search: text(q.search), limit,
      })
      return { items, total: items.length, limit }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/serials] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.get<{ Params: { id: string } }>('/stock/serials/:id/trace', async (request, reply) => {
    try {
      const trace = await traceSerial(request.params.id)
      if (!trace) return reply.code(404).send({ error: 'Serial not found' })
      return trace
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/serials/:id/trace] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post<{
    Body: {
      productId: string
      variationId?: string | null
      serialNumber?: string
      serialNumbers?: string[]
      lotId?: string | null
      locationId?: string | null
      manufacturerRef?: string | null
      notes?: string | null
    }
  }>('/stock/serials', async (request, reply) => {
    try {
      const b = request.body
      if (!b?.productId) return reply.code(400).send({ error: 'productId required' })

      // Bulk path: array of serials in one call (typical at receive)
      if (b.serialNumbers && Array.isArray(b.serialNumbers)) {
        if (b.serialNumbers.length === 0) {
          return reply.code(400).send({ error: 'serialNumbers cannot be empty' })
        }
        const r = await bulkCreateSerials({
          productId: b.productId,
          variationId: b.variationId ?? null,
          serialNumbers: b.serialNumbers,
          lotId: b.lotId ?? null,
          locationId: b.locationId ?? null,
          manufacturerRef: b.manufacturerRef ?? null,
        })
        return r
      }

      // Single path
      if (!b.serialNumber?.trim()) {
        return reply.code(400).send({ error: 'serialNumber or serialNumbers required' })
      }
      const created = await createSerial({
        productId: b.productId,
        variationId: b.variationId ?? null,
        serialNumber: b.serialNumber,
        lotId: b.lotId ?? null,
        locationId: b.locationId ?? null,
        manufacturerRef: b.manufacturerRef ?? null,
        notes: b.notes ?? null,
      })
      return created
    } catch (error: any) {
      if (error?.code === 'P2002') {
        return reply.code(409).send({ error: 'Serial number already exists for this product' })
      }
      fastify.log.error({ err: error }, '[stock/serials POST] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post<{
    Params: { id: string }
    Body: { action: 'reserve' | 'ship' | 'return' | 'restore' | 'dispose'; orderId?: string; shipmentId?: string; returnId?: string; notes?: string }
  }>('/stock/serials/:id/transition', async (request, reply) => {
    try {
      const { action, ...args } = request.body
      let result
      switch (action) {
        case 'reserve': result = await reserveSerial(request.params.id, args); break
        case 'ship': result = await shipSerial(request.params.id, args); break
        case 'return': result = await returnSerial(request.params.id, args); break
        case 'restore': result = await restoreSerial(request.params.id); break
        case 'dispose': result = await disposeSerial(request.params.id, args); break
        default:
          return reply.code(400).send({ error: `Unknown action: ${action}` })
      }
      return result
    } catch (error: any) {
      const msg = error instanceof Error ? error.message : String(error)
      if (msg.includes('not found')) return reply.code(404).send({ error: msg })
      if (msg.includes('cannot transition')) return reply.code(409).send({ error: msg })
      fastify.log.error({ err: error }, '[stock/serials/:id/transition] failed')
      return reply.code(500).send({ error: msg })
    }
  })

  // ── BN.3 — Bins ─────────────────────────────────────────────────
  // A refusal (unknown bin or location 404, bad input 400, duplicate code / switched-off bin / not enough units /
  // units still in the bin 409) is a LocationWriteError from bin.service: its status, code and sentence.
  // ISR v2 K (SK-4a) — `allProducts=1`: each bin lists every product it holds (else the top 3).
  fastify.get<{ Querystring: { locationId?: string; activeOnly?: string; allProducts?: string } }>(
    '/stock/bins',
    async (request, reply) => {
      try {
        const q = request.query
        if (!q.locationId) return reply.code(400).send({ error: 'locationId required', code: 'MISSING_FIELDS' })
        const items = await listBinsForLocation(q.locationId, {
          activeOnly: q.activeOnly !== '0' && q.activeOnly !== 'false',
          allProducts: q.allProducts === '1' || q.allProducts === 'true',
        })
        return { items }
      } catch (error: any) {
        if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
        fastify.log.error({ err: error }, '[stock/bins] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ISR v2 K (SK-4a) — the SKUs at a location with units in no bin: { items: [{ productId, variationId, sku, name,
  // onHand, inBins, loose }], loose } (most loose first). Read only.
  fastify.get<{ Querystring: { locationId?: string } }>(
    '/stock/bins/unbinned',
    async (request, reply) => {
      try {
        return await listUnbinnedAtLocation(request.query.locationId)
      } catch (error: any) {
        if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
        fastify.log.error({ err: error }, '[stock/bins/unbinned] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // The Move picker: one product's units in each active bin of a location (only bins that hold some).
  fastify.get<{ Querystring: { productId?: string; locationId?: string; variationId?: string } }>(
    '/stock/bins/by-product',
    async (request, reply) => {
      try {
        const { productId, locationId, variationId } = request.query
        return { items: await listBinUnitsForProduct({ productId, locationId, variationId: variationId || null }) }
      } catch (error: any) {
        if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
        fastify.log.error({ err: error }, '[stock/bins/by-product] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  fastify.post<{ Body: { locationId: string; code: string; name?: string | null; zone?: string | null; binType?: string | null; capacity?: number | null } }>(
    '/stock/bins',
    async (request, reply) => {
      try {
        const bin = await createBin(request.body ?? ({} as never))
        return bin
      } catch (error: any) {
        if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
        fastify.log.error({ err: error }, '[stock/bins POST] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  fastify.patch<{ Params: { id: string }; Body: { name?: string | null; zone?: string | null; binType?: string | null; capacity?: number | null; isActive?: boolean } }>(
    '/stock/bins/:id',
    async (request, reply) => {
      try {
        const bin = await updateBin(request.params.id, request.body ?? {})
        return bin
      } catch (error: any) {
        if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
        fastify.log.error({ err: error }, '[stock/bins PATCH] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  fastify.post<{ Params: { id: string } }>(
    '/stock/bins/:id/deactivate',
    async (request, reply) => {
      try {
        const bin = await deactivateBin(request.params.id)
        return bin
      } catch (error: any) {
        if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
        fastify.log.error({ err: error }, '[stock/bins/:id/deactivate] failed')
        return reply.code(500).send({ error: error instanceof Error ? error.message : String(error) })
      }
    },
  )

  // Who moved: the signed-in user (sessionActor, as Inbound); a body `actor` is ignored.
  fastify.post<{ Body: { productId: string; variationId?: string | null; fromBinId: string; toBinId: string; quantity: number; notes?: string | null } }>(
    '/stock/bins/move',
    async (request, reply) => {
      try {
        const result = await moveStockBetweenBins({ ...(request.body ?? ({} as never)), actor: sessionActor(request) })
        return result
      } catch (error: any) {
        if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
        fastify.log.error({ err: error }, '[stock/bins/move] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── GET /api/stock/recalls ───────────────────────────────────────
  // L.4 — list recalls. Defaults to OPEN-only so the dashboard surfaces
  // what needs attention. Pass status=CLOSED for history; status=ALL
  // for everything.
  fastify.get('/stock/recalls', async (request, reply) => {
    try {
      const q = request.query as any
      const statusRaw = typeof q.status === 'string' ? q.status.toUpperCase() : 'OPEN'
      const status = (['OPEN', 'CLOSED', 'ALL'] as const).includes(statusRaw)
        ? (statusRaw as 'OPEN' | 'CLOSED' | 'ALL')
        : 'OPEN'
      const productId = typeof q.productId === 'string' ? q.productId : undefined
      const limit = Math.min(500, Math.max(1, Math.floor(safeNum(q.limit, 100) ?? 100)))
      const items = await listRecalls({ status, productId, limit })
      return { items, total: items.length, limit, status }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/recalls] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/recalls ──────────────────────────────────────
  // L.4 — open a recall. Idempotent: if an OPEN recall already exists
  // for the lot, returns it with alreadyOpen=true (HTTP 200, not 409 —
  // the operator's intent succeeded, the recall just predates this call).
  fastify.post<{
    Body: { lotId: string; reason: string; notes?: string | null }
  }>('/stock/recalls', async (request, reply) => {
    try {
      const b = request.body
      if (!b?.lotId || !b?.reason?.trim()) {
        return reply.code(400).send({ error: 'lotId and reason are required' })
      }
      const lot = await prisma.lot.findUnique({ where: { id: b.lotId }, select: { id: true } })
      if (!lot) return reply.code(404).send({ error: 'Lot not found' })
      const result = await openRecall({
        lotId: b.lotId,
        reason: b.reason,
        openedBy: recallActor(request),
        notes: b.notes ?? null,
      })
      return result
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/recalls POST] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/recalls/:id ───────────────────────────────────
  // L.7 — single recall fetch. Removes the L.6 detail-page workaround
  // that listed all recalls and filtered by id client-side.
  fastify.get<{ Params: { id: string } }>('/stock/recalls/:id', async (request, reply) => {
    try {
      const recall = await getRecall(request.params.id)
      if (!recall) return reply.code(404).send({ error: 'Recall not found' })
      return recall
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/recalls/:id] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/recalls/:id/release-reservations ─────────────
  // L.15 — operator-initiated bulk release of every open reservation
  // on the recalled lot's product. Conservative: reservations don't
  // carry lotId so we release all on the product (better to over-
  // release than over-ship potentially-recalled units). Operator
  // confirms before calling.
  fastify.post<{
    Params: { id: string }
    Body: Record<string, never>
  }>('/stock/recalls/:id/release-reservations', async (request, reply) => {
    try {
      const result = await releaseReservationsForRecall({
        recallId: request.params.id,
        actor: recallActor(request),
      })
      return result
    } catch (error: any) {
      const msg = error instanceof Error ? error.message : String(error)
      if (msg.includes('not found')) return reply.code(404).send({ error: msg })
      fastify.log.error({ err: error }, '[stock/recalls/:id/release-reservations] failed')
      return reply.code(500).send({ error: msg })
    }
  })

  // ── POST /api/stock/recalls/:id/close ────────────────────────────
  // L.4 — close an open recall. The recalled lot is NOT auto-restocked
  // — the operator decides whether to dispose remaining units, return
  // them to the supplier, or accept them back into the FEFO pool.
  fastify.post<{
    Params: { id: string }
    Body: { notes?: string | null }
  }>('/stock/recalls/:id/close', async (request, reply) => {
    try {
      const b = request.body ?? {}
      const result = await closeRecall({
        recallId: request.params.id,
        closedBy: recallActor(request),
        notes: b.notes ?? null,
      })
      return result
    } catch (error: any) {
      const msg = error instanceof Error ? error.message : String(error)
      if (msg.includes('not found')) return reply.code(404).send({ error: msg })
      fastify.log.error({ err: error }, '[stock/recalls/:id/close] failed')
      return reply.code(500).send({ error: msg })
    }
  })

  // ── GET /api/stock/fba-pan-eu ────────────────────────────────────
  // S.25 — single-shot dashboard read. Returns per-FC totals + top
  // aged sellable + top unfulfillable so the page renders with one
  // fetch.
  fastify.get('/stock/fba-pan-eu', async (_request, reply) => {
    try {
      const snapshot = await getPanEuSnapshot()
      return snapshot
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/fba-pan-eu] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/fba-pan-eu/aged ───────────────────────────────
  // S.25 — drill into aged-inventory rows past a configurable
  // threshold. UI default 180 days (LTSF warning band); 365 critical.
  fastify.get('/stock/fba-pan-eu/aged', async (request, reply) => {
    try {
      const q = request.query as any
      const thresholdDays = safeNum(q.days, 180) ?? 180
      const limit = safeNum(q.limit, 100) ?? 100
      const rows = await getAgedInventory({ thresholdDays, limit })
      return { thresholdDays, rows }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/fba-pan-eu/aged] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/fba-pan-eu/unfulfillable ─────────────────────
  fastify.get('/stock/fba-pan-eu/unfulfillable', async (request, reply) => {
    try {
      const q = request.query as any
      const limit = safeNum(q.limit, 100) ?? 100
      const rows = await getUnfulfillable({ limit })
      return { rows }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/fba-pan-eu/unfulfillable] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/mcf ──────────────────────────────────────────
  // S.24 — list MCF shipments. ?status=active filters to non-terminal
  // rows; ?status=COMPLETE filters to a specific Amazon status.
  fastify.get('/stock/mcf', async (request, reply) => {
    try {
      const q = request.query as { status?: string; limit?: string }
      const limit = q.limit ? Math.min(500, Math.max(1, parseInt(q.limit, 10) || 100)) : 100
      // Outbound v2 visual pass (B2) — `counts`: per status over every MCF shipment (not the status filter).
      const [list, counts] = await Promise.all([listMCFShipments({ status: q.status, limit }), mcfStatusCounts()])
      return { shipments: list, status: q.status ?? 'all', counts }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/mcf] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/mcf/create ─────────────────────────────────
  fastify.post<{
    Body: {
      orderId: string
      shippingSpeed?: 'Standard' | 'Expedited' | 'Priority' | 'ScheduledDelivery'
      marketplaceId?: string
      comment?: string
      items?: Array<{ sku: string; quantity: number }>
    }
  }>('/stock/mcf/create', async (request, reply) => {
    try {
      const body = request.body ?? ({} as any)
      if (!body.orderId) return reply.code(400).send({ error: 'orderId required' })
      const adapter = resolveMCFAdapter()
      const r = await createMCFShipment(adapter, body)
      return r
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/mcf/create] failed')
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/mcf/:id/sync ───────────────────────────────
  // Operator-initiated status pull (cron does the same poll every 15 min).
  fastify.post<{ Params: { id: string } }>('/stock/mcf/:id/sync', async (request, reply) => {
    try {
      const { id } = request.params
      const shipment = await prisma.mCFShipment.findUnique({ where: { id } })
      if (!shipment) return reply.code(404).send({ error: 'shipment not found' })
      const r = await syncMCFStatus(resolveMCFAdapter(), shipment.amazonFulfillmentOrderId)
      return r
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/mcf/:id/sync] failed')
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/mcf/:id/cancel ─────────────────────────────
  fastify.post<{
    Params: { id: string }
    Body: { reason?: string }
  }>('/stock/mcf/:id/cancel', async (request, reply) => {
    try {
      const { id } = request.params
      const reason = request.body?.reason
      const shipment = await prisma.mCFShipment.findUnique({ where: { id } })
      if (!shipment) return reply.code(404).send({ error: 'shipment not found' })
      const r = await cancelMCFShipment(resolveMCFAdapter(), shipment.amazonFulfillmentOrderId, reason)
      return r
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/mcf/:id/cancel] failed')
      // Outbound v2: the screen says "Amazon refused" only for AMAZON_REFUSED, "cancelled, not handed back" for
      // HANDBACK_FAILED; any other 400 is "Not sent: <reason>".
      if (error instanceof McfCancelError) return reply.code(400).send({ error: error.message, code: error.code })
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/shopify-locations ─────────────────────────────
  // S.22 — list Nexus StockLocation rows mapped to Shopify locations.
  // Includes per-location SKU count + total quantity for the upcoming
  // S.23 settings UI.
  fastify.get('/stock/shopify-locations', async (_request, reply) => {
    try {
      const [list, discoverHeld] = await Promise.all([shopifyLocations.listShopifyLocationsWithStock(), shopifyLocations.discoveryHeld()])
      return { locations: list, discoverHeld }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/shopify-locations] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/shopify-locations/discover ───────────────────
  // S.22 — pull every Shopify location + upsert as StockLocation.
  // Idempotent (per-row unique partial index on externalChannel +
  // externalLocationId; safe to call concurrently).
  fastify.post('/stock/shopify-locations/discover', async (_request, reply) => {
    try {
      // P1.6 — the connected Shopify account on the 2026-07 GraphQL client; the env-credential
      // ShopifyService is gone. A missing or ambiguous account comes back as an error in the summary.
      const summary = await shopifyLocations.discoverShopifyLocations()
      return summary
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/shopify-locations/discover] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── PATCH /api/stock/shopify-locations/:id ──────────────────────
  // S.22 — toggle isActive on a Shopify-mapped StockLocation. The
  // operator hits this from the S.23 settings UI to disable a
  // Shopify location without unmapping it.
  fastify.patch<{
    Params: { id: string }
    Body: { isActive?: boolean }
  }>('/stock/shopify-locations/:id', async (request, reply) => {
    try {
      const { id } = request.params
      const body = request.body ?? {}
      if (body.isActive === undefined) {
        return reply.code(400).send({ error: 'isActive required (boolean)', code: 'MISSING_FIELDS' })
      }
      const r = await shopifyLocations.setShopifyLocationActive({ id, isActive: !!body.isActive })
      return r
    } catch (error: any) {
      if (error instanceof LocationWriteError) return reply.code(error.status).send(error.body())
      fastify.log.error({ err: error }, '[stock/shopify-locations/:id PATCH] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/cost-layers/:productId ───────────────────────
  // S.20 — surface the per-product cost-layer history. FIFO depletes
  // oldest first; LIFO newest first; WAC uses the rolling
  // Product.weightedAvgCostCents but layers are still maintained for
  // audit. The drawer renders this list so operators can see what
  // each unit cost when it arrived.
  fastify.get('/stock/cost-layers/:productId', async (request, reply) => {
    try {
      const { productId } = request.params as { productId: string }
      const q = request.query as any
      const limit = Math.min(500, Math.max(1, Math.floor(safeNum(q.limit, 100) ?? 100)))
      const product = await prisma.product.findUnique({
        where: { id: productId },
        select: {
          id: true, sku: true, name: true,
          costingMethod: true, weightedAvgCostCents: true,
          costPrice: true,
        },
      })
      if (!product) return reply.code(404).send({ error: 'Product not found' })
      const layers = await listLayers(productId, limit)
      return {
        product: {
          ...product,
          costPriceCents: product.costPrice == null ? null : Math.round(Number(product.costPrice) * 100),
        },
        layers,
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/cost-layers/:id] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/cost-layers/:productId/recompute-wac ───────
  // S.20 — admin recompute the weighted-average cost for a product.
  // Useful after a backfill repair, a method switch, or a manual
  // layer edit. Returns the new WAC in cents.
  fastify.post('/stock/cost-layers/:productId/recompute-wac', async (request, reply) => {
    try {
      const { productId } = request.params as { productId: string }
      const wac = await recomputeWac(productId)
      return { productId, weightedAvgCostCents: wac }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/cost-layers/:id/recompute-wac] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/movements ────────────────────────────────────
  // W2-6 — filters (productId, variationId, warehouseId, locationId, reason[s], from/to, q) and cursor paging; the old
  // { movements, count } answer stays (stock-movement-query.service.ts).
  fastify.get('/stock/movements', async (request, reply) => {
    try {
      return await listStockMovementsPage(request.query as Record<string, unknown>)
    } catch (error: any) {
      if (error instanceof StockQueryError) return reply.code(400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/movements] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/movements/days · /people ─────────────────────
  // Units in and out of our own warehouses per day of the last 14 days, for the list's filters (its days left out);
  // and who made movements, for the By filter.
  const movementRead = (what: string, read: (query: Record<string, unknown>) => Promise<unknown>) => async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      return await read(request.query as Record<string, unknown>)
    } catch (error: any) {
      if (error instanceof StockQueryError) return reply.code(400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, `[stock/movements/${what}] failed`)
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  }
  fastify.get('/stock/movements/days', movementRead('days', (query) => stockMovementDays(query)))
  fastify.get('/stock/movements/people', movementRead('people', () => stockMovementPeople()))

  // ── GET /api/stock/movements/export.csv ─────────────────────────
  // The list's filters (cursor and limit ignored) as one CSV, at most 50,000 rows; above it 400 with the count.
  fastify.get('/stock/movements/export.csv', async (request, reply) => {
    try {
      const file = await exportStockMovements(request.query as Record<string, unknown>)
      reply.header('Content-Type', file.contentType)
      reply.header('Content-Disposition', `attachment; filename="${file.filename}"`)
      return reply.send(file.data)
    } catch (error: any) {
      if (error instanceof MovementsExportTooLarge) return reply.code(400).send({ error: error.message, code: error.code, count: error.count })
      if (error instanceof StockQueryError) return reply.code(400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/movements/export.csv] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/as-of ────────────────────────────────────────
  // W2-6 — on hand per product and location at the END of ?date=YYYY-MM-DD (Europe/Rome), from the movement ledger,
  // with a gap check. Own WAREHOUSE only; FBA apart with includeFba=1. value=1: what a piece cost on that day (who may see costs). Paged (cursor, limit). stock-as-of.service.ts.
  fastify.get('/stock/as-of', async (request, reply) => {
    try {
      return await readStockAsOf(request.query as Record<string, unknown>, { costs: seesPart(request, FIELDS.financialsCostsView) })
    } catch (error: any) {
      if (error instanceof StockQueryError) return reply.code(400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/as-of] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── PATCH /api/stock/:id ─────────────────────────────────────────
  // Two operations on a StockLevel row, exposed via one endpoint:
  //   { change: number, notes?, reason? }      → quantity adjustment
  //   { reorderThreshold: number | null }       → threshold update (no audit)
  // The two are mutually exclusive — pick one. `change` is signed:
  // +5 to add, -3 to remove. Reason defaults to MANUAL_ADJUSTMENT.
  fastify.patch('/stock/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string }
      const body = (request.body ?? {}) as {
        change?: number
        notes?: string
        reason?: string
        /** SK-1c — the on-hand the person saw at this level; sent → a moved number answers 409 STALE_ON_HAND. */
        expected?: number
        reorderThreshold?: number | null
      }

      const sl = await prisma.stockLevel.findUnique({
        where: { id },
        select: {
          productId: true,
          variationId: true,
          locationId: true,
          location: { select: { type: true } },
        },
      })
      if (!sl) return reply.code(404).send({ error: 'StockLevel not found' })

      // Threshold-only update — no audit row, simple field write.
      // Allowed on FBA locations: the reorder threshold is a local
      // signal (when to reship), not a write to Amazon's inventory.
      if (body.reorderThreshold !== undefined) {
        const t = body.reorderThreshold
        if (t !== null && (!Number.isFinite(Number(t)) || Number(t) < 0)) {
          return reply.code(400).send({ error: 'reorderThreshold must be null or a non-negative integer' })
        }
        const updated = await prisma.stockLevel.update({
          where: { id },
          data: { reorderThreshold: t === null ? null : Math.floor(Number(t)) },
          select: { id: true, reorderThreshold: true },
        })
        return { ok: true, stockLevel: updated }
      }

      // Quantity-change path.
      const change = Number(body.change)
      if (!Number.isFinite(change) || change === 0) {
        return reply.code(400).send({ error: 'change must be a non-zero number, or pass reorderThreshold' })
      }

      // FBA stock is owned by Amazon: their warehouse is the source of
      // truth. We can't write quantity directly — the operator would
      // need a removal order via SP-API, or wait for an inbound shipment
      // to land. Block the write here so optimistic UI never lies.
      if (sl.location?.type === 'AMAZON_FBA') {
        return reply.code(400).send({
          error: 'FBA stock cannot be edited directly — Amazon is the source of truth. Use an inbound shipment or removal order instead.',
          code: 'FBA_READ_ONLY',
        })
      }

      // ISR v2 SK-1c — only the reasons a person chooses (G1: a channel reason like SYNC_RECONCILIATION could write a
      // Shopify level through this door). Omitted = MANUAL_ADJUSTMENT, as before.
      const reason = body.reason === undefined || body.reason === null ? 'MANUAL_ADJUSTMENT' : body.reason
      if (!isAllowedAdjustReason(reason)) {
        return reply.code(400).send({ error: `Reason ${String(reason)} is not one a person can choose here.`, code: 'REASON_NOT_ALLOWED' })
      }
      const base = { productId: sl.productId, variationId: sl.variationId ?? undefined, locationId: sl.locationId, change, reason, notes: body.notes, actor: sessionActor(request) ?? 'manual-adjust' }
      // SK-1c — with `expected` (the on-hand the person saw) the change is checked inside the stock lock (409 STALE_ON_HAND).
      const movement = body.expected === undefined
        ? await applyStockMovement(base)
        : await changeLevelChecked({ ...base, expected: Number(body.expected) })
      return { ok: true, movement }
    } catch (error: any) {
      if (error instanceof LocationAdjustmentError) return reply.code(error.code === 'STALE_ON_HAND' ? 409 : 400).send(refusalOf(error))
      if (error instanceof ProtectedLocationError) return reply.code(400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/:id] adjust failed')
      const failed = databaseAnswer(error)
      if (failed) return reply.code(failed.status).send(failed.body)
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/adjust-location ─────────────────────────────
  // Set a product's absolute on-hand at ONE location from the products
  // grid. Reads the current level server-side, derives the delta, and
  // writes one audited StockMovement via applyStockMovement (which
  // upserts, so a location with no level yet is created). FBA + Shopify
  // are read-only. Keyed on productId only (variations are child
  // Product rows; ProductVariation is deprecated).
  //
  // The body is ONE function so the batch route below cannot drift from
  // it: `adjustOneLocation` is the single cell, the batch is a loop.
  // Step 3: optional absolute `cases` (sealed cases per size:
  // [{ unitsPerCase, cases }]) are saved with the units in the same
  // transaction; the answer then carries `cases` (every size after it).
  fastify.post('/stock/adjust-location', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as { productId?: string; locationId?: string; value?: number; expected?: number; cases?: unknown; reason?: string; notes?: string }
      const productId = typeof body.productId === 'string' ? body.productId : ''
      const locationId = typeof body.locationId === 'string' ? body.locationId : ''
      if (!productId || !locationId) {
        return reply.code(400).send({ error: 'productId and locationId are required', code: 'MISSING_FIELDS' })
      }
      const r = await adjustOneLocation({ productId, locationId, ...adjustValuesOf(body), reason: adjustReasonOf(body.reason), notes: body.notes, actor: sessionActor(request) ?? 'products-grid-location-edit' })
      return { ok: true, noop: r.noop, movement: r.movement, totals: r.totals, ...(r.cases === undefined ? {} : { cases: r.cases }) }
    } catch (error: any) {
      if (error instanceof NoLocationError) return reply.code(404).send({ error: error.message, code: error.code })
      if (error instanceof LocationAdjustmentError || error instanceof CaseCountError) {
        return reply.code(error.code === 'STALE_ON_HAND' ? 409 : 400).send(refusalOf(error))
      }
      fastify.log.error({ err: error }, '[stock/adjust-location] failed')
      const failed = databaseAnswer(error)
      if (failed) return reply.code(failed.status).send(failed.body)
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/adjust-locations ────────────────────────────
  // The inventory editor's batch: ONE reason and note for the session,
  // a list of absolute on-hand values. Each change runs through the
  // same `adjustOneLocation` as the single route — same fresh read,
  // same derived delta, same FBA/Shopify/invalid refusals, same audit
  // row per movement — and answers for ITSELF, so the grid keeps a
  // refused cell pending and clears the confirmed ones. A refusal is a
  // result, not an HTTP error; only a malformed body is a 400.
  //
  // Step 3 (cases): a change may carry `cases` (the absolute sealed counts
  // per size, [{ unitsPerCase, cases }]) beside or instead of `value`. Units and cases of one cell are saved in
  // ONE transaction; a refused count (NO_CASE_SIZE, NOT_A_WAREHOUSE,
  // INVALID_CASES, CASES_EXCEED_UNITS) leaves the cell's units unsaved too.
  // A change that named `cases` answers with the sealed counts after it.
  fastify.post('/stock/adjust-locations', async (request, reply) => {
    const body = (request.body ?? {}) as { reason?: string; notes?: string; changes?: unknown }
    if (!Array.isArray(body.changes)) return reply.code(400).send({ error: '`changes` must be an array', code: 'MISSING_FIELDS' })
    if (body.changes.length === 0) return { ok: true, results: [] }
    if (body.changes.length > 500) return reply.code(400).send({ error: 'At most 500 changes per batch', code: 'TOO_MANY' })
    const reason = adjustReasonOf(body.reason)
    const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : undefined

    const results: Array<{ productId: string; locationId: string; ok: boolean; noop?: boolean; quantity?: number; reserved?: number; available?: number; cases?: CaseCount[]; error?: string; code?: string; current?: number }> = []
    for (const raw of body.changes as Array<{ productId?: unknown; locationId?: unknown; value?: unknown; expected?: unknown; cases?: unknown }>) {
      const productId = typeof raw?.productId === 'string' ? raw.productId : ''
      const locationId = typeof raw?.locationId === 'string' ? raw.locationId : ''
      if (!productId || !locationId) { results.push({ productId, locationId, ok: false, error: 'productId and locationId are required', code: 'MISSING_FIELDS' }); continue }
      try {
        const r = await adjustOneLocation({ productId, locationId, ...adjustValuesOf(raw), reason, notes, actor: sessionActor(request) ?? 'products-next-inventory-editor' })
        results.push({ productId, locationId, ok: true, noop: r.noop, quantity: r.quantity, reserved: r.reserved, available: r.available, ...(r.cases === undefined ? {} : { cases: r.cases }) })
      } catch (error: any) {
        // ISR v2 SK-1d — every refused row carries the numbers it holds NOW (`current` on hand, `reserved`), so the
        // result window can say "it is 0 now" and offer the fix; a stale row's own `current` wins.
        const now = await levelNow(productId, locationId).catch(() => null)
        if (error instanceof NoLocationError || error instanceof LocationAdjustmentError || error instanceof CaseCountError) {
          results.push({ productId, locationId, ok: false, ...(now ?? {}), ...refusalOf(error) })
          continue
        }
        fastify.log.error({ err: error, productId, locationId }, '[stock/adjust-locations] change failed')
        results.push({ productId, locationId, ok: false, ...(now ?? {}), ...(databaseAnswer(error)?.body ?? { error: error?.message ?? String(error), code: 'FAILED' }) })
      }
    }
    return { ok: results.every((r) => r.ok), results }
  })

  // ── POST /api/stock/pause ───────────────────────────────────────
  // Stock › "Pause selling": every own WAREHOUSE level of the chosen products (and their whole
  // family) drops to its reserved count, one audited movement each, cascaded to the listings that follow stock
  // (pauseOwnStock). Amazon FBA and Shopify locations are never written. Body: { productIds: string[] }. The answer
  // says exactly what ran (paused / skipped / failed levels); only a malformed or too-large request is a 400.
  fastify.post('/stock/pause', async (request, reply) => {
    const body = (request.body ?? {}) as { productIds?: unknown }
    if (!Array.isArray(body.productIds) || body.productIds.length === 0 || !body.productIds.every((id) => typeof id === 'string' && id)) {
      return reply.code(400).send({ error: '`productIds` must be a list of product ids', code: 'MISSING_FIELDS' })
    }
    try {
      return { ok: true, ...(await pauseOwnStock({ productIds: body.productIds as string[], actor: sessionActor(request) ?? 'products-fba-pause' })) }
    } catch (error: any) {
      if (error instanceof PauseTooLargeError) return reply.code(400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/pause] failed')
      const failed = databaseAnswer(error)
      if (failed) return reply.code(failed.status).send(failed.body)
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/bulk-transfer ───────────────────────────────
  // S.21 — move units from each (productId × fromLocationId) row to ONE destination:
  //   { toLocationId, items: [{ productId, fromLocationId, quantity, notes? }] }
  // ISR v2 SK-1b (services/stock/bulk-transfer.service.ts): the destination must be our own warehouse (Amazon FBA and
  // Shopify refused for the whole request); each row moves at most what is FREE (on hand − reserved), checked in its
  // own transaction; the answer names every row (saved / notSaved with the code and `free` / skipped) and keeps the old
  // keys. One press = one run (Idempotency-Key, lib/command-idempotency.ts).
  fastify.post('/stock/bulk-transfer', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as { toLocationId?: unknown; items?: unknown }
      if (typeof body.toLocationId !== 'string' || !body.toLocationId || !Array.isArray(body.items) || body.items.length === 0) {
        return reply.code(400).send({ error: 'toLocationId and items[] required' })
      }
      return await bulkMoveStock({ toLocationId: body.toLocationId, items: body.items, actor: sessionActor(request) ?? 'bulk-transfer' })
    } catch (error: any) {
      if (error instanceof BulkMoveDestinationError) return reply.code(error.code === 'NO_LOCATION' ? 404 : 400).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/bulk-transfer] failed')
      const failed = databaseAnswer(error)
      if (failed) return reply.code(failed.status).send(failed.body)
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/bulk-import ─────────────────────────────────
  // S.21 — apply a parsed CSV upload as bulk stock adjustments.
  // Body shape (post-parse — the frontend handles file → JSON):
  //   {
  //     dryRun: boolean,
  //     locationCode: string,    // e.g. 'IT-MAIN'
  //     items: [{ sku, change, notes? }]
  //   }
  // The dryRun flag returns the same response shape (per-item
  // resolved productId + would-be balance) without calling
  // applyStockMovement — the frontend uses this for the preview step.
  fastify.post('/stock/bulk-import', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as {
        dryRun?: boolean
        locationCode?: string
        items?: Array<{ sku: string; change: number; notes?: string }>
      }
      const dryRun = !!body.dryRun
      const locationCode = body.locationCode ?? (await (await import('../services/default-stock-location.js')).defaultStockLocation())?.code ?? 'IT-MAIN'
      const items = Array.isArray(body.items) ? body.items : []
      if (items.length === 0) {
        return reply.code(400).send({ error: 'items[] required (non-empty)' })
      }
      if (items.length > 5000) {
        return reply.code(400).send({ error: 'items capped at 5000 per upload' })
      }

      const location = await prisma.stockLocation.findUnique({
        where: { workspace_code: workspaceKey({ code: locationCode }) },
        select: { id: true, code: true, type: true },
      })
      if (!location) return reply.code(404).send({ error: `Location ${locationCode} not found` })
      if (location.type === 'AMAZON_FBA') {
        return reply.code(400).send({
          error: 'FBA stock cannot be edited via bulk import — Amazon is the source of truth.',
          code: 'FBA_READ_ONLY',
        })
      }

      // Resolve every SKU in one batched query.
      const skus = Array.from(new Set(items.map((it) => it.sku)))
      const products = await prisma.product.findMany({
        where: { sku: { in: skus } },
        select: { id: true, sku: true, totalStock: true },
      })
      const productBySku = new Map(products.map((p) => [p.sku, p]))

      const results: Array<{
        sku: string
        change: number
        productId: string | null
        currentTotal: number | null
        wouldBeTotal: number | null
        applied: boolean
        error: string | null
      }> = []

      for (const it of items) {
        const change = Number(it.change)
        if (!it.sku || !Number.isFinite(change) || change === 0) {
          results.push({ sku: it.sku, change, productId: null, currentTotal: null, wouldBeTotal: null, applied: false, error: 'invalid sku/change (must be non-zero number)' })
          continue
        }
        const p = productBySku.get(it.sku)
        if (!p) {
          results.push({ sku: it.sku, change, productId: null, currentTotal: null, wouldBeTotal: null, applied: false, error: 'sku not found' })
          continue
        }
        const wouldBe = p.totalStock + change
        if (wouldBe < 0) {
          results.push({ sku: it.sku, change, productId: p.id, currentTotal: p.totalStock, wouldBeTotal: wouldBe, applied: false, error: 'would drive totalStock negative' })
          continue
        }
        if (dryRun) {
          results.push({ sku: it.sku, change, productId: p.id, currentTotal: p.totalStock, wouldBeTotal: wouldBe, applied: false, error: null })
          continue
        }
        try {
          await applyStockMovement({
            productId: p.id,
            locationId: location.id,
            change,
            reason: 'MANUAL_ADJUSTMENT',
            referenceType: 'BulkImport',
            actor: 'bulk-import',
            notes: it.notes ?? '[bulk-import]',
          })
          results.push({ sku: it.sku, change, productId: p.id, currentTotal: p.totalStock, wouldBeTotal: wouldBe, applied: true, error: null })
        } catch (err: any) {
          results.push({ sku: it.sku, change, productId: p.id, currentTotal: p.totalStock, wouldBeTotal: wouldBe, applied: false, error: err?.message ?? String(err) })
        }
      }

      const succeeded = results.filter((r) => r.applied).length
      const failed = results.filter((r) => r.error != null).length
      return { dryRun, succeeded, failed, total: items.length, results }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/bulk-import] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ════════════════════════════════════════════════════════════════
  // IM.1 — Bulk Inventory Import Wizard endpoints
  // ════════════════════════════════════════════════════════════════

  // ExcelJS can emit Date / rich-text / formula objects; the wizard's
  // mapping+resolution steps expect flat scalars (string/number/null).
  function scalarizeImportRow(row: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(row)) {
      if (v instanceof Date) {
        out[k] = v.toISOString().slice(0, 10)
      } else if (v != null && typeof v === 'object') {
        const o = v as { text?: unknown; result?: unknown; richText?: Array<{ text?: string }> }
        if (Array.isArray(o.richText)) out[k] = o.richText.map((r) => r.text ?? '').join('')
        else if ('text' in o) out[k] = o.text ?? ''
        else if ('result' in o) out[k] = o.result ?? ''
        else out[k] = String(v)
      } else {
        out[k] = v
      }
    }
    return out
  }

  // ── POST /api/stock/import/parse ────────────────────────────────
  // Accepts multipart file upload (CSV/XLSX/JSON/TSV, any delimiter).
  // IM.2 — parses ONCE server-side and returns ALL rows (capped at the
  // resolve limit) so the wizard's mapping step operates on exactly the
  // rows that produced the headers. The old client-side re-parse is gone.
  fastify.post('/stock/import/parse', async (request, reply) => {
    try {
      const data = await request.file()
      if (!data) return reply.code(400).send({ error: 'No file attached' })
      const filename = data.filename ?? 'upload'
      const lower = filename.toLowerCase()
      if (lower.endsWith('.xls') && !lower.endsWith('.xlsx')) {
        return reply.code(400).send({
          error:
            'Legacy .xls files are not supported — open the file in Excel and save it as .xlsx (or export as CSV), then retry.',
        })
      }
      const kind = detectFileKind(filename)
      let buf: Buffer
      try {
        buf = await data.toBuffer()
      } catch (sizeErr: any) {
        if (sizeErr?.code === 'FST_REQ_FILE_TOO_LARGE') {
          return reply.code(413).send({ error: 'File exceeds the 50 MB upload limit' })
        }
        throw sizeErr
      }

      let parsed: { headers: string[]; rows: Record<string, unknown>[] }
      let delimiter: string | null = null
      if (kind === 'xlsx') {
        parsed = await parseXlsx(buf)
      } else if (kind === 'json') {
        parsed = parseJson(buf.toString('utf8'))
      } else {
        const text = buf.toString('utf8')
        delimiter = sniffDelimiterSmart(filename, text)
        parsed = parseCsv(text, delimiter)
      }

      if (parsed.headers.length === 0) {
        return reply.code(400).send({ error: 'File appears to be empty — no header row found' })
      }

      // Excel cells can surface as Date/rich objects; the wizard consumes
      // plain scalars. Same cap as /stock/import/resolve so mapping can
      // never promise more rows than resolution accepts.
      const MAX_ROWS = 5000
      const truncated = parsed.rows.length > MAX_ROWS
      const rows = (truncated ? parsed.rows.slice(0, MAX_ROWS) : parsed.rows).map(scalarizeImportRow)

      return {
        filename,
        kind,
        delimiter,
        headers: parsed.headers,
        totalRows: parsed.rows.length,
        truncated,
        rows,
        preview: rows.slice(0, 20),
      }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/import/parse] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/import/resolve ──────────────────────────────
  // Batch SKU resolution. Returns per-row tier + candidates for the
  // Resolve step UI.
  fastify.post<{
    Body: { rows: Array<{ raw: string; quantity: number; notes?: string }> }
  }>('/stock/import/resolve', async (request, reply) => {
    try {
      const { rows = [] } = request.body ?? {}
      if (rows.length === 0) return reply.code(400).send({ error: 'rows[] required' })
      if (rows.length > 5000) return reply.code(400).send({ error: 'capped at 5000 rows' })
      const resolved = await resolveRows(rows as ImportRow[])
      return { rows: resolved }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/import/resolve] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/import/preview ──────────────────────────────
  // Full validation pass — quantities, negative-guard, channel rows.
  // Returns PreviewResult with per-row currentQty / wouldBeQty.
  fastify.post<{
    Body: {
      rows: ImportRow[]
      locationCode: string
      mode: ImportMode
      target: ImportTarget
      filename?: string
      fileKind?: string
      jobId?: string
    }
  }>('/stock/import/preview', async (request, reply) => {
    try {
      const { rows, locationCode, mode, target, filename, fileKind, jobId } = request.body ?? {}
      if (!rows?.length) return reply.code(400).send({ error: 'rows[] required' })
      const result = await previewImport({ rows, locationCode, mode, target })
      // IM.2 P4 — a DRAFT job backs every preview; apply consumes it exactly
      // once. Re-previews reuse the same draft (no history litter).
      const draftJobId = await ensureDraftImportJob({
        jobId,
        filename,
        fileKind,
        locationCode,
        mode,
        target,
        totalRows: rows.length,
      })
      return { ...result, jobId: draftJobId }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/import/preview] failed')
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/import/apply ────────────────────────────────
  // Commit a previewed import. Creates StockImportJob audit row.
  fastify.post<{
    Body: {
      rows: import('../services/stock-import.service.js').PreviewRow[]
      locationCode: string
      mode: ImportMode
      target: ImportTarget
      filename?: string
      fileKind?: string
      pinOverride?: boolean
      jobId?: string
    }
  }>('/stock/import/apply', async (request, reply) => {
    try {
      const { rows, locationCode, mode, target, filename, fileKind, pinOverride, jobId } = request.body ?? {}
      if (!rows?.length) return reply.code(400).send({ error: 'rows[] required' })
      // IM.3.2 — async apply. Validation + draft claim run synchronously (so
      // unknown-location / FBA / already-applied errors surface here); the
      // engine itself is detached and polled via /stock/import/jobs/:id/progress.
      let startedJobId: string | null = null
      const { jobId: newJobId, totalRows, run } = await beginApplyImport({
        rows, locationCode, mode, target, filename, fileKind, pinOverride, jobId,
        // IM.3.3 — actor attribution from the RBAC session (null for
        // pre-enforce anonymous traffic and scripts).
        actor: request.authUser?.email ?? null,
        // ISR v2 SK-3 (G8) — a person's apply always follows a preview: a SET row whose on-hand moved since is refused.
        checkPreviewBase: true,
        onProgress: (p) => { if (startedJobId) updateImportProgress(startedJobId, p) },
        shouldAbort: () => (startedJobId ? isImportCancelRequested(startedJobId) : false),
      })
      startedJobId = newJobId
      trackImportStart(newJobId, totalRows)
      void run()
        .then(() => finishImport(newJobId))
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err)
          finishImport(newJobId, msg)
          fastify.log.error({ err }, '[stock/import/apply] detached run failed')
        })
      return reply.code(202).send({ jobId: newJobId, async: true, total: totalRows })
    } catch (error: any) {
      if (error instanceof ImportAlreadyAppliedError) {
        return reply.code(409).send({ error: error.message })
      }
      fastify.log.error({ err: error }, '[stock/import/apply] failed')
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/import/jobs/:id/progress ─────────────────────
  // IM.3.2 — live progress for an async apply. Registry-fresh while the
  // import runs in this process; falls back to the per-chunk DB row after a
  // restart, and lazily heals a stale APPLYING row into PARTIAL.
  fastify.get<{ Params: { id: string } }>(
    '/stock/import/jobs/:id/progress',
    async (request, reply) => {
      try {
        const { id } = request.params
        const mem = getImportState(id)
        let job = await prisma.stockImportJob.findUnique({
          where: { id },
          select: {
            id: true, status: true, totalRows: true, processedRows: true,
            succeeded: true, failed: true, skipped: true,
            startedAt: true, progressAt: true, appliedAt: true, errorSummary: true,
          },
        })
        if (!job) return reply.code(404).send({ error: 'Job not found' })

        // Stale APPLYING with no in-process runner → the server restarted
        // mid-apply. Heal on sight so the poller gets a terminal answer.
        const progressTs = job.progressAt ?? job.startedAt
        const stale = !mem && job.status === 'APPLYING' &&
          (!progressTs || Date.now() - progressTs.getTime() > 90_000)
        if (stale) {
          await recoverStuckImportJobs(90_000)
          job = (await prisma.stockImportJob.findUnique({
            where: { id },
            select: {
              id: true, status: true, totalRows: true, processedRows: true,
              succeeded: true, failed: true, skipped: true,
              startedAt: true, progressAt: true, appliedAt: true, errorSummary: true,
            },
          }))!
        }

        // Registry counts are fresher than the per-chunk DB writes while the
        // import is live in this process.
        const live = mem && job.status === 'APPLYING'
        const processed = live ? mem.processed : job.processedRows
        const total = job.totalRows
        const startedMs = live ? mem.startedAt : job.startedAt?.getTime()
        const elapsedSec = startedMs ? Math.max(0.001, (Date.now() - startedMs) / 1000) : null
        const rowsPerSec = elapsedSec && processed > 0 ? processed / elapsedSec : null
        const etaSeconds = rowsPerSec && rowsPerSec > 0 && total > processed
          ? Math.round((total - processed) / rowsPerSec)
          : null
        return {
          job: {
            id: job.id,
            status: job.status,
            totalRows: total,
            processed,
            succeeded: live ? mem.succeeded : job.succeeded,
            failed: live ? mem.failed : job.failed,
            skipped: live ? mem.skipped : job.skipped,
            startedAt: job.startedAt,
            progressAt: job.progressAt,
            appliedAt: job.appliedAt,
            errorSummary: job.errorSummary,
          },
          rowsPerSec: rowsPerSec ? Math.round(rowsPerSec * 10) / 10 : null,
          etaSeconds,
          cancelRequested: mem?.cancelRequested ?? false,
        }
      } catch (error: any) {
        fastify.log.error({ err: error }, '[stock/import/jobs/:id/progress] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── POST /api/stock/import/jobs/:id/cancel ──────────────────────
  // IM.3.2 — cooperative cancel: committed chunks stay committed, unwritten
  // rows close as 'Cancelled before write', job finalizes as CANCELLED.
  fastify.post<{ Params: { id: string } }>(
    '/stock/import/jobs/:id/cancel',
    async (request, reply) => {
      try {
        const { id } = request.params
        if (requestImportCancel(id)) return { ok: true, accepted: true }
        // Not running in this process — heal if it's a stale APPLYING row.
        const healed = await recoverStuckImportJobs(90_000)
        const job = await prisma.stockImportJob.findUnique({ where: { id }, select: { status: true } })
        if (!job) return reply.code(404).send({ error: 'Job not found' })
        if (job.status === 'APPLYING') {
          return reply.code(409).send({ error: 'Import is running but not cancellable from here — try again shortly' })
        }
        return { ok: true, accepted: false, status: job.status, healed }
      } catch (error: any) {
        fastify.log.error({ err: error }, '[stock/import/jobs/:id/cancel] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── GET /api/stock/import/aliases ───────────────────────────────
  // List all SKU aliases with product info.
  fastify.get('/stock/import/aliases', async (_request, reply) => {
    try {
      const aliases = await prisma.skuAlias.findMany({
        orderBy: [{ source: 'asc' }, { createdAt: 'desc' }],
        include: { product: { select: { id: true, sku: true, name: true } } },
      })
      return { aliases }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/import/aliases GET] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/import/aliases ──────────────────────────────
  // Create one or many aliases (from import confirm or manual entry).
  fastify.post<{
    Body: {
      entries: Array<{ productId: string; raw: string; source?: string }>
    }
  }>('/stock/import/aliases', async (request, reply) => {
    try {
      const { entries = [] } = request.body ?? {}
      if (entries.length === 0) return reply.code(400).send({ error: 'entries[] required' })
      const created = await bulkCreateAliases(entries)
      return { created }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/import/aliases POST] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── DELETE /api/stock/import/aliases/:id ────────────────────────
  fastify.delete<{ Params: { id: string } }>(
    '/stock/import/aliases/:id',
    async (request, reply) => {
      try {
        const { id } = request.params
        await prisma.skuAlias.delete({ where: { id } })
        invalidateResolutionIndex()
        return { ok: true }
      } catch (error: any) {
        if (error?.code === 'P2025') return reply.code(404).send({ error: 'Alias not found' })
        fastify.log.error({ err: error }, '[stock/import/aliases DELETE] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── GET /api/stock/import/history/:id/export ────────────────────
  // IM.3.5 — per-row results as a fix-and-reupload file. scope=failed
  // (default) exports only not-applied rows; scope=all exports everything.
  // Headers auto-map on re-import; XLSX text-types the identifier column.
  fastify.get<{ Params: { id: string }; Querystring: { scope?: string; format?: string } }>(
    '/stock/import/history/:id/export',
    async (request, reply) => {
      try {
        const scope = request.query.scope === 'all' ? 'all' : 'failed'
        const format = request.query.format === 'xlsx' ? 'xlsx' : 'csv'
        const data = await buildJobResultsExport(request.params.id, scope)
        if (!data) return reply.code(404).send({ error: 'Job not found' })
        const base = `stock-import-${scope}-${request.params.id.slice(-8)}`
        if (format === 'csv') {
          return reply
            .header('Content-Type', 'text/csv; charset=utf-8')
            .header('Content-Disposition', `attachment; filename="${base}.csv"`)
            .send(buildCsv(data.headers, data.rows))
        }
        const buf = await buildXlsx(data.headers, data.rows, data.textCols)
        return reply
          .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          .header('Content-Disposition', `attachment; filename="${base}.xlsx"`)
          .send(buf)
      } catch (error: any) {
        fastify.log.error({ err: error }, '[stock/import/history/:id/export] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── GET /api/stock/export ───────────────────────────────────────
  // IM.3.5 — current stock as an import-ready file (round-trip: export →
  // edit in Excel → re-import with mode SET). sku/ean text-typed in XLSX.
  // `?all=1` = every own warehouse in one file, beside each other (to read, not to import).
  fastify.get<{ Querystring: { locationCode?: string; format?: string; all?: string } }>(
    '/stock/export',
    async (request, reply) => {
      try {
        const all = request.query.all === '1'
        const locationCode = all ? 'all-locations' : request.query.locationCode ?? (await (await import('../services/default-stock-location.js')).defaultStockLocation())?.code ?? 'IT-MAIN'
        const format = request.query.format === 'xlsx' ? 'xlsx' : 'csv'
        const data = all ? await buildAllStockExport() : await buildStockExport(locationCode)
        if (!data) return reply.code(404).send({ error: `Location ${locationCode} not found` })
        const stamp = new Date().toISOString().slice(0, 10)
        const base = `stock-${locationCode}-${stamp}`
        if (format === 'csv') {
          return reply
            .header('Content-Type', 'text/csv; charset=utf-8')
            .header('Content-Disposition', `attachment; filename="${base}.csv"`)
            // The file of all is read in Excel: the mark makes it read é as é. The file of one goes back into the import, as it was.
            .send(`${all ? '\uFEFF' : ''}${buildCsv(data.headers, data.rows)}`)
        }
        const buf = await buildXlsx(data.headers, data.rows, data.textCols)
        return reply
          .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          .header('Content-Disposition', `attachment; filename="${base}.xlsx"`)
          .send(buf)
      } catch (error: any) {
        fastify.log.error({ err: error }, '[stock/export] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── POST /api/stock/import/jobs/:id/revert ──────────────────────
  // IM.3.4 — one-click batch revert: warehouse net inverted through the
  // normal engine (full audit + cascade + sync), channel writes restored
  // from recorded before-state. At most once per job.
  fastify.post<{ Params: { id: string } }>(
    '/stock/import/jobs/:id/revert',
    async (request, reply) => {
      try {
        const result = await revertImport(request.params.id, request.authUser?.email ?? null)
        return result
      } catch (error: any) {
        if (error instanceof RevertNotAllowedError) {
          return reply.code(409).send({ error: error.message })
        }
        fastify.log.error({ err: error }, '[stock/import/jobs/:id/revert] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── GET /api/stock/import/history ───────────────────────────────
  // Past import jobs (most recent first, limit 50).
  fastify.get('/stock/import/history', async (_request, reply) => {
    try {
      const jobs = await prisma.stockImportJob.findMany({
        where: { status: { not: 'DRAFT' } }, // drafts are wizard-internal
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true, filename: true, fileKind: true, locationCode: true,
          mode: true, target: true, totalRows: true, succeeded: true,
          failed: true, skipped: true, status: true, appliedAt: true,
          createdAt: true, errorSummary: true,
          startedAt: true, progressAt: true, processedRows: true,
          createdBy: true, revertedByJobId: true,
        },
      })
      return { jobs }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/import/history] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── GET /api/stock/import/history/:id ───────────────────────────
  // Full per-row results for a past job (drill-down).
  fastify.get<{ Params: { id: string } }>(
    '/stock/import/history/:id',
    async (request, reply) => {
      try {
        const job = await prisma.stockImportJob.findUnique({
          where: { id: request.params.id },
        })
        if (!job) return reply.code(404).send({ error: 'Job not found' })
        return { job }
      } catch (error: any) {
        fastify.log.error({ err: error }, '[stock/import/history/:id] failed')
        return reply.code(500).send({ error: error?.message ?? String(error) })
      }
    },
  )

  // ── POST /api/stock/transfer ─────────────────────────────────────
  fastify.post('/stock/transfer', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as {
        productId?: string
        variationId?: string
        fromLocationId?: string
        toLocationId?: string
        quantity?: number
        notes?: string
      }
      if (!body.productId || !body.fromLocationId || !body.toLocationId) {
        return reply.code(400).send({ error: 'productId, fromLocationId, toLocationId required' })
      }
      const quantity = Number(body.quantity)
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return reply.code(400).send({ error: 'quantity must be > 0' })
      }
      const result = await transferStock({
        productId: body.productId,
        variationId: body.variationId,
        fromLocationId: body.fromLocationId,
        toLocationId: body.toLocationId,
        quantity,
        notes: body.notes,
        actor: sessionActor(request) ?? 'manual-transfer',
        freeOnly: true, // units an order holds never move, also when it took them after the dialog opened
      })
      return { ok: true, ...result }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/transfer] failed')
      const failed = databaseAnswer(error)
      if (failed) return reply.code(failed.status).send(failed.body)
      return reply.code(400).send({ error: error?.message ?? String(error), ...(error instanceof ProtectedLocationError ? { code: error.code } : {}) })
    }
  })

  // ── POST /api/stock/reserve ──────────────────────────────────────
  fastify.post('/stock/reserve', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as {
        productId?: string
        variationId?: string
        locationId?: string
        quantity?: number
        orderId?: string
        reason?: 'PENDING_ORDER' | 'MANUAL_HOLD' | 'PROMOTION'
        ttlMs?: number
        note?: unknown
      }
      if (!body.productId || !body.locationId) {
        return reply.code(400).send({ error: 'productId, locationId required' })
      }
      const quantity = Number(body.quantity)
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return reply.code(400).send({ error: 'quantity must be > 0' })
      }
      // Shared stock step 4 — a product that sells from a pool: its listings follow the pool, so a
      // hold on this business's own stock protects nothing a buyer can see. Say so instead (placeHold).
      // AS.5 — placeHold also re-advertises the product: a hold changes `available` but runs no movement.
      const reservation = await placeHold({
        productId: body.productId,
        variationId: body.variationId,
        locationId: body.locationId,
        quantity,
        orderId: body.orderId,
        reason: body.reason,
        ttlMs: body.ttlMs,
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 500) || undefined : undefined,
        actor: sessionActor(request) ?? 'manual-reserve',
      })
      return { ok: true, reservation }
    } catch (error: any) {
      if (error instanceof PooledHoldRefusal) return reply.code(409).send({ error: error.message, code: error.code })
      if (error instanceof HoldRefusal) return reply.code(error.status).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/reserve] failed')
      const failed = databaseAnswer(error)
      if (failed) return reply.code(failed.status).send(failed.body)
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/release/:reservationId ───────────────────────
  fastify.post('/stock/release/:reservationId', async (request, reply) => {
    try {
      const { reservationId } = request.params as { reservationId: string }
      // Own holds; and (re-review 2026-09-26) a hold of this business's stock kept for another business's
      // cancelled or refunded order, lender only — the page confirms first.
      // AS.5 — releaseHold re-advertises the freed units (mirror of /stock/reserve).
      const updated = await releaseHold(reservationId, { actor: sessionActor(request) ?? 'manual-release' })
      const lent = updated as { consumerWorkspaceId?: string | null; consumerOrderRef?: string | null; quantity?: number }
      if (lent.consumerWorkspaceId) {
        const { auditLogService } = await import('../services/audit-log.service.js')
        await auditLogService.write({
          userId: (request as { user?: { id?: string } }).user?.id ?? null, ip: request.ip ?? null,
          entityType: 'StockReservation', entityId: reservationId, action: 'lender-release-kept-pool-hold',
          metadata: { consumerWorkspaceId: lent.consumerWorkspaceId, orderRef: lent.consumerOrderRef, quantity: lent.quantity },
        })
      }
      return { ok: true, reservation: updated }
    } catch (error: any) {
      // Shared stock — a hold made here for another business's order: refused with its reason.
      if (error?.code === 'pool_hold') return reply.code(409).send({ error: error.message, code: error.code })
      // The lender door's other refusals carry their own status (e.g. not_lent_hold, 404).
      if (typeof error?.statusCode === 'number' && typeof error?.code === 'string') return reply.code(error.statusCode).send({ error: error.message, code: error.code })
      fastify.log.error({ err: error }, '[stock/release] failed')
      return reply.code(400).send({ error: error?.message ?? String(error) })
    }
  })

  // ── POST /api/stock/sync ─────────────────────────────────────────
  // Manual trigger for the FBA inventory sweep — useful when the
  // operator just received units at FBA and wants the StockLevel
  // updated immediately without waiting for the 15-min cron.
  fastify.post('/stock/sync', async (_request, reply) => {
    try {
      if (!(await amazonInventoryService.isConfigured())) {
        return reply.code(503).send({ error: 'Amazon SP-API not configured' })
      }
      const summary = await amazonInventoryService.syncFBAInventory()
      return { ok: true, summary }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/sync] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── FCF.6: per-pool fulfillment drift triage ─────────────────────
  //
  // GET /api/stock/pool-drift — active listings whose published quantity
  // exceeds what their bound pool can back (FBM warehouse, or FBA SELLABLE
  // minus in-flight MCF). Worst drift first. ?productId= scopes to one
  // product; ?includeHealthy=1 returns non-oversold rows too; ?limit=.
  fastify.get('/stock/pool-drift', async (request, reply) => {
    try {
      const q = request.query as { productId?: string; limit?: string; includeHealthy?: string }
      const { computePoolDrift } = await import('../services/fulfillment-pool-drift.service.js')
      const result = await computePoolDrift({
        productId: q.productId,
        limit: q.limit ? Number.parseInt(q.limit, 10) : undefined,
        includeHealthy: q.includeHealthy === '1' || q.includeHealthy === 'true',
      })
      return result
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/pool-drift GET] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  // ── CS.1: Channel-stock-event triage REST ────────────────────────
  //
  // GET    /api/stock/channel-events            list (default OPEN)
  // POST   /api/stock/channel-events            ingest (test/manual)
  // POST   /api/stock/channel-events/:id/apply  operator confirms
  // POST   /api/stock/channel-events/:id/ignore operator dismisses
  //
  // The webhook ingester (CS.2) calls recordChannelStockEvent
  // directly from inside its handler — POST .../channel-events is
  // primarily a manual / test path so an operator can replay an
  // event from a CSV import without needing to fake a webhook.

  fastify.get('/stock/channel-events', async (request, reply) => {
    try {
      const q = request.query as { status?: string; channel?: string; limit?: string }
      const { listChannelStockEvents } = await import(
        '../services/channel-stock-event.service.js'
      )
      const items = await listChannelStockEvents({
        status: (q.status as any) ?? 'OPEN',
        channel: q.channel,
        limit: q.limit ? Number.parseInt(q.limit, 10) : undefined,
      })
      return { items }
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/channel-events GET] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post('/stock/channel-events', async (request, reply) => {
    try {
      const body = request.body as {
        channel?: 'SHOPIFY' | 'EBAY' | 'AMAZON' | 'WOOCOMMERCE'
        channelEventId?: string
        sku?: string
        channelReportedQty?: number
        locationId?: string | null
        rawPayload?: unknown
      }
      if (!body.channel || !body.channelEventId || !body.sku || body.channelReportedQty == null) {
        return reply.code(400).send({
          error: 'channel, channelEventId, sku, channelReportedQty all required',
        })
      }
      const { recordChannelStockEvent } = await import(
        '../services/channel-stock-event.service.js'
      )
      const result = await recordChannelStockEvent({
        channel: body.channel,
        channelEventId: body.channelEventId,
        sku: body.sku,
        channelReportedQty: body.channelReportedQty,
        locationId: body.locationId ?? null,
        rawPayload: body.rawPayload,
      })
      return result
    } catch (error: any) {
      fastify.log.error({ err: error }, '[stock/channel-events POST] failed')
      return reply.code(500).send({ error: error?.message ?? String(error) })
    }
  })

  fastify.post<{ Params: { id: string } }>(
    '/stock/channel-events/:id/apply',
    async (request, reply) => {
      try {
        const { applyChannelStockEvent } = await import(
          '../services/channel-stock-event.service.js'
        )
        const result = await applyChannelStockEvent(request.params.id, sessionActor(request) ?? null)
        return result
      } catch (error: any) {
        const msg = error?.message ?? String(error)
        // 08 S2 (F7) — a channel's number never changes the FBA mirror; a Shopify location takes only Shopify's.
        if (error instanceof ProtectedLocationError) return reply.code(400).send({ error: msg, code: error.code })
        // Stock fix #1 (Owner D3) — an eBay number never changes stock: Ignore it, or count the stock.
        if (error?.name === 'ChannelNumberRefusedError') return reply.code(400).send({ error: msg, code: error.code })
        if (error?.name === 'StockMovedSinceReportError') return reply.code(409).send({ error: msg, code: error.code })
        const status = msg.includes('not found') ? 404 : msg.includes('no resolved productId') ? 409 : 500
        fastify.log.error({ err: error }, '[stock/channel-events/:id/apply] failed')
        const failed = databaseAnswer(error)
        if (failed) return reply.code(failed.status).send(failed.body)
        return reply.code(status).send({ error: msg })
      }
    },
  )

  fastify.post<{ Params: { id: string } }>(
    '/stock/channel-events/:id/ignore',
    async (request, reply) => {
      try {
        const body = request.body as { reason?: string }
        const reason = body.reason?.trim()
        if (!reason) {
          return reply.code(400).send({ error: 'reason required' })
        }
        const { ignoreChannelStockEvent } = await import(
          '../services/channel-stock-event.service.js'
        )
        const userId = sessionActor(request) ?? null
        const result = await ignoreChannelStockEvent(request.params.id, userId, reason)
        return result
      } catch (error: any) {
        const msg = error?.message ?? String(error)
        const status = msg.includes('not found') ? 404 : 500
        fastify.log.error({ err: error }, '[stock/channel-events/:id/ignore] failed')
        return reply.code(status).send({ error: msg })
      }
    },
  )
}

export default stockRoutes
