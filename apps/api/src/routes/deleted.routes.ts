/**
 * Settings › Change history › Deleted (`services/recycle-bin/`).
 *
 *   GET  /api/deleted            ?kind&q&page&pageSize   every deleted thing this person may see
 *   GET  /api/deleted/export     the same filter as a file
 *   POST /api/deleted/for-good   { items: [{ kind, id }], look: true } → what goes, what stays and why
 *                                { items, typed: 'DELETE' }            → deletes the named rows; right: admin.purge
 * Bringing back goes through the address of each kind (`/products/bulk-restore`, `/orders/bulk-restore`, …).
 */
import type { FastifyPluginAsync } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { sessionActor } from '../lib/auth/request-permission.js'
import { viewerOf } from '../lib/auth/viewer.js'
import { csv } from '../services/pricing/prices/prices-file.js'
import { listDeleted } from '../services/recycle-bin/deleted-list.service.js'
import { BIN_PURGE_MAX, isBinKind, lookPurge, purgeBin, type BinKind } from '../services/recycle-bin/recycle-bin.service.js'

/** The word a person types before anything goes for good. */
export const TYPED_YES = 'DELETE'

const FILE_ROWS = 10_000
const KIND_WORDS: Record<BinKind, string> = { product: 'Product', order: 'Order', shipment: 'Outgoing', purchaseOrder: 'Purchase order', inboundShipment: 'Incoming' }

const deletedRoutes: FastifyPluginAsync = async (app) => {
  app.get('/deleted', async (request) => {
    const q = request.query as Record<string, string | undefined>
    return listDeleted({ kind: q.kind, q: q.q?.slice(0, 120), page: Number(q.page) || undefined, pageSize: Number(q.pageSize) || undefined }, await viewerOf(request))
  })
  app.get('/deleted/export', async (request, reply) => {
    const q = request.query as Record<string, string | undefined>, viewer = await viewerOf(request)
    const lines: Array<Array<string | number | null>> = []
    for (let page = 1; lines.length < FILE_ROWS; page++) {
      const { rows, total } = await listDeleted({ kind: q.kind, q: q.q?.slice(0, 120), page, pageSize: 200 }, viewer)
      for (const r of rows) lines.push([KIND_WORDS[r.kind], r.title, r.detail, r.comesBack, r.usedIn, r.mustStayUntil?.slice(0, 10) ?? null, r.who?.name ?? null, r.at])
      if (rows.length === 0 || page * 200 >= total) break
    }
    return reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="deleted-${new Date().toISOString().slice(0, 10)}.csv"`)
      .send(csv(['Kind', 'What', 'Detail', 'Comes back with', 'Used in', 'Must stay until', 'Deleted by', 'When (UTC)'], lines.slice(0, FILE_ROWS)))
  })
  app.post('/deleted/for-good', async (request, reply) => {
    if (!(await viewerOf(request)).can(F.adminPurge)) return reply.code(403).send({ error: 'You do not have the right for this. Ask the owner.' })
    const { items, look, typed } = (request.body ?? {}) as { items?: unknown; look?: unknown; typed?: unknown }
    const byKind = new Map<BinKind, string[]>()
    for (const item of Array.isArray(items) ? items : []) {
      const { kind, id } = (item ?? {}) as { kind?: unknown; id?: unknown }
      if (isBinKind(kind) && typeof id === 'string' && id) byKind.set(kind, [...(byKind.get(kind) ?? []), id])
    }
    const count = [...byKind.values()].reduce((n, ids) => n + ids.length, 0)
    if (count === 0) return reply.code(400).send({ error: 'Name what to delete for good.' })
    if (count > BIN_PURGE_MAX) return reply.code(400).send({ error: `At most ${BIN_PURGE_MAX} at a time.` })
    if (look === true) return { plans: await Promise.all([...byKind].map(([kind, ids]) => lookPurge(kind, ids))) }
    if (typed !== TYPED_YES) return reply.code(400).send({ error: `Type ${TYPED_YES} to delete for good.` })
    const results = []
    // One kind after the other: a parcel goes before its order is asked, and each answer names what stayed.
    for (const [kind, ids] of byKind) results.push(await purgeBin(kind, ids, sessionActor(request) ?? null))
    return { purged: results.reduce((n, r) => n + r.purged, 0), results }
  })
}

export default deletedRoutes
