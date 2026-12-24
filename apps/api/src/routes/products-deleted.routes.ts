/**
 * Deleted products (`services/products/deleted-products.service.ts`).
 *
 *   GET  /api/products/deleted        ?q=&page=&pageSize=   the list, newest delete first
 *   POST /api/products/bulk-restore   { productIds, withSizes? }   bring them back
 *   GET  /api/products/selling-now    ?ids=a,b   what still sells among products somebody is about to delete
 * Rights are those of the delete they undo: reading = products.view, restoring = products.edit (the `/api/products` rule).
 * Deleting for good is `POST /api/products/bulk-hard-delete` (products.delete), which refuses what still sells.
 */
import type { FastifyPluginAsync } from 'fastify'
import { bulkActorOf } from '../services/bulk-action-actor.js'
import { SELLING_NOW_MAX, sellingNow } from '../services/products/selling-now.service.js'
import { listDeletedProducts, RestoreError, restoreProducts } from '../services/products/deleted-products.service.js'

const productsDeletedRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get<{ Querystring: { q?: string; page?: string; pageSize?: string } }>('/products/deleted', async (request) =>
    listDeletedProducts({ q: request.query.q, page: Number(request.query.page ?? 1), pageSize: Number(request.query.pageSize ?? 50) }))

  fastify.get<{ Querystring: { ids?: string } }>('/products/selling-now', async (request, reply) => {
    const ids = (request.query.ids ?? '').split(',').map((id) => id.trim()).filter(Boolean)
    if (ids.length > SELLING_NOW_MAX) return reply.code(400).send({ error: `At most ${SELLING_NOW_MAX} products at a time (got ${ids.length}).` })
    return sellingNow(ids)
  })

  fastify.post<{ Body: { productIds?: unknown; withSizes?: boolean } }>('/products/bulk-restore', async (request, reply) => {
    const ids = Array.isArray(request.body?.productIds) ? request.body.productIds.filter((id): id is string => typeof id === 'string' && id !== '') : []
    try {
      return { ok: true, ...(await restoreProducts(ids, { withSizes: request.body?.withSizes === true, actor: bulkActorOf(request as never) })) }
    } catch (error) {
      if (error instanceof RestoreError) return reply.code(error.status).send({ error: error.message })
      throw error
    }
  })
}

export default productsDeletedRoutes
