/**
 * Bulk Operations Routes (Phase B-5).
 *
 * Fastify port of the original Express `bulk-actions.routes.ts` (deleted).
 * Endpoints registered at /api/bulk-operations/*. The /preview endpoint
 * is added in Phase B-6. Roll back (POST /:id/rollback) puts back only what still holds the run's value
 * (HIST-3); its preview and Retry failed's preview read first and write nothing.
 */

import type { FastifyPluginAsync } from 'fastify'
import { sseResponseHeaders } from '../lib/sse.js'
import {
  assertBulkJobPricePermission,
  BulkActionInputError,
  BulkActionPermissionError,
  BulkActionService,
  BulkRollbackCapError,
  BulkRollbackRefusedError,
  type BulkActionType,
} from '../services/bulk-action.service.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'
import prisma from '../db.js'
import { CreateBulkJobSchema } from './validation.js'
import { bulkActorOf } from '../services/bulk-action-actor.js'
// MCP full control P3 — the history and item reads live in the bulk history service.
import { bulkHistory, bulkHistoryActors, bulkJobItems, sheetSaveActors, sheetSaveDetail, sheetSaves } from '../services/bulk/bulk-history.service.js'

const bulkActionService = new BulkActionService(prisma)

/** A job that cannot run as asked is the caller's to fix (400, with the plain reason); anything else is ours (500). */
const statusOf = (error: unknown) => (error instanceof BulkActionInputError ? 400 : error instanceof BulkActionPermissionError ? 403 : 500)

interface CreateBody {
  jobName?: string
  actionType?: BulkActionType
  channel?: string
  targetProductIds?: string[]
  targetVariationIds?: string[]
  filters?: Record<string, unknown>
  actionPayload?: Record<string, unknown>
  /** Ignored: a job acts for the signed-in person (`bulkActorOf`), never for a name the caller sends. */
  createdBy?: string
  /**
   * Conflict detection (Commit 18). When false/unset, the create endpoint
   * pre-flights `findConflictingJobs` and returns 409 with the conflict
   * list if any active job touches overlapping productIds + same actionType.
   * Set true to acknowledge the conflict and create the job anyway — the
   * "force" path is logged for audit.
   */
  force?: boolean
}

/**
 * W10.1 — Compact change-signature for the SSE stream. Hash the
 * tracked progress fields into a short string; the SSE handler
 * only emits an `update` event when this signature changes.
 * Avoids spamming the client with no-op events on each 1s tick.
 */
function sigFor(job: {
  status: string
  totalItems: number
  processedItems: number
  failedItems: number
  skippedItems: number
  progressPercent: number
  lastError: string | null
  estimatedCompletionAt?: Date | string | null
}): string {
  const eta =
    job.estimatedCompletionAt instanceof Date
      ? job.estimatedCompletionAt.toISOString()
      : (job.estimatedCompletionAt ?? '')
  return [
    job.status,
    job.totalItems,
    job.processedItems,
    job.failedItems,
    job.skippedItems,
    job.progressPercent,
    job.lastError ?? '',
    eta,
  ].join('|')
}

const bulkOperationsRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * POST /api/bulk-operations
   * Create a new bulk-operation job. Returns the job row including
   * id, totalItems, and PENDING status.
   *
   * The frontend's typical flow:
   *   1. POST here → get jobId
   *   2. POST /:id/process → kick off async processing
   *   3. Poll GET /:id every 1-2s for progressPercent + status
   */
  fastify.post<{ Body: CreateBody }>(
    '/bulk-operations',
    async (request, reply) => {
      const parsed = CreateBulkJobSchema.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          success: false,
          error: 'Invalid request body',
          details: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        })
      }
      // The job acts for the signed-in person; a `createdBy` in the body is ignored.
      const input = { ...parsed.data, createdBy: bulkActorOf(request) ?? undefined, can: permissionCheckerFor(request) }
      try {
        // S1 (F5) — a price-changing job needs products.price.edit: refused before the conflict check and before a job exists.
        assertBulkJobPricePermission(input, input.can)
        const force = request.body?.force === true
        if (!force) {
          const conflicts = await bulkActionService.findConflictingJobs(input)
          if (conflicts.length > 0) {
            return reply.code(409).send({
              success: false,
              error: 'Conflicting bulk job(s) in flight on overlapping products',
              code: 'BULK_CONFLICT',
              conflicts,
            })
          }
        } else {
          fastify.log.warn(
            {
              actionType: parsed.data.actionType,
              jobName: parsed.data.jobName,
            },
            '[bulk-operations] force=true — bypassing conflict detection',
          )
        }
        const job = await bulkActionService.createJob(input)
        return reply.code(201).send({ success: true, job })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error)
        if (statusOf(error) === 500) fastify.log.error({ err: error }, '[bulk-operations] create failed')
        return reply.code(statusOf(error)).send({ success: false, error: message })
      }
    },
  )

  /**
   * POST /api/bulk-operations/check-conflicts
   * Pre-flight conflict check without creating a job. Used by the
   * Bulk Operation modal to surface overlapping in-flight jobs to
   * the operator BEFORE they click Execute, so they can wait for
   * the prior run or explicitly accept the override.
   *
   * Body shape mirrors POST /bulk-operations (validated against
   * CreateBulkJobSchema). Returns `{ conflicts: ConflictingJob[] }`
   * — empty array when clear to proceed.
   */
  fastify.post<{ Body: CreateBody }>(
    '/bulk-operations/check-conflicts',
    async (request, reply) => {
      const parsed = CreateBulkJobSchema.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          success: false,
          error: 'Invalid request body',
          details: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        })
      }
      try {
        const conflicts = await bulkActionService.findConflictingJobs({
          ...parsed.data,
          createdBy: bulkActorOf(request) ?? undefined,
        })
        return reply.send({ success: true, conflicts })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error)
        if (statusOf(error) === 500) fastify.log.error(
          { err: error },
          '[bulk-operations] check-conflicts failed',
        )
        return reply.code(statusOf(error)).send({ success: false, error: message })
      }
    },
  )

  /**
   * POST /api/bulk-operations/preview
   * Resolve scope + simulate the operation against the first N items
   * without writing. Returns the affected count plus a sample list
   * of current → new values per item. The frontend uses this for
   * the "Preview" step before the user confirms execute.
   *
   * Same body shape as POST /bulk-operations (createJob). No DB
   * write happens — even if the body is valid, no job row is
   * created until the user calls the create endpoint separately.
   */
  fastify.post<{
    Body: CreateBody & { sampleSize?: number }
  }>(
    '/bulk-operations/preview',
    async (request, reply) => {
      const parsed = CreateBulkJobSchema.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          success: false,
          error: 'Invalid request body',
          details: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        })
      }
      const sampleSize = Math.min(
        Math.max(request.body?.sampleSize ?? 10, 1),
        50,
      )
      try {
        const result = await bulkActionService.previewJob(
          { ...parsed.data, createdBy: bulkActorOf(request) ?? undefined },
          sampleSize,
        )
        return reply.send({ success: true, ...result })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error)
        if (statusOf(error) === 500) fastify.log.error(
          { err: error },
          '[bulk-operations] preview failed',
        )
        return reply.code(statusOf(error)).send({ success: false, error: message })
      }
    },
  )

  /**
   * GET /api/bulk-operations/queue-stats
   *
   * W13.4 — BullMQ counters for the bulk-job queue. Used by
   * the front-end's queue-health affordance + by ops dashboards
   * that want to see "are large bulk jobs backing up?" at a
   * glance. Returns waiting/active/completed/failed/delayed
   * counts plus whether queue workers are actually booted (so
   * the UI can distinguish "queue empty" from "queue not
   * configured").
   */
  fastify.get('/bulk-operations/queue-stats', async (_request, reply) => {
    const queueEnabled = process.env.ENABLE_QUEUE_WORKERS === '1'
    if (!queueEnabled) {
      return reply.send({
        success: true,
        queueEnabled: false,
        counts: {
          waiting: 0,
          active: 0,
          completed: 0,
          failed: 0,
          delayed: 0,
        },
        promoteThreshold: Number(
          process.env.NEXUS_BULK_PROMOTE_THRESHOLD ?? 200,
        ),
      })
    }
    try {
      const { bulkJobQueue } = await import('../lib/queue.js')
      const counts = await bulkJobQueue.getJobCounts(
        'waiting',
        'active',
        'completed',
        'failed',
        'delayed',
      )
      return reply.send({
        success: true,
        queueEnabled: true,
        counts: {
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          completed: counts.completed ?? 0,
          failed: counts.failed ?? 0,
          delayed: counts.delayed ?? 0,
        },
        promoteThreshold: Number(
          process.env.NEXUS_BULK_PROMOTE_THRESHOLD ?? 200,
        ),
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.warn(
        { err: error },
        '[bulk-operations] queue-stats fetch failed',
      )
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /**
   * POST /api/bulk-operations/ai/cost-preview
   *
   * W11.4 — Pre-flight USD cost estimate for AI bulk actions.
   * Returns the call count + token estimates + USD upper bound at
   * the runtime provider's default model. The front-end calls this
   * after the operator picks targets + AI action type, so the
   * Execute button can show "≈ $1.23 across 280 SKUs" up-front.
   *
   * Body: { actionType, productCount, payload, avgImagesPerProduct? }
   */
  fastify.post<{
    Body: {
      actionType?: string
      productCount?: number
      payload?: Record<string, unknown>
      avgImagesPerProduct?: number
    }
  }>('/bulk-operations/ai/cost-preview', async (request, reply) => {
    const body = request.body ?? {}
    if (
      body.actionType !== 'AI_TRANSLATE_PRODUCT' &&
      body.actionType !== 'AI_SEO_REGEN' &&
      body.actionType !== 'AI_ALT_TEXT'
    ) {
      return reply
        .code(400)
        .send({ success: false, error: 'actionType must be one of AI_TRANSLATE_PRODUCT | AI_SEO_REGEN | AI_ALT_TEXT' })
    }
    if (typeof body.productCount !== 'number' || body.productCount <= 0) {
      return reply
        .code(400)
        .send({ success: false, error: 'productCount required (> 0)' })
    }
    try {
      const { estimateAiBulkCost } = await import(
        '../services/ai/cost-preview.service.js'
      )
      const estimate = estimateAiBulkCost({
        actionType: body.actionType,
        productCount: body.productCount,
        payload: body.payload ?? {},
        avgImagesPerProduct: body.avgImagesPerProduct,
      })
      return reply.send({ success: true, estimate })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.error(
        { err: error },
        '[bulk-operations] ai cost-preview failed',
      )
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /**
   * GET /api/bulk-operations/history
   * Paginated job history for the /bulk-operations/history page.
   * Ordered by createdAt DESC. Supports status / actionType / since
   * filters. Default limit 50, max 100.
   *
   * Convenience status aliases:
   *   - 'active'   → PENDING / QUEUED / IN_PROGRESS
   *   - 'terminal' → COMPLETED / PARTIALLY_COMPLETED / FAILED / CANCELLED
   */
  fastify.get<{
    Querystring: {
      limit?: string
      status?: string
      /** One action type, or several joined by commas (HIST-2). */
      actionType?: string
      since?: string
      /** HIST-2 — a run name, or a SKU in the run's items. */
      q?: string
      /** HIST-2 — who started the runs: `createdBy` values joined by commas. */
      createdBy?: string
    }
  }>('/bulk-operations/history', async (request, reply) => {
    try {
      const { limit, status, actionType, since, q, createdBy } = request.query
      const list = (v: string | undefined) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : [])
      const types = list(actionType)
      const jobs = await bulkHistory({
        limit: limit ? Number(limit) : undefined,
        status,
        ...(types.length > 1 ? { actionTypes: types } : types.length === 1 ? { actionType: types[0] } : {}),
        since: since ? new Date(since) : undefined,
        q: q?.slice(0, 200),
        createdBy: list(createdBy),
      })
      return reply.send({ success: true, jobs, count: jobs.length })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.error({ err: error }, '[bulk-operations] history failed')
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /**
   * GET /api/bulk-operations/history/actors
   * HIST-2 — who has started runs (id + name), for History's Who filter.
   */
  fastify.get('/bulk-operations/history/actors', async (_request, reply) => {
    try {
      return reply.send({ success: true, actors: await bulkHistoryActors() })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.error({ err: error }, '[bulk-operations] history actors failed')
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /**
   * GET /api/bulk-operations/sheet-saves?limit≤100&cursor
   * HIST-2 — every save of the product sheet (the studio's, the bulk page's), newest first, ONE line per operation
   * (its requests grouped by the operationId before the first ':'): when, who, where, products, cells, saved ·
   * refused. `nextCursor` reads the next page. Read only.
   */
  fastify.get<{ Querystring: { limit?: string; cursor?: string; userId?: string; since?: string } }>('/bulk-operations/sheet-saves', async (request, reply) => {
    try {
      const { limit, cursor, userId, since } = request.query
      const at = since ? new Date(since) : undefined
      const page = await sheetSaves({
        limit: limit ? Number(limit) : undefined, cursor,
        userIds: userId ? userId.split(',').map((x) => x.trim()).filter(Boolean) : undefined,
        since: at && !Number.isNaN(at.getTime()) ? at : undefined,
      })
      return reply.send({ success: true, ...page })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.error({ err: error }, '[bulk-operations] sheet saves failed')
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /** GET /api/bulk-operations/sheet-saves/actors — HIST-2: who has saved the sheet (id + name), for Edits' Who filter. */
  fastify.get('/bulk-operations/sheet-saves/actors', async (_request, reply) => {
    try {
      return reply.send({ success: true, actors: await sheetSaveActors() })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.error({ err: error }, '[bulk-operations] sheet save actors failed')
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /**
   * GET /api/bulk-operations/sheet-saves/:key
   * HIST-2 — one operation's cells, grouped by product, each before → after (from the audit rows its saved cells
   * wrote; a refused cell with its reason). A cost cell is withheld for a reader without the cost right.
   */
  fastify.get<{ Params: { key: string } }>('/bulk-operations/sheet-saves/:key', async (request, reply) => {
    try {
      const detail = await sheetSaveDetail(request.params.key, permissionCheckerFor(request))
      if (!detail) return reply.code(404).send({ success: false, error: 'This save is not there.' })
      return reply.send({ success: true, ...detail })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.error({ err: error }, '[bulk-operations] sheet save detail failed')
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /**
   * GET /api/bulk-operations/:id/rollback/preview
   * HIST-3 — what a roll back would do, before it runs: each item's value now → the value it gets back, or why it is
   * left as it is (changed since the run, no record, product gone), and (HIST-3b) `sends`: what it would send, counted by a
   * rehearsal of the same put backs rolled back on purpose; above 2,000 queued live rows it is held. Writes nothing. A run that cannot be rolled back
   * answers 200 with `canRollBack: false` and the reason, so the screen holds its button with it. The path carries
   * `/rollback`, so it needs the rollback permission, as the roll back does.
   */
  fastify.get<{ Params: { id: string } }>(
    '/bulk-operations/:id/rollback/preview',
    async (request, reply) => {
      try {
        const preview = await bulkActionService.rollbackPreview(request.params.id, permissionCheckerFor(request), bulkActorOf(request))
        return reply.send({ success: true, preview })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.startsWith('Job not found')) return reply.code(404).send({ success: false, error: msg })
        fastify.log.error({ err, jobId: request.params.id }, '[bulk-operations] rollback preview failed')
        return reply.code(500).send({ success: false, error: msg })
      }
    },
  )

  /**
   * POST /api/bulk-operations/:id/rollback
   * Roll back a finished bulk run (HIST-3): each item goes back to the value the run replaced only when the product
   * still holds the value the run set; every other item is left as it is and listed (SKIPPED, with the reason).
   * PRICING / STATUS (Nexus status only) / ATTRIBUTE. A stock run is refused: stock moved since — count it instead.
   * Acts for the signed-in person; putting a price back needs products.price.edit.
   *
   * Returns 201 with { rollbackJobId, succeeded, failed, skipped }. 404 when the run is not there; 409 with the plain
   * reason when it cannot be rolled back (not finished, already rolled back, itself a roll back, a stock or other run
   * type, nothing succeeded); 403 without the price permission; 422 `LIVE_PUSH_CAP` when it would queue more than 2,000
   * rows for live listings (HIST-3b: counted by a rehearsal before any write; nothing saved).
   */
  fastify.post<{ Params: { id: string } }>(
    '/bulk-operations/:id/rollback',
    async (request, reply) => {
      const { id } = request.params
      if (!id) {
        return reply
          .code(400)
          .send({ success: false, error: 'job id required' })
      }
      try {
        const result = await bulkActionService.rollbackBulkActionJob(id, bulkActorOf(request), permissionCheckerFor(request))
        return reply.code(201).send({ success: true, ...result })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.startsWith('Job not found')) {
          return reply.code(404).send({ success: false, error: msg })
        }
        // A run that cannot be rolled back → 409 with the plain reason; no price permission → 403.
        if (err instanceof BulkRollbackRefusedError) return reply.code(409).send({ success: false, error: msg })
        // HIST-3b — above the cap: refused whole before any write (SAFE-3's 422 LIVE_PUSH_CAP shape).
        if (err instanceof BulkRollbackCapError) {
          return reply.code(422).send({ success: false, error: msg, code: err.code, livePushCap: err.livePushCap, sends: err.sends, nothingSaved: true })
        }
        if (err instanceof BulkActionPermissionError) return reply.code(403).send({ success: false, error: msg })
        fastify.log.error(
          { err, jobId: id },
          '[bulk-operations] rollback failed',
        )
        return reply.code(500).send({ success: false, error: msg })
      }
    },
  )

  /**
   * GET /api/bulk-operations/:id/retry-failed/preview
   * HIST-3 — what Retry failed would run, before it runs: how many items the retry job runs on and, for a sample,
   * each value now → new by the run's own rule. Writes nothing. Nothing to retry, or no price permission for a price
   * run, answers 200 with `canRetry: false` and the reason.
   */
  fastify.get<{ Params: { id: string } }>(
    '/bulk-operations/:id/retry-failed/preview',
    async (request, reply) => {
      try {
        const preview = await bulkActionService.retryFailedPreview(request.params.id, permissionCheckerFor(request))
        return reply.send({ success: true, preview })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.startsWith('Job not found')) return reply.code(404).send({ success: false, error: msg })
        fastify.log.error({ err, jobId: request.params.id }, '[bulk-operations] retry preview failed')
        return reply.code(500).send({ success: false, error: msg })
      }
    },
  )

  /**
   * POST /api/bulk-operations/:id/retry-failed
   * Create a new BulkActionJob scoped to the FAILED items of the
   * given job. Same actionType / actionPayload / channel — only the
   * scope narrows to the polymorphic target IDs of items that
   * failed. The new job is created in PENDING; the caller should
   * POST /:newId/process to start it (matches the standard create
   * → process flow). A retry of a price run needs products.price.edit (403).
   */
  fastify.post<{ Params: { id: string } }>(
    '/bulk-operations/:id/retry-failed',
    async (request, reply) => {
      const { id } = request.params
      if (!id) {
        return reply
          .code(400)
          .send({ success: false, error: 'job id required' })
      }
      try {
        // The retry acts for the person who asked for it, not for whoever ran the original.
        const job = await bulkActionService.retryFailedItems(id, bulkActorOf(request), permissionCheckerFor(request))
        return reply.code(201).send({ success: true, job })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error)
        if (message.startsWith('Job not found')) {
          return reply.code(404).send({ success: false, error: message })
        }
        if (message.startsWith('No failed items')) {
          return reply.code(409).send({ success: false, error: message })
        }
        if (statusOf(error) !== 500) return reply.code(statusOf(error)).send({ success: false, error: message })
        fastify.log.error(
          { err: error, jobId: id },
          '[bulk-operations] retry-failed failed',
        )
        return reply.code(500).send({ success: false, error: message })
      }
    },
  )

  /**
   * GET /api/bulk-operations/:id/items
   * Per-item drill-down for the history page's "Items" panel.
   * Returns BulkActionItem rows joined with human-readable SKU /
   * channel labels (best-effort — null when the entity has since
   * been deleted; the audit history is preserved on the item row).
   */
  fastify.get<{
    Params: { id: string }
    Querystring: { status?: string; limit?: string }
  }>('/bulk-operations/:id/items', async (request, reply) => {
    const { id } = request.params
    if (!id) {
      return reply
        .code(400)
        .send({ success: false, error: 'job id required' })
    }
    try {
      const items = await bulkJobItems(id, {
        status: request.query.status,
        limit: request.query.limit ? Number(request.query.limit) : undefined,
      })
      return reply.send({ success: true, items, count: items.length })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.error(
        { err: error, jobId: id },
        '[bulk-operations] items failed',
      )
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /**
   * GET /api/bulk-operations
   * List jobs that are still pending (PENDING or QUEUED). Useful for
   * a "recent operations" panel; completed/failed jobs are not in
   * this list — they're queryable via GET /:id when you have the id.
   */
  fastify.get('/bulk-operations', async (_request, reply) => {
    try {
      const jobs = await bulkActionService.getPendingJobs()
      return reply.send({ success: true, jobs, count: jobs.length })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fastify.log.error({ err: error }, '[bulk-operations] list failed')
      return reply.code(500).send({ success: false, error: message })
    }
  })

  /**
   * GET /api/bulk-operations/:id
   * Status + progress for a specific job. Frontend polls this.
   */
  fastify.get<{ Params: { id: string } }>(
    '/bulk-operations/:id',
    async (request, reply) => {
      const { id } = request.params
      if (!id) {
        return reply
          .code(400)
          .send({ success: false, error: 'job id required' })
      }
      try {
        const job = await bulkActionService.getJobStatus(id)
        if (!job) {
          return reply.code(404).send({
            success: false,
            error: `Job not found: ${id}`,
          })
        }
        return reply.send({ success: true, job })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error)
        fastify.log.error(
          { err: error, jobId: id },
          '[bulk-operations] status failed',
        )
        return reply.code(500).send({ success: false, error: message })
      }
    },
  )

  /**
   * GET /api/bulk-operations/:id/events
   *
   * W10.1 — Server-sent events stream for live job progress.
   * Replaces the 1-2s polling loop the client used to do for
   * progressPercent / processedItems / failedItems / status.
   *
   * Implementation: 1s server-side tick polls Prisma, emits an
   * `update` event only when a tracked field changes, and closes
   * the stream once status is terminal (COMPLETED / FAILED /
   * PARTIALLY_COMPLETED / CANCELLED). Heartbeat every 25s keeps
   * the connection alive past most reverse-proxy idle windows.
   *
   * No EventEmitter wired into bulk-action.service — that would
   * couple the service to a transport layer. The 1s poll cost
   * is bounded (one Prisma findUnique per active subscriber per
   * second) and the connection auto-closes on terminal state, so
   * a typical bulk job adds ~30s of subscription, not minutes.
   */
  fastify.get<{ Params: { id: string } }>(
    '/bulk-operations/:id/events',
    async (request, reply) => {
      const { id } = request.params
      if (!id) {
        return reply.code(400).send({ success: false, error: 'job id required' })
      }
      const initial = await bulkActionService.getJobStatus(id)
      if (!initial) {
        return reply.code(404).send({ success: false, error: `Job not found: ${id}` })
      }
      reply.raw.writeHead(200, sseResponseHeaders(request.headers.origin as string | undefined))
      const send = (event: string, data: unknown) => {
        try {
          reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        } catch {
          // ignore — close handler unwires the timers
        }
      }
      send('snapshot', initial)
      const TERMINAL = new Set(['COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED', 'CANCELLED'])
      let lastSig = sigFor(initial)
      let closed = false
      const close = () => {
        if (closed) return
        closed = true
        clearInterval(pollTimer)
        clearInterval(heartbeat)
        try { reply.raw.end() } catch {}
      }
      const pollTimer = setInterval(async () => {
        if (closed) return
        try {
          const row = await bulkActionService.getJobStatus(id)
          if (!row) {
            send('error', { error: 'Job disappeared' })
            close()
            return
          }
          const sig = sigFor(row)
          if (sig !== lastSig) {
            lastSig = sig
            send('update', row)
          }
          if (TERMINAL.has(row.status)) {
            send('done', { status: row.status })
            close()
          }
        } catch (err) {
          send('error', { error: err instanceof Error ? err.message : String(err) })
        }
      }, 1000)
      const heartbeat = setInterval(() => {
        try { reply.raw.write(`: heartbeat ${Date.now()}\n\n`) } catch {}
      }, 25_000)
      request.raw.on('close', close)
      // Hold the connection open until close fires.
      await new Promise(() => {})
    },
  )

  /**
   * POST /api/bulk-operations/:id/process
   * Trigger processing. Fire-and-forget — returns immediately with
   * "started" and the client polls GET /:id for progress. processJob
   * runs in-process (no queue worker for v1) and updates the job
   * row every 10 items.
   *
   * Hardening for >100-item jobs (BullMQ etc.) is v2 — current code
   * works fine for Xavia-scale operations (~hundreds of products).
   */
  fastify.post<{ Params: { id: string } }>(
    '/bulk-operations/:id/process',
    async (request, reply) => {
      const { id } = request.params
      if (!id) {
        return reply
          .code(400)
          .send({ success: false, error: 'job id required' })
      }
      const job = await bulkActionService.getJobStatus(id)
      if (!job) {
        return reply.code(404).send({
          success: false,
          error: `Job not found: ${id}`,
        })
      }
      if (job.status !== 'PENDING' && job.status !== 'QUEUED') {
        return reply.code(409).send({
          success: false,
          error: `Cannot process job with status: ${job.status}`,
        })
      }

      // W13.2 — auto-promote large jobs to BullMQ. The threshold
      // is env-tunable (default 200); below it the in-process
      // path is fine. Above it, the API process would be
      // unresponsive while a 10k-row batch chews on its work.
      // Promotion is best-effort: if Redis isn't reachable or
      // ENABLE_QUEUE_WORKERS=0, fall back to in-process.
      const promoteThreshold = Number(
        process.env.NEXUS_BULK_PROMOTE_THRESHOLD ?? 200,
      )
      const queueEnabled = process.env.ENABLE_QUEUE_WORKERS === '1'
      let promotedTo: 'bullmq' | 'inline' = 'inline'
      if (
        queueEnabled &&
        Number.isFinite(promoteThreshold) &&
        job.totalItems > promoteThreshold
      ) {
        try {
          const { bulkJobQueue } = await import('../lib/queue.js')
          await bulkJobQueue.add(
            'process',
            { jobId: id },
            { jobId: `bulk-${id}` }, // dedupe — same id never queued twice
          )
          promotedTo = 'bullmq'
        } catch (err) {
          fastify.log.warn(
            {
              err,
              jobId: id,
              totalItems: job.totalItems,
              promoteThreshold,
            },
            '[bulk-operations] BullMQ promotion failed — falling back to inline',
          )
        }
      }

      if (promotedTo === 'inline') {
        // Fire-and-forget — log internal failures so they're visible
        // in Railway logs even though the response already returned.
        bulkActionService.processJob(id).catch((error) => {
          const message =
            error instanceof Error ? error.message : String(error)
          fastify.log.error(
            { err: error, jobId: id },
            '[bulk-operations] async processJob failed',
          )
          return message
        })
      }

      return reply.send({
        success: true,
        jobId: id,
        status: 'IN_PROGRESS',
        message: 'Job processing started',
        promotedTo,
        totalItems: job.totalItems,
      })
    },
  )

  /**
   * POST /api/bulk-operations/:id/cancel
   * Cancel a still-pending job. Once IN_PROGRESS, in-flight items
   * complete; the queued remainder doesn't run. (For v1, processJob
   * doesn't check the cancel flag mid-loop — it only matters for
   * jobs that haven't started yet. Mid-run cancellation is v2.)
   */
  fastify.post<{ Params: { id: string } }>(
    '/bulk-operations/:id/cancel',
    async (request, reply) => {
      const { id } = request.params
      if (!id) {
        return reply
          .code(400)
          .send({ success: false, error: 'job id required' })
      }
      try {
        const cancelled = await bulkActionService.cancelJob(id)
        return reply.send({ success: true, job: cancelled })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error)
        fastify.log.error(
          { err: error, jobId: id },
          '[bulk-operations] cancel failed',
        )
        // Map state-machine guards from the service to a 409.
        if (message.startsWith('Cannot cancel job')) {
          return reply.code(409).send({ success: false, error: message })
        }
        if (message.startsWith('Job not found')) {
          return reply.code(404).send({ success: false, error: message })
        }
        return reply.code(500).send({ success: false, error: message })
      }
    },
  )

  // R7.2 — duplicate POST /bulk-operations/:id/rollback registration
  // removed (the canonical handler lives ~line 240; this second copy
  // was a copy-paste regression that crashed boot with FST_ERR_-
  // DUPLICATED_ROUTE).

  // ── T.6 — Server-side bulk-ops templates ─────────────────────────
  // CRUD for the BulkOpsTemplate table. Templates store the full grid
  // configuration (columns, filters, channel/productType filters) so
  // sellers can save / share / restore views across browsers.

  /** GET /api/bulk-ops/templates — list, newest first. */
  fastify.get('/bulk-ops/templates', async (_request, reply) => {
    try {
      const rows = await prisma.bulkOpsTemplate.findMany({
        orderBy: { updatedAt: 'desc' },
      })
      return { templates: rows }
    } catch (e) {
      return reply
        .code(500)
        .send({ error: e instanceof Error ? e.message : String(e) })
    }
  })

  /** POST /api/bulk-ops/templates — create. */
  fastify.post<{
    Body: {
      name?: string
      description?: string | null
      columnIds?: string[]
      filterState?: Record<string, unknown> | null
      enabledChannels?: string[]
      enabledProductTypes?: string[]
      collapsedGroups?: string[]
    }
  }>('/bulk-ops/templates', async (request, reply) => {
    const body = request.body ?? {}
    const name = (body.name ?? '').trim()
    if (!name) {
      return reply.code(400).send({ error: 'name is required' })
    }
    if (!Array.isArray(body.columnIds) || body.columnIds.length === 0) {
      return reply
        .code(400)
        .send({ error: 'columnIds must be a non-empty array' })
    }
    try {
      const created = await prisma.bulkOpsTemplate.create({
        data: {
          name,
          description: body.description ?? null,
          columnIds: body.columnIds,
          filterState: (body.filterState ?? null) as any,
          enabledChannels: body.enabledChannels ?? [],
          enabledProductTypes: body.enabledProductTypes ?? [],
          collapsedGroups: body.collapsedGroups ?? [],
        },
      })
      return { template: created }
    } catch (e) {
      return reply
        .code(500)
        .send({ error: e instanceof Error ? e.message : String(e) })
    }
  })

  /** PATCH /api/bulk-ops/templates/:id — partial update. Pass any
   *  subset of fields. updatedAt is auto-bumped by Prisma. */
  fastify.patch<{
    Params: { id: string }
    Body: {
      name?: string
      description?: string | null
      columnIds?: string[]
      filterState?: Record<string, unknown> | null
      enabledChannels?: string[]
      enabledProductTypes?: string[]
      collapsedGroups?: string[]
    }
  }>('/bulk-ops/templates/:id', async (request, reply) => {
    const { id } = request.params
    const body = request.body ?? {}
    const data: Record<string, unknown> = {}
    if (typeof body.name === 'string') data.name = body.name.trim()
    if ('description' in body) data.description = body.description ?? null
    if (Array.isArray(body.columnIds)) data.columnIds = body.columnIds
    if ('filterState' in body) data.filterState = body.filterState ?? null
    if (Array.isArray(body.enabledChannels))
      data.enabledChannels = body.enabledChannels
    if (Array.isArray(body.enabledProductTypes))
      data.enabledProductTypes = body.enabledProductTypes
    if (Array.isArray(body.collapsedGroups))
      data.collapsedGroups = body.collapsedGroups
    try {
      const updated = await prisma.bulkOpsTemplate.update({
        where: { id },
        data: data as any,
      })
      return { template: updated }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.includes('Record to update not found')) {
        return reply.code(404).send({ error: 'Template not found' })
      }
      return reply.code(500).send({ error: msg })
    }
  })

  /** DELETE /api/bulk-ops/templates/:id */
  fastify.delete<{ Params: { id: string } }>(
    '/bulk-ops/templates/:id',
    async (request, reply) => {
      const { id } = request.params
      try {
        await prisma.bulkOpsTemplate.delete({ where: { id } })
        return { success: true }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (msg.includes('Record to delete does not exist')) {
          return reply.code(404).send({ error: 'Template not found' })
        }
        return reply.code(500).send({ error: msg })
      }
    },
  )
}

export default bulkOperationsRoutes
