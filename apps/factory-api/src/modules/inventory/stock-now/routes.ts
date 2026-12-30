import type { z } from 'zod'
import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { stockHistory, takeActBack } from './acts'
import { backContract, countContract, countWindowContract, giveAllContract, giveContract, historyContract, itemContract, moveContract, nowContract, placesContract, whichContract } from './contract'
import { countNow, countWindow } from './count'
import { giveToOrder } from './give'
import { giveAllToWork } from './give-all'
import { stockItem, stockPlaces } from './item'
import { manifest } from './manifest'
import { moveStock } from './move'
import { stockNow } from './now'
import { whichWaits } from './which'

type CountRequest = z.infer<(typeof countContract)['body']>
/** One colour, the material without a colour, or (left out) every colour of it. */
const colourOf = ({ noColour, itemColourId, ...body }: CountRequest) => ({ ...body, itemColourId: noColour ? null : (itemColourId ?? undefined) })

/** The page Stock: where it is, and what is done with it (see each file). */
export default defineRoutes('inventory.stockNow', manifest, async (app) => {
  app.get('/inventory/now', { schema: nowContract }, async (request) => stockNow(request, request.query))
  app.get('/inventory/now/item', { schema: itemContract }, async (request) => stockItem(request, request.query))
  app.get('/inventory/now/places', { schema: placesContract }, async (request) => stockPlaces(request, request.query))
  app.get('/inventory/now/history', { schema: historyContract }, async (request) => stockHistory(request, request.query))
  app.get('/inventory/now/which', { schema: whichContract }, async (request) => whichWaits(request, request.query))
  app.post('/inventory/now/give', { schema: giveContract }, async (request, reply) => reply.code(201).send(await giveToOrder(request, request.body, idempotencyKeyFrom(request))))
  app.post('/inventory/now/work/:workOrderId/give-all', { schema: giveAllContract }, async (request, reply) => reply.code(201).send(await giveAllToWork(request, request.params.workOrderId, idempotencyKeyFrom(request))))
  app.post('/inventory/now/move', { schema: moveContract }, async (request, reply) => reply.code(201).send(await moveStock(request, request.body, idempotencyKeyFrom(request))))
  app.get('/inventory/now/count', { schema: countWindowContract }, async (request) => countWindow(request, { ...request.query, itemColourId: request.query.itemColourId === 'none' ? null : request.query.itemColourId }))
  app.post('/inventory/now/count', { schema: countContract }, async (request, reply) => reply.code(201).send(await countNow(request, colourOf(request.body), idempotencyKeyFrom(request))))
  app.post('/inventory/now/acts/:moveId/back', { schema: backContract }, async (request) => takeActBack(request, request.params.moveId, request.body, idempotencyKeyFrom(request)))
})
