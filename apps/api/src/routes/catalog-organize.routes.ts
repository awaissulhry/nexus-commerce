import { variationValueRefusal } from '../services/pim/shared-variation-values.js'
import type { FastifyPluginAsync } from 'fastify'
import { createOutboundRowsAndReturn } from '../services/outbound-rows.js'
import prisma from '../db.js'
import { fireOutboundJobs } from '../services/outbound-enqueue.js'
import { writeVariationValues } from '../services/pim/category-attributes-write.js'
import { placeInFamily, ProductRelationshipError, relationshipProduct, relationshipTransaction, reparentProduct, unlinkProducts } from '../services/pim/product-relationship.service.js'
import { productReadCacheService } from '../services/product-read-cache.service.js'

/**
 * /api/catalog/organize — session-based publish + undo.
 *
 * POST /publish   — attach N products to parents, enqueue channel sync,
 *                   store CatalogOrganizeSession for 48-hour undo.
 * GET  /sessions  — recent sessions for the history panel (Phase 5).
 * POST /undo/:id  — restore pre-publish state + create reversal queue rows.
 */
/** R-25 (A-28 #1) — the undo snapshot carries BOTH stores' before-state, marked so the undo can tell it from a row
 * written before R-25 (which holds the legacy `variantAttributes` alone, and cannot restore the store). */
const ORGANIZE_BEFORE = '__organizeBefore'
function organizeBefore(product: { variantAttributes: unknown; categoryAttributes: unknown }) {
  const store = (product.categoryAttributes as { variations?: unknown } | null)?.variations
  return { [ORGANIZE_BEFORE]: 2, variantAttributes: product.variantAttributes ?? null, variations: store ?? null }
}
function readOrganizeBefore(value: unknown): { legacy: unknown; store?: Record<string, unknown> | null } {
  if (value && typeof value === 'object' && !Array.isArray(value) && (value as Record<string, unknown>)[ORGANIZE_BEFORE] === 2) {
    const snapshot = value as { variantAttributes?: unknown; variations?: unknown }
    return { legacy: snapshot.variantAttributes ?? null, store: (snapshot.variations ?? null) as Record<string, unknown> | null }
  }
  return { legacy: value ?? null }
}

const catalogOrganizeRoutes: FastifyPluginAsync = async (fastify) => {

  // ── POST /api/catalog/organize/publish ───────────────────────────
  fastify.post<{
    Body: {
      changes: Array<{
        productId: string
        toParentId: string
        attributes?: Record<string, string>
      }>
    }
  }>('/organize/publish', async (request, reply) => {
    const { changes } = request.body ?? {}
    if (!Array.isArray(changes) || changes.length === 0) {
      return reply.code(400).send({ error: 'changes[] required' })
    }
    if (changes.length > 100) {
      return reply.code(400).send({ error: 'Max 100 changes per publish' })
    }

    const undoExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000)

    // Create session up front so change rows can reference it.
    const session = await prisma.catalogOrganizeSession.create({
      data: {
        status: 'PUBLISHED',
        undoExpiresAt,
      },
    })

    const errors: Array<{ productId: string; sku: string; error: string }> = []
    let published = 0

    for (const change of changes) {
      const { productId, toParentId, attributes = {} } = change

      // Clean attributes — strip blank values.
      const cleanedAttrs: Record<string, string> = {}
      // R-26 — a value that is not text or a number refuses THIS change, by name; it is never stored as "[object Object]".
      const refusal = Object.entries(attributes).map(([k, v]) => variationValueRefusal(String(k).trim(), v)).find(Boolean)
      if (refusal) { errors.push({ productId, sku: '?', error: refusal }); continue }
      for (const [k, v] of Object.entries(attributes)) {
        const key = String(k).trim()
        const val = String(v ?? '').trim()
        if (key && val) cleanedAttrs[key] = val
      }

      let sku = '?'
      try {
        // Apply the change + create queue rows in one transaction, under the family rules and the snapshot the studio uses
        // (`product-relationship.service.ts`): a parent never goes under a parent, a product with a second listing (alias)
        // stays where it is, a product in the bin is refused, and a family that changes meanwhile is refused, not overwritten.
        const queueIds: string[] = []

        await relationshipTransaction(async (tx) => {
          queueIds.length = 0 // a second run: the rows of the first one were taken back
          const product = await tx.product.findUnique({
            where: { id: productId },
            select: { sku: true, variantAttributes: true, categoryAttributes: true, channelListings: { select: { id: true, channel: true, marketplace: true } } },
          })
          if (!product) throw new ProductRelationshipError('Product not found', 404)
          sku = product.sku
          // 1. Attach product to parent (a standalone target becomes a parent).
          const { fromParentId } = await placeInFamily(tx, productId, toParentId)
          // Steps 2.6b / 2.6c-2 (R-23) — the child's axis map replaces the store's; every other attribute stays,
          // and the legacy `variantAttributes` is emptied, never written. (It used to replace the whole bag with
          // `{ variations }`, deleting every other attribute, and to write the legacy bag.)
          if (Object.keys(cleanedAttrs).length > 0) await writeVariationValues(tx, productId, { set: cleanedAttrs, unset: [],
            legacyDrop: Object.keys((product.variantAttributes ?? {}) as Record<string, unknown>) }, { replaceStore: true })

          // FFT.3c — the Amazon flat-file grid reads snapshot.parent_sku
          // AUTHORITATIVELY (applySnapshotOverlay returns the snapshot
          // verbatim): a DB re-parent that leaves the child's snapshots stale
          // re-creates the AIREON phantom-family trap. Rewrite them in the
          // same transaction (eBay reasserts parentage from the tree on read,
          // but its raw snapshot self-heals here too).
          const newParent = await tx.product.findUnique({ where: { id: toParentId }, select: { sku: true } })
          if (newParent?.sku) {
            const listingsWithSnap = await tx.channelListing.findMany({
              where: { productId },
              select: { id: true, flatFileSnapshot: true },
            })
            for (const cl of listingsWithSnap) {
              const snap = cl.flatFileSnapshot as Record<string, unknown> | null
              if (!snap || typeof snap !== 'object' || Array.isArray(snap) || Object.keys(snap).length === 0) continue
              if (!('parent_sku' in snap) && !('parentage_level' in snap) && !('parentage' in snap)) continue
              await tx.channelListing.update({
                where: { id: cl.id },
                data: {
                  flatFileSnapshot: {
                    ...snap,
                    ...('parent_sku' in snap ? { parent_sku: newParent.sku } : {}),
                    ...('parentage_level' in snap ? { parentage_level: 'child' } : {}),
                    ...('parentage' in snap ? { parentage: 'child' } : {}),
                  } as never,
                },
              })
            }
          }

          // 3. Enqueue OutboundSyncQueue for every active channel listing.
          if (product.channelListings.length > 0) {
            const queueRows = await createOutboundRowsAndReturn(tx, {
              data: product.channelListings.map((cl) => ({
                productId,
                channelListingId: cl.id,
                targetChannel: cl.channel as any,
                targetRegion: cl.marketplace ?? null,
                syncType: 'LISTING_SYNC',
                syncStatus: 'PENDING' as const,
                payload: {
                  kind: 'PARENT_ATTACH',
                  toParentId,
                  attributes: cleanedAttrs,
                  source: 'catalog-organize',
                  sessionId: session.id,
                },
              })),
            })
            queueIds.push(...queueRows.map((r) => r.id))
          }

          // 4. Record the change with before/after snapshot: with the change itself, so what is written can be undone.
          await tx.catalogOrganizeChange.create({
            data: {
              sessionId: session.id,
              productId,
              toParentId,
              fromParentId,
              fromVariantAttributes: organizeBefore(product) as any,
              attributes: cleanedAttrs as any,
              status: 'APPLIED',
              queueIds,
            },
          })
          await productReadCacheService.refreshInTransaction(tx, [productId, toParentId])
        })

        // RT.2 — instant lane, post-commit (rows created inside the tx above).
        void fireOutboundJobs(
          queueIds.map((id) => ({ id, productId, syncType: 'LISTING_SYNC' })),
          { source: 'catalog-organize' },
        )

        published++
      } catch (err) {
        if (!(err instanceof ProductRelationshipError)) fastify.log.error({ err, productId }, '[catalog/organize/publish] change failed')
        errors.push({
          productId,
          sku,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    // If everything failed, mark session as failed for housekeeping.
    if (published === 0 && errors.length > 0) {
      await prisma.catalogOrganizeSession.update({
        where: { id: session.id },
        data: { status: 'FAILED' },
      })
    }

    return {
      sessionId: session.id,
      published,
      errors,
      undoExpiresAt: undoExpiresAt.toISOString(),
    }
  })

  // ── GET /api/catalog/organize/sessions ──────────────────────────
  // Returns recent sessions enriched with product sku + name.
  // productId is a plain-string FK (no Prisma relation) so we
  // batch-fetch Product rows after the session query.
  fastify.get('/organize/sessions', async (_request, _reply) => {
    const sessions = await prisma.catalogOrganizeSession.findMany({
      where: { status: { in: ['PUBLISHED', 'UNDONE', 'FAILED'] } },
      orderBy: { publishedAt: 'desc' },
      take: 20,
      include: {
        changes: {
          select: {
            id: true,
            productId: true,
            toParentId: true,
            fromParentId: true,
            attributes: true,
            status: true,
            undoneAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    })

    // Collect all unique product IDs (children + parents) for enrichment.
    const idSet = new Set<string>()
    for (const s of sessions) {
      for (const c of s.changes) {
        idSet.add(c.productId)
        idSet.add(c.toParentId)
        if (c.fromParentId) idSet.add(c.fromParentId)
      }
    }

    const products = idSet.size > 0
      ? await prisma.product.findMany({
          where: { id: { in: Array.from(idSet) } },
          select: { id: true, sku: true, name: true },
        })
      : []
    const pmap = new Map(products.map((p) => [p.id, p]))

    const enriched = sessions.map((s) => ({
      ...s,
      changes: s.changes.map((c) => ({
        ...c,
        productSku:  pmap.get(c.productId)?.sku  ?? c.productId,
        productName: pmap.get(c.productId)?.name ?? '',
        toParentSku: pmap.get(c.toParentId)?.sku ?? c.toParentId,
      })),
    }))

    return { sessions: enriched }
  })

  // ── Shared revert helper ─────────────────────────────────────────
  // Used by both session-level and change-level undo endpoints.
  async function revertChange(
    change: {
      id: string
      productId: string
      toParentId: string
      fromParentId: string | null
      fromVariantAttributes: unknown
    },
    sessionId: string,
    undoneAt: Date,
  ): Promise<void> {
    const undoQueueIds: string[] = []
    const before = readOrganizeBefore(change.fromVariantAttributes)
    // The same family rules on the way back: a product that moved again since stays where a person put it.
    await relationshipTransaction(async (tx) => {
      undoQueueIds.length = 0 // a second run: the rows of the first one were taken back
      const now = await relationshipProduct(tx, change.productId)
      if (now.parentId !== change.toParentId) throw new ProductRelationshipError(`${now.sku} moved to another place after this change. It stays there.`)
      if (change.fromParentId === null) await unlinkProducts(tx, [change.productId], change.toParentId)
      else if (change.fromParentId !== change.toParentId) await reparentProduct(tx, change.productId, change.fromParentId, change.toParentId)
      await tx.product.update({
        where: { id: change.productId },
        data: {
          variantAttributes: (before.legacy as any) ?? null,
        },
      })
      // R-25 (A-28 #1) — restore the store too. Publish replaced it (Step 2.6c-2), so an undo that restored only the
      // legacy bag left the new axis values live — the store is what every publisher reads (R-23).
      if (before.store !== undefined) await writeVariationValues(tx, change.productId, { set: before.store ?? {}, unset: [], legacyDrop: [] }, { replaceStore: true })
      const listings = await tx.channelListing.findMany({
        where: { productId: change.productId },
        select: { id: true, channel: true, marketplace: true },
      })
      if (listings.length > 0) {
        const queueRows = await createOutboundRowsAndReturn(tx, {
          select: { id: true },
          data: listings.map((cl) => ({
            productId: change.productId,
            channelListingId: cl.id,
            targetChannel: cl.channel as any,
            targetRegion: cl.marketplace ?? null,
            syncType: 'LISTING_SYNC',
            syncStatus: 'PENDING' as const,
            payload: {
              kind: 'PARENT_DETACH',
              fromParentId: change.toParentId,
              toParentId: change.fromParentId ?? null,
              source: 'catalog-organize-undo',
              sessionId,
            },
          })),
        })
        undoQueueIds.push(...queueRows.map((r) => r.id))
      }
      await tx.catalogOrganizeChange.update({
        where: { id: change.id },
        data: { status: 'UNDONE', undoneAt },
      })
      await productReadCacheService.refreshInTransaction(tx, [change.productId, change.toParentId, ...(change.fromParentId ? [change.fromParentId] : [])])
    })
    // RT.2 — instant lane, post-commit.
    void fireOutboundJobs(
      undoQueueIds.map((id) => ({ id, productId: change.productId, syncType: 'LISTING_SYNC' })),
      { source: 'catalog-organize-undo' },
    )
  }

  // ── POST /api/catalog/organize/undo/:sessionId ───────────────────
  // Undo all changes in a session (batch revert).
  fastify.post<{ Params: { sessionId: string } }>(
    '/organize/undo/:sessionId',
    async (request, reply) => {
      const { sessionId } = request.params
      const session = await prisma.catalogOrganizeSession.findUnique({
        where: { id: sessionId },
        include: { changes: true },
      })
      if (!session) return reply.code(404).send({ error: 'Session not found' })
      if (session.status === 'UNDONE') {
        return reply.code(409).send({ error: 'Session already undone' })
      }
      const now = new Date()
      if (now > session.undoExpiresAt) {
        return reply.code(409).send({
          error: `Undo window expired at ${session.undoExpiresAt.toISOString()}`,
        })
      }

      let undone = 0
      const errors: Array<{ changeId: string; error: string }> = []

      for (const change of session.changes) {
        if (change.status === 'UNDONE') { undone++; continue }
        try {
          await revertChange(change, sessionId, now)
          undone++
        } catch (err) {
          errors.push({
            changeId: change.id,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }

      if (errors.length === 0) {
        await prisma.catalogOrganizeSession.update({
          where: { id: sessionId },
          data: { status: 'UNDONE', undoneAt: now },
        })
      }

      return { undone, errors }
    },
  )

  // ── POST /api/catalog/organize/undo/:sessionId/change/:changeId ──
  // Undo a single change within a session (granular revert).
  fastify.post<{ Params: { sessionId: string; changeId: string } }>(
    '/organize/undo/:sessionId/change/:changeId',
    async (request, reply) => {
      const { sessionId, changeId } = request.params
      const session = await prisma.catalogOrganizeSession.findUnique({
        where: { id: sessionId },
        select: { id: true, status: true, undoExpiresAt: true },
      })
      if (!session) return reply.code(404).send({ error: 'Session not found' })
      const now = new Date()
      if (now > session.undoExpiresAt) {
        return reply.code(409).send({
          error: `Undo window expired at ${session.undoExpiresAt.toISOString()}`,
        })
      }

      const change = await prisma.catalogOrganizeChange.findUnique({
        where: { id: changeId },
      })
      if (!change || change.sessionId !== sessionId) {
        return reply.code(404).send({ error: 'Change not found in this session' })
      }
      if (change.status === 'UNDONE') {
        return reply.code(409).send({ error: 'Change already undone' })
      }

      try {
        await revertChange(change, sessionId, now)
      } catch (err) {
        return reply.code(err instanceof ProductRelationshipError ? err.statusCode : 500).send({
          error: err instanceof Error ? err.message : String(err),
        })
      }

      // If all changes in session are now UNDONE, flip the session too.
      const remaining = await prisma.catalogOrganizeChange.count({
        where: { sessionId, status: 'APPLIED' },
      })
      if (remaining === 0) {
        await prisma.catalogOrganizeSession.update({
          where: { id: sessionId },
          data: { status: 'UNDONE', undoneAt: now },
        })
      }

      return { undone: 1, errors: [] }
    },
  )
}

export default catalogOrganizeRoutes
