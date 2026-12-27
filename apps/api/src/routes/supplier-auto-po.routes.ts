/**
 * ISR v2 RP-3a — `PATCH /api/fulfillment/suppliers/:id/auto-po`: a supplier's auto-PO opt-in and ceilings.
 *
 * Needs replenishment.run (permissions-manifest.ts, above the suppliers rule). Who did it comes from the session,
 * never the body. The service writes only the Supplier autoTrigger* columns; the auto-PO switch
 * (NEXUS_ENABLE_AUTO_PO_CRON) is not touched here. The limit in euro is money: who may not see it cannot change it either.
 */
import type { FastifyInstance } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { sessionActor } from '../lib/auth/request-permission.js'
import { seesPart } from '../lib/auth/sees-money.js'
import { SupplierAutoPoError, setSupplierAutoPo } from '../services/supply/supplier-auto-po.service.js'

export default async function supplierAutoPoRoutes(app: FastifyInstance) {
  app.patch<{ Params: { id: string } }>('/fulfillment/suppliers/:id/auto-po', async (request, reply) => {
    // A page of a person without that right got no limit, and an older one sent it back as "none" with every save.
    if ((request.body as { autoTriggerMaxCostCentsPerPo?: unknown } | null)?.autoTriggerMaxCostCentsPerPo !== undefined && !seesPart(request, FIELDS.financialsCostsView)) {
      return reply.code(403).send({ ok: false, code: 'LIMIT_HIDDEN', error: 'You may not see the limit in euro, so you cannot change it. Nothing was saved. Load the page again.' })
    }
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
