/**
 * Outbound v2 (ov2/api-buyer-draft) — "Contact buyer" on the Outbound screens (order popup, Ship queue) saves a DRAFT a
 * person sends later; this page never sends (services/comms/buyer-message.service.ts; no database call here).
 *
 *   POST /api/orders/:id/buyer-messages/draft  { template?, message? }  → the draft and its chat (`threadId`: Messages opens
 *                                              it, Send stands there), or 400 { error } with the same
 *                                              sentence a send would refuse with (Amazon needs a template, opted-out
 *                                              buyer, no e-mail on file, unknown order, …). orders.edit; one draft per
 *                                              Idempotency-Key (COMMAND_SCOPES 'buyer-message-draft').
 *   GET  /api/orders/:id/buyer-messages        { items } newest first (drafts and sends); 404 unknown order. orders.view.
 */
import type { FastifyPluginAsync } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { listBuyerMessages, prepareBuyerMessage, saveBuyerMessageDraft } from '../services/comms/buyer-message.service.js'

type DraftBody = { template?: unknown; message?: unknown }

const orderBuyerMessagesRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Params: { id: string }; Body: DraftBody }>('/orders/:id/buyer-messages/draft', async (request, reply) => {
    const userId = requestUserId(request)
    const body = (request.body ?? {}) as DraftBody
    if (body.template !== undefined && body.template !== null && typeof body.template !== 'string') {
      return reply.code(400).send({ error: 'template must be text.' })
    }
    if (body.message !== undefined && body.message !== null && typeof body.message !== 'string') {
      return reply.code(400).send({ error: 'message must be text.' })
    }
    const prepared = await prepareBuyerMessage({
      orderId: request.params.id,
      template: (body.template as string | null | undefined) || undefined,
      message: (body.message as string | null | undefined) ?? undefined,
    })
    if (prepared.ok === false) return reply.code(400).send({ error: prepared.error })
    return saveBuyerMessageDraft(prepared.plan, userId)
  })

  app.get<{ Params: { id: string } }>('/orders/:id/buyer-messages', async (request, reply) => {
    const items = await listBuyerMessages(request.params.id)
    if (!items) return reply.code(404).send({ error: 'Order not found' })
    return { items }
  })
}

export default orderBuyerMessagesRoutes
