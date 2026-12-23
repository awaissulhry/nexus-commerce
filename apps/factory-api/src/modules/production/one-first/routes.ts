import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { answerFirst, takeBackFirst } from './answer'
import { answerFirstContract, makeOneFirstContract, makeTheRestContract, oneFirstContract, takeBackFirstContract } from './contract'
import { makeOneFirst, makeTheRest } from './make'
import { manifest } from './manifest'
import { readOneFirst } from './read'

/** "Make one first": what can be made first and where it stands (./read.ts), one piece and then the rest (./make.ts), the customer's answer and the way back (./answer.ts). */
export default defineRoutes('production.one-first', manifest, async (app) => {
  app.get('/production/orders/:orderId/one-first', { schema: oneFirstContract }, async (request) => readOneFirst(request, request.params.orderId))
  app.post('/production/orders/:orderId/one-first', { schema: makeOneFirstContract }, async (request, reply) => reply.code(201).send(await makeOneFirst(request, request.params.orderId, request.body, idempotencyKeyFrom(request))))
  app.post('/production/orders/:orderId/make-the-rest', { schema: makeTheRestContract }, async (request) => makeTheRest(request, request.params.orderId, request.body, idempotencyKeyFrom(request)))
  app.post('/production/one-first/:pieceId/answer', { schema: answerFirstContract }, async (request) => answerFirst(request, request.params.pieceId, request.body, idempotencyKeyFrom(request)))
  app.post('/production/one-first/:pieceId/undo', { schema: takeBackFirstContract }, async (request) => takeBackFirst(request, request.params.pieceId, idempotencyKeyFrom(request)))
})
