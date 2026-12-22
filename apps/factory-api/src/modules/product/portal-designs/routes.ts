import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { askNewDesign, designKinds } from './designs'
import { designKindsContract, newDesignContract } from './contract'
import { manifest } from './manifest'

/** owr-s4-f8 (finish audit PORTAL H10; prototype prod.js:165-167 `prodNew`): the customer's new design is a draft product of its own. */
export default defineRoutes('product.portal-designs', manifest, async (app) => {
  app.post('/portal/catalogue/designs', { schema: newDesignContract }, async (request, reply) => reply.code(201).send(await askNewDesign(app, request, request.body, idempotencyKeyFrom(request))))
  app.get('/portal/catalogue/design-kinds', { schema: designKindsContract }, async (request) => designKinds(app, request)) // s2-grid
})
