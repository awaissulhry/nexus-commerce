import type { FastifyRequest } from 'fastify'
import { FILES_MANAGE, FILES_READ, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { callFileKindOf } from '@nexus/factory-domain/production/baskets/signals'
import { PRODUCTION_DISPATCH_HANDOVER } from '@nexus/factory-domain/production/dispatch/permissions'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { completeUpload, downloadFile, requestUpload, systemCallerOf } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
// owr-s5-9: a floor voice note keeps its length (StoredFile.durationSeconds).
import { keepVoiceLength } from '../../../platform/threads/floor/voice-length'
import { siteUploader } from '../calls/floor'
import { floorOf, systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { HANDOVER_VOICE_RECORD, type HandoverVoiceBody } from './handover-voice-contract'
import { leaderTeam } from './team'
import { asFloorFile, sharedWithFloorAt } from '../../../platform/files/floor-view' // owr-f1-wall3

/**
 * The voice of a handover note (owr-s5-6 step 2, F3; P/fplus.js fhand "Voice"; see ./handover-voice-contract.ts). The note itself is
 * today's (POST /production/dispatch/handover: one note per line and shift, topics and a short text); the phone writes it first and then
 * sends its voice here, online only (the queue keeps no bytes).
 *
 *   who     the team leader (floor.lead) at the device's site; the note must be on the line of the team they lead today (the team
 *           read's own rule: ./team.ts leaderTeam) — any other note is not found. Writing needs production.dispatch.handover (the
 *           right the note's own route asks); playing it back, the leader's home only
 *   files   an AUDIO file of the note (recordType HandoverNote, recordId the note's id), shared OFFICE + FLOOR at the site, uploaded
 *           by the tenant's system for that site (files.upload + files.manage there; as the floor's problem and suggestion voices):
 *           no worker and no device on the file; the note's audit row keeps who wrote it. owr-s5-9: the voice keeps its length (the
 *           phone's `durationSeconds`, whole seconds, on the file: platform/threads/floor/voice-length.ts)
 *
 * Nobody's listening is stored (no read record of a worker).
 */

const FLOOR_LEAD = 'floor.lead'

/** The note named, on the line of the team the signed-in worker leads at the device's site; its company and site for the files. */
async function leaderNote(request: FastifyRequest, noteId: string, writes: boolean): Promise<{ readonly context: FloorContext; readonly scope: { readonly companyId: string; readonly siteId: string } }> {
  const context = floorOf(request)
  const actor = actorOf(context)
  if (!holds(actor, FLOOR_LEAD)) throw new ForbiddenError("The handover note is the team leader's.", 'La nota di passaggio turno è del capo squadra.')
  if (writes && !holds(actor, PRODUCTION_DISPATCH_HANDOVER)) throw new ForbiddenError('Writing a handover note needs the right to write handover notes.', 'Per scrivere una nota di passaggio turno serve il permesso.')
  const now = serverClock.now()
  // Read in the tenant's system view after the floor's checks (the floor role reads no People row), as the team read does.
  const companyId = await systemView(request).withClient(async (db: Reader) => {
    const team = await leaderTeam(db, context, now)
    if (!team || !isUuid(noteId)) return null
    // A voice is added to the leader's own team's note; played, also the one another team without a line left for them.
    const note = await db.handoverNote.findFirst({ where: { id: noteId, siteId: context.siteId, takenBackAt: null, ...(team.lineId ? { lineId: team.lineId } : { teamId: writes ? team.id : { not: null } }) }, select: { id: true } })
    return note ? team.companyId : null
  })
  if (!companyId) throw new NotFoundError('Handover note not found.', 'Nota di passaggio turno non trovata.')
  return { context, scope: { companyId, siteId: context.siteId } }
}

/** POST /production/baskets/team/handover/:noteId/voice: the voice announced, then the presigned PUT. */
export async function announceHandoverVoice(request: FastifyRequest, noteId: string, body: HandoverVoiceBody, idempotencyKey?: string) {
  const { context, scope } = await leaderNote(request, noteId, true)
  if (callFileKindOf(body.contentType) !== 'AUDIO') throw new ValidationError('A handover note takes a voice note.', [{ path: 'body/contentType', ...inWords('Send a sound (audio/…).', 'Manda un audio (audio/…).') }], 'La nota di passaggio turno accetta solo un messaggio vocale.')
  const { durationSeconds, ...file } = body
  const uploader = siteUploader(request, context.tenantId, scope, [FILES_UPLOAD, FILES_MANAGE])
  const answer = await requestUpload(
    processFiles(),
    uploader,
    { ...file, companyId: scope.companyId, recordType: HANDOVER_VOICE_RECORD, recordId: noteId, kind: 'AUDIO', visibility: ['OFFICE', 'FLOOR'], floorSiteId: scope.siteId },
    idempotencyKey,
  )
  // owr-s5-9: the voice keeps its length.
  await keepVoiceLength(uploader, answer.file, durationSeconds, idempotencyKey)
  return answer
}

/** POST /production/baskets/team/handover/:noteId/voice/:fileId/complete: the upload confirmed (the store's size, type and SHA-256). */
export async function completeHandoverVoice(request: FastifyRequest, noteId: string, fileId: string, idempotencyKey?: string) {
  const { context, scope } = await leaderNote(request, noteId, true)
  const uploader = siteUploader(request, context.tenantId, scope, [FILES_UPLOAD, FILES_MANAGE])
  // owr-f1-wall3: only a voice shared with this site's floor (the mark announceHandoverVoice gives it; the download below asks the same
  // site): an office-only file of the note — available or pending — is "File not found." as an unknown id, never confirmed.
  const file = isUuid(fileId) ? await uploader.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: HANDOVER_VOICE_RECORD, recordId: noteId, kind: 'AUDIO', ...sharedWithFloorAt(scope.siteId) }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('File not found.', 'File non trovato.')
  // owr-f1-wall3: the floor's view (the system uploader answers with the office's columns).
  return { file: asFloorFile(await completeUpload(processFiles(), uploader, fileId, idempotencyKey)) }
}

/** GET /production/baskets/team/handover/:noteId/voice/:fileId/download: a short presigned GET of the note's voice. */
export async function handoverVoiceDownload(request: FastifyRequest, noteId: string, fileId: string) {
  const { context, scope } = await leaderNote(request, noteId, false)
  const reader = siteUploader(request, context.tenantId, scope, [FILES_READ])
  const file = isUuid(fileId)
    ? await reader.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: HANDOVER_VOICE_RECORD, recordId: noteId, kind: 'AUDIO', status: 'AVAILABLE', floorSiteId: scope.siteId }, select: { id: true } }))
    : null
  if (!file) throw new NotFoundError('File not found.', 'File non trovato.')
  return { download: await downloadFile(processFiles(), { caller: reader, system: systemCallerOf(request) }, file.id) }
}
