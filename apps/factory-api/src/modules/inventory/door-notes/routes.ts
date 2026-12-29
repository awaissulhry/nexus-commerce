import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { notePhotoContracts } from '../receipts/contract'
import { backContract, closeContract, listContract, oneContract, writeContract } from './contract'
import { manifest } from './manifest'
import { announceNotePhoto, completeNotePhoto } from './photos'
import { closeNote, listNotes, oneNote, takeNoteBack, writeNote } from './notes'

/** "Written at the door": words about goods whose supplier or material nobody wrote down yet (./notes). */
export default defineRoutes('inventory.door-notes', manifest, async (app) => {
  app.post('/inventory/door-notes', { schema: writeContract }, async (request, reply) => reply.code(201).send(await writeNote(request, request.body, idempotencyKeyFrom(request))))
  app.get('/inventory/door-notes', { schema: listContract }, async (request) => listNotes(request, request.query))
  app.get('/inventory/door-notes/:noteId', { schema: oneContract }, async (request) => oneNote(request, request.params.noteId))
  app.post('/inventory/door-notes/:noteId/close', { schema: closeContract }, async (request) => closeNote(request, request.params.noteId, request.body, idempotencyKeyFrom(request)))
  app.post('/inventory/door-notes/:noteId/photos', { schema: notePhotoContracts.announce }, async (request, reply) => reply.code(201).send(await announceNotePhoto(request, request.params.noteId, request.body, idempotencyKeyFrom(request))))
  app.post('/inventory/door-notes/:noteId/photos/:fileId/complete', { schema: notePhotoContracts.complete }, async (request) => completeNotePhoto(request, request.params.noteId, request.params.fileId, idempotencyKeyFrom(request)))
  app.post('/inventory/door-notes/:noteId/back', { schema: backContract }, async (request) => takeNoteBack(request, request.params.noteId, request.body, idempotencyKeyFrom(request)))
})
