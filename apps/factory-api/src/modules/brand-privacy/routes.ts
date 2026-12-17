import { idempotencyKeyFrom } from '../../core/command'
import { defineRoutes } from '../../core/manifest'
import { endContract, listContract, shareContract } from './contract'
import { manifest } from './manifest'
import { endShare, readShares, share } from './shares'

/** What the designers see (N22, owner round 2026-12-17, session 6): read, share, stop. Loaded by its folder (core/autoload.ts). */
export default defineRoutes('brand-privacy', manifest, async (app) => {
  app.get('/portal/designer-shares', { schema: listContract }, async (request) => readShares(request, request.query))
  app.post('/portal/designer-shares', { schema: shareContract }, async (request, reply) => reply.code(201).send(await share(app, request, request.body, idempotencyKeyFrom(request))))
  app.post('/portal/designer-shares/:id/end', { schema: endContract }, async (request) => endShare(app, request, request.params.id, request.body, idempotencyKeyFrom(request)))
})
