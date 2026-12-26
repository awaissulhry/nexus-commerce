/**
 * The page "New campaign" and its makers: the drafts of a person and the starts of the business.
 *
 *   GET    /advertising/makers/drafts            { items: AdsMakerDraft[] }, without their forms
 *   GET    /advertising/makers/drafts/:id        one, with its form; 404 when it is not this person's
 *   POST   /advertising/makers/drafts            { id?, maker, title, market, step, body } → the draft
 *   DELETE /advertising/makers/drafts/:id        { ok: true }, also when it was gone
 *   GET    /advertising/makers/starts?market=    { items: AdsStart[] }, the newest first
 *   GET    /advertising/makers/starts/:id        AdsStartDetail
 *   GET    /advertising/makers/starts/key/:key   { progress }: how far the launch of one press is; null when nothing runs
 *   PATCH  /advertising/makers/starts/:id/parts  { parts }: what is there of a campaign that is made piece by piece
 *   POST   /advertising/makers/starts/:id/finish  a start whose server ended goes on: only what is missing is made (with a key)
 *   GET    /advertising/makers/earns?market=&products=a,b   { items: { [productId]: { earns, earnsTax, soldCents } } }: the part of a sale that is left
 *                                                 before ads, 90 days; a product whose cost is not really known is not in it
 *
 * Only `finish` writes to a shop, as the launch it goes on with. The launches are `campaign-builder/…`, `blueprints/replicate`, `campaigns/create`,
 * `ai-goals/:id/materialize` and `ebay-ads/builder/launch`, each with the key of its press.
 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { taxPair } from '../services/ads-core/left-for-ads.js'
import { breakevenByProduct } from '../services/advertising/ads-target-acos.service.js'
import type { AdsActor } from '../services/advertising/ads-mutation.service.js'
import { finishStart } from '../services/advertising/makers/launch.js'
import { makersMoney } from '../services/advertising/makers/money.js'
import { DRAFT_BODY, forgetDraft, keepDraft, listDrafts, oneDraft } from '../services/advertising/makers/drafts.js'
import { listStarts, oneStart, progressOf, setParts, START_PARTS } from '../services/advertising/makers/starts.js'
import { SavedViewError, savedViewOwner } from '../services/saved-views/persistence.service.js'

async function answer<T>(reply: FastifyReply, work: () => Promise<T>) {
  reply.header('Cache-Control', 'no-store')
  try { return await work() } catch (error) {
    if (error instanceof SavedViewError) return reply.code(error.status).send({ error: error.message })
    throw error
  }
}
/** The person as the runs keep them ("user:…"); null for a request without one. */
const viewerOf = (request: object): string | null => { const id = (request as { authUser?: { id?: string } }).authUser?.id; return id ? `user:${id}` : null }

const advertisingMakersRoutes: FastifyPluginAsync = async (app) => {
  /** Money is taken out for a person who may not see it (makers/money.ts). */
  const money = { preSerialization: makersMoney() }
  app.get('/advertising/makers/drafts', (request, reply) => answer(reply, async () => ({ items: await listDrafts(savedViewOwner(request)) })))
  app.get<{ Params: { id: string } }>('/advertising/makers/drafts/:id', (request, reply) => answer(reply, () => oneDraft(savedViewOwner(request), request.params.id)))
  app.post('/advertising/makers/drafts', { bodyLimit: 2 * 1024 * 1024 }, (request, reply) => answer(reply, async () => {
    const body = DRAFT_BODY.safeParse(request.body)
    if (!body.success) { const i = body.error.issues[0]; throw new SavedViewError(i ? `${i.path.join('.') || 'draft'}: ${i.message}` : 'not a draft') }
    return keepDraft(savedViewOwner(request), body.data)
  }))
  app.delete<{ Params: { id: string } }>('/advertising/makers/drafts/:id', (request, reply) => answer(reply, async () => { await forgetDraft(savedViewOwner(request), request.params.id); return { ok: true } }))

  // The same rule as the target of a rule or a plan reads (ads-target-acos.service.ts), for all picked products in one read.
  app.get<{ Querystring: { market?: string; products?: string } }>('/advertising/makers/earns', money, (request, reply) => answer(reply, async () => {
    const market = request.query.market?.trim().toUpperCase(), ids = (request.query.products ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 300)
    if (!market || !ids.length) return reply.code(400).send({ error: 'market and products are needed' })
    const found = await breakevenByProduct(ids, [market], 90)
    return { items: Object.fromEntries([...found].map(([id, x]) => { const earnsTax = taxPair(x.limit, (v) => Math.round(v * 1000) / 1000); return [id, { earns: x.breakevenAcos, ...(earnsTax ? { earnsTax } : {}), soldCents: x.grossRevenueCents }] })) }
  }))
  app.get<{ Querystring: { market?: string } }>('/advertising/makers/starts', money, (request, reply) => answer(reply, async () => ({ items: await listStarts({ market: request.query.market?.trim().toUpperCase() || undefined, viewer: viewerOf(request) }) })))
  app.get<{ Params: { key: string } }>('/advertising/makers/starts/key/:key', money, (request, reply) => answer(reply, async () => ({ progress: await progressOf(request.params.key) })))
  app.get<{ Params: { id: string } }>('/advertising/makers/starts/:id', money, (request, reply) => answer(reply, async () => {
    const start = await oneStart(request.params.id, viewerOf(request))
    return start ?? reply.code(404).send({ error: 'This start is not there.' })
  }))
  app.post<{ Params: { id: string } }>('/advertising/makers/starts/:id/finish', money, (request, reply) => answer(reply, async () => {
    const out = await finishStart(request.params.id, (viewerOf(request) ?? 'user:anonymous') as AdsActor)
    return reply.code(out.status).send(out.body)
  }))
  app.patch<{ Params: { id: string }; Body: { parts?: unknown } }>('/advertising/makers/starts/:id/parts', (request, reply) => answer(reply, async () => {
    const parts = START_PARTS.safeParse(request.body?.parts)
    if (!parts.success) return reply.code(400).send({ error: 'parts: a list of { part, state, why }' })
    return (await setParts(request.params.id, parts.data as Parameters<typeof setParts>[1])) ? { ok: true } : reply.code(404).send({ error: 'This start is not there.' })
  }))
}

export default advertisingMakersRoutes
