import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { askChange, portalChangeAsks } from './asks'
import { askChangeContract, portalChangeAsksContract } from './contract'
import { manifest } from './manifest'

/**
 * owr-s4-34 (full list row 12; prototype prod.js:133-138 "Ask the factory for a change", :181 `prodChange`): the customer's own change asks
 * of a product — the list (Open / Done) and "Ask for the change" (a product change request of source CUSTOMER). Its own module beside the
 * catalogue's (as product/portal-sizes and product/portal-techpack); the reach is the catalogue's own check.
 */
export default defineRoutes('product.portal-changes', manifest, async (app) => {
  app.get('/portal/catalogue/:styleId/change-asks', { schema: portalChangeAsksContract }, async (request) => portalChangeAsks(app, request, request.params.styleId))
  app.post('/portal/catalogue/:styleId/change-asks', { schema: askChangeContract }, async (request, reply) =>
    reply.code(201).send(await askChange(app, request, request.params.styleId, request.body, idempotencyKeyFrom(request))),
  )
})
