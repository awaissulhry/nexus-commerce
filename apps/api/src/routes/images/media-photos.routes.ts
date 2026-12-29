import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import type {} from '@fastify/multipart'
import { z } from 'zod'
import { MEDIA_LAYERS, mediaOpSchema, setRefSchema } from '@nexus/shared/media-plan'
import { captureWorkspace, workspaceContext } from '../../lib/workspace-context.js'
import { bringInLivePhotos } from '../../services/images/media-bring-in.service.js'
import { askLiveRead } from '../../services/images/media-live.service.js'
import { removePhotos, replacePhotoEverywhere, restorePhotos, saveAltTexts, undoReplacePhoto, type ReplaceUndo } from '../../services/images/media-library-edit.service.js'
import { mediaPlace, mediaPlaces } from '../../services/images/media-place.service.js'
import { countPlanMove, previewPlanMove, runPlanMove, undoPlanMove } from '../../services/images/media-plan-move.service.js'
import { MEDIA_LANGUAGE } from '../../services/images/media-plan.service.js'
import { listPhotoPublishes, readPhotoPublish, retryPhotoPublish, startPhotoPublish, stopPhotoPublish } from '../../services/images/media-publish.service.js'
import { closeUploads, openUploads, receiveUpload } from '../../services/images/media-upload.service.js'
import { listPhotosMany, MANY_AT_ONCE, planPhotosMany, readPhotosMany, retryPhotosMany, startPhotosMany, stopPhotosMany } from '../../services/images/photos-many.service.js'
import { PHOTO_MAX_BYTES } from '../../services/images/photo-file.js'
import { photoUse } from '../../services/images/photo-use.service.js'
import { WorkspaceScopeError } from '../../services/pim/workspace-destination.js'

/**
 * Images server (2026-12-24) — what the Images page asks beside the photo plan (media-plan.routes.ts): the places and one place,
 * the photos on sale, uploads, "Publish photos" as a job, one photo everywhere, and the move of all products to the plan.
 * Nothing here calls a channel but "read again" (reads only); the sends run in the worker.
 */

const id = z.string().min(1).max(64), key = z.string().min(1).max(600), market = z.string().regex(/^[A-Za-z]{2,3}$/)
const address = z.object({ layer: z.enum(MEDIA_LAYERS), channel: z.string().max(32).optional(), marketplace: z.string().max(16).optional(), accountId: z.string().max(256).optional(), aliasKey: z.string().max(256).optional(), marketOnly: z.boolean().optional() }).strict()
const target = z.object({ address: address.nullish(), set: setRefSchema.nullish(), position: z.number().int().min(1).max(250).nullish(), language: z.string().regex(MEDIA_LANGUAGE).nullish(), swatch: z.boolean().optional() }).strict()
const layerUndo = z.object({ layer: z.enum(MEDIA_LAYERS), channel: z.string().max(40), marketplace: z.string().max(40), accountId: z.string().max(256), aliasKey: z.string().max(256), ops: z.array(mediaOpSchema).max(400) }).strict()
const press = z.object({ requestKey: z.string().min(8).max(100), places: z.array(z.object({ key, seen: z.string().max(100).nullish(), takeOff: z.boolean().optional() }).strict()).min(1).max(100) }).strict()

const ids = z.array(id).min(1).max(MANY_AT_ONCE), manyId = z.string().uuid()
const manyPress = z.object({ press: manyId, families: z.array(z.object({ id, places: z.array(z.object({ key, seen: z.string().min(1).max(100) }).strict()).min(1).max(100) }).strict()).min(1).max(MANY_AT_ONCE) }).strict()

type Request = FastifyRequest<{ Params: { productId: string; id: string }; Querystring: Record<string, string | undefined>; Body: unknown }>
/** One route: never cached, its refusals in words, everything else logged and said plainly. */
function route(app: FastifyInstance, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, invalid: string, failed: string, work: (request: Request, reply: FastifyReply) => Promise<unknown>) {
  app.route({ method, url, handler: async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    try { return await work(request as Request, reply) } catch (error) {
      if (error instanceof WorkspaceScopeError) return reply.code(error.statusCode).send({ error: error.message, ...('refused' in error ? { refused: (error as { refused: unknown }).refused } : {}) })
      if (error instanceof z.ZodError) return reply.code(422).send({ error: invalid })
      request.log.error({ err: error }, failed)
      return reply.code(500).send({ error: failed })
    }
  } })
}
const actor = (request: Request) => request.authUser?.id ?? null
const RELOAD = 'This request is not valid. Reload the page and try again.'

export const mediaPhotosRoutes: FastifyPluginAsync = async app => {
  // ── Places ──
  route(app, 'GET', '/products/:productId/media/places', RELOAD, 'The places could not be loaded. Try again.', r => mediaPlaces(r.params.productId))
  route(app, 'GET', '/products/:productId/media/place', 'Choose a place.', 'This place could not be loaded. Try again.', r => mediaPlace(r.params.productId, z.object({ key, market: market.optional() }).parse(r.query)))
  // ── On sale now ── ("Read again": answers at once, the read goes on behind it)
  route(app, 'POST', '/products/:productId/media/live', 'Choose a place to read.', 'The read could not be started. Try again.', async (r, reply) => { const answer = await askLiveRead(r.params.productId, z.object({ key, market: market.nullish() }).strict().parse(r.body)); return reply.code(answer.started ? 202 : 200).send(answer) })

  // ── Uploads ── (one file a request, four at a time)
  route(app, 'GET', '/products/:productId/media/uploads', RELOAD, 'The uploads could not be loaded. Try again.', async r => ({ uploads: await openUploads(r.params.productId) }))
  route(app, 'POST', '/products/:productId/media/uploads', 'This file came without what Nexus needs to keep it. Reload the page and try again.', 'The file could not be saved. Try again.', async (r, reply) => {
    const query = z.object({ uploadId: z.string().uuid(), force: z.enum(['true', 'false']).optional(), target: z.string().max(4000).optional() }).parse(r.query)
    const place = query.target ? target.parse(JSON.parse(query.target)) : undefined
    const file = await r.file({ limits: { fileSize: PHOTO_MAX_BYTES } })
    if (!file) return reply.code(400).send({ error: 'No file arrived. Choose the file again.' })
    let buffer: Buffer
    try { buffer = await file.toBuffer() } catch { return reply.code(413).send({ error: `This file is too big. Nexus takes photos up to ${PHOTO_MAX_BYTES / 1024 / 1024} MB.` }) }
    // From here on the file is here: a page that closes now does not stop it.
    const save = () => receiveUpload({ productId: r.params.productId, uploadId: query.uploadId, buffer, fileName: file.filename || 'photo', force: query.force === 'true', target: place as never, actorId: actor(r) })
    const answer = await (workspaceContext() ? captureWorkspace()(save) : save())
    return reply.code(answer.state === 'FAILED' ? 422 : 200).send(answer)
  })
  route(app, 'POST', '/products/:productId/media/uploads/close', RELOAD, 'This could not be saved. Try again.', r => closeUploads(r.params.productId, z.object({ ids: z.array(id).min(1).max(200) }).strict().parse(r.body).ids))

  // ── One photo, everywhere ──
  route(app, 'GET', '/products/:productId/media/photos/:id/use', RELOAD, 'The places of this photo could not be loaded. Try again.', r => photoUse(r.params.productId, r.params.id))
  route(app, 'PATCH', '/products/:productId/media/photos/:id/alt', 'These texts are not valid.', 'The texts could not be saved. Try again.', r => saveAltTexts(r.params.productId, r.params.id, z.object({ texts: z.record(z.string().regex(/^[a-z]{2,3}$/), z.string().max(2000).nullable()) }).strict().parse(r.body).texts))
  route(app, 'POST', '/products/:productId/media/photos/replace', 'Choose the photo and the new one.', 'The photo could not be replaced. Nothing was changed.', async r => {
    const body = z.discriminatedUnion('action', [z.object({ action: z.literal('replace'), from: id, to: id }).strict(), z.object({ action: z.literal('undo'), undo: z.object({ from: id, to: id, layers: z.array(layerUndo).max(200) }).strict() }).strict()]).parse(r.body)
    return body.action === 'replace' ? replacePhotoEverywhere(r.params.productId, body, actor(r)) : undoReplacePhoto(r.params.productId, body.undo as ReplaceUndo)
  })
  route(app, 'POST', '/products/:productId/media/photos/remove', 'Choose the photos to delete.', 'The photos could not be deleted. Nothing was changed.', r => removePhotos(r.params.productId, z.object({ ids: z.array(id).min(1).max(100), takeOut: z.boolean().optional() }).strict().parse(r.body), actor(r)))
  route(app, 'POST', '/products/:productId/media/photos/restore', RELOAD, 'The photos could not be put back. Try again.', r => restorePhotos(r.params.productId, z.object({ removalId: id }).strict().parse(r.body).removalId))

  // The photos a place shows on the channel, into the library (from the last read; no channel is called, nothing is placed).
  route(app, 'POST', '/products/:productId/media/photos/bring-in', 'Choose a place.', 'The photos could not be brought in. Try again.', r => bringInLivePhotos(r.params.productId, z.object({ key, market: market.nullish() }).strict().parse(r.body), actor(r)))

  // ── Publish photos ── (the press; the worker sends)
  route(app, 'GET', '/products/:productId/media/publish', RELOAD, 'The sends could not be loaded. Try again.', async r => ({ runs: await listPhotoPublishes(r.params.productId) }))
  route(app, 'POST', '/products/:productId/media/publish', 'Choose the places to send.', 'The send could not be started. Nothing was sent.', async (r, reply) => reply.code(202).send(await startPhotoPublish(r.params.productId, press.parse(r.body), actor(r))))
  route(app, 'GET', '/products/:productId/media/publish/:id', RELOAD, 'This send could not be loaded. Try again.', r => readPhotoPublish(r.params.productId, r.params.id))
  route(app, 'POST', '/products/:productId/media/publish/:id/stop', RELOAD, 'The stop could not be saved. Try again.', r => stopPhotoPublish(r.params.productId, r.params.id))
  route(app, 'POST', '/products/:productId/media/publish/:id/retry', RELOAD, 'The second try could not be started. Nothing was sent.', async (r, reply) => reply.code(202).send(await retryPhotoPublish(r.params.productId, r.params.id, z.object({ lineIds: z.array(id).max(500).optional() }).strict().parse(r.body ?? {}))))

  // ── Only the photos of many products ── (one plan, one press; each family is a run of "Publish photos")
  route(app, 'POST', '/media/photos-many/plan', 'Tick products first.', 'The plan could not be made. Nothing was sent.', r => planPhotosMany(z.object({ ids }).strict().parse(r.body).ids))
  route(app, 'GET', '/media/photos-many', RELOAD, 'The last sends could not be loaded. Try again.', async () => ({ sends: await listPhotosMany() }))
  route(app, 'POST', '/media/photos-many', 'Choose the places to send.', 'The send could not be started. What was handed over goes on; press again for the rest.', async (r, reply) => reply.code(202).send(await startPhotosMany(manyPress.parse(r.body), actor(r))))
  route(app, 'GET', '/media/photos-many/:id', RELOAD, 'This send could not be loaded. Try again.', r => readPhotosMany(manyId.parse(r.params.id)))
  route(app, 'POST', '/media/photos-many/:id/stop', RELOAD, 'The stop could not be saved. Try again.', r => stopPhotosMany(manyId.parse(r.params.id)))
  route(app, 'POST', '/media/photos-many/:id/retry', RELOAD, 'The second try could not be started. Try again.', async (r, reply) => reply.code(202).send(await retryPhotosMany(manyId.parse(r.params.id), z.object({ what: z.enum(['FAILED', 'STOPPED']), ids }).strict().parse(r.body))))

  // ── All products to the photo plan ── (sends nothing to a channel)
  route(app, 'GET', '/media/plan-move', RELOAD, 'The count could not be read. Try again.', () => countPlanMove())
  route(app, 'GET', '/media/plan-move/preview', RELOAD, 'The preview could not be made. Try again.', r => previewPlanMove(z.object({ after: id.optional(), limit: z.coerce.number().int().min(1).max(25).optional() }).parse(r.query)))
  route(app, 'POST', '/media/plan-move', RELOAD, 'The move stopped. What was moved stays moved. Start it again: it goes on from there.', r => runPlanMove(z.object({ limit: z.number().int().min(1).max(25).optional(), ids: z.array(id).min(1).max(25).optional(), failedToo: z.boolean().optional() }).strict().parse(r.body ?? {}), actor(r)))
  route(app, 'POST', '/media/plan-move/:id/undo', RELOAD, 'This product could not be put back. Nothing was changed.', r => undoPlanMove(r.params.id, actor(r)))
}
