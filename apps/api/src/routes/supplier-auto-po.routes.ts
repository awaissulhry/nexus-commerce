/**
 * ISR v2 RP-3a — `PATCH /api/fulfillment/suppliers/:id/auto-po`: a supplier's auto-PO opt-in and ceilings.
 *
 * Needs replenishment.run (permissions-manifest.ts, above the suppliers rule). Who did it comes from the session,
 * never the body. The service writes only the Supplier autoTrigger* columns; the auto-PO switch
 * (NEXUS_ENABLE_AUTO_PO_CRON) is not touched here.
 */
import type { FastifyInstance } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { SupplierAutoPoError, setSupplierAutoPo } from '../services/supply/supplier-auto-po.service.js'

export default async function supplierAutoPoRoutes(app: FastifyInstance) {
  app.patch<{ Params: { id: string } }>('/fulfillment/suppliers/:id/auto-po', async (request, reply) => {
    try {
      const result = await setSupplierAutoPo(request.params.id, request.body, sessionActor(request))
      return reply.send({
        ok: true,
        supplier: result.supplier,
        changed: result.changed,
        note: 'Only the supplier opt-in changed. Auto-PO itself runs only when NEXUS_ENABLE_AUTO_PO_CRON is on, and then makes DRAFT POs only.',
      })
    } catch (err) {
      if (err instanceof SupplierAutoPoError) {
        return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message, ...err.details })
      }
      request.log.error({ err }, '[suppliers/:id/auto-po] failed')
      return reply.code(500).send({ ok: false, code: 'AUTO_PO_SAVE_FAILED', error: err instanceof Error ? err.message.slice(0, 400) : String(err) })
    }
  })
}
