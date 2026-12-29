import { assertWriteAccountPerSku, isWrongAccountWriteError } from '../services/write-account-guard.js'
import { marketCurrencyRows } from '../services/pim/market-currency.js'
import { amazonContentRefusal } from '../services/amazon/validate-before-send.js'
import { marketLanguages } from '../services/pim/market-languages.js'
import { getAmazonSellerId } from '../lib/amazon-sp-client.js'
import { amazonSpClient } from '../lib/amazon-sp-client.js'
/**
 * What is left of the Amazon file page (closed on 29 December 2026): reading and sending rows, for the scripts and services that name these
 * doors. No page of the web calls them any more; people use the product studio, Products and Import & export.
 *
 *   GET  /api/amazon/flat-file/rows, browse-nodes             POST …/submit, sync-rows, remove
 *   GET  /api/amazon/flat-file/feeds, feeds/:id               POST …/pull-preview/start, GET …/pull-preview/status/:jobId
 */

import type { FastifyInstance } from 'fastify'
import prisma from '../db.js'
import { assertRequestPermission, requestUserId } from '../lib/auth/request-permission.js'
import { CategorySchemaService } from '../services/categories/schema-sync.service.js'
import { AmazonService } from '../services/marketplaces/amazon.service.js'
import { AmazonFlatFileService, MARKETPLACE_ID_MAP, normalizeVariationTheme } from '../services/amazon/flat-file.service.js'
import { stampPendingSync } from '../services/flat-file/pending-sync-stamp.js'
import { rowsToSend, rowsWithOldTexts, typedPriceOf } from '../services/amazon/flat-file-sheet-texts.js'
import { flatFilePriceProblems } from '../services/pricing/flat-file-prices.js'
import { logger } from '../utils/logger.js'
import { clampFollowingQtyRowsForFeed } from '../services/available-to-publish.service.js'
import type { ListingScope } from '../services/flat-file/listing-scope.js'
import { getAmazonPublishMode } from '../services/amazon-publish-gate.service.js'
import { preflightRow, buildPerTypeValidation, checkNonEditableChanges } from '../services/listing-preflight.service.js'
import {
  resolveComplianceForSkus,
  evaluateCompliance,
  buildAmazonComplianceColumns,
  buildComplianceMediaFill,
} from '../services/compliance-resolver.service.js'

import { enqueueContentSyncIfEnabled } from '../services/content-auto-publish.service.js'
import { productEventService } from '../services/product-event.service.js'
import {
  startPullPreviewJob,
  getPullPreviewJobStatus,
} from '../services/amazon/flat-file-pull-preview.service.js'
import { TtlCache } from '../utils/ttl-cache.js'
import { extractBrowseNodes } from '../services/amazon/browse-nodes.js'
import { amazonMarketplaceId } from '../services/categories/marketplace-ids.js'
import { removeAmazonListing } from '../services/amazon/amazon-flat-file-remove.service.js'
import { enqueueOutboundRowsInstant } from '../services/outbound-enqueue.js'
import { writeChannelPrices } from '../services/pim/channel-price-write.service.js'

const amazon = new AmazonService()
const schemaService = new CategorySchemaService(prisma, amazon)
const flatFileService = new AmazonFlatFileService(prisma, schemaService)

// BN.0.3 — browse-node list per (marketplace, productType). Same TTL as the
// manifest cache — the enum list is derived from the same underlying schema.
const browseNodeCache = new TtlCache<unknown>({
  ttlMs: 30 * 60_000,
  maxEntries: 200,
})

// UFX GPSR.1 — the compliance_media auto-fill for one row, gated the same way
// the /submit merge is: it fires only when ALL THREE sub-columns apply to the
// row's product type (the schema requires the complete triple — a partial
// entry is invalid). Shared by the /submit + /preflight GPSR check contexts
// so the warning preview and the actual fill can never disagree.
function gpsrMediaAutoFill(
  row: Record<string, any>,
  applicable: Set<string> | undefined,
  complianceBySku: Map<string, any>,
  marketplace: string,
): Record<string, string> | undefined {
  const cp = complianceBySku.get(String(row?.item_sku ?? ''))
  if (!cp) return undefined
  const fill = buildComplianceMediaFill(row, cp, marketplace)
  const keys = Object.keys(fill)
  if (keys.length === 0) return undefined
  if (applicable && !keys.every((k) => applicable.has(k))) return undefined
  return fill
}

async function getSellerId(): Promise<string> {
  return (await getAmazonSellerId())
}

function getSpClient() { return amazonSpClient() }

export default async function amazonFlatFileRoutes(fastify: FastifyInstance) {

  // ── GET /api/amazon/flat-file/browse-nodes ─────────────────────────
  // BN.0.3 — returns the list of Amazon browse nodes for a given
  // (marketplace, productType) extracted from the PTD enum in the schema.
  // ?marketplace=IT&productType=COAT[&force=1]
  // Response: { marketplace, productType, nodes: {id,path,label}[], source, fetchedAt }
  fastify.get<{ Querystring: { marketplace?: string; productType?: string; force?: string } }>(
    '/amazon/flat-file/browse-nodes',
    async (request, reply) => {
      const marketplace = (request.query.marketplace ?? 'IT').toUpperCase()
      const productType = (request.query.productType ?? '').toUpperCase()
      const force = request.query.force === '1'

      if (!productType) {
        return reply.code(400).send({ error: 'productType is required' })
      }

      const cacheKey = `${marketplace}:${productType}`
      if (!force) {
        const cached = browseNodeCache.get(cacheKey)
        if (cached !== undefined) return reply.send(cached)
      }

      try {
        const schema = await schemaService.getSchema(
          { channel: 'AMAZON', marketplace, productType },
          { force },
        )
        const def = (schema.schemaDefinition ?? {}) as Record<string, unknown>
        const nodes = extractBrowseNodes(def, amazonMarketplaceId(marketplace))
        const payload = {
          marketplace,
          productType,
          nodes: nodes.map((n) => ({ id: n.id, path: n.path, label: n.path })),
          source: nodes.length ? 'schema' : 'none',
          fetchedAt: schema.fetchedAt ? new Date(schema.fetchedAt).toISOString() : new Date().toISOString(),
        }
        if (!force) browseNodeCache.set(cacheKey, payload)
        return reply.send(payload)
      } catch (err: any) {
        request.log.error(err, 'flat-file/browse-nodes failed')
        return reply.code(500).send({ error: err?.message ?? 'Failed to load browse nodes' })
      }
    },
  )

  // ── GET /api/amazon/flat-file/rows ──────────────────────────────────
  // Returns existing products pre-filled as flat file rows.
  fastify.get<{
    Querystring: { marketplace?: string; productType?: string; productId?: string; scope?: ListingScope }
  }>('/amazon/flat-file/rows', async (request, reply) => {
    const marketplace = (request.query.marketplace ?? 'IT').toUpperCase()
    const productType = request.query.productType?.toUpperCase() ?? undefined
    const productId   = request.query.productId ?? undefined
    const scope: ListingScope = request.query.scope === 'all' ? 'all' : 'listed'

    try {
      const rows = await flatFileService.getExistingRows(marketplace, productType, productId, scope)
      // FFT.4 — honest pending/failed outbound state per row (queue lag or a
      // failed push must never read as "my saved value reverted").
      await stampPendingSync(prisma, rows as Array<Record<string, unknown>>, { channel: 'AMAZON', marketplace })
      return reply.send({ rows })
    } catch (err: any) {
      request.log.error(err, 'flat-file/rows failed')
      return reply.code(500).send({ error: err?.message ?? 'Failed to load rows' })
    }
  })

  // FFT.1 — save/publish endpoints share the FX 32 MB body limit: rows carry the
  // full 80+ column snapshot, so a few hundred rows breach Fastify's 1 MB default
  // (prod-confirmed HTTP 413 on Save). Declared here, above the first consumer.
  const FX_BODY_LIMIT = 32 * 1024 * 1024

  // ── POST /api/amazon/flat-file/submit ───────────────────────────────
  // Accepts an array of rows, submits them as a JSON_LISTINGS_FEED to SP-API.
  fastify.post<{
    Body: { rows: any[]; marketplace?: string; expandedFields?: Record<string, string>; deepFields?: Record<string, any>; productType?: string; overrideCompliance?: boolean }
  }>('/amazon/flat-file/submit', { bodyLimit: FX_BODY_LIMIT }, async (request, reply) => {
    const { rows, marketplace = 'IT', expandedFields = {}, deepFields = {}, productType, overrideCompliance } = request.body
    const mp = marketplace.toUpperCase()
    const marketplaceId = MARKETPLACE_ID_MAP[mp] ?? MARKETPLACE_ID_MAP.IT
    const sellerId = await getSellerId()

    if (!sellerId) {
      return reply.code(503).send({ error: 'AMAZON_SELLER_ID not configured' })
    }
    if (!rows || rows.length === 0) {
      return reply.code(400).send({ error: 'rows must be non-empty' })
    }
    // P0.7 — the feed goes through the default seller: refuse it (409, nothing sent) when a row's
    // SKU belongs only to another Amazon account.
    try {
      const account = await import('../lib/amazon-sp-client.js').then((m) => m.amazonAccount({ sellerId })).catch(() => null)
      if (account) await assertWriteAccountPerSku('AMAZON', account.id, rows.map((row: { item_sku?: unknown }) => String(row?.item_sku ?? '')), marketplaceId)
    } catch (err) {
      if (isWrongAccountWriteError(err)) return reply.code(409).send({ error: err.code, message: err.message })
      throw err
    }
    if (rows.length > 2000) {
      return reply.code(400).send({ error: 'Max 2000 rows per submission' })
    }

    // SCT.6 — a CLOSED market offer must never be resurrected by a flat-file
    // submit (the feed re-adds price/offer data). Closed SKUs for THIS
    // marketplace are dropped from the feed and reported per-row. A row whose
    // title, text or bullets are older than the product sheet's stays out too:
    // the open page still holds the text from before. When Nexus cannot check
    // either of the two, nothing is sent: "not known" is not "open".
    const leftOut: Array<{ sku: string; error: string }> = []
    try {
      const { sendable, held } = await rowsToSend(rows, mp)
      leftOut.push(...held)
      if (held.length > 0) {
        request.log.warn({ mp, skus: held.map((h) => h.sku) }, 'flat-file/submit: rows left out (closed offer or older text than the product sheet)')
        rows.length = 0
        rows.push(...sendable)
      }
      if (rows.length === 0) {
        return reply.code(400).send({ error: `Nothing was sent to Amazon ${mp}. ${held.slice(0, 3).map((h) => h.error).join(' ')}${held.length > 3 ? ` And ${held.length - 3} more.` : ''}`, skippedRows: held })
      }
    } catch (err) {
      logger.error('[flat-file/submit] the check of closed offers and newer texts failed; nothing was sent', { marketplace: mp, error: err instanceof Error ? err.message : String(err) })
      return reply.code(503).send({ error: `Nothing was sent to Amazon ${mp}: Nexus could not check whether these offers are closed there. Try again in a minute.` })
    }

    // A5 — pre-flight: surface missing-required / invalid-GTIN / missing-image as a
    // per-row checklist alongside the feedId (warn, not block). C1 adds the EU
    // compliance issues (PPE/CE/GPSR/hazmat) per row's product+market. Computed
    // before the dry-run gate so the common (dry-run) path returns it too.
    let preflight: Array<{ sku: string; issues: any[] }> = []
    // C1 — resolved once here, reused by the compliance merge below (live path).
    let complianceBySku = new Map<string, any>()
    // MT.2 — per product-type APPLICABLE column sets, so the compliance merge
    // (live path) gates each row against ITS product type, not a batch manifest.
    let applicableByType: Map<string, Set<string>> | null = null
    // C5.2 — block-severity compliance issues (the live-publish gate).
    const complianceBlocks: Array<{ sku: string; messages: string[] }> = []
    // MT.2 — a row's own product type (mixed-category sheet); fall back to the
    // batch-level productType for legacy single-type submits.
    const rowType = (r: any) => String(r.product_type ?? productType ?? '').toUpperCase()
    const batchTypes = [...new Set(rows.map(rowType).filter(Boolean))]
    if (batchTypes.length > 0) {
      try {
        // MT.1 union manifest across every product type in the batch → MT.2
        // per-type required + applicable sets.
        const union = await flatFileService.generateUnionManifest(mp, batchTypes)
        const { requiredByType, applicableByType: appByType, lengthByType, enumByType, subGroupsByType, nonEditableByType, deprecatedByType } = buildPerTypeValidation(union)
        // UFX P6g — canonicalize variation_theme's historical spellings before
        // the deprecated compare (same normalization the feed builder applies).
        const themeCodeMap = Object.fromEntries((union.variationThemes ?? []).map((v) => [v, v]))
        const normalizeEnumValue = (colId: string, v: string) => colId === 'variation_theme' ? normalizeVariationTheme(v, themeCodeMap) : v
        applicableByType = appByType
        // UFX P1 — raw schema defs for the conditional-requirement evaluation
        // (allOf/if/then, dependentRequired) + labels for its messages.
        const schemaDefByType = await flatFileService.getSchemaDefs(mp, batchTypes)
        const unionLabelMap = new Map(union.groups.flatMap((g) => g.columns).map((c) => [c.id, c.labelEn]))
        const labelOf = (id: string) => unionLabelMap.get(id) ?? id
        complianceBySku = await resolveComplianceForSkus(rows.map((r: any) => String(r.item_sku ?? '')))
        // UFX P6b — last-saved snapshots for the non-editable change warning.
        // Fetched only when some type actually has locked columns; runs BEFORE
        // the pre-publish sync below rewrites the snapshots to the new rows.
        const hasNonEditable = [...nonEditableByType.values()].some((l) => l.length > 0)
        const snapshotsBySku = hasNonEditable
          ? await flatFileService.getFlatFileSnapshots(mp, rows.map((r: any) => String(r.item_sku ?? '')))
          : new Map<string, Record<string, unknown>>()
        const gpsrLanguages = await marketLanguages('AMAZON', mp)
        preflight = rows
          .map((r: any) => {
            // Validate each row against its OWN product type's required columns +
            // byte/char length caps (Amazon enforces maxUtf8ByteLength, not chars)
            // + UFX P1: enum sets, required-if-present sub-props, conditionals.
            const t = rowType(r)
            const schemaDef = schemaDefByType.get(t)
            const issues = preflightRow(r, requiredByType.get(t) ?? [], lengthByType.get(t) ?? [], {
              enumColumns: enumByType.get(t),
              subRequiredGroups: subGroupsByType.get(t),
              conditional: schemaDef ? { schema: schemaDef, expandedFields: union.expandedFields, labelOf } : undefined,
              // UFX P6f — GPSR EU product-safety warnings (warn-only). The
              // missing-contact warning is suppressed when the C1 auto-fill
              // will populate the contacts from Brand Settings at submit.
              gpsr: {
                marketplace: mp, languages: gpsrLanguages,
                applicableColumns: appByType.get(t),
                contentTypeValues: enumByType.get(t)?.find((c) => c.id === 'compliance_media__content_type')?.values,
                contactAutoFill: Boolean(complianceBySku.get(String(r.item_sku ?? ''))?.responsiblePerson?.email?.trim()),
                // UFX GPSR.1 — preview of the submit-time compliance_media fill
                // (hosted user manual per marketplace), gated like the fill
                // itself: all three sub-columns must apply to the row's type.
                mediaAutoFill: gpsrMediaAutoFill(r, appByType.get(t), complianceBySku, mp),
              },
              // UFX P6g — missing-required downgraded to warnings for PARTIAL_UPDATE
              // rows of a NOT_ENFORCED product type (absent value = ENFORCED).
              requirementsEnforced: union.requirementsEnforcedByType?.[t] ?? union.requirementsEnforced,
              // UFX P6g — warn on Amazon-deprecated enum values ($lifecycle).
              deprecatedColumns: deprecatedByType.get(t),
              normalizeEnumValue,
            })
            // UFX P6b — warn on a DETECTED change to a schema-locked attribute
            // of an existing listing (diff vs last-saved snapshot; warn-only).
            issues.push(...checkNonEditableChanges(r, nonEditableByType.get(t) ?? [], snapshotsBySku.get(String(r.item_sku ?? ''))))
            const cp = complianceBySku.get(String(r.item_sku ?? ''))
            if (cp) {
              const cIssues = evaluateCompliance(cp, mp, 'AMAZON')
              const blocks = cIssues.filter((ci) => ci.severity === 'block')
              if (blocks.length > 0) complianceBlocks.push({ sku: String(r.item_sku ?? ''), messages: blocks.map((b) => b.message) })
              for (const ci of cIssues) {
                issues.push({ field: 'compliance', severity: ci.severity === 'block' ? 'error' : 'warning', message: ci.message })
              }
            }
            return { sku: String(r.item_sku ?? ''), issues }
          })
          .filter((p) => p.issues.length > 0)
      } catch (err: any) {
        request.log.warn({ err: err?.message }, 'flat-file/submit: preflight unavailable')
      }
    }

    // FFC — one-click: create/sync rows to Nexus BEFORE the publish gate, so a new
    // SKU becomes a real product regardless of publish mode (creating a product in
    // Nexus is a LOCAL action, not an Amazon publish). Runs for live AND dry-run;
    // best-effort, never blocks. The existing per-row sync creates new products
    // (_isNew) + their ChannelListing/StockLevel and updates existing ones.
    let ffcCreated = 0
    let ffcSyncErrors: Array<{ sku: string; error: string }> = []
    try {
      const syncResult = await flatFileService.syncRowsToPlatform(rows, mp, expandedFields, { isPublished: false })
      ffcCreated = syncResult.created
      ffcSyncErrors = syncResult.errors
    } catch (e: any) {
      request.log.warn({ err: e?.message, marketplace: mp }, 'flat-file/submit: pre-publish sync failed (non-fatal)')
    }

    // A1.2 — unified publish gate (master flag + mode) instead of the legacy
    // NEXUS_AMAZON_BATCH_DRYRUN. Only 'live' actually submits a feed.
    const dryRun = getAmazonPublishMode() !== 'live'
    if (dryRun) {
      return reply.send({
        feedId: `dryrun-flat-${Date.now()}`,
        feedDocumentId: `dryrun-doc-${Date.now()}`,
        messageCount: rows.length,
        dryRun: true,
        preflight,
        created: ffcCreated,
        syncErrors: ffcSyncErrors,
        skippedRows: leftOut,
      })
    }

    // C5.2 — block a LIVE publish on a blocking compliance issue (PPE Cat II/III
    // on EU with a missing/expired CE certificate). An explicit overrideCompliance
    // bypasses the gate (logged to the audit). Dry-run never reaches here.
    if (complianceBlocks.length > 0) {
      if (!overrideCompliance) {
        return reply.code(422).send({
          error: `Compliance block — ${complianceBlocks.length} SKU(s) cannot be published. Fix the issue(s) or resubmit with overrideCompliance:true.`,
          complianceBlocks,
        })
      }
      request.log.warn({ skus: complianceBlocks.map((b) => b.sku) }, 'flat-file/submit: compliance block OVERRIDDEN by operator')
    }

    // FFA — schema-aware feed build: enum display labels→codes ("Pakistan"→"PK"),
    // number/boolean coercion, and language_tag only on localized fields. Merge
    // hints across every product type in the batch; a missing/failed schema
    // submits values as-is (and tags everything, to never strip a real tag).
    const enumCodeMap: Record<string, Record<string, string>> = {}
    const localizedFields = new Set<string>()
    const numericFields = new Set<string>()
    const booleanFields = new Set<string>()
    const wrappedSubPropFields: Record<string, import('../services/amazon/flat-file.service.js').WrappedSubPropField> = {}
    let subPropTypes: Record<string, 'string' | 'number' | 'boolean'> | undefined
    try {
      const productTypes = [...new Set(
        rows.map((r) => String(r.product_type ?? productType ?? '').toUpperCase()).filter(Boolean),
      )]
      for (const pt of productTypes) {
        const h = await flatFileService.getFeedSchemaHints(mp, pt)
        Object.assign(enumCodeMap, h.enumCodeMap)
        h.localizedFields.forEach((f) => localizedFields.add(f))
        h.numericFields.forEach((f) => numericFields.add(f))
        h.booleanFields.forEach((f) => booleanFields.add(f))
        // FFP.18 — nested single-sub-property attributes (closure→type …).
        Object.assign(wrappedSubPropFields, h.wrappedSubPropFields)
        // UFX P1 (P0-2) — declared type per sub-property path (typed coercion).
        subPropTypes = Object.assign(subPropTypes ?? {}, h.subPropTypes)
      }
    } catch (err: any) {
      request.log.warn({ err: err?.message }, 'flat-file/submit: schema hints unavailable — submitting values as-is')
    }

    // C1 — fill EU compliance columns from the master (country of origin,
    // manufacturer, GPSR responsible person) onto each row before serializing.
    // Schema-safe (only a column the product type's manifest defines) AND
    // non-clobbering (an operator-entered value always wins). Best-effort.
    // MT.2 — gate each row's compliance fill against ITS product type's
    // applicable columns (a mixed-category sheet), not one batch manifest.
    if (applicableByType && complianceBySku.size > 0) {
      for (const row of rows as any[]) {
        const cp = complianceBySku.get(String(row.item_sku ?? ''))
        if (!cp) continue
        const applicable = applicableByType.get(rowType(row))
        if (!applicable) continue
        for (const [k, v] of Object.entries(buildAmazonComplianceColumns(cp))) {
          if (!applicable.has(k)) continue
          const cur = row[k]
          if (cur == null || String(cur).trim() === '') row[k] = v
        }
        // UFX GPSR.1 — compliance_media (hosted user manual) per marketplace.
        // buildComplianceMediaFill already guarantees non-clobbering (any
        // operator sub-value or a truthy attestation → no fill) and the
        // applicable gate requires the complete triple (schema: all three
        // sub-fields required on the single-instance attribute).
        const mediaFill = gpsrMediaAutoFill(row, applicable, complianceBySku, mp)
        if (mediaFill) Object.assign(row, mediaFill)
      }
    }

    // FBA-flip guard — REJECT (never silently override) any row that would convert
    // an FBA listing to merchant-fulfilled (FBM): a merchant DEFAULT/MFN channel +
    // a quantity for a SKU that is actually FBA. The operator must clear the
    // quantity / set AMAZON_EU, or convert the SKU in Seller Central first.
    const fbaViolations = await flatFileService.findFbaQtyViolations(rows, mp)
    if (fbaViolations.length > 0) {
      const skuList = fbaViolations.map((v) => v.sku).join(', ')
      request.log.warn({ skus: fbaViolations }, 'flat-file/submit: blocked FBA→FBM merchant-quantity rows')
      return reply.code(400).send({
        error: `Blocked: ${fbaViolations.length} row(s) would flip an FBA listing to merchant-fulfilled (FBM). For these FBA SKUs, clear the quantity or set the fulfillment channel to AMAZON_EU — or convert them in Seller Central first if you intend FBM. SKUs: ${skuList}`,
        code: 'FBA_MERCHANT_QUANTITY_BLOCKED',
        skus: fbaViolations.map((v) => v.sku),
      })
    }

    // FFT-I3 (GAP 1) — Following FBM rows feed POOL truth, never a typed cell
    // (mirrors the dispatch-time clamp; the feed path previously had none).
    // Pinned rows keep their typed value — that is the explicit override.
    const followClamps = await clampFollowingQtyRowsForFeed(prisma, rows, mp).catch((err) => {
      request.log.warn({ err }, 'flat-file/submit: following-qty clamp failed (feed proceeds unclamped)')
      return [] as Array<{ sku: string; from: string; to: string }>
    })
    if (followClamps.length > 0) {
      request.log.info({ followClamps }, 'flat-file/submit: Following rows clamped to pool quantity')
    }

    // UFX P6d — WithReport: a row with no resolvable product type (own cell →
    // parent row by parent_sku → batch default) is SKIPPED with a per-row error
    // instead of schema-halting the whole feed with productType:'' (4002010).
    // Presence W1: current stored locks are mandatory even when the earlier
    // best-effort local sync failed. Request cells cannot clear those locks.
    const push = await flatFileService.prepareRowsForPush(rows, mp)
    if (push.refusals.length > 0) {
      return reply.code(409).send({ error: push.refusals[0].sentence, refusal: push.refusals[0], refusals: push.refusals })
    }
    const { body, messageCount, skippedRows } = flatFileService.buildJsonFeedBodyWithReport(push.rows, mp, sellerId, expandedFields, {
      enumCodeMap,
      numericFields,
      booleanFields,
      // Only when we actually have schema data — otherwise tag everything (legacy).
      localizedFields: localizedFields.size > 0 ? localizedFields : undefined,
      // FFP.3 — per-type applicable columns (union manifest) prune attributes
      // that don't belong to a row's product type; batch type backfills rows
      // with a blank product_type cell.
      applicableByType: applicableByType ?? undefined,
      defaultProductType: productType,
      // FFP.18 — nested single-sub-property attributes (closure→type …).
      wrappedSubPropFields,
      // UFX P1 (P0-2) — schema-typed sub-property coercion ("38" stays a string).
      subPropTypes,
      // A4C — deep-column reassembly specs (client sends manifest.deepFields,
      // mirroring expandedFields; absent from older clients → {} → inert).
      deepFields,
    }, await marketCurrencyRows('AMAZON'))
    if (messageCount === 0) {
      return reply.code(400).send({
        error: skippedRows.length > 0
          ? `No submittable rows — all ${skippedRows.length} row(s) were skipped (no resolvable product type). Fill the Product Type column and resubmit.`
          : 'No submittable rows (every row is missing item_sku)',
        skippedRows,
      })
    }
    if (skippedRows.length > 0) {
      request.log.warn({ skus: skippedRows.map((s) => s.sku) }, 'flat-file/submit: rows skipped (no resolvable product type)')
    }

    // P1.7 (Owner, 2026-09-20) — Amazon's own dry run for every row before the feed is created.
    // A row Amazon refuses is skipped with Amazon's own sentence; the good rows still submit, because a
    // JSON listings feed reports each message on its own. Above the cap the wait would be longer than the
    // submission itself, so a big sheet goes as it did before (the feed report still names bad rows).
    const PREVIEW_ROW_CAP = Math.max(0, Number(process.env.NEXUS_AMAZON_FLAT_FILE_PREVIEW_CAP ?? 200))
    let feedBody = body
    const previewSkipped: Array<{ sku: string; error: string }> = []
    const envelope = messageCount > 0 && messageCount <= PREVIEW_ROW_CAP
      ? JSON.parse(body) as { header?: unknown; messages?: Array<Record<string, any>> } : null
    if (envelope?.messages?.length) {
      const kept: Array<Record<string, any>> = []
      for (const message of envelope.messages) {
        const refusal = message.attributes || message.patches
          ? await amazonContentRefusal({
              sellerId, sku: String(message.sku ?? ''), marketplaceId,
              productType: String(message.productType ?? ''),
              attributes: message.attributes, patches: message.patches,
            }).catch((err: unknown) => `Amazon validation could not run for ${String(message.sku ?? '')}: ${err instanceof Error ? err.message : String(err)}. Nothing was submitted for this row.`)
          : null
        if (refusal) { previewSkipped.push({ sku: String(message.sku ?? ''), error: refusal }); continue }
        kept.push(message)
      }
      if (kept.length === 0) {
        return reply.code(400).send({
          error: `Amazon refused every row in its own check (${previewSkipped.length}). Nothing was submitted.`,
          skippedRows: [...leftOut, ...skippedRows, ...previewSkipped],
        })
      }
      if (previewSkipped.length > 0) {
        request.log.warn({ skus: previewSkipped.map((row) => row.sku) }, 'flat-file/submit: rows skipped (Amazon validation preview refused them)')
        feedBody = JSON.stringify({ ...envelope, messages: kept })
      }
    }
    const submittedCount = messageCount - previewSkipped.length

    try {
      const sp = await getSpClient()

      // Step 1: create feed document
      const docRes: any = await sp.callAPI({
        operation: 'createFeedDocument',
        endpoint: 'feeds',
        body: { contentType: 'application/json; charset=UTF-8' },
      })

      // Step 2: upload body
      // gateway-exempt: pre-signed feed-result document on Amazon's storage, not the API
      const uploadRes = await fetch(docRes.url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: feedBody,
      })
      if (!uploadRes.ok) {
        throw new Error(`Feed document upload failed: HTTP ${uploadRes.status}`)
      }

      // Step 3: create feed
      const feedRes: any = await sp.callAPI({
        operation: 'createFeed',
        endpoint: 'feeds',
        body: {
          feedType: 'JSON_LISTINGS_FEED',
          marketplaceIds: [marketplaceId],
          inputFeedDocumentId: docRes.feedDocumentId,
        },
      })

      // FFS.1 — durable server-side record so status + the per-SKU report survive
      // a tab close and are visible across sessions/devices. Best-effort: never
      // block the submit, the feed is already accepted by Amazon. nextPollAt=now
      // so the reconcile cron (FFS.3) picks it up on its next tick.
      try {
        const skus = rows
          .map((r: any) => r?.item_sku)
          .filter((s: any): s is string => typeof s === 'string' && s.length > 0)
        await prisma.amazonFlatFileFeedJob.create({
          data: {
            feedId: feedRes.feedId,
            feedDocumentId: docRes.feedDocumentId,
            marketplace: mp,
            productType: productType ?? null,
            status: 'IN_QUEUE',
            skuCount: rows.length,
            skus,
            nextPollAt: new Date(),
          },
        })
      } catch (e: any) {
        request.log.warn({ err: e?.message, feedId: feedRes.feedId }, 'flat-file feed-job persist failed (non-fatal)')
      }

      return reply.send({
        feedId: feedRes.feedId,
        feedDocumentId: docRes.feedDocumentId,
        // UFX P6d — the count of messages actually in the feed (skipped rows
        // excluded), plus the per-row skip report (additive).
        messageCount: submittedCount,
        dryRun: false,
        preflight,
        created: ffcCreated,
        syncErrors: ffcSyncErrors,
        skippedRows: [...leftOut, ...skippedRows, ...previewSkipped],
      })
    } catch (err: any) {
      request.log.error(err, 'flat-file/submit failed')
      return reply.code(500).send({ error: err?.message ?? 'Submission failed' })
    }
  })

  // ── GET /api/amazon/flat-file/feeds/:feedId ─────────────────────────
  // Polls feed status. When DONE, downloads and parses the processing report.
  fastify.get<{
    Params: { feedId: string }
    Querystring: { refresh?: string }
  }>('/amazon/flat-file/feeds/:feedId', async (request, reply) => {
    const { feedId } = request.params
    // ?refresh=1 forces a live re-fetch past the terminal fast-path — used to
    // re-validate / repair a feed that finalized against a premature empty report.
    const force = request.query?.refresh === '1' || request.query?.refresh === 'true'

    // PD.2 — a dryrun feedId is self-identifying; the legacy global flag is gone
    // (it forced EVERY feed poll to a fake DONE when NEXUS_AMAZON_BATCH_DRYRUN=1,
    // even for real feeds — a way to mask a real feed's true status).
    if (feedId.startsWith('dryrun-')) {
      return reply.send({
        feedId,
        processingStatus: 'DONE',
        resultFeedDocumentId: null,
        results: [],
        dryRun: true,
      })
    }

    try {
      // FFS.2 — delegate to the shared reconcile service: getFeed → on terminal,
      // parse the report robustly (JSON_LISTINGS_FEED issues[]/summary, tri-state
      // per-SKU) and update the durable AmazonFlatFileFeedJob row.
      const { reconcileFeedJob } = await import('../services/amazon-flat-file-feed.service.js')
      const r = await reconcileFeedJob(feedId, { force })
      return reply.send({
        feedId: r.feedId,
        processingStatus: r.processingStatus,
        resultFeedDocumentId: r.resultFeedDocumentId,
        results: r.results,
        summary: r.summary,
        errorMessage: r.errorMessage,
      })
    } catch (err: any) {
      request.log.error(err, 'flat-file/feeds/:feedId failed')
      return reply.code(500).send({ error: err?.message ?? 'Status poll failed' })
    }
  })

  // ── GET /api/amazon/flat-file/feeds — durable submission list (FFS.2) ────
  // Survives tab close / other device: reads the persisted AmazonFlatFileFeedJob
  // rows instead of client localStorage.
  fastify.get<{
    Querystring: { marketplace?: string; productType?: string; status?: string; limit?: string }
  }>('/amazon/flat-file/feeds', async (request, reply) => {
    const q = request.query
    const where: any = {}
    if (q.marketplace) where.marketplace = q.marketplace.toUpperCase()
    if (q.productType) where.productType = q.productType
    if (q.status) where.status = q.status.toUpperCase()
    const limit = Math.min(200, Math.max(1, parseInt(q.limit ?? '50', 10) || 50))
    try {
      const [jobs, total] = await Promise.all([
        prisma.amazonFlatFileFeedJob.findMany({ where, orderBy: { submittedAt: 'desc' }, take: limit }),
        prisma.amazonFlatFileFeedJob.count({ where }),
      ])
      return reply.send({ jobs, total })
    } catch (err: any) {
      request.log.error(err, 'flat-file/feeds list failed')
      return reply.code(500).send({ error: err?.message ?? 'List failed' })
    }
  })

  // ── POST /api/amazon/flat-file/sync-rows ───────────────────────────
  // Sync flat-file rows into the platform DB (ChannelListing, StockLevel,
  // Product hierarchy). Called on Save and after a feed is DONE.
  fastify.post<{
    Body: {
      rows: any[]
      marketplace?: string
      productType?: string
      expandedFields?: Record<string, string>
      isPublished?: boolean
    }
  }>('/amazon/flat-file/sync-rows', { bodyLimit: FX_BODY_LIMIT }, async (request, reply) => {
    const { rows, marketplace = 'IT', expandedFields = {}, isPublished = false } = request.body
    if (!rows || rows.length === 0) {
      return reply.code(400).send({ error: 'rows must be non-empty' })
    }
    if (rows.length > 2000) {
      return reply.code(400).send({ error: 'Max 2000 rows per sync' })
    }
    try {
      const mp = (marketplace ?? 'IT').toUpperCase()
      // A save from a page that was opened before a newer text came into the product sheet would write the old one over it.
      // (After a feed the row is what Amazon took: it is recorded with the marks it was loaded with, never as a newer text.)
      // Nor a price the price door would refuse (0, under the floor, over the ceiling).
      const oldTexts = isPublished ? [] : [...await rowsWithOldTexts(rows, mp), ...await flatFilePriceProblems('AMAZON', mp, rows.map(typedPriceOf))]
      const old = new Set(oldTexts.map((r) => r.sku))
      const saved = old.size ? rows.filter((r: { item_sku?: unknown }) => !old.has(String(r.item_sku ?? '').trim())) : rows
      const result = saved.length ? await flatFileService.syncRowsToPlatform(saved, mp, expandedFields, { isPublished })
        : { synced: 0, created: 0, skipped: 0, errors: [] as Array<{ sku: string; error: string }> }
      result.errors.push(...oldTexts)

      // IS.2b — auto-enqueue qty + price pushes for active listings.
      // Unlike eBay (which enqueues inline), the Amazon service only writes
      // to DB. We enqueue here so the autopilot worker picks them up within
      // ~30s instead of waiting for a manual feed submit.
      void (async () => {
        try {
          const skus = saved.map((r: any) => String(r.item_sku ?? '').trim()).filter(Boolean)
          if (!skus.length) return

          const listings = await prisma.channelListing.findMany({
            where: {
              channel: 'AMAZON',
              marketplace: mp,
              isPublished: true,
              offerActive: true,
              product: { sku: { in: skus } },
            },
            select: {
              id: true,
              productId: true,
              price: true,
              quantity: true,
              externalListingId: true,
              region: true,
              product: { select: { sku: true } },
            },
          })

          // FFT-I3 (GAP 2) — enqueue only what THIS save actually carried:
          // untouched rows no longer get churn pushes on every save (the
          // dispatch-time re-read + pool clamp remains the backstop).
          const rowBySku = new Map(saved.map((r: any) => [String(r.item_sku ?? '').trim(), r]))

          const prices: string[] = []
          for (const listing of listings) {
            // FFA.6 — enqueue from the listing's own (already-synced) qty/price; the
            // dead `rows.find(()=>true)` placeholder was removed (it matched the
            // first row regardless of SKU and was never used).
            if (!listing.productId) continue
            const savedRow = rowBySku.get(listing.product.sku)
            const rowHasQty = !!savedRow && String(savedRow.fulfillment_availability__quantity ?? '').trim() !== ''
            const rowHasFollowIntent = !!savedRow && (savedRow.follow === 'Follow' || savedRow.follow === 'Pinned')
            const rowHasPrice = !!savedRow && String(savedRow.purchasable_offer__our_price ?? '').trim() !== ''
            if (listing.price != null && rowHasPrice) prices.push(listing.id)
            if (!rowHasQty && !rowHasFollowIntent) continue
            // RT.2 — instant-lane enqueue; the 30s holdUntil (operator undo
            // grace + save-burst coalesce window) is honored as the job delay.
            await enqueueOutboundRowsInstant(prisma, [
              ...((rowHasQty || rowHasFollowIntent) ? [{
                productId: listing.productId,
                channelListingId: listing.id,
                targetChannel: 'AMAZON' as const,
                targetRegion: listing.region ?? mp,
                syncType: 'QUANTITY_UPDATE' as const,
                syncStatus: 'PENDING' as const,
                payload: { quantity: listing.quantity ?? 0, source: 'AMAZON_FLAT_FILE_SAVE' },
                externalListingId: listing.externalListingId ?? undefined,
                retryCount: 0,
                maxRetries: 3,
                holdUntil: new Date(Date.now() + 30_000),
              }] : []),
            ] as any, { source: 'AMAZON_FLAT_FILE_SAVE', skipDuplicates: true })
          }
          // The price goes out through the ONE price door, with the sale of the listing, instead of the row that waits. This
          // page queued a row of its own until 24 December 2026: without the sale, marked EUR in every market, beside the
          // older row.
          if (prices.length) await writeChannelPrices({ targets: prices.map((listingId) => ({ listingId, resend: true as const, unguardedReason: 'pricing-push' as const })), actor: 'amazon-sheet', source: 'MANUAL_OVERRIDE', reason: 'Amazon sheet saved' })
          // Content auto-publish: enqueue FULL_SYNC for listings
          // that have _autoPublishContent=true in platformAttributes.
          await enqueueContentSyncIfEnabled(listings.map((l) => l.id))

          // ES.2 — emit one FLAT_FILE_IMPORTED event per affected product.
          // FFT.6 — over ALL saved products, not just published+active
          // listings (the old filter meant DRAFT saves never refreshed the
          // /products read model). The outbound enqueues above deliberately
          // keep the published-only filter.
          const allSavedProducts = await prisma.product.findMany({
            where: { sku: { in: skus }, deletedAt: null },
            select: { id: true },
          })
          void productEventService.emitMany(
            allSavedProducts.map((p) => ({
              aggregateId: p.id,
              aggregateType: 'Product' as const,
              eventType: 'FLAT_FILE_IMPORTED' as const,
              data: {
                channel: 'AMAZON',
                marketplace: mp,
              },
              metadata: {
                source: 'FLAT_FILE_IMPORT' as const,
                flatFileType: 'AMAZON_INVENTORY_LOADER',
                rowCount: saved.length,
              },
            })),
          )
        } catch (err2) {
          request.log.warn({ err: err2 }, 'amazon flat-file: auto-enqueue failed (non-fatal)')
        }
      })()

      return reply.send(result)
    } catch (err: any) {
      request.log.error(err, 'flat-file/sync-rows failed')
      return reply.code(500).send({ error: err?.message ?? 'Sync failed' })
    }
  })

  // ── POST /api/amazon/flat-file/pull-preview/start ───────────────────
  // In-editor variant of the reconciliation pull. Calls SP-API
  // getListingsItem per SKU, builds expanded flat-file rows in memory,
  // and returns them via the job status endpoint. Does NOT write to the
  // database — the editor merges the rows into its local state where the
  // user can review, undo (Cmd+Z), and save on their own terms.
  fastify.post<{
    Body: { marketplace?: string; productType?: string; skus?: string[] }
  }>('/amazon/flat-file/pull-preview/start', async (request, reply) => {
    const { marketplace = 'IT', productType = '', skus } = request.body ?? {}
    if (!productType?.trim()) {
      return reply.code(400).send({ error: 'productType is required' })
    }
    const jobId = startPullPreviewJob({
      marketplace,
      productType,
      skus: Array.isArray(skus) ? skus : undefined,
    })
    return reply.send({ jobId })
  })

  // ── GET /api/amazon/flat-file/pull-preview/status/:jobId ────────────
  fastify.get<{ Params: { jobId: string } }>(
    '/amazon/flat-file/pull-preview/status/:jobId',
    async (request, reply) => {
      const job = getPullPreviewJobStatus(request.params.jobId)
      if (!job) return reply.code(404).send({ error: 'Job not found or expired' })
      return reply.send(job)
    },
  )

  // ── POST /api/amazon/flat-file/remove ────────────────────────────────
  // Market-scoped listing removal. Deletes the AMAZON ChannelListing(s) for
  // each target product+marketplace pair without touching the Product record
  // or its stock (inventory invariant I2/I3).
  // Every target names product, market, account and alias; channel is AMAZON.
  fastify.post<{ Body: { targets?: Array<{ productId: string; marketplace: string; channelConnectionId: string | null; aliasKey: string }> } }>(
    '/amazon/flat-file/remove',
    { preHandler: async (request) => assertRequestPermission(request, 'products.delete') },
    async (request, reply) => {
      const targets = request.body?.targets ?? []
      const results = []
      for (const t of targets) {
        if (!t?.productId || !t?.marketplace) {
          results.push({ productId: t?.productId ?? '', marketplace: t?.marketplace ?? '', channelListingsRemoved: 0, delisted: false, error: 'productId and marketplace are required' })
          continue
        }
        results.push(await removeAmazonListing(prisma, { ...t, actor: requestUserId(request) }))
      }
      return reply.send({ results })
    },
  )
}
