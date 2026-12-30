import type { FastifyRequest } from 'fastify'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { DISCREPANCY_LIMITS } from '@nexus/factory-domain/inventory/receipts/discrepancies'
import { actorOf } from '../../../core/context'
import { completeUpload, requestUpload } from '../../../platform/files/files'
import { asFloorFile, sharedWithFloorAt } from '../../../platform/files/floor-view'
import { processFiles } from '../../../platform/files/service'
import { siteUploader, type PhotoUpload } from '../receipts/photos'
import { ownNoteOf } from './notes'

/**
 * A photo of their paper on a note at the door, by who wrote it: announced, sent straight to the store, confirmed (as the photo of a
 * receipt's paper, receipts/photos.ts). The phone writes no file itself: the files module is called for exactly the note's company and plant.
 */
export const NOTE_PHOTO = (noteId: string) => ({ recordType: 'DoorNote', recordId: noteId, kind: 'PHOTO', category: 'DDT_PHOTO', status: { not: 'DELETED' } }) as const

async function noteFor(request: FastifyRequest, noteId: string) {
  const { person, note } = await ownNoteOf(request, noteId)
  if (person.audience === 'office' && !can(actorOf(person), FILES_UPLOAD, { companyId: note.companyId, siteId: note.siteId })) throw new ForbiddenError('Adding a photo needs the right to upload files over the company.', 'Per aggiungere una foto serve il diritto di caricare file per questa azienda.')
  return { note, floor: person.audience === 'floor' ? person : null, uploader: person.audience === 'floor' ? siteUploader(request, person.tenantId, note) : request }
}

export async function announceNotePhoto(request: FastifyRequest, noteId: string, body: PhotoUpload, idempotencyKey?: string) {
  const { note, floor, uploader } = await noteFor(request, noteId)
  // Taken in already is no hindrance: the photo may come after the press. A note that was closed or taken back takes none.
  if (note.status === 'SENT_BACK' || note.status === 'TAKEN_BACK') throw new InvalidStateError('This note is closed: it takes no photo.', 'Questa nota è chiusa: non prende altre foto.')
  return requestUpload(
    processFiles(),
    uploader,
    { companyId: note.companyId, recordType: 'DoorNote', recordId: note.id, kind: 'PHOTO', originalName: body.originalName, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256, category: 'DDT_PHOTO', ...(floor ? { visibility: ['OFFICE', 'FLOOR'] as const, floorSiteId: note.siteId } : {}) },
    idempotencyKey,
    { viaModule: true, room: { at: note.id, where: NOTE_PHOTO(note.id), most: DISCREPANCY_LIMITS.photos, full: () => new InvalidStateError(`A note holds at most ${DISCREPANCY_LIMITS.photos} photos.`, `Una nota ha al massimo ${DISCREPANCY_LIMITS.photos} foto.`) } },
  )
}

export async function completeNotePhoto(request: FastifyRequest, noteId: string, fileId: string, idempotencyKey?: string) {
  const { note, floor, uploader } = await noteFor(request, noteId)
  const file = isUuid(fileId) ? await uploader.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, ...NOTE_PHOTO(note.id), ...(floor ? sharedWithFloorAt(note.siteId) : {}) }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('Photo not found.')
  const stored = await completeUpload(processFiles(), uploader, fileId, idempotencyKey, { viaModule: true })
  return { file: floor ? asFloorFile(stored) : stored }
}
