import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { SUGGESTION_LIMITS } from '@nexus/factory-domain/production/baskets/signals'
import { fileView, presignedView } from '../../../platform/files/contract'
import { floorFileView } from '../../../platform/files/floor-view' // owr-f1-wall3

/**
 * owr-s5-6 step 2 (F3; P/fplus.js fhand: the handover window's Voice) — the voice of a handover note, on the team leader's phone. NO schema
 * change: a stored file names its record by type and id (StoredFile.recordType + recordId), so the voice is an AUDIO file of the
 * HandoverNote (recordType HANDOVER_VOICE_RECORD, recordId the note's id), shared OFFICE + FLOOR at the site, uploaded as the tenant's
 * system for the site (as the floor's other voice notes: no worker, no device on the file). The note's newest AVAILABLE voice is the
 * one the team read shows.
 *
 *   POST /production/baskets/team/handover/:noteId/voice                   announce (≤ 2 min, audio/…), then the presigned PUT
 *   POST /production/baskets/team/handover/:noteId/voice/:fileId/complete  the upload confirmed
 *   GET  /production/baskets/team/handover/:noteId/voice/:fileId/download  a short presigned GET (the leader plays it)
 */

/** The record type a handover note's voice names (StoredFile.recordType). */
export const HANDOVER_VOICE_RECORD = 'HandoverNote'

const noteParams = input({ noteId: id() })

export const handoverVoiceBody = input({
  originalName: z.string().trim().min(1).max(200),
  /** A sound only (the recorder's WebM or MP4 audio). */
  contentType: z.string().trim().regex(/^audio\//i, 'A voice note is a sound (audio/…).'),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Expected the SHA-256 in lower-case hex.'),
  /** Its length: at most two minutes (the floor recorder's limit); owr-s5-9: kept on the file in whole seconds. */
  durationSeconds: z.number().positive().max(SUGGESTION_LIMITS.voiceSeconds, `A voice note runs at most ${SUGGESTION_LIMITS.voiceSeconds} seconds.`),
})
export type HandoverVoiceBody = z.infer<typeof handoverVoiceBody>

export const handoverVoiceAnnounceContract = defineContract({
  params: noteParams,
  body: handoverVoiceBody,
  response: { 201: output({ file: fileView, upload: presignedView }) },
})

export const handoverVoiceCompleteContract = defineContract({
  params: input({ noteId: id(), fileId: id() }),
  // owr-f1-wall3: the floor's view of the voice (platform/files/floor-view.ts; a floor-only route).
  response: { 200: output({ file: floorFileView }) },
})

export const handoverVoiceDownloadContract = defineContract({
  params: input({ noteId: id(), fileId: id() }),
  response: { 200: output({ download: presignedView }) },
})

/** A note read by the next leader, or taken back by its writer: `seenAt` says when it was read. */
/** `version`: the words that were read ("Seen" is of these only); not named: the ones that stand. */
export const handoverSeenBody = input({ version: z.number().int().positive().optional() })
export const handoverSeenContract = defineContract({ params: input({ noteId: id() }), body: handoverSeenBody.nullish(), response: { 200: output({ note: output({ id: id(), seenAt: instant().nullable() }), replayed: z.boolean() }) } })
export const handoverChangeContract = defineContract({ params: input({ noteId: id() }), response: { 200: output({ note: output({ id: id(), seenAt: instant().nullable() }), replayed: z.boolean() }) } })
