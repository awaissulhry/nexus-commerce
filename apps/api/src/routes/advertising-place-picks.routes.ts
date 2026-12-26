/**
 * A person's own quick picks of the bar "Where" (services/advertising/places/picks.service.ts). ads.view for all three: it is
 * the person's own row.
 *   GET    /advertising/places/picks       { items: AdsPlacePick[] }
 *   POST   /advertising/places/picks       { name, choice: { channels, markets, places } } → the pick; 409 when the name is taken
 *   DELETE /advertising/places/picks/:id   { ok: true }; 404 when it is not this person's pick
 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { forgetPick, keepPick, listPicks, PICK_BODY } from '../services/advertising/places/picks.service.js'
import { SavedViewError, savedViewOwner } from '../services/saved-views/persistence.service.js'

async function answer<T>(reply: FastifyReply, work: () => Promise<T>) {
  reply.header('Cache-Control', 'no-store')
  try { return await work() } catch (error) {
    if (error instanceof SavedViewError) return reply.code(error.status).send({ error: error.message })
    throw error
  }
}

const advertisingPlacePicksRoutes: FastifyPluginAsync = async (app) => {
  app.get('/advertising/places/picks', (request, reply) => answer(reply, async () => ({ items: await listPicks(savedViewOwner(request)) })))
  app.post('/advertising/places/picks', (request, reply) => answer(reply, async () => {
    const body = PICK_BODY.safeParse(request.body)
    if (!body.success) { const i = body.error.issues[0]; throw new SavedViewError(i ? `${i.path.join('.') || 'pick'}: ${i.message}` : 'not a pick') }
    return keepPick(savedViewOwner(request), body.data)
  }))
  app.delete<{ Params: { id: string } }>('/advertising/places/picks/:id', (request, reply) => answer(reply, async () => { await forgetPick(savedViewOwner(request), request.params.id); return { ok: true } }))
}

export default advertisingPlacePicksRoutes
