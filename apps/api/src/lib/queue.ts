/**
 * BullMQ Queue Configuration
 *
 * Eager Queue / QueueEvents construction (post-TECH_DEBT-#54). The Redis
 * connection itself stays lazy via the `redis.connection` getter so the
 * original Railway boot-failure (module-load Redis dial-out before
 * REDIS_URL was in env) is still avoided — index.ts loads dotenv first
 * via db.js, but the lazy Redis getter is the safety net.
 *
 * History: queues used to be wrapped in a `makeQueueProxy(getter)`
 * Proxy that constructed the Queue on first property access. That
 * proxy interacted badly with BullMQ's internals when `Queue.add(...)`
 * was awaited from bulk-action's processJob context — Queue.add never
 * resolved, the per-job loop wedged, and the API box went unhealthy
 * within ~2 min. The bulk-list service's eager `new Queue(...)`
 * pattern (services/bulk-list.service.ts) was the proof point: same
 * BullMQ version + same redis.connection, no hang.
 *
 * The discriminator is the proxy itself. JavaScript getters on the
 * Queue prototype (e.g. internal `client`, ready-state accessors)
 * resolve with `this = receiver = proxy` rather than the underlying
 * Queue instance, so internal state reads silently return undefined
 * and BullMQ waits for events that never fire. `value.bind(q)` only
 * fixes function-call `this`, not getter-resolution `this`.
 *
 * This file now constructs Queue + QueueEvents eagerly via the
 * `redis.connection` getter (mirrors bulk-list.service.ts). Boot-time
 * cost: one ioredis client + four queue clients open at module load
 * time. That's ~5 sockets in production where Redis is reachable, and
 * graceful retries when it's not (maxRetriesPerRequest: null).
 */

import { QueueEvents } from 'bullmq'
import { WorkspaceQueue as Queue } from './workspace-jobs.js'
import Redis from 'ioredis'
import { logger } from '../utils/logger.js'
import { registerRateRedis } from '../services/gateway/rate.js'
import { registerToolRateRedis } from '../services/agents/tool-rate.js'
import { registerStepUpRedis } from './auth/step-up.js'
import { registerMcpRateRedis } from '../services/mcp/mcp-rate.js'
import { registerEtsyListingLockRedis } from '../services/etsy/listing-lock.js'

// ── Lazy Redis client (the only thing that stays lazy) ────────────────────
let _redis: Redis | null = null
let _eventListenersAttached = false

export type RedisTarget =
  | { kind: 'url'; url: string; options: Record<string, unknown> }
  | { kind: 'host-port'; host: string; port: number; options: Record<string, unknown> }

/**
 * RT.1 — resolve where the Redis client should dial.
 *
 * THE BUG THIS FIXES: the old code passed `{ url: REDIS_URL, ... }` as the
 * ioredis options object. ioredis has NO `url` option — the key was silently
 * ignored and the client dialed the DEFAULT localhost:6379. On Railway there
 * is no localhost Redis, so the BullMQ instant lane could never connect no
 * matter what REDIS_URL said (measured: 9/1295 quantity pushes <40s over 7
 * days — everything fell back to the 60s drain cron). A URL must be ioredis's
 * FIRST POSITIONAL argument; rediss:// gets TLS (rejectUnauthorized:false
 * preserved from the old Upstash intent — managed proxies sometimes present
 * intermediate certs).
 */
export function resolveRedisTarget(env: {
  REDIS_URL?: string
  REDIS_HOST?: string
  REDIS_PORT?: string
}): RedisTarget {
  const base = { maxRetriesPerRequest: null as null, enableReadyCheck: false }
  const url = env.REDIS_URL?.trim()
  if (url) {
    return {
      kind: 'url',
      url,
      options: url.startsWith('rediss://')
        ? { ...base, tls: { rejectUnauthorized: false } }
        : base,
    }
  }
  return {
    kind: 'host-port',
    host: env.REDIS_HOST || 'localhost',
    port: parseInt(env.REDIS_PORT || '6379'),
    options: base,
  }
}

function getRedisConnection(): Redis {
  if (!_redis) {
    const target = resolveRedisTarget(process.env)
    _redis =
      target.kind === 'url'
        ? new Redis(target.url, target.options)
        : new Redis({ host: target.host, port: target.port, ...target.options })
    // P1.2 — the channel gateway's rate buckets share this connection (used only while it is ready).
    registerRateRedis(() => _redis)
    // MCP.2 — so do the agent tools' hourly limits.
    registerToolRateRedis(() => _redis)
    // MCP.5 — and the step-up 2FA guards (one use per code, a limit on wrong codes).
    registerStepUpRedis(() => _redis)
    // MCP.11 — and the /mcp limits per Claude connection and per business.
    registerMcpRateRedis(() => _redis)
    // 2026-09-30 — and the lock that keeps two Etsy inventory writes to one listing apart.
    registerEtsyListingLockRedis(() => _redis as never)
  }
  return _redis
}

/**
 * RT.1 — cheap, never-hanging Redis state for the health endpoint. Reports the
 * ioredis client's live connection status ('ready' = genuinely connected);
 * never issues a command, so it cannot block on an unreachable Redis.
 */
export function getRedisRuntimeStatus(): { configured: boolean; status: string } {
  const configured = Boolean(process.env.REDIS_URL || process.env.REDIS_HOST)
  if (!_redis) return { configured, status: 'not-initialized' }
  return { configured, status: _redis.status }
}

export const redis = {
  get connection() {
    return getRedisConnection()
  },
}

const defaultJobOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential' as const,
    delay: 2000,
  },
  removeOnComplete: { age: 3600 },
  removeOnFail: { age: 86400 },
}

// ── Eager Queue + QueueEvents construction ────────────────────────────────
// Mirrors services/bulk-list.service.ts (which never hung in production).
// `connection: redis.connection` resolves the getter at module-load time —
// dotenv has already loaded by import order (index.ts:1 imports db.js
// which loads dotenv before any other side-effecting import).

export const outboundSyncQueue: Queue = new Queue('outbound-sync', {
  connection: redis.connection,
  defaultJobOptions,
})

export const channelSyncQueue: Queue = new Queue('channel-sync', {
  connection: redis.connection,
  defaultJobOptions,
})

// ES.3 — ProductReadCache refresh queue. One job per productId.
// jobId deduplication (jobId = "cache-refresh-<productId>", lib/job-id.ts) means
// rapid successive events for the same product collapse to one job.
// 2s delay gives a debounce window for bulk flat-file imports.
export const readCacheQueue: Queue = new Queue('read-cache', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'fixed', delay: 5000 },
    removeOnComplete: { age: 3600 },
    removeOnFail: { age: 86400 },
  },
})

// P2 (docs/attributes/PLAN.md §4.7) — readiness rebuilt AFTER a bulk edit. One job per family root, deduplicated by
// jobId "readiness-<rootId>". The durable truth is `ReadinessIndex.pendingSince`; the `readiness-pending` drain cron
// rebuilds anything this queue missed (workers off, Redis down, a lost job).
export const readinessQueue: Queue = new Queue('readiness', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: { age: 3600 },
    removeOnFail: { age: 86400 },
  },
})

// PIM search read-engine indexer queue. Parallel sibling to readCacheQueue
// (NOT folded into it) so a Typesense outage can never back up or fail the
// load-bearing ProductReadCache rebuild. Same jobId-dedupe + 2s debounce
// discipline (jobId = "search-index-<productId>"). Only enqueued when
// SEARCH_ENGINE_ENABLED=1 (gated at the product-event enqueue point).
export const searchIndexQueue: Queue = new Queue('search-index', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'fixed', delay: 5000 },
    removeOnComplete: { age: 3600 },
    removeOnFail: { age: 86400 },
  },
})

// W13.1 — out-of-process bulk-job processor. Large jobs (W13.2
// promotion threshold) get enqueued here so the API process
// stays responsive while a 10k-row batch chews on its work.
export const bulkJobQueue: Queue = new Queue('bulk-job', {
  connection: redis.connection,
  defaultJobOptions: {
    // Bulk jobs are checkpointed in BulkActionJob.processedItems —
    // a retry runs the same processJob() call, which short-circuits
    // when status !== PENDING/QUEUED. So we only attempt once at
    // the BullMQ level; retries are application-level.
    attempts: 1,
    removeOnComplete: { age: 86400 },
    removeOnFail: { age: 7 * 86400 },
  },
})

// Sheet publish parity, step 5 — publication batches: one family's reviews for several destinations, sent in the
// background (services/pim/publication-batch.processor.ts). attempts 1: the processor claims the batch header and only
// sends reviews still in PREVIEW, so a retry is the resume job's (it re-queues a batch whose heartbeat went stale).
export const publicationBatchQueue: Queue = new Queue('publication-batch', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: { age: 86400 },
    removeOnFail: { age: 7 * 86400 },
  },
})

// Step 4 Send to FBA — one job per plan run (services/fba-inbound/runner.ts; jobId "fba-plan-<planRowId>", no ":").
// attempts 1: the runner claims the plan and resumes from its step log, so a retry is the resume job's
// (jobs/fba-inbound-resume.job.ts re-queues a plan whose nextCheckAt is due). Removed when done or failed, so the
// next dispatch can use the same job id again (a kept job would swallow it).
export const fbaInboundQueue: Queue = new Queue('fba-inbound', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
  },
})

// AD.2 — Trading Desk mutation queue. Separate from outbound-sync
// because Campaign/AdGroup/AdTarget rows aren't tied to a Product
// or ChannelListing FK; the worker reads OutboundSyncQueue row by id
// (carried in job.data.queueId) and dispatches by syncType.
// MCP full control C6 — change plans: one job per approved plan (jobId "agent-plan-<approvalId>"; BullMQ refuses a
// custom id with a single ":", see lib/bullmq-job-ids.vitest.test.ts). The plan's pending
// steps are the durable record, and the approval sweep queues a plan nobody runs again (or runs it, with no workers):
// a lost job costs latency only. Removed when done or failed, so the sweep may queue it again under the same id.
export const agentPlanQueue: Queue = new Queue('agent-plan', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 10_000 },
    removeOnComplete: true,
    removeOnFail: true,
  },
})

// eBay order notices, Phase 4 — "process this stored ORDER_CONFIRMATION now": queued by services/cx/ebay-order-notice-kick.ts,
// run by workers/ebay-order-notice.worker.ts. One job per receipt, jobId "ebay-order-notice-<receiptId>", so a
// redelivered notice adds nothing while its job is kept. The stored receipt and the minute inbound-retry sweep are the
// durable record: a lost or failed job costs time, up to the sweep's pace (4 eBay receipts per business per minute),
// never the order. attempts 1: the receipt's own claim decides who runs it and its own backoff decides the retries.
export const ebayOrderNoticeQueue: Queue = new Queue('ebay-order-notice', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: { age: 3600 },
    removeOnFail: { age: 86400 },
  },
})

// Messages — one queued message to a buyer leaves after its 10 seconds (services/messages/send.service.ts), run by
// workers/buyer-message-send.worker.ts; jobId "buyer-message-send-<id>-<when>". attempts 1: the row's own claim decides who
// sends it and a send is never repeated. The QUEUED row is the durable record: a lost job costs time, up to the minute tick
// (jobs/messages-tick.job.ts), never the message and never a second one.
export const buyerMessageSendQueue: Queue = new Queue('buyer-message-send', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
  },
})

export const adsSyncQueue: Queue = new Queue('ads-sync', {
  connection: redis.connection,
  defaultJobOptions,
})

// Google Ads step 1a — one read of one Google Ads account per job (services/marketing/google-ads/sync.service.ts), run by
// workers/google-ads-sync.worker.ts. Job ids are deterministic per account and day (daily), per hour (manual, first read),
// so a second enqueue while one is kept adds nothing. A read records its own outcome and never throws for a Google answer;
// a retry is for a fault of Nexus's own (the database), and the run's operations allowance bounds what it may spend.
export const googleAdsSyncQueue: Queue = new Queue('google-ads-sync', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'exponential', delay: 60_000 },
    removeOnComplete: { age: 86400 },
    removeOnFail: { age: 86400 },
  },
})

// Meta ads step 2 — one read of one Meta ad account per job (services/marketing/meta-ads/sync.service.ts), run by
// workers/meta-ads-sync.worker.ts. Deterministic job ids per account and day (daily) or hour (manual, first read). A read
// records its own outcome and never throws for a Meta answer; a retry is for a fault of Nexus's own.
export const metaAdsSyncQueue: Queue = new Queue('meta-ads-sync', {
  connection: redis.connection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'exponential', delay: 60_000 },
    removeOnComplete: { age: 86400 },
    removeOnFail: { age: 86400 },
  },
})

export const queueEvents: QueueEvents = new QueueEvents('outbound-sync', {
  connection: redis.connection,
})

export const channelSyncQueueEvents: QueueEvents = new QueueEvents('channel-sync', {
  connection: redis.connection,
})

attachEventListeners(queueEvents)

// ── Hang-proof enqueue (timeout + circuit breaker) ────────────────────────
//
// `Queue.add()` issues a Redis command over a connection configured with
// `maxRetriesPerRequest: null`, so against an unreachable / misconfigured
// Redis it BLOCKS FOREVER instead of rejecting — the exact failure mode this
// file's header documents and that `initializeQueue()` already guards its
// `ping()` against. Any request that `await`s such an add hangs with it (the
// bulk stock import stalled mid-run this way: row 1 committed, then the
// post-commit enqueue never returned, so row 2 never ran and the HTTP request
// never responded).
//
// Every outbound enqueue is backed by a PENDING OutboundSyncQueue DB row that
// the reconcile cron drains, so a missed instant-lane add is only a latency
// cost, never lost work. This wrapper bounds the wait; and once one add times
// out it opens a short circuit so a bulk loop doesn't pay the timeout on every
// row (and concurrent requests skip straight to the cron path too). Never
// throws — returns what happened so callers may log with their own context.
const ENQUEUE_TIMEOUT_MS = Number(process.env.NEXUS_ENQUEUE_TIMEOUT_MS ?? 2500)
const ENQUEUE_CIRCUIT_COOLDOWN_MS = Number(process.env.NEXUS_ENQUEUE_CIRCUIT_MS ?? 30_000)
let _enqueueCircuitOpenUntil = 0

export interface SafeEnqueueResult {
  /** true iff BullMQ accepted the job within the timeout. */
  enqueued: boolean
  /** the add() didn't resolve within timeoutMs (circuit now open). */
  timedOut?: boolean
  /** circuit was already open — add() skipped, cron will drain the row. */
  skipped?: boolean
  /** RT.1 — workers disabled: instant lane has no consumers, add skipped. */
  workersOff?: boolean
  /** add() rejected with a real error. */
  error?: string
}

/**
 * Enqueue a BullMQ job that can never hang the caller. See the block comment
 * above. Safe ONLY for enqueues whose work is also guaranteed by a PENDING DB
 * row + drain cron (the outbound-sync family) — never use it where the BullMQ
 * job itself is the only record of the work.
 */
export async function addJobSafely(
  queue: Queue,
  name: Parameters<Queue['add']>[0],
  data: Parameters<Queue['add']>[1],
  opts?: Parameters<Queue['add']>[2],
  timeoutMs: number = ENQUEUE_TIMEOUT_MS,
): Promise<SafeEnqueueResult> {
  // RT.1 — no consumers, no producers. With ENABLE_QUEUE_WORKERS off the
  // instant lane has nobody to process jobs: enqueuing would only pile
  // unconsumed jobs into Redis (and burn a managed provider's command quota)
  // while the PENDING DB row + 60s drain cron do the real work. Skipping here
  // also makes the go-live flip atomic — setting ENABLE_QUEUE_WORKERS=1 turns
  // on consumers AND producers together.
  if (process.env.ENABLE_QUEUE_WORKERS !== '1') {
    return { enqueued: false, skipped: true, workersOff: true }
  }
  // Circuit open → don't even attempt; the cron drains the PENDING row.
  if (Date.now() < _enqueueCircuitOpenUntil) {
    return { enqueued: false, skipped: true }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutP = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs)
  })
  const addP = queue.add(name, data, opts).then(() => 'ok' as const)
  // If add() settles AFTER the timeout already won the race, its (possibly
  // rejected) promise must still be handled or it becomes an unhandledRejection.
  addP.catch(() => {})
  try {
    const winner = await Promise.race([addP, timeoutP])
    if (winner === 'timeout') {
      _enqueueCircuitOpenUntil = Date.now() + ENQUEUE_CIRCUIT_COOLDOWN_MS
      logger.warn('addJobSafely: enqueue timed out — opening circuit; cron will drain the PENDING row', {
        queue: queue.name,
        jobName: String(name),
        timeoutMs,
      })
      return { enqueued: false, timedOut: true }
    }
    return { enqueued: true }
  } catch (err) {
    logger.warn('addJobSafely: enqueue failed — cron will drain the PENDING row', {
      queue: queue.name,
      jobName: String(name),
      error: err instanceof Error ? err.message : String(err),
    })
    return { enqueued: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Test-only: reset the module-level enqueue circuit breaker between cases. */
export function resetEnqueueCircuitForTests(): void {
  _enqueueCircuitOpenUntil = 0
}

function attachEventListeners(events: QueueEvents) {
  if (_eventListenersAttached) return
  _eventListenersAttached = true
  events.on('completed', ({ jobId }) => {
    logger.debug('Job completed', { jobId })
  })
  events.on('failed', ({ jobId, failedReason }) => {
    logger.warn('Job failed', { jobId, failedReason })
  })
  events.on('error', (error) => {
    logger.error('Queue error', { error: error instanceof Error ? error.message : String(error) })
  })
}

/**
 * Initialize queue and verify Redis connection
 */
export async function initializeQueue() {
  try {
    const conn = getRedisConnection()
    // The connection is configured maxRetriesPerRequest: null, so a ping to an
    // UNREACHABLE Redis retries forever and never rejects — it hangs. Since the
    // caller (start()) awaits this during boot, a hang froze ALL cron
    // registration after it. Bound the readiness check so it fails fast and the
    // caller's catch can proceed (HTTP + crons run; queue stays dormant).
    const PING_TIMEOUT_MS = Number(process.env.NEXUS_REDIS_PING_TIMEOUT_MS ?? 5000)
    await Promise.race([
      conn.ping(),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`redis ping timed out after ${PING_TIMEOUT_MS}ms`)), PING_TIMEOUT_MS)),
    ])
    logger.info('✅ Redis connection established', {
      url: process.env.REDIS_URL ? '[rediss://***]' : undefined,
      host: !process.env.REDIS_URL ? (process.env.REDIS_HOST || 'localhost') : undefined,
      port: !process.env.REDIS_URL ? parseInt(process.env.REDIS_PORT || '6379') : undefined,
    })

    const counts = await outboundSyncQueue.getJobCounts()
    logger.info('📊 Queue initialized', {
      waiting: counts.waiting,
      active: counts.active,
      completed: counts.completed,
      failed: counts.failed,
      delayed: counts.delayed,
    })

    return true
  } catch (error) {
    logger.error('❌ Failed to initialize queue', {
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

/**
 * Gracefully close queue and Redis connection
 */
export async function closeQueue() {
  try {
    await outboundSyncQueue.close()
    await channelSyncQueue.close()
    await readCacheQueue.close()
    await readinessQueue.close()
    await searchIndexQueue.close()
    await bulkJobQueue.close()
    await publicationBatchQueue.close()
    await fbaInboundQueue.close()
    await adsSyncQueue.close()
    await googleAdsSyncQueue.close()
    await metaAdsSyncQueue.close()
    await ebayOrderNoticeQueue.close()
    await queueEvents.close()
    await channelSyncQueueEvents.close()
    if (_redis) await _redis.quit()
    logger.info('✅ Queue and Redis connection closed')
  } catch (error) {
    logger.error('Error closing queue', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * Get queue statistics for monitoring
 */
export async function getQueueStats() {
  try {
    const counts = await outboundSyncQueue.getJobCounts()
    const isPaused = await outboundSyncQueue.isPaused()

    return {
      waiting: counts.waiting,
      active: counts.active,
      completed: counts.completed,
      failed: counts.failed,
      delayed: counts.delayed,
      isPaused,
      timestamp: new Date().toISOString(),
    }
  } catch (error) {
    logger.error('Error getting queue stats', {
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
