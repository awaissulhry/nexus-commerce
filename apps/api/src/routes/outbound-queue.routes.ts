/**
 * P3.1 — Outbound Sync Queue Monitor API.
 *
 * Exposes the OutboundSyncQueue table for the operator UI at
 * /sync-logs/outbound-queue. Supports pagination, multi-axis filters,
 * per-row retry/cancel, and bulk actions.
 */

import type { FastifyInstance } from 'fastify'
import { SyncChannel } from '@prisma/client'
import prisma from '../db.js'
import { outboundSyncQueue, adsSyncQueue, addJobSafely } from '../lib/queue.js'
import { withOutboundPriority } from '../services/sync-priority.js'
import { adsSyncJobId, safeJobId } from '../lib/job-id.js'
import { logger } from '../utils/logger.js'
import { isHeldPriceRow } from '../services/pim/follower-price.js'
// MCP full control P3 — the list read and the row shape live in sync-activity.service.ts (retry and cancel answer
// with the same row shape).
import { formatOutboundQueueRow as formatRow, listOutboundQueue } from '../services/sync-logs/sync-activity.service.js'
import { bringBackCancelled, cancelQueueRows, cannotCancelWords } from '../services/sync-logs/queue-cancel.service.js'
import { sessionActor } from '../lib/auth/request-permission.js'
import { overtakenRows, planQueueRetry, retryQueueRows, type QueueRetryFilter } from '../services/sync-logs/queue-retry.service.js'

/**
 * Round 6 — a HELD price change (a price kept while its listing is paused or a draft, `pim/follower-price.ts`) is not
 * a failed send: it is sent once, at the listing's price then, when the listing resumes or goes live. Retrying it by
 * hand would send the number it recorded, possibly stale, to a listing that may still be paused — so it is refused.
 */
const HELD_RETRY_REFUSAL = 'This price is kept in Nexus while the listing is paused or still a draft. It is sent when the listing resumes or is published. Resume the listing to send it now.'

const CHANNELS = new Set<string>(Object.values(SyncChannel))

/** A row whose value was changed again later: sending it would put the old value back over the new one. */
const NEWER_RETRY_REFUSAL = 'There is a newer change of the same thing. This one holds the old value, so it does not go. Did the newer one not arrive? Send that one again, or save the value once more.'

export default async function outboundQueueRoutes(fastify: FastifyInstance) {

  // ── GET /api/outbound-queue ──────────────────────────────────────────────
  // Paginated list of queue rows + inline stats for the header cards.
  //
  // Query params:
  //   tab       active | dead | success   (default: active)
  //   status    PENDING | IN_PROGRESS | FAILED | CANCELLED (filter within active tab)
  //   channel   AMAZON | EBAY | SHOPIFY
  //   syncType  PRICE_UPDATE | QUANTITY_UPDATE | ...
  //   stuckOnly true → only PENDING rows older than 15 min past holdUntil
  //   limit     max 200 (default 50)
  //   cursor    cuid for cursor pagination
  fastify.get<{
    Querystring: {
      tab?: string
      status?: string
      channel?: string
      syncType?: string
      stuckOnly?: string
      limit?: string
      cursor?: string
    }
  }>('/api/outbound-queue', async (request, reply) => {
    return reply.send(await listOutboundQueue(request.query))
  })

  // ── POST /api/outbound-queue/:id/retry ────────────────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/api/outbound-queue/:id/retry',
    async (request, reply) => {
      const { id } = request.params
      const row = await prisma.outboundSyncQueue.findUnique({ where: { id } })
      if (!row) return reply.code(404).send({ error: 'Not found' })
      if (isHeldPriceRow(row)) return reply.code(409).send({ error: HELD_RETRY_REFUSAL, code: 'PRICE_HELD' })
      // A stock row reads its number again at the send; every other row sends what it holds, so an overtaken one is refused.
      if (row.syncType !== 'QUANTITY_UPDATE' && (await overtakenRows([row], true)).has(row.id)) return reply.code(409).send({ error: NEWER_RETRY_REFUSAL, code: 'NEWER_VALUE' })

      const updated = await (prisma.outboundSyncQueue as any).update({
        where: { id },
        data: {
          syncStatus: 'PENDING',
          retryCount: 0,
          errorMessage: null,
          errorCode: null,
          nextRetryAt: null,
          isDead: false,
          diedAt: null,
        },
        include: { product: { select: { sku: true, name: true } } },
      })

      // Re-enqueue with deterministic jobId (no delay — operator wants it now).
      // RT.2 — addJobSafely: a bare .add() against an unreachable Redis blocks
      // forever (maxRetriesPerRequest null) and would hang this request.
      if (row.channelListingId && row.syncType) {
        await addJobSafely(
          outboundSyncQueue,
          'sync-job',
          {
            queueId: id,
            productId: row.productId,
            channelListingId: row.channelListingId,
            targetChannel: row.targetChannel,
            syncType: row.syncType,
          },
          withOutboundPriority({ jobId: safeJobId(row.channelListingId, row.syncType, 'retry', Date.now()) }, row.syncType),
        )
      } else if (row.syncType?.startsWith('AD_')) {
        // B2 — ads rows carry no channelListingId, so the generic re-enqueue above skips them and
        // they'd wait for the ~1-min drain cron. Re-enqueue on the ads queue for an immediate retry.
        await adsSyncQueue.add('ads-sync', { queueId: id, syncType: row.syncType }, { jobId: safeJobId(adsSyncJobId(id), 'retry', Date.now()) }).catch(() => {})
      }

      logger.info('Outbound queue job retried by operator', { id, channel: row.targetChannel })
      return reply.send({ ok: true, item: formatRow(updated) })
    },
  )

  // ── POST /api/outbound-queue/purge-failed (B3) ───────────────────────────
  // Delete terminal FAILED queue rows (historical cross-channel cruft that masks real failures
  // in the dashboard count). SAFE: only ever touches syncStatus=FAILED — never PENDING/IN_PROGRESS/
  // SUCCESS/SKIPPED. Pass {dryRun:true} to see the channel/syncType breakdown without deleting;
  // optional {channel, olderThanDays} to scope.
  fastify.post<{ Body: { dryRun?: boolean; channel?: string; olderThanDays?: number } }>(
    '/api/outbound-queue/purge-failed',
    async (request, reply) => {
      const { dryRun, channel, olderThanDays } = request.body ?? {}
      const where: any = { syncStatus: 'FAILED' }
      if (channel) where.targetChannel = channel
      if (olderThanDays != null) where.updatedAt = { lt: new Date(Date.now() - olderThanDays * 86_400_000) }
      const breakdown = await (prisma.outboundSyncQueue as any).groupBy({ by: ['targetChannel', 'syncType'], where, _count: { id: true } })
      const matched = breakdown.reduce((s: number, b: { _count: { id: number } }) => s + b._count.id, 0)
      if (dryRun) return reply.send({ dryRun: true, matched, breakdown })
      const res = await prisma.outboundSyncQueue.deleteMany({ where })
      logger.info('[outbound-queue] purged terminal FAILED rows', { deleted: res.count, channel: channel ?? 'all', olderThanDays: olderThanDays ?? 'any' })
      return reply.send({ ok: true, deleted: res.count, breakdown })
    },
  )

  // ── POST /api/outbound-queue/:id/cancel ──────────────────────────────────
  // Only a change that still waits: services/sync-logs/queue-cancel.service.ts.
  fastify.post<{ Params: { id: string } }>(
    '/api/outbound-queue/:id/cancel',
    async (request, reply) => {
      const { id } = request.params
      const { count } = await cancelQueueRows({ ids: [id] }, sessionActor(request) ?? null)
      const row = await prisma.outboundSyncQueue.findUnique({ where: { id }, include: { product: { select: { sku: true, name: true } } } })
      if (!row) return reply.code(404).send({ error: 'Not found' })
      if (count === 0) return reply.code(409).send({ error: cannotCancelWords(row.syncStatus), code: 'NOT_WAITING' })
      return reply.send({ ok: true, item: formatRow(row) })
    },
  )

  // ── POST /api/outbound-queue/bulk-retry ──────────────────────────────────
  // The rows named (`ids`), or the filter on the screen (`filter`); never "everything". `dryRun: true` answers how many
  // go again and how many stay behind and why; the press sends the same request with `askedAt` (the time of the answer).
  // The rules: services/sync-logs/queue-retry.service.ts.
  fastify.post<{
    Body: { ids?: unknown; filter?: unknown; askedAt?: unknown; dryRun?: boolean }
  }>('/api/outbound-queue/bulk-retry', async (request, reply) => {
    const { ids, filter, askedAt, dryRun } = request.body ?? {}
    const named = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && id !== '') : null
    const screen = filter && typeof filter === 'object' && !Array.isArray(filter) ? filter as QueueRetryFilter : null
    if (!named?.length && !screen) {
      return reply.code(400).send({ error: 'Say which rows to send again: the ticked ones, or the filter on the screen. Reload the page if it is old.' })
    }
    const at = typeof askedAt === 'string' && !Number.isNaN(Date.parse(askedAt)) ? new Date(askedAt) : null
    const now = new Date().toISOString()
    const wanted = named?.length ? { ids: named, askedAt: at } : { filter: screen!, askedAt: at }
    const plan = dryRun === true ? await planQueueRetry(wanted) : await retryQueueRows(wanted)
    const held = plan.leftOut.held ?? 0
    return reply.send({
      ok: true, ...plan, askedAt: now,
      ...(held ? { heldSkipped: held, note: `${held} held price change${held === 1 ? ' was' : 's were'} not retried: ${held === 1 ? 'it is' : 'they are'} sent when the listing resumes or is published.` } : {}),
    })
  })

  // ── POST /api/outbound-queue/bulk-cancel ─────────────────────────────────
  // The rows named (`ids`), or every waiting change of one channel (`channel`); a request that names nothing is refused.
  fastify.post<{
    Body: { channel?: unknown; ids?: unknown }
  }>('/api/outbound-queue/bulk-cancel', async (request, reply) => {
    const { channel, ids } = request.body ?? {}
    const named = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && id !== '') : []
    const oneChannel = typeof channel === 'string' && CHANNELS.has(channel) ? channel : null
    if (named.length === 0 && !oneChannel) return reply.code(400).send({ error: 'Say which waiting changes to cancel.' })
    const answer = await cancelQueueRows(named.length > 0 ? { ids: named } : { channel: oneChannel! }, sessionActor(request) ?? null)
    return reply.send({ ok: true, ...answer })
  })

  // ── POST /api/outbound-queue/bulk-uncancel ───────────────────────────────
  // The Undo of a cancel, for the rows of that press.
  fastify.post<{ Body: { ids?: unknown } }>('/api/outbound-queue/bulk-uncancel', async (request, reply) => {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.filter((id): id is string => typeof id === 'string' && id !== '') : []
    if (ids.length === 0) return reply.code(400).send({ error: 'Say which changes to bring back.' })
    return reply.send({ ok: true, ...await bringBackCancelled(ids, sessionActor(request) ?? null) })
  })
}
