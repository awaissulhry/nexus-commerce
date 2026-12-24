import { parseLocaleNumber } from '../lib/parse-locale-number.js'
import { sessionActor } from '../lib/auth/request-permission.js'
import { flatFilePriceProblems } from '../services/pricing/flat-file-prices.js'
import { writeChannelPrices } from '../services/pim/channel-price-write.service.js'
import { assertPublishAllowed, assertPushAllowed, isStillDraftListing, sellingPaused, type PushRefusal } from '@nexus/shared/push-lock'
import { marketCurrency } from '../services/pim/market-currency.js'
import { createOutboundRow } from '../services/outbound-rows.js'
import { ebaySend } from '../services/gateway/ebay.js';
import { ebayFixedPriceOfferOf } from '../services/ebay-price-readback.service.js';
import { offerQuantityLimit } from '../services/ebay-quantity-limit.js';
import { readPushControls } from '../services/listing-push-controls.js'
import { WorkspaceCache } from '../lib/workspace-cache.js'
import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * eBay Flat-File Spreadsheet API
 *
 * Endpoints that power the /products/ebay-flat-file page:
 *
 *   GET  /api/ebay/flat-file/rows            — load from Product table + join all market ChannelListings
 *   PATCH /api/ebay/flat-file/rows           — update all market ChannelListings from flat row
 *   POST /api/ebay/flat-file/push            — push rows to eBay (api or feed mode, multi-market)
 *   POST /api/ebay/flat-file/publish         — publish offer for selected rows + markets
 *   GET  /api/ebay/flat-file/category-schema — fetch rich aspect schema for a category
 *   GET  /api/ebay/flat-file/category-search — search eBay categories by keyword
 *   GET  /api/ebay/flat-file/feed/:taskId    — poll Sell Feed task status
 *   GET  /api/ebay/flat-file/amazon-import   — Amazon ChannelListing pre-fill data
 */

import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import prisma from '../db.js';
import { ebayAuthService } from '../services/ebay-auth.service.js';
import { resolvePolicyDisplayNames } from '../services/ebay-account.service.js';
import { reconcileEbayPolicies } from '../services/ebay-policy-reconcile.service.js';
import { EbayCategoryService } from '../services/ebay-category.service.js';
import { syncActivatedListings } from '../services/listing-activation-sync.service.js';
import { enqueueContentSyncIfEnabled } from '../services/content-auto-publish.service.js';
import { productEventService } from '../services/product-event.service.js';
import { runFlatFileAiInstruction } from '../services/flat-file-ai.service.js';
import { computeAvailableToPublish } from '../services/available-to-publish.service.js';
import { MARKETPLACE_ID_TO_CODE } from '../utils/marketplace-code.js';
import { getPendingMcfReservedByProduct } from '../services/amazon-mcf.service.js';
import {
  buildInventoryNdjson,
  createInventoryTask,
  uploadFeedFile,
  getTaskStatus,
  type EbayFlatRow,
} from '../services/ebay-feed.service.js';
import { amazonListingBullets } from '../services/amazon/listing-bullets.js';
import {
  startEbayPullPreviewJob,
  getEbayPullPreviewJobStatus,
} from '../services/ebay-flat-file-pull-preview.service.js';
import { pushVariationGroup, pushOffersOnly, buildPackageWeightAndSize, CONDITION_ID_TO_ENUM } from '../services/ebay-variation-push.service.js';
import { EBAY_CONDITION_NOT_GUESSED } from '../services/ebay-condition.js';
import { familyPushRefusal } from '../services/ebay-push-lock.js';
import { ebayListingLanguage } from '../services/gateway/channels.js';
import { parseThemeAxes, canonicalizeRowAspects } from '../services/ebay-theme-axes.js';
import { stampPendingSync } from '../services/flat-file/pending-sync-stamp.js';
import { pushSharedListings, POOL_DEFAULT_QTY_SENTINEL, type SharedListingResult } from '../services/ebay-shared-listing-push.service.js';
import { callTradingApi, siteIdForMarket } from '../services/ebay-trading-api.service.js';
import { reconcileMembershipsFromEbay, parseLiveVariations } from '../services/ebay-membership-reconcile.service.js';
import { adoptSkulessVariations } from '../services/ebay-variation-relabel.service.js';
import { relabelListingToPoolSkus } from '../services/ebay-variation-relabel.service.js';
import { addVariationsToListing } from '../services/ebay-variation-add.service.js';
import { applyVariationOrderForFamily } from '../services/ebay-variation-order-apply.service.js';
import { MARKETS, type Market, toMarketplaceId, toChannelMarket, buildFlatRow, packSharedFields, applyEbayFlatFileSnapshot, buildBestOfferTerms, resolveQuantityLimitPerBuyer, resolvePerMarketContent } from '../services/ebay-variation-push.service.js';
import { flatFileListingAttributes } from '../services/ebay-flat-file-attributes.js';
import { renderListingDescriptionSafe, stampDescriptionPushSafe } from '../services/ebay-description-theme.service.js';
import { getEbayPublishMode, ebayWriteRefusal, ebayHostOf } from '../services/ebay-publish-gate.service.js';
import { decideEbayPushMode } from '../services/ebay-push-mode.js';
import { publishOrderEvent } from '../services/order-events.service.js';
import { computeCuratedImageOverrides } from '../services/images/ebay-inventory-image-publish.service.js';
import { relinkEbayItemId } from '../services/ebay-itemid-relink.service.js';
import { renderExport } from '../services/export/renderers.js';
import { parseCsv, parseFile, sniffDelimiter, detectFileKind, type ParsedFile } from '../services/import/parsers.js';
import { detectAmazonTemplate, parseOoxmlSheet, listOoxmlSheets } from '../services/amazon/template-workbook.js';
import { upsertSharedMembershipsFromRows, normalizeEbaySharedFlags, type SharedMembershipUpsertResult } from '../services/ebay-shared-membership-upsert.service.js';
import { assertWriteAccount, assertWriteAccountPerSku, isWrongAccountWriteError, ownListingFor } from '../services/write-account-guard.js';
// P1.2 — eBay flat-file create/reparent pre-pass (new products persist under their parent before ChannelListing loop runs)
import { runEbayFlatFileCreates, type CreateResult } from '../services/ebay-flat-file-create.service.js';
import { ebayFamilyKey } from '../services/ebay-flat-file-create.logic.js';
// P2.D1 — eBay flat-file soft-delete (child / product / family)
import { runEbayFlatFileDelete, type DeleteTarget, VALID_DELETE_INTENTS } from '../services/ebay-flat-file-delete.service.js';
// Task 4 — shared-SKU management: synthesize membership rows for the GET /rows response
import { loadSharedMembershipRows } from '../services/ebay-shared-membership-rows.js';
// Scoped-view load — filter to eBay-listed families when scope=listed (default)
import { buildListingScopeWhere, type ListingScope } from '../services/flat-file/listing-scope.js';
// EFX P4 — required-aspect push preflight (pure helper; requiredness comes from schemaCache)
import { findMissingRequiredAspects, type AspectRequirement } from '../services/ebay-aspect-preflight.js';
import { fireOutboundJobs } from '../services/outbound-enqueue.js';
import { tryResolveConnection } from '../services/connection-resolver.service.js';
import { LiveListingError, recordLiveListingsInTransaction } from '../services/pim/live-listing.service.js';
import { loadSyncLedgers } from '../services/stock-pool/sync-ledgers.js';
import { mediaPlanProducts, MEDIA_PLAN_REFUSAL } from '../services/images/media-plan-switch.js';
import { NOT_STORE_PHOTO } from '../services/images/store-photos.js'

// P1.2 — every eBay REST send in this file goes through the channel gateway (ebaySend).
const EBAY_API_BASE = process.env.EBAY_API_BASE ?? 'https://api.ebay.com';


// Singleton category service (holds in-memory cache)
const ebayCategoryService = new EbayCategoryService();

// ── In-memory cache for category schema results (24h) ─────────────────
interface CachedSchema {
  data: unknown;
  ts: number;
}
const schemaCache = new WorkspaceCache<string, CachedSchema>();
const SCHEMA_CACHE_TTL = 24 * 60 * 60 * 1000;



// ── Route plugin ───────────────────────────────────────────────────────

/**
 * Build shape v2 (P13) — the old flat-file Push sends no quantity to a listing whose selling is paused (Inactive: the
 * product sheet's Pause offer). The push lock already stops the whole push before anything is sent (one eBay item
 * carries every variation, and leaving one variation out of a group push would remove it from eBay); this names the
 * row and the market in plain words. Any other refusal keeps the lock's own sentence.
 */
export function heldRowSentence(row: Record<string, unknown>, listing: { offerClosedAt?: Date | string | null; marketplace?: string | null }, refusal: PushRefusal): string {
  if (refusal.code !== 'PUSH_OFFER_CLOSED' || !sellingPaused(listing)) return refusal.sentence;
  const market = String(listing.marketplace ?? '').toUpperCase();
  return `Nothing was pushed: ${String(row.sku ?? 'a row')} is Inactive on eBay${market ? ` · ${market === 'GB' ? 'UK' : market}` : ''} (selling is paused), `
    + `and Nexus sends it no quantity. Change it in the product sheet's Status column; the product sheet's Publish also sends its content while it stays Inactive.`;
}

export default async function ebayFlatFileRoutes(fastify: FastifyInstance) {
  // ── GET /api/ebay/flat-file/rows ────────────────────────────────────
  // Returns one flat row per Product (not per market), with per-market
  // fields prefixed: it_price, de_qty, uk_item_id, etc.
  fastify.get<{
    Querystring: { familyId?: string; scope?: ListingScope; marketplace?: string }
  }>('/ebay/flat-file/rows', async (request, reply) => {
    const { familyId } = request.query;
    const scope: ListingScope = request.query.scope === 'all' ? 'all' : 'listed';
    // Per-market scope: when a marketplace is given, "listed" means listed on eBay/{market}
    // (a genuinely separate per-market file). When absent, falls back to channel-level.
    const marketplace = request.query.marketplace?.toUpperCase() || undefined;

    try {
      // Multi-listing cluster (2026-07-17): a family FILE must contain the
      // product's WHOLE eBay world — the pool family PLUS every shared listing
      // its SKUs participate in (SharedListingMembership siblings). The plain
      // parent/child filter hid the sibling parents, so their adopted children
      // (synthesized from memberships, which need the parent row present)
      // vanished too — "I only see a single parent in the whole file".
      // Resolution is symmetric: entering from a shared parent's family pulls
      // the pool family in as well. Families without memberships: zero change.
      let familyIdSet: string[] | null = null;
      if (familyId) {
        const ids = new Set<string>([familyId]);
        const fam = await prisma.product.findMany({
          where: { deletedAt: null, OR: [{ id: familyId }, { parentId: familyId }] },
          select: { id: true, sku: true },
        });
        for (const p of fam) ids.add(p.id);
        const famSkus = fam.map((p) => p.sku).filter(Boolean);
        // memberships touching this family (by pool product OR by parent SKU)
        const memberships = await prisma.sharedListingMembership.findMany({
          where: {
            status: 'ACTIVE',
            OR: [
              { productId: { in: [...ids] } },
              ...(famSkus.length ? [{ parentSku: { in: famSkus } }] : []),
              // FFT-I2 — SKU join: membership SKUs ARE pool child SKUs (post-
              // relabel), so the cluster survives even when productId links
              // are lost (196 estate-wide nulls collapsed the family file to
              // ONE group on 2026-07-20 — never again by construction).
              ...(famSkus.length ? [{ sku: { in: famSkus } }] : []),
            ],
          },
          select: { parentSku: true, productId: true },
        });
        if (memberships.length > 0) {
          const linkedProductIds = [...new Set(memberships.map((m) => m.productId).filter((v): v is string => !!v))];
          // Transitive hop: the pool products' OTHER memberships name the rest
          // of the sibling listings — so entering the cluster from ANY listing
          // loads the whole cluster, not just the pool + itself.
          const clusterMemberships = linkedProductIds.length
            ? await prisma.sharedListingMembership.findMany({
                where: { status: 'ACTIVE', productId: { in: linkedProductIds } },
                select: { parentSku: true },
              })
            : [];
          const parentSkus = [...new Set([
            ...memberships.map((m) => m.parentSku),
            ...clusterMemberships.map((m) => m.parentSku),
          ].filter(Boolean))];
          const cluster = await prisma.product.findMany({
            where: {
              deletedAt: null,
              OR: [
                { sku: { in: parentSkus } },                // sibling shared parents
                { id: { in: linkedProductIds } },           // pool products
                { parentId: { in: linkedProductIds } },     // (defensive) their children
              ],
            },
            select: { id: true, parentId: true },
          });
          for (const p of cluster) {
            ids.add(p.id);
            if (p.parentId) ids.add(p.parentId); // pull the pool family's parent too
          }
          // one more hop: children of any parent added above
          const parents = [...ids];
          const kids = await prisma.product.findMany({
            where: { deletedAt: null, parentId: { in: parents } },
            select: { id: true },
          });
          for (const k of kids) ids.add(k.id);
        }

        // Incident #15 — UNPUBLISHED extra-listing shells (no memberships yet)
        // are cluster-linked via categoryAttributes.ebayClusterParent, stamped
        // at save time. Without this, a freshly imported listing family
        // vanished from the file on reload until its first successful publish
        // ("my changes are lost"). Two directions:
        // (a) reverse: entering FROM a shell pulls its pool family in;
        // (b) forward: the pool family pulls its linked shells in.
        try {
          const entry = await prisma.product.findFirst({
            where: { id: familyId },
            select: { categoryAttributes: true },
          });
          const entryCluster = entry?.categoryAttributes && typeof entry.categoryAttributes === 'object'
            ? String((entry.categoryAttributes as Record<string, unknown>).ebayClusterParent ?? '')
            : '';
          if (entryCluster) {
            const poolParent = await prisma.product.findFirst({
              where: { sku: entryCluster, deletedAt: null },
              select: { id: true, sku: true },
            });
            if (poolParent) {
              ids.add(poolParent.id);
              famSkus.push(poolParent.sku);
              const poolKids = await prisma.product.findMany({
                where: { parentId: poolParent.id, deletedAt: null },
                select: { id: true },
              });
              for (const k of poolKids) ids.add(k.id);
            }
          }
          const famSkuSet = new Set(famSkus);
          const shells = await prisma.product.findMany({
            where: { deletedAt: null, productType: 'EBAY_LISTING_SHELL' },
            select: { id: true, categoryAttributes: true },
          });
          for (const sh of shells) {
            const cp = sh.categoryAttributes && typeof sh.categoryAttributes === 'object'
              ? String((sh.categoryAttributes as Record<string, unknown>).ebayClusterParent ?? '')
              : '';
            if (cp && famSkuSet.has(cp)) ids.add(sh.id);
          }
        } catch (err) {
          request.log.warn(err, 'ebay/flat-file/rows: shell cluster expansion failed (non-fatal)');
        }
        familyIdSet = [...ids];
      }

      const productsUnfiltered = await prisma.product.findMany({
        where: {
          deletedAt: null,
          // EV.5 — a family must load the parent AND its variant children
          // so the bulk editor shows every variation (price/qty come from
          // their eBay ChannelListings, which the cockpit matrix writes).
          // Scoped-view: when not drilling into a family, apply scope filter
          // (listed = family-coherent eBay channel filter; all = whole catalog).
          ...(familyIdSet
            ? { id: { in: familyIdSet } }
            : buildListingScopeWhere({ channel: 'EBAY', marketplace, scope })),
        },
        include: {
          channelListings: {
            where: { channel: 'EBAY' },
          },
          images: {
            where: NOT_STORE_PHOTO,
            select: { url: true, sortOrder: true, type: true },
            orderBy: { sortOrder: 'asc' },
          },
        },
        orderBy: { sku: 'asc' },
      });

      // Incident #12 — per-market FILE EXCLUSION: rows the operator deleted
      // from this market's file stay gone (products with no eBay listing had
      // nothing else to remove and resurrected on every reload). JS-side
      // filter: SQL NOT on a JSON path silently drops NULL categoryAttributes
      // rows under three-valued logic. Saving the SKU again clears the stamp.
      // marketplace can legitimately be absent (scope=all whole-catalog view) —
      // exclusion is per-market, so with no market in play nothing is hidden.
      const mktKey = (marketplace ?? '').toUpperCase()
      const products = !mktKey ? productsUnfiltered : productsUnfiltered.filter((p) => {
        const attrs = p.categoryAttributes as Record<string, unknown> | null
        const excl = attrs && typeof attrs === 'object' ? (attrs as { ebayFileExcluded?: Record<string, unknown> }).ebayFileExcluded : undefined
        return !(excl && excl[mktKey] === true)
      })


      // FFP.1 — deterministic listing order: the ACTIVE market's listing first,
      // then most-recently-updated. Both buildFlatRow's shared-field source
      // (listings[0]) and the snapshot overlay below depend on element order;
      // without this, [0] is arbitrary DB row order and a reload can serve a
      // stale snapshot / stale content from a different market than the one
      // the operator saved on.
      {
        const activeRegion = marketplace ? (marketplace === 'UK' ? 'GB' : marketplace) : undefined;
        const ts = (l: { updatedAt?: Date | string | null }) =>
          l?.updatedAt ? new Date(l.updatedAt).getTime() : 0;
        for (const p of products) {
          (p.channelListings as Array<{ region?: string | null; updatedAt?: Date | null }>).sort((a, b) => {
            const aActive = activeRegion && a?.region === activeRegion ? 1 : 0;
            const bActive = activeRegion && b?.region === activeRegion ? 1 : 0;
            if (aActive !== bActive) return bActive - aActive;
            return ts(b) - ts(a);
          });
        }
      }

      // P4 — image inheritance: build a parent-images lookup for child products.
      const imagesByProductId = new Map(products.map((p) => [p.id, p.images ?? []]))
      const rows = products.map((p) => {
        const parentImages = p.parentId ? (imagesByProductId.get(p.parentId) ?? []) : undefined
        // Market-scoped: the aspect columns must come from the market being
        // viewed, not from whichever eBay listing sorts first.
        return buildFlatRow(p as Parameters<typeof buildFlatRow>[0], { parentImages, marketplace })
      });

      // P1a — fill parent_sku for each child row (buildFlatRow leaves it '').
      // products and rows are parallel arrays (same index); build a sku lookup
      // from the loaded set, then write row.parent_sku where parentId is set.
      // P3 — also resolve parents that fall outside the family-scoped result
      // set (e.g. re-parented or shared children whose parent wasn't loaded).
      {
        const skuById = new Map(products.map((p) => [p.id, p.sku]));

        // Collect any parentId references not already covered by the loaded set.
        const missingParentIds = [
          ...new Set(
            products
              .filter((p) => p.parentId && !skuById.has(p.parentId))
              .map((p) => p.parentId as string)
          ),
        ];

        if (missingParentIds.length > 0) {
          const extraParents = await prisma.product.findMany({
            where: { id: { in: missingParentIds }, deletedAt: null },
            select: { id: true, sku: true },
          });
          for (const ep of extraParents) {
            skuById.set(ep.id, ep.sku);
          }
        }

        for (let i = 0; i < rows.length; i++) {
          const p = products[i];
          if (p.parentId) {
            rows[i].parent_sku = skuById.get(p.parentId) ?? '';
          }
        }
      }

      // Propagate ebay_item_id to new variants that haven't been pushed yet.
      // All variants in a variation group share the same eBay listing ID once
      // the group is live. When a new size/colour is added (never pushed), its
      // ebay_item_id is empty — fill it from a sibling that already has one so
      // operators can see the family membership at a glance.
      const familyItemId = new Map<string, string>()
      for (const row of rows) {
        const fk = String(row.platformProductId ?? row._productId ?? '')
        const id = String(row.ebay_item_id ?? '').trim()
        if (id && !familyItemId.has(fk)) familyItemId.set(fk, id)
      }
      for (const row of rows) {
        if (!String(row.ebay_item_id ?? '').trim()) {
          const fk = String(row.platformProductId ?? row._productId ?? '')
          const inherited = familyItemId.get(fk)
          if (inherited) row.ebay_item_id = inherited
        }
      }

      // P4 — snapshot overlay: user-entered values survive reload verbatim.
      // Runs AFTER P1a/P3 parent_sku fill + ebay_item_id propagation so the
      // snapshot is the final authority on user-entered content (parentage,
      // parent_sku, title, description, category, aspects, images, policies …)
      // while live/system fields (per-market price/qty/item_id/status, sku,
      // sync_status, platformProductId, _isParent) keep their DB-derived values.
      // FFP.1 — pick the first listing that actually HAS a snapshot (the sort
      // above puts the active market first, then freshest — so the active
      // market's snapshot wins, and pre-existing saves that landed on another
      // market's listing still round-trip instead of silently reverting).
      for (let i = 0; i < rows.length; i++) {
        const listings = (((products[i] as any)?.channelListings ?? []) as Array<Record<string, any>>);
        // Audit #10 (2026-07-19): with an active market, ONLY that market's
        // snapshot may overlay — the freshest-other-market fallback bled DE
        // content onto the IT file (and a subsequent save stamped it there).
        const activeRegion = marketplace ? (marketplace === 'UK' ? 'GB' : marketplace) : null;
        const snapListing = listings.find(
          (l) => l?.flatFileSnapshot && typeof l.flatFileSnapshot === 'object'
            && Object.keys(l.flatFileSnapshot as Record<string, unknown>).length > 0
            && (!activeRegion || l.region === activeRegion),
        );
        if (!snapListing) continue;
        rows[i] = applyEbayFlatFileSnapshot(
          rows[i] as Record<string, unknown>,
          snapListing.flatFileSnapshot as Record<string, unknown>,
        );

        // FFP.1 — typed price wins (snapshot); when the live DB price diverges
        // (repricer/external), attach a `_live_price_{mp}` hint so the grid can
        // show both. `_`-prefixed → internal-only, stripped from future snapshots.
        for (const mp of MARKETS) {
          const p = mp.toLowerCase();
          const region = mp === 'UK' ? 'GB' : mp;
          const listing = listings.find((l) => l?.region === region);
          const live = listing?.price != null ? Number(listing.price) : null;
          const shown = (rows[i] as Record<string, unknown>)[`${p}_price`];
          if (live != null && shown != null && shown !== '' && Number(shown) !== live) {
            (rows[i] as Record<string, unknown>)[`_live_price_${p}`] = live;
          }
        }
      }

      // Shared-SKU management: append a row for each shared child under every parent listing it belongs to.
      try {
        const parentRows = rows.filter(r => (r as Record<string, unknown>)._isParent === true)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sharedRows = await loadSharedMembershipRows(prisma as any, parentRows, rows)
        rows.push(...sharedRows)
      } catch (err) {
        request.log.error(err, 'ebay/flat-file/rows: shared membership synthesis failed (non-fatal)')
      }

      // Incident #15 — PLANNED children of unpublished extra listings. Saved
      // into the shell's CL flatFileSnapshot at save time; synthesized here on
      // load until the listing goes live (then memberships take precedence).
      // These are REAL, editable, pushable rows — the durable home that makes
      // "my changes are lost" structurally impossible for imported families.
      try {
        const mpKey = (marketplace ?? 'IT').toUpperCase()
        const regionKey = mpKey === 'UK' ? 'GB' : mpKey
        const shellParents = products.filter((pr) => (pr as { productType?: string }).productType === 'EBAY_LISTING_SHELL')
        if (shellParents.length > 0) {
          const shellSkus = shellParents.map((pr) => pr.sku).filter(Boolean) as string[]
          const liveParents = await prisma.sharedListingMembership.findMany({
            where: { marketplace: mpKey, parentSku: { in: shellSkus } },
            select: { parentSku: true },
          })
          const liveSet = new Set(liveParents.map((m) => m.parentSku))
          const existingRowKey = new Set(rows.map((r) => `${String((r as Record<string, unknown>).parent_sku ?? '')}::${String((r as Record<string, unknown>).sku ?? '')}`))
          const poolIdBySku = new Map(products.filter((pp) => pp.sku).map((pp) => [pp.sku as string, pp.id]))
          for (const shell of shellParents) {
            if (!shell.sku || liveSet.has(shell.sku)) continue
            const cl = (shell.channelListings ?? []).find((c: { region?: string | null }) => c.region === regionKey)
            const snap = cl?.flatFileSnapshot && typeof cl.flatFileSnapshot === 'object'
              ? (cl.flatFileSnapshot as Record<string, unknown>)
              : null
            const planned = Array.isArray(snap?._plannedChildren) ? (snap!._plannedChildren as Array<Record<string, unknown>>) : []
            for (const ch of planned) {
              const csku = String(ch.sku ?? '').trim()
              if (!csku || existingRowKey.has(`${shell.sku}::${csku}`)) continue
              const plannedRow: Record<string, unknown> = {
                ...ch,
                _rowId: `planned::${shell.sku}::${csku}`,
                // Incident #22 — pool linkage: the planned SKU is an existing
                // pool product; its id powers qty resolution (capToFbm) and
                // membership writeback at creation.
                _productId: poolIdBySku.get(csku),
                _isParent: false,
                parentage: 'child',
                parent_sku: shell.sku,
                platformProductId: shell.id,
              }
              // Incident #22 — stale ItemIDs captured while a since-deleted
              // listing was briefly live must NOT ride planned rows: a numeric
              // it_item_id flips the Lane-A discriminator and routes the family
              // into the Inventory lane (which cannot create at qty 0).
              for (const key of Object.keys(plannedRow)) {
                if (/^[a-z]{2}_item_id$/.test(key) || key === 'ebay_item_id') delete plannedRow[key]
                if (/^[a-z]{2}_status$/.test(key)) delete plannedRow[key]
              }
              rows.push(plannedRow)
              existingRowKey.add(`${shell.sku}::${csku}`)
            }
          }
        }
      } catch (err) {
        request.log.warn(err, 'ebay/flat-file/rows: planned-children synthesis failed (non-fatal)')
      }

      // Incident #20 (approved) — fold legacy language-twin aspect keys into
      // the localized canonical columns on EVERY outgoing row. The ghost
      // Color ⚠ / Size ⚠ twins disappear (their data lives in Colore/Taglia),
      // and the next save persists rows canonicalized — snapshots self-heal.
      try {
        let foldedTotal = 0
        // Market-scoped: language folding is only correct where the canonical
        // language matches the market (a DE row must never be Italianized).
        for (const r of rows) foldedTotal += canonicalizeRowAspects(r as Record<string, unknown>, marketplace)
        if (foldedTotal > 0) request.log.info({ foldedTotal }, 'ebay/flat-file/rows: legacy aspect keys folded to localized canonicals')
      } catch (err) {
        request.log.warn(err, 'ebay/flat-file/rows: aspect canonicalization failed (non-fatal)')
      }

      // ── IMAGE MANAGER = SINGLE SOURCE OF TRUTH (operator architecture) ────
      // Images are managed ONLY in the Image Manager; the grid manages DATA.
      // The image_1..6 columns are therefore a LIVE MIRROR of curation: when a
      // family has curated ListingImage rows, every outgoing row's image links
      // are rewritten from them (parent row = the Default/cover bucket, child
      // rows = their colour's curated set). This kills the stale-links class:
      // a row saved or pushed after any detail edit carries the CURATED urls,
      // never links frozen at listing time — so editing product data can no
      // longer replay old images. Families with no curation keep today's
      // derivation (nothing invented, nothing hidden).
      try {
        const { axisValueOfRow } = await import('../services/ebay-variation-push.service.js')
        const rowPids = [...new Set(rows.map((r) => String((r as Record<string, unknown>)._productId ?? '')).filter(Boolean))]
        if (rowPids.length > 0) {
          const prods = await prisma.product.findMany({
            where: { id: { in: rowPids } }, select: { id: true, parentId: true },
          })
          const parentOf = new Map(prods.map((p) => [p.id, p.parentId ?? p.id]))
          const familyIds = [...new Set([...parentOf.values()])]
          const curated = await prisma.listingImage.findMany({
            where: { productId: { in: familyIds }, platform: 'EBAY', mediaType: 'IMAGE' },
            orderBy: { position: 'asc' },
            select: { productId: true, variantGroupKey: true, variantGroupValue: true, variationId: true, url: true },
          })
          // per family: shared/default bucket + per-value buckets (+ axis key)
          const fam = new Map<string, { shared: string[]; byValue: Map<string, string[]>; axis: string | null }>()
          for (const c of curated) {
            if (c.variationId) continue
            let f = fam.get(c.productId)
            if (!f) { f = { shared: [], byValue: new Map(), axis: null }; fam.set(c.productId, f) }
            if (!c.variantGroupKey) { f.shared.push(c.url); continue }
            f.axis = f.axis ?? c.variantGroupKey
            const k = String(c.variantGroupValue ?? '').toLowerCase()
            if (!k) continue
            f.byValue.set(k, [...(f.byValue.get(k) ?? []), c.url])
          }
          let mirrored = 0
          for (const r of rows) {
            const rec = r as Record<string, unknown>
            const pid = String(rec._productId ?? '')
            const famId = parentOf.get(pid)
            const f = famId ? fam.get(famId) : undefined
            if (!f) continue // no curation → leave the row's links untouched
            const isParent = rec._isParent === true || rec.parentage === 'parent' || rec.parentage === ''
            const urls = isParent
              ? f.shared
              : (f.axis ? f.byValue.get(axisValueOfRow(rec, f.axis)) ?? [] : [])
            if (urls.length === 0) continue
            for (let i = 1; i <= 6; i++) rec[`image_${i}`] = urls[i - 1] ?? ''
            mirrored++
          }
          if (mirrored > 0) request.log.info({ mirrored }, 'ebay/flat-file/rows: image columns mirrored from Image Manager curation')
        }
      } catch (err) {
        request.log.warn(err, 'ebay/flat-file/rows: image-mirror overlay failed (non-fatal)')
      }

      // FFT.4 — honest pending/failed outbound state per row.
      await stampPendingSync(prisma, rows as Array<Record<string, unknown>>, { channel: 'EBAY', marketplace })

      return reply.send({ rows });
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/rows failed');
      return reply
        .code(500)
        .send({ error: err instanceof Error ? err.message : 'Failed to load rows' });
    }
  });

  // ── GET /api/ebay/flat-file/category-schema ─────────────────────────
  // Returns rich aspect definitions for a category (all aspects: required,
  // recommended, optional). Cached in-memory for 24h.
  fastify.get<{
    Querystring: { categoryId: string; marketplace?: string }
  }>('/ebay/flat-file/category-schema', async (request, reply) => {
    const { categoryId, marketplace = 'EBAY_IT' } = request.query;

    if (!categoryId) {
      return reply.code(400).send({ error: 'categoryId is required' });
    }

    const cacheKey = `${marketplace}:${categoryId}`;
    const cached = schemaCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < SCHEMA_CACHE_TTL) {
      return reply.send(cached.data);
    }

    try {
      // FF-EN.2 — fetch aspects + the category's allowed conditions together.
      // EFX P4.5 — throwOnError: true so an eBay failure is DETECTABLE (the
      // old `false` returned [] and cached an empty schema for 24h); failures
      // now fall through to the durable stored copy below.
      const [richAspects, condPolicies] = await Promise.all([
        ebayCategoryService.getCategoryAspectsRich(categoryId, marketplace, {
          throwOnError: true,
        }),
        ebayCategoryService
          .getItemConditionPolicies(categoryId, marketplace)
          .catch(() => []),
      ]);

      // Map EbayAspectRich to column definitions the frontend can consume.
      // FF-EN.0 — any aspect eBay gives values for becomes a pick-or-type
      // combobox, not just SELECTION_ONLY ones. enumMode carries eBay's
      // aspectMode so the grid can suggest-only (FREE_TEXT) vs flag a
      // non-listed value (SELECTION_ONLY) — but typing a custom value is
      // always allowed.
      const aspects = richAspects.map((a) => {
        const isEnum = a.values.length > 0;
        const isNumber = a.dataType === 'NUMBER';
        const kind = isEnum ? 'enum' : isNumber ? 'number' : 'text';
        const enumMode: 'open' | 'strict' | undefined = isEnum
          ? a.mode === 'SELECTION_ONLY'
            ? 'strict'
            : 'open'
          : undefined;
        // BILINGUAL HEADER (operator decision): operators read English, but the
        // market's OWN name is what eBay receives — so show both, ENGLISH first
        // for readability with the market language in parens as the "this is
        // what gets sent" cue: "Color (Colore)", "Color (Farbe)" on DE.
        // (Was "Colore (Color)" — localized first.) When the two match, or on an
        // English market, show a single name rather than "Color (Color)".
        const localizedName = a.name;
        const englishName = a.englishName || '';
        const label = englishName && englishName.toLowerCase() !== localizedName.toLowerCase()
          ? `${englishName} (${localizedName})`
          : localizedName;
        return {
          // The id keeps the LOCALIZED name — it is the data contract for the
          // aspect_* row keys and must not move when the label flips.
          id: `aspect_${a.name.replace(/\s+/g, '_')}`,
          label,
          // Explicit names so no consumer has to parse the label string. The
          // axis/theme value we persist must stay the LOCALIZED one (S1) — with
          // the label order flipped, string-parsing would have silently started
          // returning English and re-broken that.
          localizedName,
          englishName: englishName || undefined,
          kind,
          options: isEnum ? a.values : undefined,
          enumMode,
          required: a.required || a.usage === 'REQUIRED',
          recommended: a.usage === 'RECOMMENDED',
          // guidance propagates eBay's usage level so the grid can shade low-priority fields
          guidance: (a.usage === 'REQUIRED' || a.usage === 'RECOMMENDED' || a.usage === 'OPTIONAL')
            ? a.usage : 'OPTIONAL',
          width: isEnum ? 140 : a.maxLength && a.maxLength > 50 ? 200 : 130,
          variantEligible: a.variantEligible,
        };
      });

      // FF-EN.2 — translate numeric conditionIds → Inventory enum strings so
      // the Condition column can narrow to this category's allowed set
      // (strict, but still overridable). Falls back to the static full list
      // on the client when empty.
      const conditions = condPolicies
        .map((c) => ({
          value: CONDITION_ID_TO_ENUM[c.conditionId] ?? '',
          label: c.conditionDescription || c.conditionId,
        }))
        .filter((c) => c.value);

      const result = { categoryId, marketplace, aspects, conditions };
      schemaCache.set(cacheKey, { data: result, ts: Date.now() });

      // EFX P4.5 — durable read-through copy. The CategorySchema model already
      // carries channel + marketplace + productType columns (Amazon populates
      // channel='AMAZON'), so eBay reuses them natively — productType holds the
      // eBay category id, no namespacing or migration needed. schemaVersion is
      // part of the unique key; eBay's taxonomy has no version id, so a fixed
      // 'live' keeps exactly one durable row per (marketplace, category) that
      // each successful fetch refreshes. Non-fatal: never blocks the response.
      try {
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        await prisma.categorySchema.upsert({
          where: {
            channel_marketplace_productType_schemaVersion: workspaceKey({
              channel: 'EBAY',
              marketplace,
              productType: categoryId,
              schemaVersion: 'live',
            }),
          },
          create: {
            channel: 'EBAY',
            marketplace,
            productType: categoryId,
            schemaVersion: 'live',
            schemaDefinition: { aspects, conditions } as object,
            expiresAt,
          },
          update: {
            schemaDefinition: { aspects, conditions } as object,
            fetchedAt: new Date(),
            expiresAt,
            isActive: true,
          },
        });
      } catch (e) {
        request.log.warn({ err: e }, 'ebay/flat-file/category-schema: durable upsert failed (non-fatal)');
      }

      return reply.send(result);
    } catch (err: unknown) {
      // EFX P4.5 — eBay unreachable: serve the durable stored copy (additive
      // staleSchema flag; the client shows a subtle hint and keeps every
      // column visible). Deliberately NOT written to the in-memory cache so
      // recovery is retried on the next request.
      try {
        const stored = await prisma.categorySchema.findFirst({
          where: { channel: 'EBAY', marketplace, productType: categoryId, isActive: true },
          orderBy: { fetchedAt: 'desc' },
        });
        if (stored) {
          const def = (stored.schemaDefinition ?? {}) as { aspects?: unknown[]; conditions?: unknown[] };
          request.log.warn({ categoryId, marketplace }, 'ebay/flat-file/category-schema: eBay fetch failed — serving stored copy');
          return reply.send({
            categoryId,
            marketplace,
            aspects: def.aspects ?? [],
            conditions: def.conditions ?? [],
            staleSchema: true,
          });
        }
      } catch (dbErr) {
        request.log.warn({ err: dbErr }, 'ebay/flat-file/category-schema: stored-copy read failed');
      }
      request.log.error(err, 'ebay/flat-file/category-schema failed');
      return reply
        .code(500)
        .send({ error: err instanceof Error ? err.message : 'Failed to fetch category schema' });
    }
  });

  // ── GET /api/ebay/flat-file/category-search ──────────────────────────
  // Search eBay categories by keyword.
  fastify.get<{
    Querystring: { q: string; marketplace?: string }
  }>('/ebay/flat-file/category-search', async (request, reply) => {
    const { q, marketplace = 'EBAY_IT' } = request.query;

    if (!q || q.trim().length < 2) {
      return reply.send({ categories: [] });
    }

    try {
      const items = await ebayCategoryService.searchCategories(
        marketplace,
        q.trim(),
        { throwOnError: false, limit: 15 },
      );

      const categories = items.map((item) => ({
        id: item.productType,
        name: item.displayName.split(' › ').pop() ?? item.displayName,
        path: item.displayName,
        matchScore: item.matchPercentage ?? 0,
      }));

      return reply.send({ categories });
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/category-search failed');
      return reply
        .code(500)
        .send({ error: err instanceof Error ? err.message : 'Category search failed' });
    }
  });

  // FFT.1 — save/push/publish share the FX 32 MB body limit: rows carry the full
  // 81-column snapshot, so real sheets breach Fastify's 1 MB default
  // (prod-confirmed HTTP 413). Declared here, above the first consumer.
  const FX_BODY_LIMIT = 32 * 1024 * 1024;

  // ── PATCH /api/ebay/flat-file/rows ──────────────────────────────────
  // Accept flat rows with market-prefixed fields. For each market,
  // find-or-create the ChannelListing and update it. Creates
  // OutboundSyncQueue entries when price or qty actually changes.
  fastify.patch<{
    Body: { rows: Array<Record<string, unknown>>; marketplace?: string }
  }>('/ebay/flat-file/rows', { bodyLimit: FX_BODY_LIMIT }, async (request, reply) => {
    const { rows } = request.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return reply.code(400).send({ error: 'rows must be a non-empty array' });
    }
    // Imported rows can carry boolean flags as text ('TRUE') — the shared
    // family keys + membership gating below check `=== true` strictly.
    normalizeEbaySharedFlags(rows as Array<Record<string, unknown>>);

    // FFP.1 — the ACTIVE market of the per-market file this save came from.
    // Content fields (title/description) + the flatFileSnapshot are scoped to
    // THIS market's listing; other markets in the loop only receive their own
    // per-market columns (price/qty/item_id/status). Absent (legacy callers) →
    // the pre-FFP behavior is preserved unchanged.
    const activeMpRaw = (request.body.marketplace ?? '').toUpperCase();
    const activeMp = (MARKETS as readonly string[]).includes(activeMpRaw)
      ? (activeMpRaw as Market)
      : undefined;

    let saved = 0;          // rows that produced at least one ChannelListing write
    let processed = 0;      // rows iterated (legacy `saved` semantics)
    let contentOnly = 0;    // rows persisted via the snapshot-only fallback
    // FFT.1 (Z3) — a row that doesn't persist must NEVER vanish from the
    // response accounting: every skip lands here and the client keeps the row
    // dirty + draft-protected (battery check E-ACCT-DELETED-SKU).
    const rowErrors: Array<{ sku: string; rowId?: string; error: string }> = [];
    // Verified ItemID re-link (operator can edit the Item ID cell). A typed ID
    // is NEVER written on trust: it is proven against eBay first and the write
    // covers BOTH stores (ChannelListing + SharedListingMembership), which is
    // what drifted apart in the VENTRA incident. Token is fetched lazily — only
    // a row that actually CHANGES an ItemID pays for it.
    let _relinkAuth: { oauthToken: string; connectionId: string } | null = null;
    const getRelinkAuth = async (): Promise<{ oauthToken: string; connectionId: string }> => {
      if (_relinkAuth) return _relinkAuth;
      // MAP.6 — DECLARED: no row in scope here names an account.
      const conn = await tryResolveConnection({ channel: 'EBAY', primary: true });
      if (!conn) throw new Error('No active eBay connection');
      _relinkAuth = { oauthToken: await ebayAuthService.getValidToken(conn.id), connectionId: conn.id };
      return _relinkAuth;
    };

    // FM Phase 1 — the flat-file save no longer writes the shared warehouse pool.
    // The old StockLevel/Product.totalStock write here was the AIRMESH clobber: a
    // per-market qty cell overwrote the whole pool on every save, wiping stock set
    // by imports and zeroing other channels. Stock is now owned ONLY by the /stock
    // page + imports. The per-listing ChannelListing.quantity write below is
    // unchanged (it still publishes the per-market listing quantity to eBay).

    try {
      // P1.2 — create/reparent PRE-PASS: persist any new products (and reparents) before the
      // ChannelListing loop so that newly-created rows are not silently skipped below.
      // Shared-SKU parents carry shared_sku_listing:true — derive their family keys so the
      // planner suppresses re-parents that must stay membership-managed.
      // P2.B1 — key shared families by ebayFamilyKey() so they MATCH the planner's
      // familyKeyOf (explicit rows key by sku, not product id), else suppression misses.
      const sharedFamilyKeys = new Set(
        rows
          .filter(r => (r as Record<string, unknown>).shared_sku_listing === true)
          .map(r => ebayFamilyKey(r as Parameters<typeof ebayFamilyKey>[0]))
          .filter(Boolean),
      );
      const createResult: CreateResult = await runEbayFlatFileCreates(prisma, rows, { sharedFamilyKeys });
      // Build a sku→productId map from the pre-pass so new rows can be resolved without a DB hit.
      const createdIdBySku = new Map<string, string>(
        createResult.idMap.map(e => [e.sku, e.productId]),
      );

      // Multi-listing incident fix (GALE 2026-07-17): the SAME SKU legitimately
      // appears under several shared listings in one save. Lane A
      // (ChannelListing) is one-per-(product, market) — ONLY the first
      // occurrence may write it; every extra occurrence is a Lane-B row whose
      // per-listing price/qty live on its SharedListingMembership (upserted
      // after this loop). Without this, each duplicate overwrote the same
      // ChannelListing and the LAST block's ItemID stomped the primary
      // listing's linkage (observed live: 20 child CLs flipped to ALT2's id).
      // Audit #1 (2026-07-19) — normalize aspect language ON WRITE: the
      // operator's latest edit (typed in EITHER spelling column) lands as the
      // localized canonical key before anything is persisted. Load-side
      // canonicalization previously DELETED an English-column edit whenever
      // the Italian twin re-derived a value from live data — the top cause of
      // "my values keep vanishing after a successful save".
      for (const row of rows) {
        try { canonicalizeRowAspects(row as Record<string, unknown>, activeMp) } catch { /* never blocks a save */ }
      }

      const laneASeen = new Map<string, number>();
      // sku → productId for EVERY Lane-A row this save touched (created OR
      // existing) — the client's Follow/Buffer capture needs ids for rows that
      // already existed as products (createResult.idMap only covers creates).
      const resolvedIds: Array<{ sku: string; productId: string }> = [];

      // Audit R2 — batched prefetch. The loop below used to run one
      // product.findFirst per id-less row and one channelListing.findFirst per
      // row × market (a 100-row save ≈ hundreds of sequential round-trips).
      // Two up-front findMany calls replace them; the loop reads the maps.
      const prefetchProductIds = new Set<string>(
        rows.map((r) => String((r as Record<string, unknown>)._productId ?? '')).filter(Boolean),
      );
      for (const id of createdIdBySku.values()) prefetchProductIds.add(id);
      const skusNeedingLookup = [...new Set(
        rows
          .filter((r) => !(r as Record<string, unknown>)._productId && String((r as Record<string, unknown>).sku ?? '').trim())
          .map((r) => String((r as Record<string, unknown>).sku).trim())
          .filter((sk) => !createdIdBySku.has(sk)),
      )];
      if (skusNeedingLookup.length > 0) {
        const found = await prisma.product.findMany({
          where: { sku: { in: skusNeedingLookup }, deletedAt: null },
          select: { id: true, sku: true },
        });
        for (const pr of found) prefetchProductIds.add(pr.id);
        var productIdBySkuPrefetch = new Map(found.map((pr) => [pr.sku, pr.id]));
      } else {
        var productIdBySkuPrefetch = new Map<string, string>();
      }
      const prefetchedCls = prefetchProductIds.size > 0
        ? await prisma.channelListing.findMany({
            where: { productId: { in: [...prefetchProductIds] }, channel: 'EBAY' },
            select: { id: true, price: true, quantity: true, platformAttributes: true, externalListingId: true, productId: true, region: true,
              listingStatus: true, isPublished: true, channelConnectionId: true, aliasKey: true },
          })
        : [];
      const clByProductRegion = new Map(prefetchedCls.map((cl) => [`${cl.productId}::${cl.region}`, cl]));

      for (const row of rows) {
        const sku = row.sku as string;
        if (!sku) continue;

        // Synthesized shared-membership rows are Lane-B VIEW rows — edits on
        // them persist via the membership upsert below, never via ChannelListing.
        if ((row as Record<string, unknown>)._shared === true) { processed++; continue; }
        const occurrence = (laneASeen.get(sku) ?? 0) + 1;
        laneASeen.set(sku, occurrence);
        if (occurrence > 1) {
          processed++;
          request.log.info({ sku, occurrence }, 'ebay/flat-file/rows: extra shared occurrence — Lane-B only (no ChannelListing write)');
          continue;
        }

        // Resolve productId — check pre-pass results before falling back to DB lookup.
        let productId = (row._productId as string) ?? '';
        if (!productId) {
          const createdId = createdIdBySku.get(sku);
          if (createdId) {
            productId = createdId;
          } else {
            const prefetched = productIdBySkuPrefetch.get(sku);
            if (prefetched) {
              productId = prefetched;
            } else {
              // FFT.1 — the proven silent-loss hole: the row was neither saved
              // nor reported (typical cause: the SKU belongs to a soft-deleted
              // product, so the create pre-pass P2002-recovery resolves nothing
              // and this lookup, filtered deletedAt:null, misses too). Name it.
              const deletedTwin = await prisma.product.findFirst({
                where: { sku, deletedAt: { not: null } },
                select: { id: true },
              });
              rowErrors.push({
                sku,
                rowId: String((row as Record<string, unknown>)._rowId ?? '') || undefined,
                error: deletedTwin
                  ? 'SKU belongs to a DELETED product — restore it from /products (deleted filter) or use a different SKU. Row NOT saved.'
                  : 'No product exists for this SKU and it could not be created. Row NOT saved.',
              });
              request.log.warn({ sku }, 'ebay/flat-file/rows PATCH: product not found — row reported unsaved');
              continue;
            }
          }
        }

        resolvedIds.push({ sku, productId });

        const sharedPacked = packSharedFields(row);

        // P4 — build snapshot payload once per row: persist the full entered row
        // (minus internal _ fields) so the saved version survives reload verbatim.
        // Mirrors Amazon's flatFileSnapshot: Object.fromEntries(entries.filter no _).
        const flatFileSnapshot = Object.fromEntries(
          Object.entries(row).filter(([k]) => !k.startsWith('_')),
        );

        // Process each market
        let rowListingWrites = 0;
        const writtenMps = new Set<Market>();
        for (const mp of MARKETS) {
          const prefix = mp.toLowerCase() as Lowercase<Market>;
          // Audit #12 (2026-07-19): Number('') === 0 — a blank-string cell
          // must mean "no change", never "set price/qty to 0" (a stray blank
          // qty cell was ZEROING live listings).
          const numOrNull = (v: unknown) => (v == null || String(v).trim() === '' ? null : Number(v));
          // "25,90" is 25.90: Number() made it "not a number".
          const newPrice = parseLocaleNumber(row[`${prefix}_price`]);
          const newQty = numOrNull(row[`${prefix}_qty`]);
          const itemId = (row[`${prefix}_item_id`] as string | null) ?? null;
          const status = (row[`${prefix}_status`] as string | null) ?? null;

          // Skip if no market-specific data provided at all
          if (newPrice == null && newQty == null && !itemId && !status) continue;

          const region = mp === 'UK' ? 'GB' : mp;
          const channelMarket = toChannelMarket(mp);

          // Find existing listing — served from the batched prefetch (audit R2);
          // fields match the old per-row findFirst exactly.
          const existing = clByProductRegion.get(`${productId}::${region}`) ?? null;

          // ── VERIFIED ItemID RE-LINK ────────────────────────────────────────
          // The Item ID cell is editable, but CHANGING an established link is
          // the dangerous case: point a family at the wrong listing and the
          // next push overwrites someone else's item. So a change is routed
          // through eBay verification instead of the plain write below, and a
          // refusal is REPORTED on the row (never silently discarded — which is
          // exactly what the old shared_sku_listing suppression did).
          // Scope is deliberately narrow: only an ItemID that REPLACES an
          // existing one. First-time linking keeps its legacy path untouched.
          const storedItemId = existing?.externalListingId ?? null;
          const isRelink = !!itemId && !!storedItemId && itemId !== storedItemId;
          let relinkHandled = false;
          if (isRelink) {
            relinkHandled = true; // never fall through to the unverified write
            const rowId = String((row as Record<string, unknown>)._rowId ?? '') || undefined;
            const isParentRow =
              Boolean((row as Record<string, unknown>)._isParent) ||
              String((row as Record<string, unknown>).parentage ?? '') === 'parent';
            if (!isParentRow) {
              rowErrors.push({ sku, rowId, error: `${mp} Item ID belongs to the family parent row — change it there. Not applied.` });
            } else {
              try {
                const relink = await relinkEbayItemId(
                  prisma,
                  { parentSku: sku, marketplace: mp, itemId, apply: true },
                  await getRelinkAuth(),
                );
                if (!relink.applied) {
                  rowErrors.push({ sku, rowId, error: `${mp} Item ID ${itemId} NOT applied (${relink.verdict}): ${relink.reason}` });
                } else {
                  request.log.info({ sku, mp, itemId, changes: relink.changes }, 'ebay/flat-file: verified ItemID re-link applied');
                }
              } catch (err) {
                rowErrors.push({
                  sku, rowId,
                  error: `${mp} Item ID ${itemId} NOT applied — verification failed: ${err instanceof Error ? err.message : String(err)}`,
                });
              }
            }
          }

          const oldPrice = existing?.price?.toNumber() ?? null;
          const oldQty = existing?.quantity ?? null;

          // FFP.1 — content + snapshot belong to the active market's file.
          // Legacy callers (no marketplace in body) keep writing them everywhere.
          const isActiveMp = !activeMp || mp === activeMp;

          // EFX P9e — subtitle is per-market. sharedPacked.platformAttributes
          // carries the ACTIVE market's subtitle; writing it to every market
          // would bleed one site's subtitle onto all others (the DB was shared
          // while the snapshot made it LOOK per-market). Split subtitle out:
          // only the active market gets the edited value; every other market
          // keeps its OWN existing subtitle (preserve; blank for a new listing).
          // Audit #7 (2026-07-19): a save that touches another market's
          // price/qty must NOT stamp the ACTIVE market's content (aspects,
          // category, images, policies) onto that market's listing. Non-active
          // markets keep their platformAttributes VERBATIM; only genuinely
          // new listings (no existing attributes) seed from the active market.
          const existingAttrs = (existing?.platformAttributes ?? null) as Record<string, unknown> | null;
          // VTR step 0b — the row wins on its own fields; every other key on the listing (offer ids, variation setup,
          // publish receipts) survives the save.
          const marketPlatformAttributes = isActiveMp
            ? flatFileListingAttributes(existingAttrs, sharedPacked.platformAttributes as Record<string, unknown>)
            : (existingAttrs && Object.keys(existingAttrs).length > 0
                ? existingAttrs
                : sharedPacked.platformAttributes);

          const listingData = {
            ...(isActiveMp
              ? { title: sharedPacked.title, description: sharedPacked.description }
              : {}),
            quantity: newQty ?? undefined,
            // externalListingId + listingStatus are SERVER-ASSIGNED at publish time
            // (eBay hands back the ItemID). NEVER clobber them from the often-empty
            // grid columns on save — only write when the row carries a real value,
            // otherwise preserve exactly what the publish write-back stored. This is
            // the fix for "the Item ID / status vanishes every time I reload".
            // Multi-listing hardening: once a listing linkage EXISTS, a shared
            // row carrying a DIFFERENT ItemID must not flip it — the extra
            // listing's identity lives on its SharedListingMembership, and the
            // established Lane-A linkage is the primary listing's (row-order
            // independent complement to the first-occurrence dedupe above).
            ...(itemId && !relinkHandled &&
            !(Boolean((row as Record<string, unknown>).shared_sku_listing) &&
              existing?.externalListingId &&
              existing.externalListingId !== itemId)
              ? { externalListingId: itemId }
              : {}),
            ...(status ? { listingStatus: status, offerActive: status === 'ACTIVE' } : {}),
            platformAttributes: marketPlatformAttributes as typeof sharedPacked.platformAttributes,
            // FCF.4 — eBay is merchant-fulfilled: mark fulfillment on THIS
            // listing (per channel×marketplace), not on the shared product.
            fulfillmentMethod: 'FBM' as const,
            updatedAt: new Date(),
            // P4 — persist entered row verbatim for lossless round-trip so
            // parentage/parent_sku and all user-entered fields survive reload
            // even if DB derivation or backend state changes. FFP.1 — scoped
            // to the active market's listing (each market file round-trips its
            // own saved state).
            ...(isActiveMp
              ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
                { flatFileSnapshot: flatFileSnapshot as any }
              : {}),
          };

          let listingId: string;
          // Step 7 — a still-draft (a Nexus draft never published) is not on eBay: this save queues nothing for it.
          let stillDraft = false;

          // Step 7 — a row carrying an eBay ItemID that creates the listing, or reaches a still-draft, records a
          // listing eBay already has: through the one live-listing rule, on the listing's own account (the primary
          // eBay account for a new row), published, and a still-draft loses the pause that kept it inert. Any
          // other existing row keeps the plain save below, so a live row's status and pause stay its own.
          const liveItemId = (listingData as { externalListingId?: string }).externalListingId;
          if (liveItemId && (!existing || isStillDraftListing(existing))) {
            const { externalListingId: _itemId, listingStatus: _status, ...liveFields } = listingData as Record<string, unknown>;
            try {
              const accountId = existing?.channelConnectionId ?? (await tryResolveConnection({ channel: 'EBAY', primary: true }))?.id;
              const [recorded] = await recordLiveListingsInTransaction({
                channel: 'EBAY', market: mp, accountId: accountId as string, aliasKey: existing?.aliasKey ?? '',
                rows: [{ productId, listingStatus: status ?? 'ACTIVE', externalListingId: liveItemId, fields: liveFields }],
              }, 'ebay-flat-file');
              listingId = recorded.id;
            } catch (err) {
              if (!(err instanceof LiveListingError)) throw err;
              rowErrors.push({ sku, rowId: String((row as Record<string, unknown>)._rowId ?? '') || undefined, error: `${mp}: ${err.message} Not saved.` });
              continue;
            }
            rowListingWrites++;
            writtenMps.add(mp);
          } else if (existing) {
            await prisma.channelListing.update({
              where: { id: existing.id },
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              data: listingData as any,
            });
            listingId = existing.id;
            stillDraft = isStillDraftListing({ ...existing, listingStatus: (listingData as { listingStatus?: string }).listingStatus ?? existing.listingStatus });
            rowListingWrites++;
            writtenMps.add(mp);
          } else {
            const created = await prisma.channelListing.create({
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              data: {
                productId,
                channel: 'EBAY',
                channelMarket,
                region,
                marketplace: mp,
                ...listingData,
              } as any,
            });
            listingId = created.id;
            rowListingWrites++;
            writtenMps.add(mp);
          }

          // Create OutboundSyncQueue entries only when price or qty actually changed — and never for a still-draft.
          const priceChanged = newPrice != null && oldPrice !== newPrice;
          const qtyChanged = newQty != null && oldQty !== newQty;

          // The typed price is the listing's own price, through the ONE price door: floor, ceiling, history, 30 seconds
          // to undo and one row to send. It was a raw write that kept "follows the master", so the next change of the
          // master price took it away again, and a row of its own that waited for nobody.
          if (priceChanged) {
            const [written] = (await writeChannelPrices({
              targets: [{ listingId, price: newPrice, unguardedReason: 'flat-file-import' }], actor: sessionActor(request) ?? 'ebay-flat-file', source: 'MANUAL_OVERRIDE', reason: 'eBay flat file',
            })).results;
            if (written?.outcome === 'refused') rowErrors.push({ sku, rowId: String((row as Record<string, unknown>)._rowId ?? '') || undefined, error: `${mp}: ${written.reason}` });
          }

          if (qtyChanged && !stillDraft) {
            const qRow = await createOutboundRow(prisma, {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              data: {
                channelListingId: listingId,
                targetChannel: 'EBAY' as any,
                targetRegion: region,
                syncStatus: 'PENDING' as any,
                syncType: 'QUANTITY_UPDATE',
                holdUntil: null,
                payload: { quantity: newQty },
              } as any,
              select: { id: true, productId: true, syncType: true, holdUntil: true },
            });
            void fireOutboundJobs([qRow], { source: 'EBAY_FLAT_FILE_SAVE' })
          }

          // Content auto-publish: title/description changes
          void enqueueContentSyncIfEnabled([listingId])

          // ES.2 — emit FLAT_FILE_IMPORTED event for this product × market.
          void productEventService.emit({
            aggregateId: productId,
            aggregateType: 'Product',
            eventType: 'FLAT_FILE_IMPORTED',
            data: {
              channel: 'EBAY',
              marketplace: mp,
              region,
              channelListingId: listingId,
              ...(priceChanged ? { price: newPrice } : {}),
              ...(qtyChanged ? { quantity: newQty } : {}),
            },
            metadata: {
              source: 'FLAT_FILE_IMPORT',
              flatFileType: 'EBAY_FLAT_FILE',
            },
          })
        }

        // ── FFP.1 — content-only save fallback ───────────────────────
        // THE reload-revert fix: when no market column carried price/qty/
        // item_id/status (a pure content edit: title, aspects, category,
        // parentage, policies …) the loop above wrote NOTHING — yet the old
        // code still counted the row as "saved". Persist the snapshot (and
        // content fields) to the ACTIVE market's listing so the edit
        // round-trips; create a DRAFT listing when the market has none yet.
        if (activeMp && !writtenMps.has(activeMp)) {
          const region = activeMp === 'UK' ? 'GB' : activeMp;
          const existing = await prisma.channelListing.findFirst({
            where: { productId, channel: 'EBAY', region },
            select: { id: true, title: true, description: true, platformAttributes: true },
          });
          if (existing) {
            await prisma.channelListing.update({
              where: { id: existing.id },
              data: {
                title: sharedPacked.title,
                description: sharedPacked.description,
                platformAttributes: flatFileListingAttributes(existing.platformAttributes, sharedPacked.platformAttributes as Record<string, unknown>) as Prisma.InputJsonValue,
                updatedAt: new Date(),
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                flatFileSnapshot: flatFileSnapshot as any,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              } as any,
            });
            // Content auto-publish only when the content actually changed —
            // a snapshot-only save (aspects, parentage …) must not enqueue.
            if (
              (sharedPacked.title ?? '') !== (existing.title ?? '') ||
              (sharedPacked.description ?? '') !== (existing.description ?? '')
            ) {
              void enqueueContentSyncIfEnabled([existing.id]);
            }
          } else {
            await prisma.channelListing.create({
              data: {
                productId,
                channel: 'EBAY',
                channelMarket: toChannelMarket(activeMp),
                region,
                marketplace: activeMp,
                listingStatus: 'DRAFT',
                fulfillmentMethod: 'FBM',
                title: sharedPacked.title,
                description: sharedPacked.description,
                platformAttributes: sharedPacked.platformAttributes,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                flatFileSnapshot: flatFileSnapshot as any,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              } as any,
            });
          }
          contentOnly++;
          rowListingWrites++;
        }

        // FM Phase 1 — StockLevel / Product.totalStock write REMOVED here (see the
        // note above where primaryLocation used to be resolved). A flat-file save
        // must never move the shared warehouse pool. The per-market
        // ChannelListing.quantity write above already publishes the listing
        // quantity to eBay; the pool stays owned by /stock + imports.

        // P1 — brand write-back: if operator typed a brand in the flat-file, persist to Product.brand
        const brandOverride = ((row.brand as string | undefined) ?? '').trim()
        // P2 — variation_theme save: persist axis names back to Product.variationTheme
        const variationThemeOverride = ((row.variation_theme as string | undefined) ?? '').trim()
        // OPERATOR CONTROL — a theme must be CLEARABLE. `''` is falsy, so an
        // emptied cell fell through this guard and the write below: the operator
        // deleted the Variation Theme, saved, and the old theme came back on the
        // next load with no way to un-declare it. "Field absent from the payload"
        // and "field present and deliberately emptied" are different intents.
        const themeCleared = Object.prototype.hasOwnProperty.call(row, 'variation_theme')
          && variationThemeOverride === ''
        if (brandOverride || variationThemeOverride || themeCleared) {
          await prisma.product.update({
            where: { id: productId },
            data: {
              ...(brandOverride ? { brand: brandOverride } : {}),
              // EFX D6 — when the theme is (re)saved, reconcile the derived axis
              // SET too. variationAxes is authoritative for the eBay push; without
              // this it drifts stale (e.g. AIREON parent had theme
              // 'Tipo di prodotto,Color,Size' but variationAxes
              // ['Body Type','Color','Size']). Uses the ONE parser so client,
              // push, and stored axes all agree. Idempotent — heals on next save.
              // NOTE: children's categoryAttributes.variations keys are NOT
              // remapped here (a live-listing rename concern) — deferred to Phase 3.
              ...(variationThemeOverride
                ? { variationTheme: variationThemeOverride, variationAxes: parseThemeAxes(variationThemeOverride) }
                // Cleared on purpose → un-declare it and drop the derived axis
                // set with it, so resolution falls back to auto-detection
                // instead of silently keeping a theme the operator deleted.
                : themeCleared
                  ? { variationTheme: null, variationAxes: [] }
                  : {}),
            },
          })
        }

        processed++;
        if (rowListingWrites > 0) saved++;
      }

      // E2 — persist shared-SKU memberships from the saved rows. Memberships
      // were PUSH-ONLY before this: a file describing listings that already
      // live on eBay (N parents sharing child SKUs, each with its own ItemID)
      // imported into the grid but never became synced memberships. Best-effort
      // and additive — a failure here never fails the save.
      let sharedMemberships: SharedMembershipUpsertResult | undefined
      let sharedMembershipsError: string | undefined
      if (activeMp && rows.some(r => (r as Record<string, unknown>).shared_sku_listing === true || (r as Record<string, unknown>)._shared === true)) {
        try {
          sharedMemberships = await upsertSharedMembershipsFromRows(rows, activeMp)
          // Incident #36 — a save that CREATED memberships may have just
          // adopted a live listing; guarantee its custom label without any
          // operator action (fire-and-forget; the cron is the backstop).
          // Incident #42 — widened: ANY live ItemID the saved rows carry gets
          // its label ensured (scoped — the owner touching an existing
          // listing via the flat file IS the adoption moment), and a live
          // listing with ZERO memberships auto-heals through the composed
          // reconcile (SKU-less adoption included) — the Saponette state
          // never needs a manual backfill again.
          {
            const mpPrefix = activeMp.toLowerCase()
            const savedItemIds = [...new Set(rows
              .flatMap((r) => {
                const rec = r as Record<string, unknown>
                return [String(rec[`${mpPrefix}_item_id`] ?? ''), String(rec.ebay_item_id ?? '')]
              })
              .map((v) => v.trim())
              .filter((v) => /^\d+$/.test(v)),
            )]
            if ((sharedMemberships?.created ?? 0) > 0 || savedItemIds.length > 0) {
              const scope = savedItemIds.map((itemId) => ({ marketplace: activeMp, itemId }))
              setImmediate(() => {
                void (async () => {
                  const { ensureListingLabels } = await import('../services/ebay-label-guard.service.js')
                  await ensureListingLabels(scope.length ? scope : undefined)
                  // half-adopted heal: saved live ItemIDs with no memberships
                  for (const itemId of savedItemIds) {
                    const memCount = await prisma.sharedListingMembership.count({ where: { itemId } })
                    if (memCount > 0) continue
                    const shellCl = await prisma.channelListing.findFirst({
                      where: { channel: 'EBAY', externalListingId: itemId, product: { deletedAt: null, parentId: null, productType: 'EBAY_LISTING_SHELL' } },
                      select: { product: { select: { sku: true } } },
                    })
                    if (!shellCl?.product?.sku) continue // only unambiguous shells auto-heal
                    // MAP.6 — DERIVED from the eBay ItemID being worked on, with the channel's
                    // primary as a fallback. The fallback is load-bearing, not laziness: an item
                    // with no SharedListingMembership row yet cannot be derived FROM, and these
                    // routes exist partly to create those rows — deriving strictly would 503 on
                    // exactly the adoption case they are for. With one account both paths return
                    // the same row, so today's behaviour is unchanged.
                    const connection =
                      (await tryResolveConnection({ itemId })) ??
                      (await tryResolveConnection({ channel: 'EBAY', primary: true }))
                    if (!connection) continue
                    // P0.7 — never heal an item of another eBay account through this one.
                    try {
                      await assertWriteAccount('EBAY', connection.id, { itemIds: [itemId] })
                    } catch (err) {
                      if (!isWrongAccountWriteError(err)) throw err
                      request.log.warn({ itemId, error: err.message }, 'ebay/save: shell auto-heal refused (wrong account)')
                      continue
                    }
                    const token = await ebayAuthService.getValidToken(connection.id)
                    const { reconcileMembershipsFromEbay: reconcileFn } = await import('../services/ebay-membership-reconcile.service.js')
                    const { adoptSkulessVariations: adoptFn } = await import('../services/ebay-variation-relabel.service.js')
                    let rec = await reconcileFn(itemId, activeMp, { oauthToken: token, connectionId: connection.id }, shellCl.product.sku)
                    if (rec.skuless > 0) {
                      const adopted = await adoptFn(itemId, activeMp, { oauthToken: token, connectionId: connection.id }, shellCl.product.sku)
                      if (adopted.adopted > 0) rec = await reconcileFn(itemId, activeMp, { oauthToken: token, connectionId: connection.id }, shellCl.product.sku)
                      request.log.info({ itemId, adopted: adopted.adopted, unmatched: adopted.unmatched }, 'ebay/save: SKU-less shell listing auto-adopted')
                    }
                    request.log.info({ itemId, matched: rec.matched, rewritten: rec.rewritten }, 'ebay/save: half-adopted shell listing auto-reconciled')
                  }
                })().catch((err) => request.log.warn({ err }, 'label-guard post-save heal failed (cron will heal)'))
              })
            }
          }
        } catch (err) {
          // Audit R9 — a swallowed failure here meant the save LOOKED complete
          // while the shared model (memberships → _shared rows → fan-out)
          // silently didn't persist. Surface it; the Lane-A save still counts.
          sharedMembershipsError = err instanceof Error ? err.message : String(err)
          request.log.warn(err, 'ebay/flat-file/rows: shared membership upsert failed (save unaffected)')
        }
      }

      // Incident #15 — SAVE IS DURABLE for unpublished shared families: the
      // family block (child rows) is persisted into the shell parent's CL
      // flatFileSnapshot (_plannedChildren) and the shell is cluster-linked
      // (categoryAttributes.ebayClusterParent). GET /rows synthesizes these
      // until the listing goes live — a failed/never-run publish can no longer
      // lose what the operator saved. Additive; never fails the save.
      try {
        if (activeMp) {
          const mpU = activeMp.toUpperCase()
          const regionU = mpU === 'UK' ? 'GB' : mpU
          // Audit #4 + chunked saves (2026-07-19): a children-only chunk has
          // NO parent row in the payload — capture must group by the CHILD
          // rows' parent_sku and resolve the shell from the DB; and chunks
          // must MERGE into _plannedChildren by sku (a wholesale replace kept
          // only the LAST chunk's children).
          const plannedFamilySkus = new Set<string>()
          for (const r of rows) {
            const rr = r as Record<string, unknown>
            const ps = String(rr.parent_sku ?? '').trim()
            if (ps && rr._shared !== true && String(rr.sku ?? '').trim()) plannedFamilySkus.add(ps)
          }
          const parentRowBySku = new Map<string, Record<string, unknown>>()
          for (const r of rows) {
            const rr = r as Record<string, unknown>
            if (rr.shared_sku_listing === true &&
                String(rr.parentage ?? '').trim().toLowerCase() === 'parent' &&
                String(rr.sku ?? '').trim() !== '' && rr._shared !== true) {
              parentRowBySku.set(String(rr.sku).trim(), rr)
              plannedFamilySkus.add(String(rr.sku).trim())
            }
          }
          for (const psku of plannedFamilySkus) {
            const rr = parentRowBySku.get(psku)
            const liveId = rr ? String(rr[`${mpU.toLowerCase()}_item_id`] ?? rr.ebay_item_id ?? '').trim() : ''
            if (/^\d+$/.test(liveId)) continue // already live — memberships own it
            const memCount = await prisma.sharedListingMembership.count({ where: { marketplace: mpU, parentSku: psku } })
            if (memCount > 0) continue
            const children = rows.filter((r) => {
              const cr = r as Record<string, unknown>
              return String(cr.parent_sku ?? '').trim() === psku && cr._shared !== true && String(cr.sku ?? '').trim() !== ''
            })
            if (children.length === 0) continue
            const planned = children.map((ch) => Object.fromEntries(Object.entries(ch as Record<string, unknown>).filter(([k]) => !k.startsWith('_'))))
            const shell = await prisma.product.findFirst({ where: { sku: psku, deletedAt: null }, select: { id: true, categoryAttributes: true, productType: true } })
            if (!shell) continue
            // Parentless (children-only) chunk: capture only when the DB says
            // this parent IS an extra-listing shell — never for pool primaries.
            if (!rr && shell.productType !== 'EBAY_LISTING_SHELL') continue
            // Cluster linkage: any child SKU's existing pool product names the pool parent.
            const poolChild = await prisma.product.findFirst({
              where: { sku: { in: children.map((c) => String((c as Record<string, unknown>).sku).trim()) }, deletedAt: null, parentId: { not: null } },
              select: { parentId: true },
            })
            let clusterParent = ''
            if (poolChild?.parentId) {
              const pp = await prisma.product.findFirst({ where: { id: poolChild.parentId }, select: { sku: true } })
              clusterParent = pp?.sku ?? ''
            }
            const attrs = shell.categoryAttributes && typeof shell.categoryAttributes === 'object'
              ? { ...(shell.categoryAttributes as Record<string, unknown>) }
              : {}
            if (clusterParent && attrs.ebayClusterParent !== clusterParent) {
              await prisma.product.update({
                where: { id: shell.id },
                data: { categoryAttributes: { ...attrs, ebayClusterParent: clusterParent } as Prisma.InputJsonObject },
              })
            }
            const shellCl = await prisma.channelListing.findFirst({
              where: { productId: shell.id, channel: 'EBAY', region: regionU },
              select: { id: true, flatFileSnapshot: true },
            })
            if (shellCl) {
              const snap = shellCl.flatFileSnapshot && typeof shellCl.flatFileSnapshot === 'object'
                ? { ...(shellCl.flatFileSnapshot as Record<string, unknown>) }
                : {}
              // MERGE by sku — sequential chunks each carry a SLICE of the
              // family; replacing wholesale kept only the last chunk.
              const prevPlanned = Array.isArray(snap._plannedChildren) ? (snap._plannedChildren as Array<Record<string, unknown>>) : []
              const bySku = new Map(prevPlanned.map((c) => [String(c.sku ?? ''), c]))
              for (const ch of planned) bySku.set(String(ch.sku ?? ''), ch)
              const mergedPlanned = [...bySku.values()].filter((c) => String(c.sku ?? '').trim())
              await prisma.channelListing.update({
                where: { id: shellCl.id },
                data: { flatFileSnapshot: { ...snap, _plannedChildren: mergedPlanned } as Prisma.InputJsonObject },
              })
            } else {
              await prisma.channelListing.create({
                data: {
                  productId: shell.id,
                  channel: 'EBAY',
                  region: regionU,
                  channelMarket: `EBAY_${regionU}`,
                  marketplace: mpU,
                  flatFileSnapshot: { _plannedChildren: planned } as Prisma.InputJsonObject,
                } as never,
              })
            }
          }
        }
      } catch (err) {
        request.log.warn(err, 'ebay/flat-file/rows: planned-children persist failed (non-fatal)')
      }

      // Incident #12 — auto-UNHIDE: saving a SKU in this file clears its
      // per-market file exclusion (the delete-stamp), so a re-added row
      // survives reload instead of vanishing. Additive — never fails the save.
      if (activeMp && resolvedIds.length > 0) {
        try {
          const mkt = activeMp.toUpperCase()
          const stamped = await prisma.product.findMany({
            where: { id: { in: resolvedIds.map((r) => r.productId) }, deletedAt: null },
            select: { id: true, categoryAttributes: true },
          })
          for (const sp of stamped) {
            const attrs = (sp.categoryAttributes && typeof sp.categoryAttributes === 'object'
              ? { ...(sp.categoryAttributes as Record<string, unknown>) }
              : {}) as Record<string, unknown>
            const excl = attrs.ebayFileExcluded as Record<string, unknown> | undefined
            if (excl && excl[mkt] === true) {
              const nextExcl = { ...excl }
              delete nextExcl[mkt]
              await prisma.product.update({
                where: { id: sp.id },
                data: { categoryAttributes: { ...attrs, ebayFileExcluded: nextExcl } as Prisma.InputJsonObject },
              })
            }
          }
        } catch (err) {
          request.log.warn(err, 'ebay/flat-file/rows: file-exclusion unhide failed (save unaffected)')
        }
      }

      // FFP.1 — `saved` now counts rows that produced at least one real
      // ChannelListing write (honest counter); `processed` keeps the legacy
      // rows-iterated semantics; `contentOnly` = snapshot-fallback saves.
      return reply.send({ saved, processed, contentOnly, createResult, resolvedIds, errors: rowErrors, ...(sharedMemberships ? { sharedMemberships } : {}), ...(sharedMembershipsError ? { sharedMembershipsError } : {}) });
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/rows PATCH failed');
      return reply
        .code(500)
        .send({ error: err instanceof Error ? err.message : 'Failed to save rows' });
    }
  });

  // ── POST /api/ebay/flat-file/push ───────────────────────────────────
  // Push rows to eBay markets. Accepts multi-market flat rows.
  // For each row × market: PUT inventory_item + create/update offer + publish.
  fastify.post<{
    Body: {
      rows: Array<Record<string, unknown>>;
      markets?: string[];
      marketplace?: string;
      mode?: 'api' | 'feed';
      strategy?: 'full' | 'offers-only';
      /** Adopted (_shared) rows the client excluded from direct push — they are
       *  pool-fan-out-managed. Recorded in push history so the operator's row
       *  count ALWAYS reconciles ("66 pushed" vs a 105-row file confusion). */
      pooledRows?: Array<{ sku: string; itemId?: string }>;
    }
  }>('/ebay/flat-file/push', { bodyLimit: FX_BODY_LIMIT }, async (request, reply) => {
    const {
      rows,
      markets,
      marketplace = 'IT',
      mode = 'api',
      strategy = 'full',
      pooledRows = [],
    } = request.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return reply.code(400).send({ error: 'rows must be non-empty' });
    }
    // Imported rows can carry boolean flags as text ('TRUE') — the Trading-API
    // shared-listing routing below checks `shared_sku_listing === true` strictly.
    normalizeEbaySharedFlags(rows as Array<Record<string, unknown>>);

    // ── Publish gate ─────────────────────────────────────────────────────
    // Mirror the cockpit path: honour NEXUS_ENABLE_EBAY_PUBLISH so that
    // the safety flag blocks ALL eBay writes, not just cockpit publishes.
    // P0.1 — dry-run and sandbox refuse too: this route only knows the
    // production host, so anything but `live` used to write live.
    const pushRefusal = ebayWriteRefusal(ebayHostOf(EBAY_API_BASE));
    if (pushRefusal) {
      return reply.code(503).send({ error: pushRefusal, mode: getEbayPublishMode() });
    }

    // Resolve which markets to push to
    const targetMarkets: Market[] = (
      markets && markets.length > 0
        ? markets.map((m) => m.toUpperCase())
        : [marketplace.toUpperCase()]
    ).filter((m) => (MARKETS as readonly string[]).includes(m)) as Market[];

    if (targetMarkets.length === 0) {
      return reply.code(400).send({ error: 'No valid target markets specified' });
    }

    // Guard both feed and API publication before credentials or transport work.
    // Skip and lifecycle actions retain their separate existing paths.
    try {
      for (const row of rows) {
        const action = String(row.row_action ?? '').trim().toLowerCase();
        if (row._shared === true || ['skip', 'deactivate', 'end'].includes(action)) continue;
        const controls = await readPushControls({ channel: 'EBAY', skus: [String(row.sku ?? '')],
          productIds: row._productId ? [String(row._productId)] : [], allowAbsent: true });
        for (const listing of controls) {
          // A still-draft's pause only keeps it inert; Push is a publish. Which site's draft may really be sent is
          // decided per site inside the push (`familyPushRefusal`).
          const refusal = isStillDraftListing(listing) ? assertPublishAllowed(listing) : assertPushAllowed(listing);
          if (refusal) return reply.code(409).send({ error: refusal.code, message: heldRowSentence(row, listing, refusal), refusal });
        }
      }
      for (const mp of targetMarkets) {
        const typed = rows.filter((row) => row._shared !== true && !['skip', 'deactivate', 'end'].includes(String(row.row_action ?? '').trim().toLowerCase()));
        const [problem] = await flatFilePriceProblems('EBAY', mp, typed.map((row) => ({ sku: String(row.sku ?? ''), price: row[`${mp.toLowerCase()}_price`] ?? row.price })));
        if (problem) return reply.code(409).send({ error: 'PRICE_REFUSED', message: `Nothing was sent to eBay ${mp}. ${problem.error}` });
      }
    } catch (error) {
      return reply.code(503).send({ error: 'PUSH_CONTROL_UNAVAILABLE', message: error instanceof Error ? error.message : 'The stored listing controls could not be established.' });
    }

    // Get eBay connection — connectionMetadata carries ebayPolicies (policy IDs +
    // merchantLocationKey) configured by the operator in account settings.
    // MAP.6 — DECLARED: no row in scope here names an account.
    const connection = await tryResolveConnection({ channel: 'EBAY', primary: true });

    if (!connection) {
      return reply.code(503).send({
        error: 'No active eBay connection found. Please connect your eBay account first.',
      });
    }

    // P0.7 — this push can only use the primary account: refuse it (409, nothing sent) when a row's
    // SKU belongs only to another eBay account in a target market.
    try {
      const pushSkus = [...rows, ...(Array.isArray(pooledRows) ? pooledRows : [])].map((row) => String((row as { sku?: unknown }).sku ?? ''));
      for (const m of targetMarkets) await assertWriteAccountPerSku('EBAY', connection.id, pushSkus, m);
    } catch (err) {
      if (isWrongAccountWriteError(err)) return reply.code(409).send({ error: err.code, message: err.message });
      throw err;
    }

    let token: string;
    try {
      token = await ebayAuthService.getValidToken(connection.id);
    } catch (err: unknown) {
      return reply.code(503).send({
        error: `Failed to get eBay token: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    // ── FCF.3 / FCF.5 — per-pool oversell guard ─────────────────────
    // An eBay listing is bound to a stock pool by its
    // ChannelListing.fulfillmentMethod:
    //   • FBM (default) → own-warehouse pool (StockLevel.available). FBA stock
    //     sits at Amazon and can't ship a merchant order.
    //   • FBA (= MCF, FCF.5) → Amazon FBA SELLABLE pool — Amazon ships the eBay
    //     order via Multi-Channel Fulfillment, so it's safe to publish FBA qty.
    // Never publish more than the bound pool holds (less the listing buffer).
    // Per-variant (row._productId); products/SKUs with NO stock record for the
    // resolved pool are left uncapped but flagged (a data gap is not a real
    // stockout — don't mass-delist on missing data).
    const pushProductIds = [
      ...new Set(rows.map((r) => r._productId as string | undefined).filter((x): x is string => !!x)),
    ];
    const pushSkus = [...new Set(rows.map((r) => r.sku as string | undefined).filter((x): x is string => !!x))];
    const fbmByProduct = new Map<string, number>();
    const trackedProducts = new Set<string>();
    // FCF.3b — per (product, market) eBay stock buffer. FCF.5 — per (product,
    // market) resolved fulfillment method. Both keyed `${productId}::${MARKET}`.
    const bufferByListing = new Map<string, number>();
    const methodByListing = new Map<string, 'FBA' | 'FBM'>();
    // FCF.5 — FBA SELLABLE per `${sku}::${MARKET}` for MCF-backed listings.
    const fbaBySkuMarket = new Map<string, number>();
    // FCF.6 — in-flight MCF reservations against the FBA pool, per product.
    let pendingMcfByProduct = new Map<string, number>();
    if (pushProductIds.length > 0) {
      try {
      const [ledgers, clRows, fbaRows, pendingMcf] = await Promise.all([
        // Shared stock — each product's ledger: its own warehouses, or the pool it sells from.
        loadSyncLedgers(prisma, pushProductIds),
        prisma.channelListing.findMany({
          where: { productId: { in: pushProductIds }, channel: 'EBAY' },
          select: { productId: true, marketplace: true, stockBuffer: true, fulfillmentMethod: true },
        }),
        pushSkus.length > 0
          ? prisma.fbaInventoryDetail.findMany({
              where: { sku: { in: pushSkus }, condition: 'SELLABLE' },
              select: { sku: true, quantity: true, marketplaceId: true },
            })
          : Promise.resolve([] as Array<{ sku: string; quantity: number; marketplaceId: string }>),
        getPendingMcfReservedByProduct(pushProductIds),
      ]);
      pendingMcfByProduct = pendingMcf;
      for (const [productId, ledger] of ledgers) {
        // Tracked = it has warehouse rows to draw from, or it left a pool (then its own stock is 0).
        if (ledger.ledger.length === 0 && !ledger.uncountedIsZero) continue;
        trackedProducts.add(productId);
        fbmByProduct.set(productId, ledger.available);
      }
      for (const cl of clRows) {
        const key = `${cl.productId}::${(cl.marketplace ?? '').toUpperCase()}`;
        bufferByListing.set(key, cl.stockBuffer ?? 0);
        if (cl.fulfillmentMethod === 'FBA' || cl.fulfillmentMethod === 'FBM') methodByListing.set(key, cl.fulfillmentMethod);
      }
      for (const r of fbaRows) {
        const code = MARKETPLACE_ID_TO_CODE[r.marketplaceId] ?? r.marketplaceId;
        const key = `${r.sku}::${code}`;
        fbaBySkuMarket.set(key, (fbaBySkuMarket.get(key) ?? 0) + r.quantity);
      }
      } catch (err: unknown) {
        // Incident hardening — capacity lookups failing is a clear 503 with a
        // message, never a bare 500. (Quantities can't be capped safely
        // without this data, so the push must not proceed.)
        request.log.error(err, 'ebay/flat-file/push: capacity lookups failed');
        return reply.code(503).send({
          error: `Stock/capacity lookup failed — push aborted before any eBay write: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    const oversellWarnings: Array<{ sku: string; requested: number; published: number; reason: string }> = [];
    // Resolve the listing's pool, then cap the requested qty at what that pool
    // can publish. Named capToFbm historically; now pool-aware (FCF.5).
    const capToFbm = (pid: string | undefined, sku: string, requested: number, market?: string): number => {
      // Incident #21 — pool-default sentinel: blank qty on a shared listing
      // resolves to the pool's availability, silently (no oversell warning).
      const poolDefault = requested === POOL_DEFAULT_QTY_SENTINEL;
      const req = poolDefault ? Number.MAX_SAFE_INTEGER : (Number(requested) || 0);
      const mkt = (market ?? '').toUpperCase();
      const listingKey = pid ? `${pid}::${mkt}` : '';
      const stockBuffer = listingKey ? bufferByListing.get(listingKey) ?? 0 : 0;
      // Default merchant channel = FBM; FBA means MCF (Amazon ships).
      const method = (listingKey ? methodByListing.get(listingKey) : undefined) ?? 'FBM';

      if (method === 'FBA') {
        // MCF: cap at the Amazon FBA SELLABLE pool for this sku + market.
        const fbaKey = `${sku}::${mkt}`;
        if (!fbaBySkuMarket.has(fbaKey)) {
          if (req > 0) oversellWarnings.push({ sku, requested: req, published: req, reason: 'FBA stock not tracked (MCF) — not capped' });
          return req;
        }
        const cap = computeAvailableToPublish({
          fulfillmentMethod: 'FBA',
          warehouseAvailable: 0,
          fbaSellable: fbaBySkuMarket.get(fbaKey) ?? 0,
          stockBuffer,
          // FCF.6 — don't republish FBA units already committed to in-flight MCF.
          pendingReserved: pid ? pendingMcfByProduct.get(pid) ?? 0 : 0,
        }).available;
        if (req > cap) {
          if (!poolDefault) oversellWarnings.push({
            sku, requested: req, published: cap,
            reason: stockBuffer > 0 ? `capped to FBA-available, MCF (buffer ${stockBuffer})` : 'capped to FBA-available (MCF)',
          });
          return cap;
        }
        return req;
      }

      // FBM (default): own-warehouse pool.
      if (!pid || !trackedProducts.has(pid)) {
        if (poolDefault) {
          // No pool to draw from — never invent stock from the sentinel.
          oversellWarnings.push({ sku, requested: 0, published: 0, reason: 'blank qty with no tracked pool — resolved to 0 (set a qty or link the product)' });
          return 0;
        }
        if (req > 0) oversellWarnings.push({ sku, requested: req, published: req, reason: 'FBM stock not tracked — not capped' });
        return req;
      }
      const cap = computeAvailableToPublish({
        fulfillmentMethod: 'FBM',
        warehouseAvailable: fbmByProduct.get(pid) ?? 0,
        fbaSellable: 0,
        stockBuffer,
      }).available;
      if (req > cap) {
        if (poolDefault) return cap;
        oversellWarnings.push({
          sku, requested: req, published: cap,
          reason: stockBuffer > 0 ? `capped to FBM-available (buffer ${stockBuffer})` : 'capped to FBM-available',
        });
        return cap;
      }
      return req;
    };

    // ── Mode routing (GALE incident #3, 2026-07-17) ──────────────────
    // Feed mode (bulk Inventory API) requires UNIQUE SKUs and is categorically
    // incompatible with the shared-SKU multi-listing model; the old row-count
    // threshold force-routed an 84-row shared push into it → HTTP 500. See
    // ebay-push-mode.ts: any shared/`_shared`/duplicate-SKU row forces API mode
    // regardless of count; explicit mode:'api' always honored.
    const modeDecision = decideEbayPushMode(rows as Array<Record<string, unknown>>, mode);
    const { hasSharedRow, hasDuplicateSku } = modeDecision;
    if (modeDecision.forcedApi) {
      request.log.info({ hasSharedRow, hasDuplicateSku, rowCount: rows.length }, 'ebay/flat-file/push: shared/duplicate payload — API mode forced (feed would break)');
    }
    const effectiveMode = modeDecision.mode;

    if (effectiveMode === 'feed') {
      // Feed mode uses first target market
      const mp = targetMarkets[0];
      // Belt (defense in depth): the routing above already forces API mode for
      // any shared/duplicate payload, but never let duplicate SKUs reach the
      // Inventory feed — they collide (one inventory item per SKU) and eBay
      // rejects the task. Clear 400, not an opaque downstream 500.
      if (hasDuplicateSku || hasSharedRow) {
        return reply.code(400).send({
          error: 'This push contains shared or repeated SKUs (multi-listing) — it must use API mode, not the bulk feed. Retry the push; if it persists, reduce the selection.',
        });
      }
      try {
        // Finding #6 (audit 2026-07-18): feed mode ignored the Action column —
        // rows the operator marked 'skip' were written into the NDJSON and
        // published anyway. Honor it exactly like API mode ('deactivate'/'end'
        // are per-offer Trading operations — not expressible in the bulk feed,
        // so they are excluded here and surfaced in the response).
        const feedActionOf = (r: Record<string, unknown>) => String((r as { row_action?: unknown }).row_action ?? '').trim().toLowerCase();
        const feedEligible = rows.filter((r) => !['skip', 'deactivate', 'end'].includes(feedActionOf(r)));
        const feedExcluded = rows.length - feedEligible.length;
        if (feedEligible.length === 0) {
          return reply.code(400).send({ error: 'All rows are excluded by their Action (skip/deactivate/end) — nothing for the feed to publish.' });
        }
        // Map flat rows to EbayFlatRow shape expected by feed service
        const feedRows = feedEligible.map((r) => {
          const prefix = mp.toLowerCase() as Lowercase<Market>;
          return {
            ...r,
            price: r[`${prefix}_price`] ?? r.price ?? 0,
            // FCF.3 — cap at FBM-available so the feed never lists more than we hold.
            quantity: capToFbm(r._productId as string | undefined, r.sku as string, Number(r[`${prefix}_qty`] ?? r.quantity ?? 0), mp),
          } as unknown as EbayFlatRow;
        });

        const ndjson = buildInventoryNdjson(feedRows);
        const taskId = await createInventoryTask(mp, token, connection.id);
        await uploadFeedFile(taskId, ndjson, token, connection.id);

        // Durable push-history record (feed mode). Non-fatal — never blocks the push.
        let feedJobId = '';
        try {
          const j = await prisma.ebayPushJob.create({
            data: { mode: 'feed', taskId, markets: [mp], skuCount: feedEligible.length, status: 'SUBMITTED', warnings: oversellWarnings as any },
          });
          feedJobId = j.id;
        } catch (e) {
          request.log.warn({ err: e }, 'ebay/flat-file/push: failed to persist EbayPushJob feed-mode (non-fatal)');
        }
        // FFP.5 — real-time: open flat-file tabs refresh their push badge live.
        try {
          publishOrderEvent({
            type: 'ebay_push.status_changed', jobId: feedJobId, taskId,
            status: 'SUBMITTED', pushed: 0, failed: 0, ts: Date.now(),
          });
        } catch { /* SSE is best-effort */ }

        return reply.send({
          mode: 'feed',
          taskId,
          rowCount: feedEligible.length,
          skippedByAction: feedExcluded,
          warnings: oversellWarnings,
          message: `Feed task created${feedExcluded > 0 ? ` — ${feedExcluded} row${feedExcluded === 1 ? '' : 's'} excluded by Action (skip/deactivate/end are per-offer operations)` : ''}. Poll /api/ebay/flat-file/feed/${taskId} for status.`,
        });
      } catch (err: unknown) {
        request.log.error(err, 'ebay/flat-file/push feed mode failed');
        return reply.code(500).send({
          error: err instanceof Error ? err.message : 'Feed push failed',
        });
      }
    }

    // ── API mode — ASYNC (incident #23) ─────────────────────────────
    // Long pushes were severed by proxy timeouts mid-request ("Failed to
    // fetch" / "connection lost") while the server kept working. The route now
    // responds IMMEDIATELY with a RUNNING job id; processing continues in the
    // background; Push History + the SSE refresh carry live truth. One push at
    // a time (409 otherwise) — no concurrent-push stomping, no blind retries.
    const runningJob = await prisma.ebayPushJob.findFirst({
      where: { status: 'RUNNING', submittedAt: { gt: new Date(Date.now() - 15 * 60_000) } },
      select: { id: true },
    });
    if (runningJob) {
      return reply.code(409).send({ error: 'A publish is already running — watch Push History and push again when it finishes.', jobId: runningJob.id });
    }
    let asyncJobId = '';
    try {
      const preJob = await prisma.ebayPushJob.create({
        data: { mode: 'api', markets: targetMarkets, skuCount: rows.length + pooledRows.length, status: 'RUNNING' },
      });
      asyncJobId = preJob.id;
    } catch (e) {
      request.log.warn({ err: e }, 'ebay/flat-file/push: job pre-create failed (push continues; history entry created at completion)');
    }

    const runApiPush = async () => {
    // Incident #23 — DETERMINISTIC lane marker. A family whose CL carries
    // __offerIds was created by OUR Inventory-API group publish (offers exist)
    // → Inventory lane. Trading-managed primaries (AIRMESH on the COAT_PANTS
    // base) have no __offerIds → shared/Trading lane. Replaces the it_item_id
    // heuristic, which misrouted Trading primaries into the Inventory lane.
    const inventoryManagedProducts = new Set<string>();
    // Images rebuild P2b — families whose photos live in the media plan: a full push would overwrite them.
    const mediaPlanFamilies = await mediaPlanProducts(rows.map((r) => String((r as Record<string, unknown>)._productId ?? '')));
    /** P4.1e — true when the lane marker could not be read at all. */
    let laneMarkersUnavailable = false;
    try {
      const pushProductIds = [...new Set(rows.map((r) => String((r as Record<string, unknown>)._productId ?? '')).filter(Boolean))];
      if (pushProductIds.length > 0) {
        const clsForLane = await prisma.channelListing.findMany({
          where: { productId: { in: pushProductIds }, channel: 'EBAY' },
          select: { productId: true, platformAttributes: true },
        });
        for (const cl of clsForLane) {
          const attrs = cl.platformAttributes as Record<string, unknown> | null;
          const offerIds = attrs && typeof attrs === 'object' ? attrs.__offerIds : undefined;
          if (offerIds && typeof offerIds === 'object' && Object.keys(offerIds as object).length > 0) {
            inventoryManagedProducts.add(cl.productId);
          }
        }
      }
    } catch (err) {
      // P4.1e — was: "shared flag decides alone", i.e. GUESS the lane. An
      // Inventory-managed family then took the Trading/shared lane, which is the
      // exact misrouting Incident #23's deterministic marker was introduced to
      // stop. A family whose lane cannot be established is REFUSED below rather
      // than sent down the other one; every family whose lane does not depend on
      // the marker is unaffected.
      laneMarkersUnavailable = true;
      request.log.warn({ err }, 'ebay/flat-file/push: lane-marker prefetch failed — shared families will be refused, not guessed');
    }

    // ── API mode — family-aware per row × market ────────────────────
    const perRowResults: Array<{
      sku: string;
      market: string;
      // PUSHED/ERROR = direct push outcomes; POOL = adopted row managed via
      // the pool fan-out; FAMILY = family-header parent (variations push
      // individually). POOL/FAMILY exist so EVERY row of the operator's scope
      // is accounted in history — counts must always reconcile.
      status: 'PUSHED' | 'ERROR' | 'POOL' | 'FAMILY';
      message: string;
      itemId?: string;
      listingId?: string;
    }> = [];

    // EFX D7 — group-level variation-axis warnings collected across every
    // family/market push (declared axis missing/single-valued, or an undeclared
    // axis that varies). Deduped, surfaced in the response so the flat-file
    // client can show them without blocking the push.
    const axisWarnings: string[] = [];

    // Group rows by family (platformProductId). Rows without one are their own family.
    // FFP.6 — per-row Action column. '' → publish/update (default); 'skip' →
    // excluded from this push; 'deactivate' → live offer quantity set to 0
    // (ItemID kept — the safe hide); 'end' → end on the target market (child
    // row = that variation's offer, parent row = the whole listing; the ItemID
    // is lost and a later publish mints a new one).
    const actionOf = (r: Record<string, unknown>) =>
      String((r as { row_action?: unknown }).row_action ?? '').trim().toLowerCase();
    const skippedCount = rows.filter((r) => actionOf(r) === 'skip').length;
    const deactivateRows = rows.filter((r) => actionOf(r) === 'deactivate' && r._shared !== true);
    const endRows = rows.filter((r) => actionOf(r) === 'end' && r._shared !== true);
    const pushableRows = rows.filter((r) => !['skip', 'deactivate', 'end'].includes(actionOf(r)));
    // Re-read after the background handoff: a hold may have changed since acceptance.
    for (const row of pushableRows) {
      if (row._shared === true) continue;
      const controls = await readPushControls({ channel: 'EBAY', skus: [String(row.sku ?? '')],
        productIds: row._productId ? [String(row._productId)] : [], allowAbsent: true });
      for (const listing of controls) {
        // As the pre-check above: the per-site decision is `familyPushRefusal`, inside the push.
        const refusal = isStillDraftListing(listing) ? assertPublishAllowed(listing) : assertPushAllowed(listing);
        if (refusal) throw Object.assign(new Error(`${refusal.code}: ${heldRowSentence(row, listing, refusal)}`), { code: refusal.code, refusal });
      }
    }

    const families = new Map<string, typeof rows>();
    for (const row of pushableRows) {
      // C2 (defensive) — synthesized shared-membership rows (_shared) are read-only VIEW
      // rows, never a push source; skip them so they can't create a phantom listing even
      // if the client filter is bypassed.
      if (row._shared === true) continue;
      // Multi-listing incident fix (GALE 2026-07-17): group by the SAME family
      // identity the client, the create planner and the save pre-pass use
      // (ebayFamilyKey — explicit parents by own SKU, explicit children by
      // parent_sku, legacy rows by platformProductId). The old
      // `platformProductId ?? sku` key shattered file-linked children into
      // singleton "families", sending each down the single-SKU offer path.
      const key =
        ebayFamilyKey(row as Parameters<typeof ebayFamilyKey>[0]) ||
        ((row.platformProductId as string | undefined) ?? (row.sku as string));
      if (!families.has(key)) families.set(key, []);
      families.get(key)!.push(row);
    }

    for (const mp of targetMarkets) {
      const marketplaceId = toMarketplaceId(mp);

      // ── FFP.6 — Action: deactivate (offer qty → 0, ItemID kept) ──────
      if (deactivateRows.length > 0) {
        try {
          const zeroed = deactivateRows.map((r) => ({
            ...r,
            [`${(mp as string).toLowerCase()}_qty`]: 0,
            quantity: 0,
          }));
          const res = await pushOffersOnly(
            zeroed, mp, token, connection.id,
            (connection.connectionMetadata ?? {}) as Record<string, unknown>,
            EBAY_API_BASE, marketplaceId, capToFbm,
          );
          perRowResults.push(...res.map((r) =>
            r.status === 'PUSHED' ? { ...r, message: 'deactivated — quantity 0 on the live offer (ItemID kept)' } : r,
          ));
          // Audit R11 — a deactivate row the service didn't echo back was
          // neither pushed nor errored (silently unhandled). Line it as ERROR.
          const echoed = new Set(res.map((r) => r.sku));
          for (const dr of deactivateRows) {
            const dsku = String(dr.sku ?? '').trim();
            if (dsku && !echoed.has(dsku)) {
              perRowResults.push({ sku: dsku, market: mp, status: 'ERROR', message: 'deactivate produced no result from eBay — offer left unchanged; retry or check the offer in Seller Hub' });
            }
          }
          const okSkus = new Set(res.filter((r) => r.status === 'PUSHED').map((r) => r.sku));
          const okIds = deactivateRows
            .filter((r) => okSkus.has(String(r.sku ?? '')))
            .map((r) => r._productId as string | undefined)
            .filter((v): v is string => Boolean(v));
          if (okIds.length) {
            await prisma.channelListing.updateMany({
              where: { productId: { in: okIds }, channel: 'EBAY', region: mp === 'UK' ? 'GB' : mp },
              data: { quantity: 0 },
            });
          }
        } catch (err: unknown) {
          // Incident hardening — a deactivate failure is those rows' ERROR,
          // never a bare 500 for the whole push.
          request.log.error({ err, market: mp }, 'ebay/flat-file/push: deactivate batch failed');
          for (const r of deactivateRows) {
            perRowResults.push({
              sku: String(r.sku ?? ''), market: mp, status: 'ERROR',
              message: `deactivate failed: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
        }
      }

      // ── FFP.6 — Action: end (delist on THIS market) ──────────────────
      for (const row of endRows) {
        const sku = String(row.sku ?? '');
        if (!sku) continue;
        const region = mp === 'UK' ? 'GB' : mp;
        const lang = await ebayListingLanguage(marketplaceId);
        const endHeaders = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Language': lang,
          'Accept-Language': lang,
          Accept: 'application/json',
          'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
        };
        try {
          // Shared-SKU (Trading API) listings have no Inventory offer — ending
          // them here would silently desync; route those through Delete →
          // remove listing instead.
          const membership = await prisma.sharedListingMembership.findFirst({
            where: { sku, marketplace: mp, status: 'ACTIVE' },
            select: { id: true },
          });
          if (membership) {
            perRowResults.push({ sku, market: mp, status: 'ERROR', message: 'Shared-SKU (Trading API) listing — end it via Delete → Remove listing, not the Action column' });
            continue;
          }
          if (row._isParent === true) {
            // Parent row → end the WHOLE listing (all variations) on this market.
            const wr = await ebaySend(connection.id, `${EBAY_API_BASE}/sell/inventory/v1/offer/withdraw_by_inventory_item_group`, {
              method: 'POST', headers: endHeaders,
              body: JSON.stringify({ inventoryItemGroupKey: sku, marketplaceId }),
            });
            if (wr.ok || wr.status === 204) {
              const pid = row._productId as string | undefined;
              if (pid) {
                await prisma.channelListing.updateMany({
                  where: { product: { OR: [{ id: pid }, { parentId: pid }] }, channel: 'EBAY', region },
                  data: { listingStatus: 'ENDED', offerActive: false, externalListingId: null },
                });
              }
              perRowResults.push({ sku, market: mp, status: 'PUSHED', message: 'listing ended on this market (ItemID retired — a future publish creates a new one)' });
            } else {
              const t = await wr.text().catch(() => '');
              perRowResults.push({ sku, market: mp, status: 'ERROR', message: `end failed ${wr.status}: ${t.slice(0, 300)}` });
            }
          } else {
            // Child row → end just this variation's offer.
            const gr = await ebaySend(connection.id, `${EBAY_API_BASE}/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${marketplaceId}`, { headers: endHeaders });
            // CX — the variation's FIXED_PRICE offer of this market, never `offers[0]` (possibly an auction).
            const gj = gr.ok ? (await gr.json() as { offers?: unknown }) : {};
            const offerId = ebayFixedPriceOfferOf((gj as { offers?: unknown }).offers, marketplaceId)?.offerId as string | undefined;
            if (!offerId) {
              perRowResults.push({ sku, market: mp, status: 'ERROR', message: 'no live offer on this market — nothing to end' });
              continue;
            }
            const dr = await ebaySend(connection.id, `${EBAY_API_BASE}/sell/inventory/v1/offer/${offerId}`, { method: 'DELETE', headers: endHeaders });
            if (dr.ok || dr.status === 204) {
              const pid = row._productId as string | undefined;
              if (pid) {
                await prisma.channelListing.updateMany({
                  where: { productId: pid, channel: 'EBAY', region },
                  data: { listingStatus: 'ENDED', offerActive: false, externalListingId: null },
                });
              }
              perRowResults.push({ sku, market: mp, status: 'PUSHED', message: 'variation ended on this market' });
            } else {
              const t = await dr.text().catch(() => '');
              perRowResults.push({ sku, market: mp, status: 'ERROR', message: `end failed ${dr.status}: ${t.slice(0, 300)}` });
            }
          }
        } catch (err) {
          perRowResults.push({ sku, market: mp, status: 'ERROR', message: err instanceof Error ? err.message : 'end failed' });
        }
      }

      for (const [familyKey, familyRows] of families) {
        // Incident hardening (2026-07-17): the family body had NO catch — any
        // throw (schema fetch, content resolution, prisma arg) escaped as a
        // bare HTTP 500 that failed the WHOLE push with zero information.
        // One family's crash is now that family's visible ERROR result.
        try {
        if (strategy !== 'offers-only' && familyRows.some((r) => mediaPlanFamilies.has(String((r as Record<string, unknown>)._productId ?? '')))) {
          for (const r of familyRows) {
            perRowResults.push({ sku: String((r as Record<string, unknown>).sku ?? ''), market: mp, status: 'ERROR',
              message: `${MEDIA_PLAN_REFUSAL} Use "Offers only" to push price and quantity.` });
          }
          continue;
        }
        if (strategy === 'offers-only') {
          const offerResults = await pushOffersOnly(
            familyRows,
            mp,
            token,
            connection.id,
            (connection.connectionMetadata ?? {}) as Record<string, unknown>,
            EBAY_API_BASE,
            marketplaceId,
            capToFbm,
          )
          perRowResults.push(...offerResults)
          continue
        }

        // ── EFX P4 — required-aspect preflight ─────────────────────────
        // Runs as this family is about to be published (the variation-axis
        // pre-check inside pushVariationGroup fires immediately after) and
        // turns "category requires aspect X, row has no value" into the same
        // per-SKU status:'ERROR' rows instead of an opaque eBay 25007.
        // Required-ness comes from the SAME in-memory schemaCache the
        // GET /category-schema route populates. A cache miss SKIPS the check
        // rather than fetching live: a push must never block on an eBay
        // taxonomy round-trip, and the sheet that initiated the push has
        // already warmed the cache for every category it displays.
        {
          const familyCategory = String(
            (familyRows.find((r) => r._isParent === true && r.category_id)
              ?? familyRows.find((r) => r.category_id))?.category_id ?? '',
          ).trim();
          const requiredFor = (categoryId: string): AspectRequirement[] | null => {
            if (!categoryId) return null;
            const cached = schemaCache.get(`${marketplaceId}:${categoryId}`);
            if (!cached || Date.now() - cached.ts >= SCHEMA_CACHE_TTL) return null;
            const aspects = (cached.data as { aspects?: AspectRequirement[] })?.aspects ?? [];
            const req = aspects.filter((a) => a.required);
            return req.length > 0 ? req : null;
          };
          const failures: Array<{ sku: string; missing: string[] }> = [];
          for (const r of familyRows) {
            // A multi-SKU family's parent row is the listing container, not a
            // sellable SKU — its aspects live on the variants.
            if (familyRows.length > 1 && r._isParent === true) continue;
            const rowCat = String(r.category_id ?? '').trim() || familyCategory;
            const req = requiredFor(rowCat);
            if (!req) continue; // cache miss / no category → skip (see above)
            const missing = findMissingRequiredAspects(r as Record<string, unknown>, req);
            if (missing.length > 0) failures.push({ sku: String(r.sku ?? ''), missing });
          }
          if (failures.length > 0) {
            const detail = failures.map((f) => `${f.sku}: missing ${f.missing.join(', ')}`).join('; ');
            request.log.info({ detail }, 'ebay/flat-file/push: required-aspect pre-check blocked family');
            for (const r of familyRows) {
              const sku = String(r.sku ?? '');
              const own = failures.find((f) => f.sku === sku);
              perRowResults.push({
                sku,
                market: mp,
                status: 'ERROR',
                message: own
                  ? `Missing required item specific${own.missing.length > 1 ? 's' : ''}: ${own.missing.join(', ')} — fill in the flat-file before pushing`
                  : `Blocked: another variant in this group is missing required item specifics (${detail})`,
              });
            }
            continue;
          }
        }
        if (familyRows.length > 1) {
          // Phase 4 — shared-SKU listing routing. A genuinely-different-products
          // family that legitimately shares stock can publish as a Trading-API
          // multi-variation listing (same variant SKU may repeat across parents),
          // instead of the unique-SKU Inventory-API group. Flag lives on the parent.
          const sharedParent = familyRows.find((r) => r._isParent) ?? familyRows[0]
          // Incident #23 — deterministic lane: __offerIds on a child's CL means
          // the family's listing is Inventory-API-managed (GALE primary) →
          // Inventory group lane even when shared-flagged. No offers → the
          // listing is Trading-managed (AIRMESH primary, every ALT) → shared
          // lane. The old it_item_id heuristic misrouted Trading primaries.
          const inventoryManagedFamily = familyRows.some((r) =>
            (r as Record<string, unknown>)._isParent !== true &&
            inventoryManagedProducts.has(String((r as Record<string, unknown>)._productId ?? '')),
          )
          // P4.1e — the lane marker is the ONLY thing separating an
          // Inventory-managed family from a Trading-managed one, and only a
          // shared-flagged family reads it. If it could not be read, say so and
          // send nothing for this family. The shared lane's adopt-don't-duplicate
          // belt would catch most misroutes, but it relies on the row carrying a
          // live ItemID — which an Inventory-published family need not do.
          if (sharedParent?.shared_sku_listing === true && laneMarkersUnavailable) {
            for (const r of familyRows) {
              perRowResults.push({
                sku: String((r as Record<string, unknown>).sku ?? ''),
                market: mp,
                status: 'ERROR',
                message: "Could not read this listing's lane marker (the database was unavailable). A shared family can be Inventory-managed or Trading-managed and the two need different calls, so nothing was sent. Retry in a minute.",
              })
            }
            continue
          }
          if (sharedParent?.shared_sku_listing === true && inventoryManagedFamily) {
            request.log.info({ familyKey, market: mp }, 'ebay/push: shared flag on Inventory-managed family — routed via Inventory group (offers exist)')
          }
          if (sharedParent?.shared_sku_listing === true && !inventoryManagedFamily) {
            const sharedResults: SharedListingResult[] = await pushSharedListings(
              familyRows as Array<Record<string, unknown>>,
              { oauthToken: token, connectionId: connection.id, market: mp, capQty: capToFbm, accountMetadata: connection.connectionMetadata },
            )
            for (const r of sharedResults) {
              perRowResults.push({
                sku: r.parentSku,
                market: mp,
                // Honest status (audit R3): SKIPPED_EXISTS performed no eBay
                // write — that is pool-managed stewardship, not a push.
                status: r.status === 'ERROR' ? 'ERROR' : r.status === 'SKIPPED_EXISTS' ? 'POOL' : 'PUSHED',
                message: r.itemId ? `${r.message} (ItemID ${r.itemId})` : r.message,
                itemId: r.itemId,
              })
            }
            // NEW-VARIATION rows on an adopted listing (2026-07-18): the owner
            // imports the FULL size range; rows whose SKU is not yet a live
            // variation are ADDED to the listing (ReviseFixedPriceItem with the
            // axis set extended) instead of dead-ending at the adopt belt.
            const famItemIdForAdd =
              String((familyRows.find((r) => (r as Record<string, unknown>)[`${mp.toLowerCase()}_item_id`]) as Record<string, unknown> | undefined)?.[`${mp.toLowerCase()}_item_id`] ?? '') ||
              sharedResults.find((r) => r.itemId)?.itemId || ''
            const addedSkus = new Set<string>()
            const addErrors = new Map<string, string>()
            if (/^\d+$/.test(famItemIdForAdd)) {
              const famMemberships = await prisma.sharedListingMembership.findMany({
                where: { marketplace: mp, itemId: famItemIdForAdd },
                select: { sku: true },
              })
              let memberSkus = new Set(famMemberships.map((m) => m.sku))
              // Audit R3 — FIRST ADOPT: a live ItemID with zero memberships is
              // exactly the case the adopt belt used to dead-end (add-variations
              // was skipped because we knew nothing about the listing). Adopt it
              // properly by reconciling memberships from eBay truth first.
              if (memberSkus.size === 0) {
                try {
                  const rec = await reconcileMembershipsFromEbay(famItemIdForAdd, mp, { oauthToken: token, connectionId: connection.id })
                  request.log.info({ itemId: famItemIdForAdd, rewritten: rec.rewritten }, 'ebay/push: first-adopt reconcile')
                  const again = await prisma.sharedListingMembership.findMany({
                    where: { marketplace: mp, itemId: famItemIdForAdd },
                    select: { sku: true },
                  })
                  memberSkus = new Set(again.map((m) => m.sku))
                } catch (err) {
                  request.log.warn({ err, itemId: famItemIdForAdd }, 'ebay/push: first-adopt reconcile failed — add-variations stays guarded')
                }
              }
              const prefix = mp.toLowerCase()
              const candidates = familyRows
                .filter((r) => (r as { _isParent?: boolean })._isParent !== true)
                .map((r) => r as Record<string, unknown>)
                .filter((r) => String(r.sku ?? '').trim() && !memberSkus.has(String(r.sku).trim()))
                .map((r) => ({
                  sku: String(r.sku).trim(),
                  price: Number(r[`${prefix}_price`] ?? r.price ?? 0),
                  quantity: capToFbm(r._productId as string | undefined, String(r.sku).trim(), Number(r[`${prefix}_qty`] ?? r.quantity ?? 0), mp),
                  specifics: Object.fromEntries(
                    Object.entries(r)
                      .filter(([k, v]) => k.startsWith('aspect_') && typeof v === 'string' && v.trim())
                      .map(([k, v]) => [k.slice('aspect_'.length).replace(/_/g, ' '), String(v).trim()]),
                  ),
                }))
                .filter((c) => c.price > 0)
              if (memberSkus.size > 0 && candidates.length > 0) {
                try {
                  const addRes = await addVariationsToListing(famItemIdForAdd, mp, candidates, { oauthToken: token, connectionId: connection.id })
                  if (addRes.added > 0) for (const c of candidates.slice(0, addRes.added + addRes.skippedExisting)) addedSkus.add(c.sku)
                  request.log.info({ itemId: famItemIdForAdd, added: addRes.added, ack: addRes.ebayAck }, 'ebay/push: variations added to live listing')
                } catch (err: unknown) {
                  const msg = err instanceof Error ? err.message : String(err)
                  for (const c of candidates) addErrors.set(c.sku, msg)
                  request.log.error({ err, itemId: famItemIdForAdd }, 'ebay/push: add-variations failed')
                }
              }
            }

            // Count integrity ("only pushing 66 rows"): a shared family used to
            // collapse N child rows into ONE result line, so the operator's
            // row count never reconciled with what they selected. Every child
            // row now gets its own explicit line — adopted children are
            // HANDLED (their quantities ride the pool fan-out), not dropped.
            const familyOk = sharedResults.every((r) => r.status !== 'ERROR')
            const famItemId = sharedResults.find((r) => r.itemId)?.itemId ?? (famItemIdForAdd || undefined)
            for (const child of familyRows) {
              if ((child as { _isParent?: boolean })._isParent === true) continue
              const csku = String((child as { sku?: unknown }).sku ?? '')
              if (!csku) continue
              const addErr = addErrors.get(csku)
              perRowResults.push({
                sku: csku,
                market: mp,
                status: addErr ? 'ERROR' : !familyOk ? 'ERROR' : addedSkus.has(csku) ? 'PUSHED' : 'POOL',
                message: addErr
                  ? `add variation failed: ${addErr.slice(0, 200)}`
                  : addedSkus.has(csku)
                  ? `variation ADDED to ItemID ${famItemId} — quantity follows the pool fan-out`
                  : familyOk
                  ? `adopted${famItemId ? ` under ItemID ${famItemId}` : ''} — live; price/quantity follow the pool fan-out`
                  : 'family push failed — see the parent row error',
                itemId: famItemId,
              })
            }
            continue
          }
          // Multi-SKU family — push as variation group.
          // Use the parent row's SKU as the inventoryItemGroupKey so that eBay
          // Seller Hub shows the parent SKU as "Etichetta personalizzata" (Custom Label)
          // rather than the internal UUID platformProductId.
          const parentRowForKey = familyRows.find(r => r._isParent) ?? familyRows[0]
          const resolvedGroupKey = (parentRowForKey.sku as string) || familyKey
          // Incident #40 — curated ListingImage overrides for this family (the
          // same resolution the image-tab publish uses). Absent curation, the
          // legacy row/ProductImage sourcing applies unchanged.
          let curatedOverrides: Awaited<ReturnType<typeof computeCuratedImageOverrides>> | undefined
          try {
            const famParentPid = String((parentRowForKey as Record<string, unknown>)._productId ?? '')
            if (famParentPid) {
              // Per-market pick wins over the legacy global column, so the axis
              // the images tab shows for THIS market is the one we publish by.
              const { readImageAxisPreference } = await import('../services/ebay-image-axis-preference.service.js')
              const famImageAxis = await readImageAxisPreference(famParentPid, marketplace)
              const co = await computeCuratedImageOverrides(
                famParentPid,
                familyRows.filter((r) => (r as Record<string, unknown>)._isParent !== true) as Array<Record<string, unknown>>,
                famImageAxis,
              )
              if (co.hasCuration) curatedOverrides = co
            }
          } catch (err) {
            request.log.warn({ err, familyKey }, 'ebay/push: curated-image override resolution failed — row images apply')
          }

          // EFX P9e — per-market FAMILY content. A variation listing carries ONE
          // title/subtitle/description at the PARENT level (children differ only
          // by aspects), so per-market family content = the PARENT product's own
          // saved content for THIS market. Resolve it exactly like the single-SKU
          // path (UK→GB region map, snapshot-authoritative subtitle), falling back
          // to the active-market parent row when the market has none — so a single
          // IT+DE+FR family push sends each market its own parent title/description/
          // subtitle instead of the active market's to every one.
          const familyContentRegion = mp === 'UK' ? 'GB' : mp;
          const parentContentListing = parentRowForKey._productId
            ? await prisma.channelListing.findFirst({
                where: { productId: parentRowForKey._productId as string, channel: 'EBAY', region: familyContentRegion },
                select: { title: true, description: true, platformAttributes: true, flatFileSnapshot: true },
              })
            : null;
          const parentContent = resolvePerMarketContent(parentContentListing, {
            title: parentRowForKey.title as string | undefined,
            description: parentRowForKey.description as string | undefined,
            subtitle: parentRowForKey.subtitle as string | undefined,
          });

          // ED.2 — dynamic description for the FAMILY: a variation listing carries
          // ONE description at the group level, so the theme renders per-group
          // (colour-sectioned) galleries into it. Inert without a theme; render
          // errors fall back to the raw body — never blocks a push.
          // ED v2 polish — {{policies}}: the same candidate ids pushVariationGroup
          // resolves for the offers below (parent row → connection default →
          // this market's snapshot guard), mapped to display names. Display-only,
          // fail-open, and a cache warm-up for the push's own snapshot call.
          const famConnPolicies = (((connection.connectionMetadata ?? {}) as Record<string, unknown>).ebayPolicies ?? {}) as {
            fulfillmentPolicyId?: string; paymentPolicyId?: string; returnPolicyId?: string;
          }
          const famPolicyNames = await resolvePolicyDisplayNames(connection.id, marketplaceId, {
            fulfillmentId: (parentRowForKey.fulfillment_policy_id as string | undefined) || famConnPolicies.fulfillmentPolicyId,
            paymentId: (parentRowForKey.payment_policy_id as string | undefined) || famConnPolicies.paymentPolicyId,
            returnId: (parentRowForKey.return_policy_id as string | undefined) || famConnPolicies.returnPolicyId,
          })
          const themedFamily = await renderListingDescriptionSafe(prisma, {
            productId: String(parentRowForKey._productId ?? ''),
            marketplace: mp,
            mode: 'group',
            body: parentContent.description ?? '',
            title: parentContent.title ?? String(parentRowForKey.title ?? ''),
            subtitle: parentContent.subtitle,
            policies: famPolicyNames,
          })
          if (themedFamily.warnings.length > 0) {
            request.log.info({ family: resolvedGroupKey, mp, warnings: themedFamily.warnings }, 'ebay-push description-theme warnings')
          }
          const themedParentContent = { ...parentContent, description: themedFamily.html }

          const groupResults = await pushVariationGroup(
            resolvedGroupKey,
            familyRows,
            mp,
            token,
            connection.id,
            (connection.connectionMetadata ?? {}) as Record<string, unknown>,
            EBAY_API_BASE,
            marketplaceId,
            capToFbm,
            // Incident #40 — the flat-file push HONORS curated images: with no
            // overrides it re-sent row/ProductImage sets and clobbered the
            // images-manager's live carousel on every push (the next drawer
            // publish flipped it back). Curation, when present, always wins.
            curatedOverrides?.imageOverrideByColor,
            curatedOverrides?.pictureAxis,
            curatedOverrides?.imageOverrideBySku,
            curatedOverrides?.groupImageOverride,
            // `publishesDrafts`: Push is the flat file's publish, so a still-draft on this site may be sent.
            { warningsSink: axisWarnings, parentContent: themedParentContent, publishesDrafts: true, ...(curatedOverrides?.omitImageVariesBy ? { omitImageVariesBy: true } : {}) }, // EFX D7 warnings + P9e per-market parent content (ED.2: theme-rendered)
          );
          perRowResults.push(...groupResults);

          // ED v2 P5 — a clean family push delivered the themed description:
          // stamp it (fire-and-forget) so the staleness badge clears. Any ERROR
          // in the group → no stamp (stale-until-clean is the safe direction).
          {
            const famStampPid = String(parentRowForKey._productId ?? '')
            if (
              famStampPid &&
              groupResults.some((g) => g.status === 'PUSHED') &&
              groupResults.every((g) => g.status !== 'ERROR')
            ) {
              stampDescriptionPushSafe(
                prisma,
                { productId: famStampPid, marketplace: mp, themeId: themedFamily.themeId, themeVersion: themedFamily.themeVersion },
                (msg) => request.log.warn({ family: resolvedGroupKey, mp }, msg),
              )
            }
          }

          // Post-publish PARITY GUARD (GALE incident 2026-07-18: 19/20
          // variations live, 367 vs 398 units — silent for weeks). Read the
          // live listing back and compare against this push's child rows;
          // drift becomes a loud warning in the SAME push, never silent.
          try {
            const prefixP = mp.toLowerCase()
            const famItemIdRow = familyRows.find((r) => /^\d+$/.test(String((r as Record<string, unknown>)[`${prefixP}_item_id`] ?? '')))
            const famItemId = String((famItemIdRow as Record<string, unknown> | undefined)?.[`${prefixP}_item_id`] ?? '')
            const groupOk = groupResults.every((g) => g.status !== 'ERROR')
            if (groupOk && /^\d+$/.test(famItemId)) {
              const parityXml = `<?xml version="1.0" encoding="utf-8"?>\n<GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ItemID>${famItemId}</ItemID></GetItemRequest>`
              const parityGot = await callTradingApi('GetItem', parityXml, { oauthToken: token, siteId: siteIdForMarket(mp), connectionId: connection.id, market: mp })
              const liveVars = parseLiveVariations(parityGot.raw)
              const childRowsP = familyRows.filter((r) => (r as Record<string, unknown>)._isParent !== true && String((r as Record<string, unknown>).sku ?? '').trim())
              if (liveVars.length > 0 && liveVars.length < childRowsP.length) {
                const liveSet = new Set(liveVars.map((v) => v.sku))
                const missing = childRowsP.map((r) => String((r as Record<string, unknown>).sku)).filter((sk) => !liveSet.has(sk))
                axisWarnings.push(`parity: listing ${famItemId} shows ${liveVars.length}/${childRowsP.length} variations live — missing: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''} (eBay can take a minute to reflect just-added variations; re-run Verify if this persists)`)
              }
            }
          } catch (err) {
            request.log.warn({ err, familyKey }, 'ebay/push: parity read-back failed (non-fatal)')
          }
          continue;
        }

        // Single-SKU family — existing per-row flow
        const row = familyRows[0];
        const sku = row.sku as string;
        if (!sku) {
          perRowResults.push({ sku: '', market: mp, status: 'ERROR', message: 'Missing SKU' });
          continue;
        }
        // Shell/extra-listing parent alone (its children are synthesized _shared
        // rows that never ride a push): route through the shared push — the
        // adopt belt makes it a safe no-op (POOL). The single-SKU path would
        // mint a phantom standalone offer for the parent SKU.
        if (row.shared_sku_listing === true && String((row as Record<string, unknown>).parentage ?? '').trim().toLowerCase() === 'parent') {
          try {
            const sharedResults: SharedListingResult[] = await pushSharedListings(
              [row] as Array<Record<string, unknown>>,
              { oauthToken: token, connectionId: connection.id, market: mp, capQty: capToFbm, accountMetadata: connection.connectionMetadata },
            )
            for (const sr of sharedResults) {
              perRowResults.push({
                sku: sr.parentSku, market: mp,
                status: sr.status === 'ERROR' ? 'ERROR' : sr.status === 'SKIPPED_EXISTS' ? 'POOL' : 'PUSHED',
                message: sr.itemId ? `${sr.message} (ItemID ${sr.itemId})` : sr.message,
                itemId: sr.itemId,
              })
            }
          } catch (err) {
            perRowResults.push({ sku, market: mp, status: 'ERROR', message: `shared listing push failed: ${err instanceof Error ? err.message : String(err)}` })
          }
          continue;
        }
        // Multi-listing belt: an explicit CHILD alone in its "family" means its
        // parent isn't in this push (skipped, filtered, or missing). Pushing it
        // down the single-SKU path would mint a standalone offer for a variant —
        // a phantom listing. Clear per-row error instead.
        {
          const parentage = String((row as Record<string, unknown>).parentage ?? '').trim().toLowerCase();
          if (parentage === 'child' || parentage === 'variant') {
            perRowResults.push({
              sku, market: mp, status: 'ERROR',
              message: `Variant of "${String((row as Record<string, unknown>).parent_sku ?? '?')}" — include its parent in the push (a variant never publishes as a standalone listing)`,
            });
            continue;
          }
          // Incident #38 — DB-TRUTH belt: parentage cells can be blank/wrong;
          // the catalog tree is the authority. A row whose PRODUCT is a child
          // never mints a standalone listing.
          const rowPid = String((row as Record<string, unknown>)._productId ?? '');
          if (rowPid) {
            const treeRow = await prisma.product.findFirst({ where: { id: rowPid }, select: { parentId: true } });
            if (treeRow?.parentId) {
              const treeParent = await prisma.product.findFirst({ where: { id: treeRow.parentId }, select: { sku: true } });
              perRowResults.push({
                sku, market: mp, status: 'ERROR',
                message: `"${sku}" is a variant of family "${treeParent?.sku ?? 'unknown'}" in the catalog — include that parent row in the push; a variant never publishes standalone`,
              });
              continue;
            }
          }
        }

        const prefix = mp.toLowerCase() as Lowercase<Market>;
        const currency = await marketCurrency('EBAY', mp); // P4.4a — the Marketplace row
        const lang = await ebayListingLanguage(mp);
        const price = Number(row[`${prefix}_price`] ?? row.price ?? 0);

        // P0: reject before touching eBay API so the operator gets a clear message
        if (!price || price <= 0) {
          perRowResults.push({ sku, market: mp, status: 'ERROR', message: `No ${mp} price set — enter a price before pushing` });
          continue;
        }

        // FCF.3 — cap at FBM-available so eBay never lists more than we hold.
        const qty = capToFbm(row._productId as string | undefined, sku, Number(row[`${prefix}_qty`] ?? row.quantity ?? 0), mp);
        // Diagnostic — per-variant qty trace on the wire (api mode). No secrets.
        request.log.info({ sku, rawItQty: row[`${prefix}_qty`] ?? null, sharedQty: row.quantity ?? null, cappedQty: qty }, 'ebay-push qty-trace');

        // FM/25004 — never PUT an inventory_item with quantity 0 (eBay error 25004
        // "quantity must be greater than 0"). Mirror the price guard above: report a
        // clear per-SKU reason and skip this row. NOT applied to the deactivate/offer
        // path, which legitimately sets availableQuantity 0 to keep the ItemID.
        const buffer = row._productId ? (bufferByListing.get(`${row._productId}::${mp.toUpperCase()}`) ?? 0) : 0;
        // !(> 0), not `<= 0`, so a non-finite quantity (NaN/null) is also caught.
        if (!(Number(qty) > 0)) {
          perRowResults.push({ sku, market: mp, status: 'ERROR', message: `Out of stock — the shared pool has 0 available for this variant${buffer > 0 ? ` (buffer ${buffer})` : ''}. eBay can't list a 0-quantity variant (error 25004); restock or lower the buffer, then re-push.` });
          continue;
        }

        // Condition is never guessed (Owner 2026-10-04): this row IS the listing's main row, and the inventory_item PUT
        // replaces the whole item, so a blank condition is refused by name before anything reaches eBay.
        const rawCond = String(row.condition ?? '').trim();
        if (!rawCond) {
          perRowResults.push({ sku, market: mp, status: 'ERROR', message: EBAY_CONDITION_NOT_GUESSED });
          continue;
        }

        // EFX P9e — per-market content: the flat row carries only the ACTIVE
        // market's title/description/subtitle. Re-resolve THIS market's own saved
        // content from its ChannelListing (+ its snapshot for the snapshot-
        // authoritative subtitle), falling back to the row (active) value when
        // this market has none — so a single IT+DE+FR push sends each its own copy.
        const contentRegion = mp === 'UK' ? 'GB' : mp;
        const marketContentListing = row._productId
          ? await prisma.channelListing.findFirst({
              where: { productId: row._productId as string, channel: 'EBAY', region: contentRegion },
              select: { title: true, description: true, platformAttributes: true, flatFileSnapshot: true },
            })
          : null;
        const marketContent = resolvePerMarketContent(marketContentListing, {
          title: row.title as string | undefined,
          description: row.description as string | undefined,
          subtitle: row.subtitle as string | undefined,
        });

        try {
          const encodedSku = encodeURIComponent(sku);
          const invUrl = `${EBAY_API_BASE}/sell/inventory/v1/inventory_item/${encodedSku}`;

          const imageUrls: string[] = [];
          for (let i = 1; i <= 6; i++) {
            const url = row[`image_${i}`] as string | undefined;
            if (url) imageUrls.push(url);
          }

          // Build aspects — deduplicate by lowercase key so both aspect_Colore and
          // aspect_colore (buildFlatRow writes both) collapse to one entry.
          const singleAspectMap = new Map<string, string[]>(); // lowercase → value
          const singleAspectNames = new Map<string, string>(); // lowercase → display name
          for (const [key, val] of Object.entries(row)) {
            if (key.startsWith('aspect_') && typeof val === 'string' && val) {
              const displayName = key.slice('aspect_'.length).replace(/_/g, ' ');
              const lk = displayName.toLowerCase();
              if (!singleAspectMap.has(lk)) { // first encountered wins (cased > lowercase)
                singleAspectMap.set(lk, [val]);
                singleAspectNames.set(lk, displayName);
              }
            }
          }
          if (row.ean) singleAspectMap.set('ean', [row.ean as string]);
          if (row.mpn) singleAspectMap.set('mpn', [row.mpn as string]);

          // Brand injection — same logic as pushVariationGroup. The eBay market-locale
          // brand aspect key (Marca/Marke/Marque/Brand) is REQUIRED; missing it causes
          // eBay error 25002 at publish.
          const SINGLE_BRAND_ASPECT: Record<string, string> = {
            IT: 'Marca', ES: 'Marca', DE: 'Marke', FR: 'Marque', UK: 'Brand', GB: 'Brand',
          }
          const singleTargetBrand = SINGLE_BRAND_ASPECT[mp.toUpperCase()] ?? 'Brand'
          const singleBrandAliases = new Set(['marca', 'brand', 'marke', 'marque', 'marka'])
          const existingBrandLk = [...singleAspectMap.keys()].find(k => singleBrandAliases.has(k))
          if (existingBrandLk && singleAspectNames.get(existingBrandLk) !== singleTargetBrand) {
            // Rename e.g. 'brand' → 'Marca' for EBAY_IT
            const v = singleAspectMap.get(existingBrandLk)!
            singleAspectMap.delete(existingBrandLk)
            singleAspectNames.delete(existingBrandLk)
            singleAspectMap.set(singleTargetBrand.toLowerCase(), v)
            singleAspectNames.set(singleTargetBrand.toLowerCase(), singleTargetBrand)
          } else if (!existingBrandLk) {
            // Prefer operator-typed brand column; fall back to _brand (DB copy) then DB lookup.
            let brandVal = (row.brand as string | undefined ?? '').trim()
              || (row._brand as string | undefined ?? '').trim()
            if (!brandVal) {
              try {
                const brandProd = await prisma.product.findFirst({ where: { sku }, select: { brand: true } })
                brandVal = brandProd?.brand?.trim() ?? ''
              } catch { /* ignore */ }
            }
            const bv = brandVal || 'Xavia'
            singleAspectMap.set(singleTargetBrand.toLowerCase(), [bv])
            singleAspectNames.set(singleTargetBrand.toLowerCase(), singleTargetBrand)
          }
          // Unconditional safety net
          if (!singleAspectMap.has(singleTargetBrand.toLowerCase())) {
            singleAspectMap.set(singleTargetBrand.toLowerCase(), ['Xavia'])
            singleAspectNames.set(singleTargetBrand.toLowerCase(), singleTargetBrand)
          }

          // EAN 'Does not apply' fallback — same as variation path
          const EAN_ALIASES_SINGLE = new Set(['ean', 'gtin', 'upc', 'isbn'])
          const hasEanAspect = [...singleAspectMap.keys()].some(k => EAN_ALIASES_SINGLE.has(k))
          if (!hasEanAspect && !row.ean) {
            singleAspectMap.set('ean', ['Does not apply'])
            singleAspectNames.set('ean', 'EAN')
          }

          // Reconstruct with original-cased display names
          const aspects: Record<string, string[]> = {}
          for (const [lk, v] of singleAspectMap) {
            aspects[singleAspectNames.get(lk) ?? lk] = v
          }

          // Translate numeric conditionId ('1000') to eBay ConditionEnum ('NEW'); a blank one was refused above.
          const condition = CONDITION_ID_TO_ENUM[rawCond] ?? rawCond;

          const pkgSize = buildPackageWeightAndSize(row);
          const invBody = {
            product: {
              // EFX P9e — this market's own title/description (falls back to row).
              title: marketContent.title || sku,
              description: marketContent.description ?? '',
              imageUrls,
              aspects,
              // Always set ean/mpn explicitly — 'Does not apply' is the eBay-standard
              // sentinel for products without a GTIN/barcode.
              ean: row.ean ? [String(row.ean)] : ['Does not apply'],
              mpn: row.mpn ? String(row.mpn) : 'Does not apply',
            },
            condition,
            availability: {
              shipToLocationAvailability: { quantity: qty },
            },
            ...(pkgSize ? { packageWeightAndSize: pkgSize } : {}),
          };

          const invRes = await ebaySend(connection.id, invUrl, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              'Content-Language': lang,
              'Accept-Language': lang,
              'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
            },
            body: JSON.stringify(invBody),
          });

          if (!invRes.ok) {
            const errBody = await invRes.text().catch(() => '');
            perRowResults.push({
              sku,
              market: mp,
              status: 'ERROR',
              message: `Inventory API error ${invRes.status} (we sent quantity=${Number(qty)}): ${errBody.slice(0, 200)}`,
            });
            continue;
          }

          const categoryId = row.category_id as string | undefined;
          if (categoryId) {
            // Single headers object reused for all steps (mirrors ebay-publish.adapter.ts).
            // Both Content-Language AND Accept-Language required on every Inventory API call.
            const singleHeaders = {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              'Content-Language': lang,
              'Accept-Language': lang,
              Accept: 'application/json',
              'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
            };

            // Policy waterfall — row data → connectionMetadata → live snapshot.
            // Hard-fail if merchantLocationKey cannot be resolved (causes error 25002).
            const connMeta = ((connection.connectionMetadata ?? {}) as Record<string, unknown>)
            // P4.1d — the same reconciliation the GROUP publisher runs, from the
            // one accessor. 🔴 This path used to WARN and continue when the
            // account snapshot was unavailable, writing the unverified ids
            // anyway — which is precisely the behaviour FFP.12 was written to
            // stop in the other builder: another market's policy on the offer
            // creates an unpublishable draft that then fails EVERY publish with
            // an opaque, mixed-locale 25007. Two builders, one lesson learned in
            // only one of them. It refuses here too now.
            const sPolicies = await reconcileEbayPolicies({
              connectionId: connection.id, marketplaceId, market: mp,
              rowOverrides: row as Record<string, unknown>,
              accountDefaults: (connMeta.ebayPolicies ?? {}) as Record<string, string>,
            })
            if (sPolicies.message || !sPolicies.policies) {
              perRowResults.push({ sku, market: mp, status: 'ERROR',
                message: sPolicies.message ?? `Could not resolve ${mp} business policies.` })
              continue
            }
            let sFulfillmentId = sPolicies.policies.fulfillmentPolicyId
            let sPaymentId     = sPolicies.policies.paymentPolicyId
            let sReturnId      = sPolicies.policies.returnPolicyId
            let sMlk           = sPolicies.policies.merchantLocationKey
            if (!sMlk) {
              perRowResults.push({ sku, market: mp, status: 'ERROR',
                message: 'Missing merchantLocation: add an inventory location in eBay Seller Hub > Inventory > Locations' })
              continue
            }

            // ED.2 — dynamic description: wrap this market's body in its assigned
            // theme (auto gallery/specs/policy blocks). Inert without a theme;
            // any render error falls back to the raw body — never blocks a push.
            // ED v2 polish — {{policies}}: display names for the very ids this
            // offer carries (snapshot is 5-min cached, so this is a cache hit
            // after the waterfall above). Display-only; absent on any failure.
            const singlePolicyNames = await resolvePolicyDisplayNames(connection.id, marketplaceId, {
              fulfillmentId: sFulfillmentId || undefined,
              paymentId: sPaymentId || undefined,
              returnId: sReturnId || undefined,
            })
            const themedSingle = await renderListingDescriptionSafe(prisma, {
              productId: String(row._productId ?? ''),
              marketplace: mp,
              mode: 'single',
              sku,
              body: marketContent.description ?? '',
              title: marketContent.title ?? String(row.title ?? ''),
              subtitle: marketContent.subtitle,
              policies: singlePolicyNames,
            })
            if (themedSingle.warnings.length > 0) {
              request.log.info({ sku, mp, warnings: themedSingle.warnings }, 'ebay-push description-theme warnings')
            }

            const offerBody: Record<string, unknown> = {
              sku,
              marketplaceId,
              format: 'FIXED_PRICE',
              // EFX P9e — this market's own description + subtitle (falls back to row).
              listingDescription: themedSingle.html,
              ...(marketContent.subtitle ? { subtitle: marketContent.subtitle } : {}),
              categoryId,
              pricingSummary: { price: { value: price.toFixed(2), currency } },
              listingPolicies: {
                ...(sFulfillmentId ? { fulfillmentPolicyId: sFulfillmentId } : {}),
                ...(sPaymentId     ? { paymentPolicyId: sPaymentId }         : {}),
                ...(sReturnId      ? { returnPolicyId: sReturnId }           : {}),
                // EFX P9a — Best Offer (Trattativa), nested under listingPolicies.
                bestOfferTerms: buildBestOfferTerms(row, currency),
              },
              merchantLocationKey: sMlk,
              // EFX P9f — max qty per buyer: added below once the offer is known (wave 2: blank keeps eBay's limit).
            };

            // Check if offer exists
            const getOfferUrl = `${EBAY_API_BASE}/sell/inventory/v1/offer?sku=${encodedSku}&marketplace_id=${marketplaceId}`;
            const getOfferRes = await ebaySend(connection.id, getOfferUrl, { headers: singleHeaders });

            let offerId: string | null = null;
            let liveOffer: Record<string, unknown> | null = null;
            if (getOfferRes.ok) {
              // CX — the FIXED_PRICE offer of this market, never `offers[0]` (possibly an auction).
              const offerData = (await getOfferRes.json()) as { offers?: unknown };
              liveOffer = ebayFixedPriceOfferOf(offerData.offers, marketplaceId);
              offerId = (liveOffer?.offerId as string | undefined) ?? null;
            }
            // Wave 2 — updateOffer replaces the whole offer: a blank (or invalid) Max per buyer carries eBay's current limit.
            Object.assign(offerBody, offerQuantityLimit(resolveQuantityLimitPerBuyer(row), liveOffer));

            if (offerId) {
              const updateOfferRes = await ebaySend(connection.id,
                `${EBAY_API_BASE}/sell/inventory/v1/offer/${offerId}`,
                { method: 'PUT', headers: singleHeaders, body: JSON.stringify(offerBody) },
              );
              if (!updateOfferRes.ok) {
                const errBody = await updateOfferRes.text().catch(() => '');
                perRowResults.push({ sku, market: mp, status: 'ERROR',
                  message: `Offer update ${updateOfferRes.status}: ${errBody.slice(0, 300)}` });
                continue;
              }
            } else {
              const createOfferRes = await ebaySend(connection.id, `${EBAY_API_BASE}/sell/inventory/v1/offer`, {
                method: 'POST', headers: singleHeaders, body: JSON.stringify(offerBody),
              });
              if (createOfferRes.ok) {
                const offerResp = (await createOfferRes.json()) as { offerId?: string };
                offerId = offerResp.offerId ?? null;
              } else {
                const errBody = await createOfferRes.text().catch(() => '');
                perRowResults.push({ sku, market: mp, status: 'ERROR',
                  message: `Offer create ${createOfferRes.status}: ${errBody.slice(0, 300)}` });
                continue;
              }
            }

            if (offerId) {
              const publishRes = await ebaySend(connection.id,
                `${EBAY_API_BASE}/sell/inventory/v1/offer/${offerId}/publish`,
                { method: 'POST', headers: singleHeaders, body: '{}' },
              );

              if (publishRes.ok) {
                const pubData = (await publishRes.json()) as { listingId?: string };
                const itemId = pubData.listingId;

                // Update DB
                const productId = row._productId as string | undefined;
                const region = mp === 'UK' ? 'GB' : mp;
                if (productId) {
                  await prisma.channelListing.updateMany({
                    where: { productId, channel: 'EBAY', region },
                    data: {
                      externalListingId: itemId,
                      listingStatus: 'ACTIVE',
                      offerActive: true,
                    },
                  });
                  const activated = await prisma.channelListing.findMany({
                    where: { productId, channel: 'EBAY', region },
                    select: { id: true },
                  });
                  void syncActivatedListings(activated.map((l) => l.id));
                }

                // ED v2 P5 — single-SKU delivery carried the themed description
                // too: stamp it (fire-and-forget; never blocks the push).
                if (productId) {
                  stampDescriptionPushSafe(
                    prisma,
                    { productId, marketplace: mp, themeId: themedSingle.themeId, themeVersion: themedSingle.themeVersion },
                    (msg) => request.log.warn({ sku, mp }, msg),
                  )
                }

                perRowResults.push({ sku, market: mp, status: 'PUSHED', message: 'Listed', itemId });
                continue;
              } else {
                const errBody = await publishRes.text().catch(() => '');
                perRowResults.push({
                  sku,
                  market: mp,
                  status: 'ERROR',
                  message: `Publish ${publishRes.status}: ${errBody.slice(0, 300)}`,
                });
                continue;
              }
            }
          }

          // No category_id: inventory_item was updated but no offer was created — item is
          // not live on eBay. Surface as an error so the operator can see the gap.
          perRowResults.push({ sku, market: mp, status: 'ERROR', message: 'category_id is required — set a category in the flat-file before pushing (offer not created, item not live)' });
        } catch (err: unknown) {
          perRowResults.push({
            sku,
            market: mp,
            status: 'ERROR',
            message: err instanceof Error ? err.message : 'Unknown error',
          });
        }
        } catch (err: unknown) {
          // Family-level guard (see loop head) — the REAL failure surfaces as
          // this family's ERROR result instead of a bare 500 for the whole push.
          const famSku = String((familyRows.find((r) => r._isParent === true) ?? familyRows[0])?.sku ?? familyKey);
          request.log.error({ err, familyKey, market: mp }, 'ebay/flat-file/push: family failed');
          perRowResults.push({
            sku: famSku,
            market: mp,
            status: 'ERROR',
            message: `family push failed: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }

    // ── Count integrity: EVERY row of the operator's scope gets a line ──
    // (1) family-header parents pushed as groups never had their own line;
    // (2) adopted rows excluded client-side (pool-managed) appeared nowhere.
    // Without these, history said "66 pushed" for a 105-row file.
    const primaryMp = (targetMarkets[0] ?? marketplace).toUpperCase();
    const linedSkus = new Set(perRowResults.map((r) => `${r.sku}::${r.market}`));
    for (const r of rows as Array<Record<string, unknown>>) {
      const sku = String(r.sku ?? '').trim();
      if (!sku) continue;
      const isParent = r._isParent === true || String(r.parentage ?? '').toLowerCase() === 'parent';
      if (!isParent) continue;
      for (const mp of targetMarkets) {
        if (!linedSkus.has(`${sku}::${mp}`)) {
          perRowResults.push({ sku, market: mp, status: 'FAMILY', message: 'family header — variations push individually' });
          linedSkus.add(`${sku}::${mp}`);
        }
      }
    }
    for (const pr of pooledRows) {
      const sku = String(pr?.sku ?? '').trim();
      if (!sku) continue;
      perRowResults.push({
        sku,
        market: primaryMp,
        status: 'POOL',
        ...(pr.itemId ? { listingId: String(pr.itemId) } : {}),
        message: `adopted row${pr.itemId ? ` (ItemID ${pr.itemId})` : ''} — price/quantity managed via the pool fan-out`,
      });
    }

    const pushed = perRowResults.filter((r) => r.status === 'PUSHED').length;
    const errors = perRowResults.filter((r) => r.status === 'ERROR').length;
    const pooled = perRowResults.filter((r) => r.status === 'POOL').length;

    // Durable push-history record (mirrors AmazonFlatFileFeedJob) so a failed push
    // is inspectable forever, not a 3-second toast. Non-fatal.
    let apiJobId = asyncJobId;
    try {
      const j = asyncJobId
        ? await prisma.ebayPushJob.update({
            where: { id: asyncJobId },
            data: {
              status: errors === 0 ? 'DONE' : pushed === 0 ? 'FATAL' : 'PARTIAL',
              pushed,
              failed: errors,
              perSkuResults: perRowResults as any,
              warnings: oversellWarnings as any,
              completedAt: new Date(),
            },
          })
        : await prisma.ebayPushJob.create({
        data: {
          mode: 'api',
          markets: targetMarkets,
          skuCount: rows.length + pooledRows.length,
          status: errors === 0 ? 'DONE' : pushed === 0 ? 'FATAL' : 'PARTIAL',
          pushed,
          failed: errors,
          perSkuResults: perRowResults as any,
          warnings: oversellWarnings as any,
          completedAt: new Date(),
        },
      });
      apiJobId = j.id;
    } catch (e) {
      request.log.warn({ err: e }, 'ebay/flat-file/push: failed to persist EbayPushJob (non-fatal)');
    }

    // FFP.5 — real-time: itemId/status writebacks just landed in the DB; tell
    // every open flat-file tab to refresh instead of waiting for a manual reload.
    try {
      publishOrderEvent({
        type: 'ebay_push.status_changed', jobId: apiJobId, taskId: '',
        status: errors === 0 ? 'DONE' : pushed === 0 ? 'FATAL' : 'PARTIAL',
        pushed, failed: errors, ts: Date.now(),
      });
    } catch { /* SSE is best-effort */ }

    };

    setImmediate(() => {
      runApiPush().catch(async (err) => {
        request.log.error(err, 'ebay/flat-file/push: background push crashed');
        if (asyncJobId) {
          await prisma.ebayPushJob.update({
            where: { id: asyncJobId },
            data: { status: 'FATAL', errorMessage: err instanceof Error ? err.message : String(err), completedAt: new Date() },
          }).catch(() => {});
        }
        try {
          publishOrderEvent({ type: 'ebay_push.status_changed', jobId: asyncJobId, taskId: '', status: 'FATAL', pushed: 0, failed: 0, ts: Date.now() });
        } catch { /* best-effort */ }
      });
    });

    return reply.send({ mode: 'api', async: true, jobId: asyncJobId, message: 'Publishing in the background — live results in Push History.' });
  });

  // ── GET /api/ebay/flat-file/pushes ──────────────────────────────────
  // Durable push history so a failed "Push to eBay" is inspectable forever
  // (the eBay parallel of GET /amazon/flat-file/feeds).
  fastify.get<{ Querystring: { limit?: string } }>('/ebay/flat-file/pushes', async (request, reply) => {
    const limit = Math.min(Number(request.query.limit ?? 25) || 25, 100);
    const pushes = await prisma.ebayPushJob.findMany({
      orderBy: { submittedAt: 'desc' },
      take: limit,
    });
    return reply.send({ pushes });
  });

  // ── POST /api/ebay/flat-file/export ─────────────────────────────────
  // A1 (XLSM hybrid) — spreadsheet-sized JSON bodies (base64 Excel / row arrays)
  // breach Fastify's default 1 MB bodyLimit long before the inline guards run.
  // (FFT.1 — FX_BODY_LIMIT is declared above the PATCH /rows route, shared with
  // save/push/publish.)

  // IE.1 — export the current grid to a downloadable file (tsv / csv / xlsx),
  // reusing the shared renderExport. The client sends the column list (id+label,
  // derived from its eBay column model) + the rows to export (all or a subset),
  // so partial export and a blank template (zero rows) are just a smaller `rows`.
  fastify.post<{
    Body: { rows?: Record<string, unknown>[]; columns: { id: string; label: string }[]; format?: 'tsv' | 'csv' | 'xlsx'; marketplace?: string }
  }>('/ebay/flat-file/export', { bodyLimit: FX_BODY_LIMIT }, async (request, reply) => {
    const { rows = [], columns = [], format = 'csv', marketplace = '' } = request.body ?? {};
    if (!Array.isArray(columns) || columns.length === 0) {
      return reply.code(400).send({ error: 'columns required' });
    }
    if (format !== 'tsv' && format !== 'csv' && format !== 'xlsx') {
      return reply.code(400).send({ error: `Unsupported export format "${format}"` });
    }
    const mp = String(marketplace || 'all').toLowerCase();
    const stamp = Date.now();
    try {
      // Collapse embedded tabs/newlines so one record never splits across lines.
      const flatRows = (rows as Record<string, unknown>[]).map((r) => {
        const o: Record<string, unknown> = {};
        for (const k of Object.keys(r)) {
          const v = r[k];
          o[k] = typeof v === 'string' ? v.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim() : v;
        }
        return o;
      });
      const { bytes, contentType } = await renderExport({ format, columns, rows: flatRows, filename: `ebay_${mp}` });
      let outBytes = bytes;
      if (format === 'csv') {
        // UTF-8 BOM so Numbers/Excel open as UTF-8 (Italian accents render correctly).
        const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
        outBytes = new Uint8Array(bom.length + bytes.length);
        outBytes.set(bom);
        outBytes.set(bytes, bom.length);
      }
      reply.header('Content-Type', format === 'csv' ? 'text/csv; charset=utf-8' : contentType);
      reply.header('Content-Disposition', `attachment; filename="ebay_${mp}_${stamp}.${format}"`);
      return reply.send(Buffer.from(outBytes));
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/export failed');
      return reply.code(500).send({ error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  // ── GET /api/ebay/flat-file/verify-item ─────────────────────────────
  // EI.6 — read-only adoption check: Trading GetItem for one ItemID, compared
  // against the SharedListingMembership rows the save created. Lets the
  // operator SEE that an adopted listing's variant SKUs are wired to the pool
  // before trusting the fan-out. Never writes anything.
  fastify.get<{ Querystring: { itemId?: string; marketplace?: string } }>(
    '/ebay/flat-file/verify-item',
    async (request, reply) => {
      const itemId = String(request.query.itemId ?? '').trim()
      const marketplace = String(request.query.marketplace ?? 'IT').toUpperCase()
      if (!/^\d+$/.test(itemId)) return reply.code(400).send({ error: 'numeric itemId required' })
      // MAP.6 — DERIVED from the eBay ItemID being worked on, with the channel's
      // primary as a fallback. The fallback is load-bearing, not laziness: an item
      // with no SharedListingMembership row yet cannot be derived FROM, and these
      // routes exist partly to create those rows — deriving strictly would 503 on
      // exactly the adoption case they are for. With one account both paths return
      // the same row, so today's behaviour is unchanged.
      const connection =
        (await tryResolveConnection({ itemId, marketplace })) ??
        (await tryResolveConnection({ channel: 'EBAY', primary: true }))
      if (!connection) return reply.code(503).send({ error: 'No active eBay connection' })
      // P0.7 — refuse (409, nothing sent) when this item belongs only to another eBay account; the
      // primary fallback above exists for items with no recorded account yet, not for those.
      try {
        await assertWriteAccount('EBAY', connection.id, { itemIds: [itemId] })
      } catch (err) {
        if (isWrongAccountWriteError(err)) return reply.code(409).send({ error: err.code, message: err.message })
        throw err
      }
      let token: string
      try {
        token = await ebayAuthService.getValidToken(connection.id)
      } catch (err: unknown) {
        return reply.code(503).send({ error: `Failed to get eBay token: ${err instanceof Error ? err.message : String(err)}` })
      }
      try {
        const xml = `<?xml version="1.0" encoding="utf-8"?>
<GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <ItemID>${itemId}</ItemID>
  <IncludeItemSpecifics>false</IncludeItemSpecifics>
  <OutputSelector>Item.Title</OutputSelector>
  <OutputSelector>Item.SellingStatus.ListingStatus</OutputSelector>
  <OutputSelector>Item.Variations.Variation.SKU</OutputSelector>
  <OutputSelector>Item.Variations.Variation.Quantity</OutputSelector>
  <OutputSelector>Item.Variations.Variation.SellingStatus.QuantitySold</OutputSelector>
</GetItemRequest>`
        const res = await callTradingApi('GetItem', xml, { oauthToken: token, siteId: siteIdForMarket(marketplace), connectionId: connection.id, market: marketplace })
        const raw = res.raw
        const title = /<Title>([^<]*)<\/Title>/.exec(raw)?.[1] ?? ''
        const status = /<ListingStatus>([^<]*)<\/ListingStatus>/.exec(raw)?.[1] ?? (raw ? 'Unknown' : 'DRY-RUN')
        const ebaySkus: string[] = []
        for (const m of raw.matchAll(/<Variation>[\s\S]*?<SKU>([^<]*)<\/SKU>[\s\S]*?<\/Variation>/g)) {
          if (m[1]) ebaySkus.push(m[1])
        }
        const memberships = await prisma.sharedListingMembership.findMany({
          where: { marketplace, itemId },
          select: { sku: true, productId: true },
        })
        const memberSkus = new Set(memberships.map((m) => m.sku))
        const ebaySet = new Set(ebaySkus)
        const matched = [...memberSkus].filter((s) => ebaySet.has(s))
        const missingOnEbay = [...memberSkus].filter((s) => !ebaySet.has(s))
        const extraOnEbay = ebaySkus.filter((s) => !memberSkus.has(s))
        const unlinked = memberships.filter((m) => !m.productId).map((m) => m.sku)
        return reply.send({
          itemId, marketplace, title, status,
          ebayVariantCount: ebaySkus.length,
          memberships: memberships.length,
          matched: matched.length,
          missingOnEbay, extraOnEbay, unlinked,
        })
      } catch (err: unknown) {
        request.log.error(err, 'verify-item failed')
        return reply.code(502).send({ error: err instanceof Error ? err.message : 'GetItem failed' })
      }
    },
  )

  // ── POST /api/ebay/flat-file/reconcile-item ─────────────────────────
  // Adopt a live listing AS IT IS: read its REAL variations (GetItem) and
  // rewrite this listing's memberships to the SKUs eBay actually has, mapped
  // to our pool products by variation specifics. Fixes listings whose live
  // custom labels differ from the imported file's SKUs (the GALE root cause —
  // without this, every quantity push targets non-existent variations and the
  // listing "reverts" forever). Reads eBay; writes only our DB.
  fastify.post<{ Body: { itemId?: string; marketplace?: string } }>(
    '/ebay/flat-file/reconcile-item',
    async (request, reply) => {
      const itemId = String(request.body?.itemId ?? '').trim()
      const marketplace = String(request.body?.marketplace ?? 'IT').toUpperCase()
      if (!/^\d+$/.test(itemId)) return reply.code(400).send({ error: 'numeric itemId required' })
      // MAP.6 — DERIVED from the eBay ItemID being worked on, with the channel's
      // primary as a fallback. The fallback is load-bearing, not laziness: an item
      // with no SharedListingMembership row yet cannot be derived FROM, and these
      // routes exist partly to create those rows — deriving strictly would 503 on
      // exactly the adoption case they are for. With one account both paths return
      // the same row, so today's behaviour is unchanged.
      const connection =
        (await tryResolveConnection({ itemId, marketplace })) ??
        (await tryResolveConnection({ channel: 'EBAY', primary: true }))
      if (!connection) return reply.code(503).send({ error: 'No active eBay connection' })
      // P0.7 — refuse (409, nothing sent) when this item belongs only to another eBay account; the
      // primary fallback above exists for items with no recorded account yet, not for those.
      try {
        await assertWriteAccount('EBAY', connection.id, { itemIds: [itemId] })
      } catch (err) {
        if (isWrongAccountWriteError(err)) return reply.code(409).send({ error: err.code, message: err.message })
        throw err
      }
      let token: string
      try {
        token = await ebayAuthService.getValidToken(connection.id)
      } catch (err: unknown) {
        return reply.code(503).send({ error: `Failed to get eBay token: ${err instanceof Error ? err.message : String(err)}` })
      }
      try {
        // Incident #42 — the listing's OWN parent SKU (its CL product) beats
        // pool-derived resolution: an ALT shell's memberships must group
        // under the SHELL, not the pool family's primary parent.
        let preferredParentSku: string | undefined
        try {
          const ownerCl = await prisma.channelListing.findFirst({
            where: { channel: 'EBAY', externalListingId: itemId, product: { deletedAt: null, parentId: null } },
            select: { product: { select: { sku: true } } },
          })
          if (ownerCl?.product?.sku && !/^\d+$/.test(ownerCl.product.sku)) preferredParentSku = ownerCl.product.sku
        } catch { /* preferred parent is best-effort */ }

        let result = await reconcileMembershipsFromEbay(itemId, marketplace, { oauthToken: token, connectionId: connection.id }, preferredParentSku)
        // Incident #42 — SKU-less variations (the Saponette case) can't become
        // memberships until pool SKUs exist on eBay. Adopt them (write pool
        // SKUs onto the live variations by specifics match), then reconcile
        // again so the final state is ordinary: one operation for the operator.
        let skulessAdoption: Awaited<ReturnType<typeof adoptSkulessVariations>> | undefined
        if (result.skuless > 0) {
          skulessAdoption = await adoptSkulessVariations(itemId, marketplace, { oauthToken: token, connectionId: connection.id }, preferredParentSku)
          if (skulessAdoption.adopted > 0) {
            result = await reconcileMembershipsFromEbay(itemId, marketplace, { oauthToken: token, connectionId: connection.id }, preferredParentSku)
          }
        }
        await clearFileExclusionForItem(itemId, marketplace, request.log)
        return reply.send({ ...result, ...(skulessAdoption ? { skulessAdoption } : {}) })
      } catch (err: unknown) {
        request.log.error(err, 'reconcile-item failed')
        return reply.code(502).send({ error: err instanceof Error ? err.message : 'Reconcile failed' })
      }
    },
  )


  // ── POST /api/ebay/flat-file/convert-axes-italian ───────────────────
  // Rename a LIVE listing's variation AXIS NAMES to the operator's Italian
  // standard (Color→Colore, Size→Taglia) via ReviseFixedPriceItem — matched by
  // SKU, each variation's EAN carried (eBay IT requires it). On success we
  // reconcile so our store reflects the new names and the drift flag clears.
  // Inventory-managed listings reject Trading revises and are reported as
  // needing an Inventory re-publish (the push already emits Italian).
  fastify.post<{ Body: { itemId?: string; marketplace?: string } }>(
    '/ebay/flat-file/convert-axes-italian',
    async (request, reply) => {
      const itemId = String(request.body?.itemId ?? '').trim()
      const marketplace = String(request.body?.marketplace ?? 'IT').toUpperCase()
      if (!/^\d+$/.test(itemId)) return reply.code(400).send({ error: 'numeric itemId required' })
      // MAP.6 — DERIVED from the eBay ItemID being worked on, with the channel's
      // primary as a fallback. The fallback is load-bearing, not laziness: an item
      // with no SharedListingMembership row yet cannot be derived FROM, and these
      // routes exist partly to create those rows — deriving strictly would 503 on
      // exactly the adoption case they are for. With one account both paths return
      // the same row, so today's behaviour is unchanged.
      const connection =
        (await tryResolveConnection({ itemId, marketplace })) ??
        (await tryResolveConnection({ channel: 'EBAY', primary: true }))
      if (!connection) return reply.code(503).send({ error: 'No active eBay connection' })
      // P0.7 — refuse (409, nothing sent) when this item belongs only to another eBay account; the
      // primary fallback above exists for items with no recorded account yet, not for those.
      try {
        await assertWriteAccount('EBAY', connection.id, { itemIds: [itemId] })
      } catch (err) {
        if (isWrongAccountWriteError(err)) return reply.code(409).send({ error: err.code, message: err.message })
        throw err
      }
      let token: string
      try {
        token = await ebayAuthService.getValidToken(connection.id)
      } catch (err: unknown) {
        return reply.code(503).send({ error: `Failed to get eBay token: ${err instanceof Error ? err.message : String(err)}` })
      }
      try {
        const { convertListingAxesToItalian } = await import('../services/ebay-axes-convert.service.js')
        const result = await convertListingAxesToItalian(itemId, marketplace, { oauthToken: token, connectionId: connection.id })
        // A live rename changes the axis names — reconcile so our store (and the
        // drift flag that reads it) reflect the new Italian names.
        if (result.outcome === 'converted') {
          try {
            await reconcileMembershipsFromEbay(itemId, marketplace, { oauthToken: token, connectionId: connection.id })
          } catch (e) {
            request.log.warn({ err: e }, 'post-convert reconcile failed (non-fatal)')
          }
        }
        return reply.send(result)
      } catch (err: unknown) {
        request.log.error(err, 'convert-axes-italian failed')
        return reply.code(502).send({ error: err instanceof Error ? err.message : 'Convert failed' })
      }
    },
  )


  // Audit R7 — adopting/reconciling a live listing must UN-HIDE its pool
  // products: a file-excluded product whose listing the operator just adopted
  // would stay invisible in GET /rows until an unrelated save cleared the
  // stamp. Best-effort; never fails the caller.
  async function clearFileExclusionForItem(itemId: string, marketplace: string, log: { warn: (o: unknown, m: string) => void }) {
    try {
      const mkt = marketplace.toUpperCase()
      const members = await prisma.sharedListingMembership.findMany({
        where: { marketplace: mkt, itemId },
        select: { sku: true },
      })
      if (members.length === 0) return
      const stamped = await prisma.product.findMany({
        where: { sku: { in: members.map((m) => m.sku) }, deletedAt: null },
        select: { id: true, categoryAttributes: true },
      })
      for (const sp of stamped) {
        const attrs = (sp.categoryAttributes && typeof sp.categoryAttributes === 'object'
          ? { ...(sp.categoryAttributes as Record<string, unknown>) }
          : {}) as Record<string, unknown>
        const excl = attrs.ebayFileExcluded as Record<string, unknown> | undefined
        if (excl && excl[mkt] === true) {
          const nextExcl = { ...excl }
          delete nextExcl[mkt]
          await prisma.product.update({
            where: { id: sp.id },
            data: { categoryAttributes: { ...attrs, ebayFileExcluded: nextExcl } as Prisma.InputJsonObject },
          })
        }
      }
    } catch (err) {
      log.warn({ err, itemId }, 'clearFileExclusionForItem failed (non-fatal)')
    }
  }

  // ── POST /api/ebay/flat-file/relabel-item ───────────────────────────
  // Owner decision 2026-07-18: put the POOL SKUs on a live listing's
  // variations (ReviseFixedPriceItem by VariationSpecifics identity), then
  // rewrite memberships to match. The final step of adoption: every listing
  // shares identical pool SKUs.
  fastify.post<{ Body: { itemId?: string; marketplace?: string } }>(
    '/ebay/flat-file/relabel-item',
    async (request, reply) => {
      const itemId = String(request.body?.itemId ?? '').trim()
      const marketplace = String(request.body?.marketplace ?? 'IT').toUpperCase()
      if (!/^\d+$/.test(itemId)) return reply.code(400).send({ error: 'numeric itemId required' })
      // MAP.6 — DERIVED from the eBay ItemID being worked on, with the channel's
      // primary as a fallback. The fallback is load-bearing, not laziness: an item
      // with no SharedListingMembership row yet cannot be derived FROM, and these
      // routes exist partly to create those rows — deriving strictly would 503 on
      // exactly the adoption case they are for. With one account both paths return
      // the same row, so today's behaviour is unchanged.
      const connection =
        (await tryResolveConnection({ itemId, marketplace })) ??
        (await tryResolveConnection({ channel: 'EBAY', primary: true }))
      if (!connection) return reply.code(503).send({ error: 'No active eBay connection' })
      // P0.7 — refuse (409, nothing sent) when this item belongs only to another eBay account; the
      // primary fallback above exists for items with no recorded account yet, not for those.
      try {
        await assertWriteAccount('EBAY', connection.id, { itemIds: [itemId] })
      } catch (err) {
        if (isWrongAccountWriteError(err)) return reply.code(409).send({ error: err.code, message: err.message })
        throw err
      }
      let token: string
      try {
        token = await ebayAuthService.getValidToken(connection.id)
      } catch (err: unknown) {
        return reply.code(503).send({ error: `Failed to get eBay token: ${err instanceof Error ? err.message : String(err)}` })
      }
      try {
        const result = await relabelListingToPoolSkus(itemId, marketplace, { oauthToken: token, connectionId: connection.id })
        await clearFileExclusionForItem(itemId, marketplace, request.log)
        return reply.send(result)
      } catch (err: unknown) {
        request.log.error(err, 'relabel-item failed')
        return reply.code(502).send({ error: err instanceof Error ? err.message : 'Relabel failed' })
      }
    },
  )

  // ── POST /api/ebay/flat-file/apply-variation-order ──────────────────
  // Variation ORDER without a full publish: metadata-only ReviseFixedPriceItem
  // per live listing carrying just the reordered VariationSpecificsSet (same
  // names, same values — a pure permutation; ordering byte-identical to the
  // push). dryRun returns the per-listing plan without touching eBay. ZERO
  // writes to our DB either way — the flat file is untouched by construction.
  fastify.post<{ Body: { parentProductId?: string; marketplace?: string; dryRun?: boolean } }>(
    '/ebay/flat-file/apply-variation-order',
    async (request, reply) => {
      const parentProductId = String(request.body?.parentProductId ?? '').trim()
      const marketplace = String(request.body?.marketplace ?? 'IT').toUpperCase()
      const dryRun = request.body?.dryRun === true
      if (!parentProductId) return reply.code(400).send({ error: 'parentProductId required' })
      // MAP.6 — DECLARED: no row in scope here names an account.
      const connection = await tryResolveConnection({ channel: 'EBAY', primary: true })
      if (!connection) return reply.code(503).send({ error: 'No active eBay connection' })
      let token: string
      try {
        token = await ebayAuthService.getValidToken(connection.id)
      } catch (err: unknown) {
        return reply.code(503).send({ error: `Failed to get eBay token: ${err instanceof Error ? err.message : String(err)}` })
      }
      try {
        const result = await applyVariationOrderForFamily(parentProductId, marketplace, { oauthToken: token, connectionId: connection.id }, { dryRun })
        return reply.send(result)
      } catch (err: unknown) {
        request.log.error(err, 'apply-variation-order failed')
        return reply.code(502).send({ error: err instanceof Error ? err.message : 'Apply variation order failed' })
      }
    },
  )

  // ── POST /api/ebay/flat-file/parse ──────────────────────────────────
  // IE.2 — parse an uploaded CSV/TSV/XLSX/JSON into { headers, rows } for the
  // import wizard, reusing the shared parsers. Text for csv/tsv/json; base64 for
  // xlsx. Header→eBay-column mapping happens client-side in the wizard.
  // EI.4 — full operator control on Excel workbooks: every response carries a
  // `workbook` block (all sheet names + what was parsed), and `sheet` /
  // `headerRow` overrides re-parse exactly what was asked (fast OOXML walker —
  // same machinery as the Amazon wizard's A2b).
  fastify.post<{
    Body: {
      content?: string; base64?: string; filename?: string;
      kind?: 'csv' | 'xlsx' | 'json'; sheet?: string; headerRow?: number
    }
  }>('/ebay/flat-file/parse', { bodyLimit: FX_BODY_LIMIT }, async (request, reply) => {
    const { content, base64, filename, kind, sheet, headerRow } = request.body ?? {};
    const fileKind = kind ?? detectFileKind(filename);
    try {
      let result: ParsedFile;
      if (fileKind === 'xlsx') {
        if (!base64) return reply.code(400).send({ error: 'Excel upload needs base64 bytes' });
        const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
        // A2 (XLSM hybrid) — an Amazon official listings template dropped on the
        // eBay page would otherwise parse its first sheet into garbage rows.
        // Detect it (fast jszip walk) and point the operator at the right page.
        if (await detectAmazonTemplate(bytes)) {
          return reply.code(400).send({
            error: 'This looks like an Amazon listing template — import it on the Amazon flat-file page instead.',
          });
        }
        if (sheet || headerRow) {
          const generic = await parseOoxmlSheet(bytes, { sheet, headerRow });
          if (generic) {
            return reply.send({
              kind: fileKind, headers: generic.headers, rows: generic.rows,
              workbook: { sheets: generic.sheets, sheet: generic.sheet, headerRow: generic.headerRow, detected: 'override' },
            });
          }
        }
        result = await parseFile('xlsx', { bytes });
        const sheets = await listOoxmlSheets(bytes);
        if (sheets && sheets.length > 0) {
          return reply.send({
            kind: fileKind, headers: result.headers, rows: result.rows,
            workbook: { sheets, sheet: sheets[0], headerRow: 1, detected: 'first-sheet' },
          });
        }
      } else {
        const text = content ?? (base64 ? Buffer.from(base64, 'base64').toString('utf-8') : '');
        if (!text.trim()) return reply.code(400).send({ error: 'empty file' });
        result = fileKind === 'json'
          ? await parseFile('json', { text })
          : parseCsv(text, sniffDelimiter(filename, text)); // csv + tsv (delimiter sniffed)
      }
      return reply.send({ headers: result.headers, rows: result.rows, kind: fileKind });
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/parse failed');
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Parse failed' });
    }
  });

  // ── POST /api/ebay/flat-file/publish ────────────────────────────────
  // Publish existing offers for selected rows + markets.
  fastify.post<{
    Body: { rowIds: string[]; markets: string[] }
  }>('/ebay/flat-file/publish', { bodyLimit: FX_BODY_LIMIT }, async (request, reply) => {
    const { rowIds, markets } = request.body;

    if (!Array.isArray(rowIds) || rowIds.length === 0) {
      return reply.code(400).send({ error: 'rowIds must be non-empty' });
    }
    if (!Array.isArray(markets) || markets.length === 0) {
      return reply.code(400).send({ error: 'markets must be non-empty' });
    }

    // P0.1 — only `live` may write (this route only knows the production host).
    const republishRefusal = ebayWriteRefusal(ebayHostOf(EBAY_API_BASE));
    if (republishRefusal) {
      return reply.code(503).send({ error: republishRefusal, mode: getEbayPublishMode() });
    }

    // MAP.6 — DECLARED: no row in scope here names an account.
    const connection = await tryResolveConnection({ channel: 'EBAY', primary: true });

    if (!connection) {
      return reply.code(503).send({ error: 'No active eBay connection' });
    }

    let token: string;
    try {
      token = await ebayAuthService.getValidToken(connection.id);
    } catch (err: unknown) {
      return reply.code(503).send({
        error: `Failed to get eBay token: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    const results: Array<{ productId: string; market: string; status: string; message: string }> = [];

    for (const productId of rowIds) {
      for (const mp of markets) {
        const mpUpper = mp.toUpperCase() as Market;
        if (!(MARKETS as readonly string[]).includes(mpUpper)) continue;

        const region = mpUpper === 'UK' ? 'GB' : mpUpper;
        const marketplaceId = toMarketplaceId(mpUpper);

        try {
          // Find the listing
          let listing = await prisma.channelListing.findFirst({
            where: { productId, channel: 'EBAY', region },
            include: { product: { select: { sku: true } } },
          });

          // P0.7 — this route sends through the primary account only: act on that account's listing,
          // and refuse (nothing sent) when this product's listing here belongs to another account.
          if (listing?.channelConnectionId && listing.channelConnectionId !== connection.id) {
            const own = await ownListingFor('EBAY', connection.id, { productId, region });
            if (!own) {
              const refusal = await assertWriteAccount('EBAY', connection.id, { listingIds: [listing.id] }).then(() => null, (err: unknown) => err as Error);
              results.push({ productId, market: mpUpper, status: 'REFUSED', message: refusal?.message ?? 'This listing belongs to another eBay account. Nothing was sent.' });
              continue;
            }
            listing = own;
          }

          if (!listing) {
            results.push({ productId, market: mpUpper, status: 'SKIPPED', message: 'No listing found' });
            continue;
          }

          const controls = await readPushControls({ channel: 'EBAY', productIds: [productId] });
          // A still-draft on another site has no offer to touch. On this site it is still refused: this publish does
          // not record the listing as published, so a draft sent here would stay paused.
          const refusal = familyPushRefusal(controls, mpUpper);
          if (refusal) {
            results.push({ productId, market: mpUpper, status: 'REFUSED', message: `${refusal.code}: ${refusal.sentence}` });
            continue;
          }

          const lang = await ebayListingLanguage(mpUpper);
          const publishHeaders = {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Content-Language': lang,
            'Accept-Language': lang,
            Accept: 'application/json',
            'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
          };

          const encodedSku = encodeURIComponent(listing.product.sku);
          const getOfferUrl = `${EBAY_API_BASE}/sell/inventory/v1/offer?sku=${encodedSku}&marketplace_id=${marketplaceId}`;
          const getOfferRes = await ebaySend(connection.id, getOfferUrl, { headers: publishHeaders });

          if (!getOfferRes.ok) {
            results.push({ productId, market: mpUpper, status: 'ERROR', message: `Could not fetch offer: ${getOfferRes.status}` });
            continue;
          }

          const offerData = (await getOfferRes.json()) as { offers?: Array<{ offerId: string; availableQuantity?: number; pricingSummary?: { price?: { value?: string; currency?: string } }; listingPolicies?: unknown; merchantLocationKey?: string; categoryId?: string; format?: string }> };
          // CX — the FIXED_PRICE offer of this market, never `offers[0]` (possibly an auction).
          const existingOffer = ebayFixedPriceOfferOf(offerData.offers, marketplaceId) as NonNullable<typeof offerData.offers>[number] | null;
          const offerId = existingOffer?.offerId;

          if (!offerId) {
            results.push({ productId, market: mpUpper, status: 'SKIPPED', message: 'No offer found — push first' });
            continue;
          }

          // Sync current qty from DB to the offer before re-publishing so the
          // live listing reflects any qty changes made since the last push.
          const currentQty = listing.quantity ?? existingOffer?.availableQuantity ?? 0;
          if (currentQty !== existingOffer?.availableQuantity) {
            const updBody = {
              sku: listing.product.sku,
              marketplaceId,
              format: existingOffer?.format ?? 'FIXED_PRICE',
              availableQuantity: currentQty,
              ...(existingOffer?.pricingSummary ? { pricingSummary: existingOffer.pricingSummary } : {}),
              ...(existingOffer?.listingPolicies ? { listingPolicies: existingOffer.listingPolicies } : {}),
              ...(existingOffer?.merchantLocationKey ? { merchantLocationKey: existingOffer.merchantLocationKey } : {}),
              ...(existingOffer?.categoryId ? { categoryId: existingOffer.categoryId } : {}),
            };
            await ebaySend(connection.id, `${EBAY_API_BASE}/sell/inventory/v1/offer/${offerId}`, {
              method: 'PUT', headers: publishHeaders, body: JSON.stringify(updBody),
            });
          }

          const publishRes = await ebaySend(connection.id,
            `${EBAY_API_BASE}/sell/inventory/v1/offer/${offerId}/publish`,
            { method: 'POST', headers: publishHeaders, body: '{}' },
          );

          if (publishRes.ok) {
            const pubData = (await publishRes.json()) as { listingId?: string };
            await prisma.channelListing.update({
              where: { id: listing.id },
              data: {
                externalListingId: pubData.listingId ?? listing.externalListingId,
                listingStatus: 'ACTIVE',
                offerActive: true,
              },
            });
            void syncActivatedListings([listing.id]);
            results.push({ productId, market: mpUpper, status: 'PUBLISHED', message: `Listed: ${pubData.listingId}` });
          } else {
            const errBody = await publishRes.text().catch(() => '');
            results.push({ productId, market: mpUpper, status: 'ERROR', message: `Publish failed ${publishRes.status}: ${errBody.slice(0, 200)}` });
          }
        } catch (err: unknown) {
          results.push({
            productId,
            market: mpUpper,
            status: 'ERROR',
            message: err instanceof Error ? err.message : 'Unknown error',
          });
        }
      }
    }

    const published = results.filter((r) => r.status === 'PUBLISHED').length;
    const errors = results.filter((r) => r.status === 'ERROR').length;

    // FFP.5 — real-time refresh for the publish path's status/itemId writeback.
    try {
      publishOrderEvent({
        type: 'ebay_push.status_changed', jobId: '', taskId: '',
        status: errors === 0 ? 'DONE' : published === 0 ? 'FATAL' : 'PARTIAL',
        pushed: published, failed: errors, ts: Date.now(),
      });
    } catch { /* SSE is best-effort */ }

    return reply.send({ published, errors, results });
  });

  // ── DELETE /api/ebay/flat-file/offer ────────────────────────────────
  // Withdraw/delete eBay offers for selected products + markets.
  // Works for both unpublished offers and active listings.
  // After deletion the DB listing is set back to DRAFT.
  fastify.delete<{
    Body: { rowIds: string[]; markets: string[] }
  }>('/ebay/flat-file/offer', async (request, reply) => {
    const { rowIds, markets } = request.body;

    if (!Array.isArray(rowIds) || rowIds.length === 0) {
      return reply.code(400).send({ error: 'rowIds must be non-empty' });
    }
    if (!Array.isArray(markets) || markets.length === 0) {
      return reply.code(400).send({ error: 'markets must be non-empty' });
    }

    // P0.1 — this route had no gate at all: it deleted live offers in every mode.
    const offerDeleteRefusal = ebayWriteRefusal(ebayHostOf(EBAY_API_BASE));
    if (offerDeleteRefusal) {
      return reply.code(503).send({ error: offerDeleteRefusal, mode: getEbayPublishMode() });
    }

    // MAP.6 — DECLARED: no row in scope here names an account.
    const connection = await tryResolveConnection({ channel: 'EBAY', primary: true });
    if (!connection) return reply.code(503).send({ error: 'No active eBay connection' });

    let token: string;
    try {
      token = await ebayAuthService.getValidToken(connection.id);
    } catch (err: unknown) {
      return reply.code(503).send({ error: `Failed to get eBay token: ${err instanceof Error ? err.message : String(err)}` });
    }

    const results: Array<{ productId: string; market: string; status: string; message: string }> = [];

    for (const productId of rowIds) {
      for (const mp of markets) {
        const mpUpper = mp.toUpperCase() as Market;
        if (!(MARKETS as readonly string[]).includes(mpUpper)) continue;

        const region = mpUpper === 'UK' ? 'GB' : mpUpper;
        const marketplaceId = toMarketplaceId(mpUpper);
        const lang = await ebayListingLanguage(mpUpper);
        const deleteHeaders = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Language': lang,
          'Accept-Language': lang,
          'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
        };

        try {
          let listing = await prisma.channelListing.findFirst({
            where: { productId, channel: 'EBAY', region },
            include: { product: { select: { sku: true } } },
          });
          // P0.7 — this route sends through the primary account only: act on that account's listing,
          // and refuse (nothing sent) when this product's listing here belongs to another account.
          if (listing?.channelConnectionId && listing.channelConnectionId !== connection.id) {
            const own = await ownListingFor('EBAY', connection.id, { productId, region });
            if (!own) {
              const refusal = await assertWriteAccount('EBAY', connection.id, { listingIds: [listing.id] }).then(() => null, (err: unknown) => err as Error);
              results.push({ productId, market: mpUpper, status: 'REFUSED', message: refusal?.message ?? 'This listing belongs to another eBay account. Nothing was sent.' });
              continue;
            }
            listing = own;
          }

          // FFP.6 — shared-SKU (Trading API) listings have no Inventory offer.
          // The old flow found none, then reset the DB row to DRAFT and nulled
          // the ItemID WITHOUT touching eBay — a false "delisted". Route these
          // through Delete → remove listing (membership-aware) instead.
          if (listing?.product?.sku) {
            const membership = await prisma.sharedListingMembership.findFirst({
              where: { sku: listing.product.sku, marketplace: mpUpper, status: 'ACTIVE' },
              select: { id: true },
            });
            if (membership) {
              results.push({ productId, market: mpUpper, status: 'ERROR', message: 'Shared-SKU (Trading API) listing — use Delete → Remove listing; withdrawing the Inventory offer would desync the DB without ending the eBay item' });
              continue;
            }
          }

          if (!listing) {
            results.push({ productId, market: mpUpper, status: 'SKIPPED', message: 'No listing found' });
            continue;
          }

          const encodedSku = encodeURIComponent(listing.product.sku);
          const getOfferRes = await ebaySend(connection.id,
            `${EBAY_API_BASE}/sell/inventory/v1/offer?sku=${encodedSku}&marketplace_id=${marketplaceId}`,
            { headers: deleteHeaders },
          );

          if (!getOfferRes.ok) {
            results.push({ productId, market: mpUpper, status: 'ERROR', message: `Could not fetch offer: ${getOfferRes.status}` });
            continue;
          }

          // CX — the FIXED_PRICE offer of this market, never `offers[0]`: an auction offer is never deleted here.
          const offerData = (await getOfferRes.json()) as { offers?: unknown };
          const offerId = ebayFixedPriceOfferOf(offerData.offers, marketplaceId)?.offerId as string | undefined;

          if (!offerId) {
            // No offer on eBay — reset DB status if stale
            await prisma.channelListing.update({
              where: { id: listing.id },
              data: { listingStatus: 'DRAFT', offerActive: false, externalListingId: null },
            });
            results.push({ productId, market: mpUpper, status: 'SKIPPED', message: 'No offer found on eBay — DB status reset to DRAFT' });
            continue;
          }

          const delRes = await ebaySend(connection.id, `${EBAY_API_BASE}/sell/inventory/v1/offer/${offerId}`, {
            method: 'DELETE', headers: deleteHeaders,
          });

          if (delRes.ok || delRes.status === 204) {
            await prisma.channelListing.update({
              where: { id: listing.id },
              data: { listingStatus: 'DRAFT', offerActive: false, externalListingId: null },
            });
            results.push({ productId, market: mpUpper, status: 'DELETED', message: `Offer ${offerId} deleted` });
          } else {
            const errBody = await delRes.text().catch(() => '');
            results.push({ productId, market: mpUpper, status: 'ERROR', message: `Delete failed ${delRes.status}: ${errBody.slice(0, 200)}` });
          }
        } catch (err: unknown) {
          results.push({ productId, market: mpUpper, status: 'ERROR', message: err instanceof Error ? err.message : 'Unknown error' });
        }
      }
    }

    const deleted = results.filter((r) => r.status === 'DELETED').length;
    const errors2 = results.filter((r) => r.status === 'ERROR').length;
    // FFP.5 — offers were withdrawn / DB statuses reset: refresh open tabs.
    try {
      publishOrderEvent({
        type: 'ebay_push.status_changed', jobId: '', taskId: '',
        status: errors2 === 0 ? 'DONE' : 'PARTIAL', pushed: deleted, failed: errors2, ts: Date.now(),
      });
    } catch { /* SSE is best-effort */ }
    return reply.send({ deleted, errors: errors2, results });
  });

  // ── GET /api/ebay/flat-file/feed/:taskId ────────────────────────────
  fastify.get<{
    Params: { taskId: string };
    Querystring: { marketplace?: string }
  }>('/ebay/flat-file/feed/:taskId', async (request, reply) => {
    const { taskId } = request.params;

    // MAP.6 — DECLARED: no row in scope here names an account.
    const connection = await tryResolveConnection({ channel: 'EBAY', primary: true });

    if (!connection) {
      return reply.code(503).send({ error: 'No active eBay connection' });
    }

    try {
      const token = await ebayAuthService.getValidToken(connection.id);
      const status = await getTaskStatus(taskId, token, connection.id);
      return reply.send({ taskId, ...status });
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/feed poll failed');
      return reply
        .code(500)
        .send({ error: err instanceof Error ? err.message : 'Poll failed' });
    }
  });

  // ── GET /api/ebay/flat-file/category-breadcrumbs ────────────────────
  // Full breadcrumb paths from the selected market's tree. The cell keeps the
  // numeric ID as its VALUE (pushes unchanged) and only the DISPLAY changes.
  fastify.get<{
    Querystring: { ids?: string; marketplace?: string }
  }>('/ebay/flat-file/category-breadcrumbs', async (request, reply) => {
    const ids = String(request.query.ids ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    if (ids.length === 0) return reply.send({ breadcrumbs: {} })
    try {
      const breadcrumbs = await ebayCategoryService.getCategoryBreadcrumbs(ids, request.query.marketplace ?? 'IT', { throwOnError: true })
      return reply.send({ breadcrumbs })
    } catch {
      return reply.code(503).send({ error: 'Category names are unavailable. Check the eBay connection and retry.' })
    }
  })

  // ── GET /api/ebay/flat-file/policies ────────────────────────────────
  // Returns the seller's eBay business policies (fulfillment, payment, return)
  // for a given marketplace so the frontend can show them as dropdown options.
  fastify.get<{
    Querystring: { marketplace?: string }
  }>('/ebay/flat-file/policies', async (request, reply) => {
    const marketplace = toMarketplaceId(request.query.marketplace ?? 'IT');

    // MAP.6 — DECLARED: no row in scope here names an account.
    const connection = await tryResolveConnection({ channel: 'EBAY', primary: true });
    if (!connection) {
      return reply.code(503).send({ error: 'No active eBay connection' });
    }

    try {
      const token = await ebayAuthService.getValidToken(connection.id);
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const base = `${EBAY_API_BASE}/sell/account/v1`;

      const [fRes, pmRes, rRes] = await Promise.allSettled([
        ebaySend(connection.id, `${base}/fulfillment_policy?marketplace_id=${marketplace}`, { headers }),
        ebaySend(connection.id, `${base}/payment_policy?marketplace_id=${marketplace}`,     { headers }),
        ebaySend(connection.id, `${base}/return_policy?marketplace_id=${marketplace}`,      { headers }),
      ]);

      async function extract<T>(r: PromiseSettledResult<Response>, key: string): Promise<T[]> {
        if (r.status !== 'fulfilled' || !r.value.ok) return [];
        try { const d = await r.value.json() as Record<string, T[]>; return d[key] ?? []; } catch { return []; }
      }

      const [fulfillment, payment, ret] = await Promise.all([
        extract<{ fulfillmentPolicyId: string; name: string }>(fRes,  'fulfillmentPolicies'),
        extract<{ paymentPolicyId: string;     name: string }>(pmRes, 'paymentPolicies'),
        extract<{ returnPolicyId: string;      name: string }>(rRes,  'returnPolicies'),
      ]);

      return reply.send({
        fulfillment: fulfillment.map((p) => ({ id: p.fulfillmentPolicyId, name: p.name })),
        payment:     payment.map((p)     => ({ id: p.paymentPolicyId,     name: p.name })),
        return:      ret.map((p)         => ({ id: p.returnPolicyId,      name: p.name })),
      });
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/policies failed');
      return reply.code(500).send({ error: err instanceof Error ? err.message : 'Failed to fetch policies' });
    }
  });

  // ── GET /api/ebay/flat-file/amazon-import ───────────────────────────
  // Returns Amazon ChannelListing data mapped to eBay fields for pre-fill.
  fastify.get<{
    Querystring: { marketplace?: string; productIds?: string }
  }>('/ebay/flat-file/amazon-import', async (request, reply) => {
    const marketplace = (request.query.marketplace ?? 'IT').toUpperCase();
    const productIds = request.query.productIds
      ? request.query.productIds.split(',').filter(Boolean)
      : [];

    try {
      const amazonListings = await prisma.channelListing.findMany({
        where: {
          channel: 'AMAZON',
          region: marketplace,
          product: { deletedAt: null },
          ...(productIds.length > 0 ? { productId: { in: productIds } } : {}),
        },
        include: {
          product: { select: { sku: true, name: true, ean: true } },
        },
      });

      const rows = amazonListings.map((l) => {
        const attrs = (l.platformAttributes ?? {}) as Record<string, unknown>;
        const bulletPoints = amazonListingBullets(l);
        const imageUrls = (attrs.main_product_image_locator ?? attrs.imageUrls ?? []) as string[];

        return {
          _productId: l.productId,
          sku: l.product.sku,
          ean: l.product.ean ?? '',
          mpn: '',
          amazon_title: l.title ?? '',
          title: (l.title ?? '').slice(0, 80),
          amazon_description: l.description ?? '',
          description: [l.description ?? '', ...bulletPoints].filter(Boolean).join('<br>'),
          amazon_price: l.price?.toNumber() ?? 0,
          price: l.price?.toNumber() ?? 0,
          amazon_quantity: l.quantity ?? 0,
          quantity: l.quantity ?? 0,
          image_1: imageUrls[0] ?? '',
          image_2: imageUrls[1] ?? '',
          image_3: imageUrls[2] ?? '',
          image_4: imageUrls[3] ?? '',
          image_5: imageUrls[4] ?? '',
          image_6: imageUrls[5] ?? '',
          brand: (attrs.brand as string | undefined) ?? '',
          colour: ((attrs.color ?? attrs.colour) as string) ?? '',
          size: ((attrs.size ?? attrs.size_name) as string) ?? '',
          material: ((attrs.material ?? attrs.material_type) as string) ?? '',
          model_number: ((attrs.model_number ?? attrs.part_number) as string) ?? '',
        };
      });

      return reply.send({ rows, marketplace, source: 'AMAZON' });
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/amazon-import failed');
      return reply
        .code(500)
        .send({ error: err instanceof Error ? err.message : 'Amazon import failed' });
    }
  });

  // ── A4.1 — Flat File AI Assistant ──────────────────────────────────────────
  // POST /api/ebay/flat-file/ai-assist
  fastify.post<{
    Body: {
      instruction: string
      rows: Array<Record<string, unknown>>
      columnMeta: Array<{ id: string; label: string; description?: string }>
      marketplace?: string
      model?: string
    }
  }>('/ebay/flat-file/ai-assist', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { instruction, rows, columnMeta, marketplace = 'IT', model } = request.body ?? {}

    if (!instruction || typeof instruction !== 'string' || instruction.trim().length === 0) {
      return reply.code(400).send({ error: 'instruction is required' })
    }
    if (instruction.length > 2000) {
      return reply.code(400).send({ error: 'instruction must be ≤ 2000 characters' })
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      return reply.code(400).send({ error: 'rows must be a non-empty array' })
    }
    if (rows.length > 300) {
      return reply.code(400).send({ error: 'Max 300 rows per request' })
    }

    try {
      const result = await runFlatFileAiInstruction({
        instruction: instruction.trim(),
        rows,
        columnMeta: Array.isArray(columnMeta) ? columnMeta : [],
        marketplace: (marketplace ?? 'IT').toUpperCase(),
        channel: 'EBAY',
        model: model || undefined,
      })
      return reply.send(result)
    } catch (err: any) {
      request.log.error(err, '[ebay/flat-file/ai-assist] failed')
      return reply.code(500).send({ error: err?.message ?? 'AI assistant failed' })
    }
  })

  // ── POST /api/ebay/flat-file/pull-preview/start ─────────────────────
  // In-editor pull from eBay. Fetches live inventory items + offers per
  // SKU for the requested marketplace, builds expanded EbayRow shapes
  // in memory, and returns them through the status endpoint. Does NOT
  // touch the database — the editor merges the rows into its local
  // state via PullDiffModal where the operator can review, undo
  // (Cmd+Z), and Save on their own terms.
  fastify.post<{
    Body: { marketplace?: string; skus?: string[] }
  }>('/ebay/flat-file/pull-preview/start', async (request, reply) => {
    const { marketplace = 'IT', skus } = request.body ?? {};
    const jobId = startEbayPullPreviewJob({
      marketplace,
      skus: Array.isArray(skus) && skus.length > 0 ? skus : undefined,
    });
    return reply.send({ jobId });
  });

  // ── GET /api/ebay/flat-file/pull-preview/status/:jobId ──────────────
  fastify.get<{ Params: { jobId: string } }>(
    '/ebay/flat-file/pull-preview/status/:jobId',
    async (request, reply) => {
      const job = getEbayPullPreviewJobStatus(request.params.jobId);
      if (!job) return reply.code(404).send({ error: 'Job not found or expired' });
      return reply.send(job);
    },
  );

  // ── POST /api/ebay/flat-file/delete ─────────────────────────────────
  // P2.D1 — Soft-delete one or more eBay flat-file targets.
  //
  // Body: { targets: Array<DeleteTarget> }
  // Each target carries an `intent` that drives the operation:
  //   • remove-listing  — removes one SharedListingMembership; Product untouched.
  //   • delete-product  — soft-deletes the Product + all its memberships.
  //   • delete-family   — soft-deletes parent + all non-deleted children + memberships.
  //
  // Results are collected per-target; one failure does not abort others.
  // All DB writes are wrapped in a $transaction per target. eBay delist
  // is best-effort (currently stubbed pending W5.49b) — a delist failure
  // never rolls back the committed soft-delete.
  //
  // HARD DELETE IS NEVER PERFORMED.
  fastify.post<{
    Body: { targets: Array<Record<string, unknown>> }
  }>('/ebay/flat-file/delete', async (request, reply) => {
    const { targets } = request.body ?? {}

    if (!Array.isArray(targets) || targets.length === 0) {
      return reply.code(400).send({ error: 'targets must be a non-empty array' })
    }

    for (const t of targets) {
      if (!VALID_DELETE_INTENTS.has(String(t.intent ?? ''))) {
        return reply
          .code(400)
          .send({
            error: `Invalid intent: "${t.intent}". Must be one of: ${[...VALID_DELETE_INTENTS].join(', ')}`,
          })
      }
    }

    try {
      const results = await runEbayFlatFileDelete(prisma as any, targets as unknown as DeleteTarget[])
      return reply.send({ results })
    } catch (err: unknown) {
      request.log.error(err, 'ebay/flat-file/delete failed')
      return reply
        .code(500)
        .send({ error: err instanceof Error ? err.message : 'Delete failed' })
    }
  })

  // ── POST /api/ebay/flat-file/pull-preview/apply ─────────────────────
  // Audit-log endpoint. Called after the operator confirms what to
  // merge in PullDiffModal. Writes one FlatFilePullRecord row with
  // channel='EBAY'. Does NOT touch product or listing data; those
  // writes flow through the editor's normal Save path.
  fastify.post<{
    Body: {
      jobId?: string
      marketplace?: string
      skusRequested?: string[]
      skusReturned?: number
      columnsApplied?: string[]
      rowsApplied?: number
      fieldsApplied?: number
      operatorNote?: string
    }
  }>('/ebay/flat-file/pull-preview/apply', async (request, reply) => {
    const {
      jobId,
      marketplace = 'IT',
      skusRequested = [],
      skusReturned = 0,
      columnsApplied = [],
      rowsApplied = 0,
      fieldsApplied = 0,
      operatorNote,
    } = request.body ?? {};

    try {
      const record = await prisma.flatFilePullRecord.create({
        data: {
          channel: 'EBAY',
          marketplace: marketplace.toUpperCase(),
          // eBay editor isn't scoped by productType — store a marker so
          // the (channel, marketplace, pulledAt) index still discriminates
          // eBay rows from Amazon's pre-existing entries.
          productType: 'EBAY_ANY',
          jobId: jobId ?? null,
          skusRequested,
          skusReturned,
          columnsApplied,
          rowsApplied,
          fieldsApplied,
          appliedAt: new Date(),
          operatorNote: operatorNote ?? null,
        },
        select: { id: true, pulledAt: true, appliedAt: true },
      });
      return reply.send({ ok: true, id: record.id });
    } catch (err: any) {
      request.log.error(err, '[ebay/flat-file/pull-preview/apply] failed');
      return reply.code(500).send({ error: err?.message ?? 'Audit write failed' });
    }
  });

}
