import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { useAgain } from './again'
import { againContract, lookContract, saveContract, whoContract } from './contract'
import { lookFirst } from './look'
import { manifest } from './manifest'
import { saveAndUse } from './save'
import { whoGetsIt } from './who'

/** A product in use is changed where it stands: what it does before the press (./look.ts), "Save and use it" (./save.ts), the way back (./again.ts), and who gets the change (./who.ts). */
export default defineRoutes('product.save-and-use', manifest, async (app) => {
  app.post('/product/styles/:styleId/save-and-use/look', { schema: lookContract }, async (request) => lookFirst(request, request.params.styleId, request.body))
  app.post('/product/styles/:styleId/save-and-use', { schema: saveContract }, async (request) => saveAndUse(request, request.params.styleId, request.body, idempotencyKeyFrom(request)))
  app.post('/product/styles/:styleId/revisions/:revisionId/use-again', { schema: againContract }, async (request) => useAgain(request, request.params, request.body, idempotencyKeyFrom(request)))
  app.get('/product/styles/:styleId/who-gets-it', { schema: whoContract }, async (request) => whoGetsIt(request, request.params.styleId))
})
