import type { FastifyPluginAsync } from 'fastify'
import { createHash } from 'node:crypto'
import prisma from '../db.js'
import { getRedisRuntimeStatus } from '../lib/queue.js'
import { checkDatabaseReadiness, servingBuild } from '../services/health.service.js'

// AS.0 debugging — a stable, non-reversible fingerprint of the Amazon refresh
// token the RUNNING process actually holds (first 8 hex of sha256). Lets us
// verify remotely that a Railway variable change was truly applied, without
// exposing anything about the secret itself.
function amazonTokenFingerprint(): string {
  const t = process.env.AMAZON_REFRESH_TOKEN ?? ''
  if (!t) return 'unset'
  return createHash('sha256').update(t).digest('hex').slice(0, 8)
}

const healthRoutes: FastifyPluginAsync = async (fastify) => {
  // Cutover depends on the database being reachable. Operational diagnostics
  // scan queue/ads history and must not delay the infrastructure probe.
  fastify.get('/health/ready', async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    try {
      await checkDatabaseReadiness()
      return {
        status: 'healthy',
        build: servingBuild(),
        services: { database: 'connected', api: 'operational' },
      }
    } catch {
      return reply.code(503).send({ status: 'unhealthy', error: 'Database is unavailable' })
    }
  })

  /**
   * Open without a sign-in, so it says only whether Nexus works, which build answers and how this server sends. What goes wrong stands in
   * GET /api/admin/health below. Read by: the web app and the browser gates (only that it answers), and people who look which build is live.
   */
  fastify.get('/health', async (request, reply) => {
    try {
      await checkDatabaseReadiness()
    } catch (error) {
      // The words of the database name its address: they stay in the log.
      request.log.error({ err: error }, 'health: the database did not answer')
      return reply.code(503).send({ status: 'unhealthy', timestamp: new Date().toISOString(), error: 'Database is unavailable' })
    }

    // RT.1 — REAL Redis state (the old response hardcoded 'connected' and
    // hid a months-long dead instant lane). getRedisRuntimeStatus reads the
    // ioredis client's live status without issuing a command, so this can
    // never hang on an unreachable Redis. Redis being down does NOT fail
    // health — the DB is the only hard dependency; the 60s drain cron keeps
    // sync working without Redis.
    const redisInfo = getRedisRuntimeStatus()
    const redisConnected = redisInfo.status === 'ready'
    const workersEnabled = process.env.ENABLE_QUEUE_WORKERS === '1'
    return {
      status: 'healthy',
      // Deploy/version markers — so we can verify which build + which Amazon
      // publish-gate state is actually live. The FBA→FBM flip incident showed we
      // were toggling the gate blind to whether the fix had deployed.
      build: servingBuild(),
      marker: 'fba-flip-fix-2026-06-18',
      amazonPublish: process.env.NEXUS_ENABLE_AMAZON_PUBLISH === 'true' ? 'ENABLED' : 'gated',
      // RT.1 — remotely-verifiable dispatch mode: 'immediate-bullmq' means
      // the instant lane is genuinely live (workers on AND Redis connected).
      queueWorkers: workersEnabled ? 'enabled' : 'disabled',
      dispatchPath: workersEnabled && redisConnected ? 'immediate-bullmq' : 'cron-60s-only',
      timestamp: new Date().toISOString(),
      services: {
        database: 'connected',
        redis: redisConnected
          ? 'connected'
          : redisInfo.configured
            ? `unreachable(${redisInfo.status})`
            : 'not-configured',
        api: 'operational',
      },
    }
  })

  /**
   * GET /api/admin/health — what the open answer told everybody until 27 December 2026: the alarms of the last 24 hours, what is wrong with
   * the ads, and the fingerprint of the Amazon token. For a person with the right `admin.view` (permissions-manifest.ts), about the
   * business they stand in. What cannot be read is said: an absent block used to read as "nothing wrong".
   */
  fastify.get('/admin/health', async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    const createdAt = { gte: new Date(Date.now() - 24 * 3600e3) }
    const open = (conflictType: string) => prisma.syncHealthLog.count({ where: { conflictType, resolutionStatus: 'UNRESOLVED', createdAt } })
    const [counts, integrity] = await Promise.allSettled([
      Promise.all([
        open('CHANNEL_AUTH_FAILURE'), open('PUBLISH_FAILURE_RATE'), open('CHANNEL_QTY_READBACK'),
        // SC.5-fix — ads-lane corpses (AD_* syncTypes, e.g. bid updates for
        // Amazon-deleted entities) are not inventory risk: count separately
        // so the inventory dead-letter tripwire stays meaningful.
        prisma.outboundSyncQueue.count({ where: { isDead: true, diedAt: createdAt, NOT: { syncType: { startsWith: 'AD_' } } } }),
        prisma.outboundSyncQueue.count({ where: { isDead: true, diedAt: createdAt, syncType: { startsWith: 'AD_' } } }),
      ]),
      // AX2.9 — the ads spine self-reports so nobody has to check it daily.
      import('../services/advertising/ads-sync-integrity.service.js').then((ads) => ads.runSyncIntegrityCheck()),
    ])
    return {
      amazonTokenFp: amazonTokenFingerprint(),
      ...(counts.status === 'fulfilled'
        ? { alerts: { authFailures: counts.value[0], publishFailureRate: counts.value[1], qtyMismatches: counts.value[2], deadLetters24h: counts.value[3], adsDeadLetters24h: counts.value[4] } }
        : { alertsError: 'Alarm counts could not be read' }),
      ...(integrity.status === 'fulfilled'
        ? { adsIntegrity: { severity: integrity.value.severity, findings: integrity.value.findings.map((f) => ({ code: f.code, severity: f.severity, message: f.message, action: f.action })) } }
        : { adsIntegrityError: 'Ads sync integrity could not be checked' }),
    }
  })
}

export default healthRoutes
