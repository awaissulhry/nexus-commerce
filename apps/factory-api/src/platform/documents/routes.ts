import type { FastifyRequest } from 'fastify'
import { idempotencyKeyFrom } from '../../core/command'
import { defineRoutes } from '../../core/manifest'
import { serverClock } from '../../core/time'
import { requireStepUp } from '../auth/office/account'
import { officeAuthOf } from '../auth/sessions/office-auth'
import { attachmentDisposition } from '../files/rules'
import { sampleContract } from './contract'
import { samplePdf } from './documents'
import {
  announceLookPictureContract,
  completeLookPictureContract,
  createLookContract,
  deleteLookContract,
  getLookContract,
  lookPictureContract,
  looksPageContract,
  lookVersionsContract,
  previewLookContract,
  resumeLooksContract,
  saveLookContract,
  stopLooksContract,
  takeLookBackContract,
  useLookAgainContract,
  useLookContract,
  useReadyLookContract,
} from './looks/contract'
import { announceLookPicture, completeLookPicture, createLook, deleteLook, lookPageOf, looksPageOf, lookVersions, previewLook, resumeLooks, saveLook, stopLooks, takeLookBack, useLook, useLookAgain, useReadyLook } from './looks/looks'
import { lookPicture } from './looks/pictures'
import { manifest } from './manifest'

/**
 * Company documents (platform part; plan A1 §3.9, GAP-008): the letterhead preview of each fixed layout (quote,
 * purchase order, DDT, invoice copy) in Italian or English, with the company's legal data (c.c. art. 2250) and a
 * "sample" banner, so the Office can check a company's documents before the first one is issued.
 */
export default defineRoutes('documents', manifest, async (app) => {
  app.get('/documents/sample', { schema: sampleContract }, async (request, reply) => {
    const { pdf, fileName } = await samplePdf(request, request.query, serverClock)
    return reply.type('application/pdf').header('content-disposition', attachmentDisposition(fileName)).header('cache-control', 'no-store').send(pdf)
  })

  /** Asked only for papers that name another bank account than the company's own (looks/looks.ts). */
  const freshCode = (request: FastifyRequest) => () => requireStepUp(officeAuthOf(app), request)

  // How the papers look (looks/looks.ts).
  app.get('/documents/looks', { schema: looksPageContract }, async (request) => looksPageOf(request, request.query.companyId))
  app.get('/documents/looks/versions', { schema: lookVersionsContract }, async (request) => lookVersions(request, request.query))
  app.get('/documents/looks/:lookId', { schema: getLookContract }, async (request) => lookPageOf(request, request.params.lookId))
  app.get('/documents/looks/:lookId/preview', { schema: previewLookContract }, async (request, reply) => {
    const { pdf, fileName } = await previewLook(request, request.params.lookId, request.query, serverClock)
    return reply.type('application/pdf').header('content-disposition', attachmentDisposition(fileName).replace(/^attachment/, 'inline')).header('cache-control', 'no-store').send(pdf)
  })
  app.get('/documents/looks/pictures/:companyId/:fileId', { schema: lookPictureContract }, async (request, reply) => {
    const picture = await lookPicture(request, request.params.companyId, request.params.fileId)
    // A stored file never changes.
    return reply.type(picture.contentType).header('cache-control', 'private, max-age=86400, immutable').header('x-content-type-options', 'nosniff').send(picture.bytes)
  })
  app.post('/documents/looks/:lookId/pictures', { schema: announceLookPictureContract }, async (request, reply) => reply.code(201).send(await announceLookPicture(request, request.params.lookId, request.body, idempotencyKeyFrom(request))))
  app.post('/documents/looks/:lookId/pictures/:fileId/complete', { schema: completeLookPictureContract }, async (request) => completeLookPicture(request, request.params.lookId, request.params.fileId, idempotencyKeyFrom(request)))
  app.post('/documents/looks', { schema: createLookContract }, async (request, reply) => {
    const { look, created } = await createLook(request, request.body, idempotencyKeyFrom(request))
    return reply.code(created ? 201 : 200).send({ look })
  })
  app.put('/documents/looks/:lookId', { schema: saveLookContract }, async (request) => saveLook(request, request.params.lookId, request.body, idempotencyKeyFrom(request)))
  app.delete('/documents/looks/:lookId', { schema: deleteLookContract }, async (request) => deleteLook(request, request.params.lookId, request.query.version, idempotencyKeyFrom(request)))
  app.post('/documents/looks/:lookId/use', { schema: useLookContract }, async (request) => useLook(request, request.params.lookId, request.body, freshCode(request), idempotencyKeyFrom(request)))
  app.post('/documents/looks/use-ready', { schema: useReadyLookContract }, async (request, reply) => reply.code(201).send(await useReadyLook(request, request.body, freshCode(request), idempotencyKeyFrom(request))))
  app.post('/documents/looks/:lookId/use-again', { schema: useLookAgainContract }, async (request, reply) => reply.code(201).send(await useLookAgain(request, request.params.lookId, freshCode(request), idempotencyKeyFrom(request))))
  app.post('/documents/looks/:lookId/take-back', { schema: takeLookBackContract }, async (request) => takeLookBack(request, request.params.lookId, request.body, idempotencyKeyFrom(request)))
  app.post('/documents/looks/stop', { schema: stopLooksContract }, async (request) => stopLooks(request, request.body, idempotencyKeyFrom(request)))
  app.post('/documents/looks/resume', { schema: resumeLooksContract }, async (request) => resumeLooks(request, request.body, freshCode(request), idempotencyKeyFrom(request)))
})
