/**
 * Outbound: steps on parcels and orders that came with the last missing buttons of the area. All of them need outbound.manage: the paths
 * stand under /api/fulfillment/shipments and /api/fulfillment/outbound (lib/auth/permissions-manifest.ts).
 *
 *   GET  /fulfillment/shipments/rules-rerun            what the shipping rules of today would change on the open shipments; reads only
 *   POST /fulfillment/shipments/rules-rerun            { items: [{ shipmentId, version, to }] } -> { changed, skipped }: what a person ticked
 *   POST /fulfillment/shipments/:id/mark-delivered     one parcel on its way arrived, and the carrier did not say so
 *   GET  /fulfillment/outbound/orders/:id/rate         what a label would cost before the order has a shipment: a live read, on a press
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { deliverParcel } from '../services/fulfillment/deliver-parcel.service.js'
import { orderRate } from '../services/fulfillment/order-rate.service.js'
import { RERUN_MAX, parseTicks, rerunApply, rerunPreview } from '../services/shipping-rules/rerun.service.js'

export default async function outboundParcelsRoutes(fastify: FastifyInstance) {
  const guarded = async (reply: FastifyReply, label: string, work: () => Promise<unknown>) => {
    try {
      return await work()
    } catch (error) {
      fastify.log.error({ err: error }, `[outbound-parcels/${label}] failed`)
      return reply.code(500).send({ error: 'Nexus could not do this. Look at the page before you press again.' })
    }
  }

  fastify.get('/fulfillment/shipments/rules-rerun', async (_request, reply) => guarded(reply, 'rules-rerun', () => rerunPreview()))

  fastify.post('/fulfillment/shipments/rules-rerun', async (request, reply) => guarded(reply, 'rules-rerun', async () => {
    const ticks = parseTicks(request.body)
    return ticks ? rerunApply(ticks) : reply.code(400).send({ error: `Send between 1 and ${RERUN_MAX} shipments, each with what you saw.`, code: 'BAD_REQUEST' })
  }))

  fastify.post<{ Params: { id: string } }>('/fulfillment/shipments/:id/mark-delivered', async (request, reply) => guarded(reply, 'mark-delivered', async () => {
    const answer = await deliverParcel(request.params.id)
    return reply.code(answer.status).send(answer.body)
  }))

  fastify.get<{ Params: { id: string } }>('/fulfillment/outbound/orders/:id/rate', async (request, reply) => guarded(reply, 'rate', async () => {
    const answer = await orderRate(request.params.id, (detail, message) => fastify.log.warn(detail, message))
    return reply.code(answer.status).send(answer.body)
  }))
}
