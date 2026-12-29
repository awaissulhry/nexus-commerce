/**
 * The recycle bin page (`/admin/recycle-bin`): counts per kind, and "Delete for good" in two steps.
 *
 *   GET  /api/admin/recycle-bin/summary
 *   POST /api/admin/recycle-bin/purge   { entity, olderThanDays, dryRun: true } → what goes, what stays and why
 *                                       { entity, ids }                        → deletes the named rows
 * They live under `/api`: with business profiles on, the web passes only `/api/…` on to this server, and the old
 * `/admin/…` addresses answered 404. Rights: `permissions-manifest.ts` (`/purge` → admin.purge, `/api/admin` → admin.view).
 */
import type { FastifyPluginAsync } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { BIN_PURGE_MAX, binSummary, isBinKind, planBinPurge, purgeBin } from '../services/recycle-bin/recycle-bin.service.js'

const DAY_MS = 24 * 3600_000

const recycleBinRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/admin/recycle-bin/summary', async () => binSummary())

  fastify.post<{ Body: { entity?: unknown; olderThanDays?: unknown; ids?: unknown; dryRun?: boolean } }>('/admin/recycle-bin/purge', async (request, reply) => {
    const { entity, olderThanDays, ids, dryRun } = request.body ?? {}
    if (!isBinKind(entity)) return reply.code(400).send({ error: 'Say which bin: product, order, inboundShipment, shipment or purchaseOrder.' })
    if (dryRun === true) {
      const days = Number(olderThanDays)
      if (!Number.isFinite(days) || days < 0) return reply.code(400).send({ error: 'The number of days must be 0 or more.' })
      return planBinPurge(entity, new Date(Date.now() - days * DAY_MS))
    }
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string' || !id)) {
      return reply.code(400).send({ error: 'Name what to delete for good. Look at the list first.' })
    }
    if (ids.length > BIN_PURGE_MAX) return reply.code(400).send({ error: `At most ${BIN_PURGE_MAX} at a time.` })
    return purgeBin(entity, ids as string[], sessionActor(request) ?? null)
  })
}

export default recycleBinRoutes
