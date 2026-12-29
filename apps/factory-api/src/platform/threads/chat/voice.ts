import { THREADS_POST } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { PORTAL_VOICE_SECONDS } from '@nexus/factory-domain/threads/partner/uploads'
import { chatDoorWords, type ChatDoor } from '@nexus/factory-domain/threads/chat/words'
import type { CommandCaller } from '../../../core/command'
import { requestUpload } from '../../files/files'
import { processFiles } from '../../files/service'
import { assertTellsCustomer } from '../designer-wall'
import { mayOnThread, mayShare } from '../records'
import { keepVoiceLength } from '../floor/voice-length'
import { chatKeyOf, chatReaderOf, openChat } from './chat-reader'

/**
 * owr-s1-3 s3.3 — the office's voice messages in a chat (LF2 plan.md § 1 group 2; S1-contract § 4; the floor's recorder on the web,
 * `fw/floor/tasks/machine/view/MediaParts.tsx` VoiceCapture, max 120 s):
 *
 *   POST /chat/threads/:recordType/:recordId/voice   files.upload + may write on the chat (threads.post over it, with every wall of
 *                                                    the read: 404 "Chat not found." when it is out of reach, a deleted group too)
 *
 * ONE voice file announced on the chat's record (kind AUDIO: the six sounds and 10 MiB of the files module, KIND_RULES.AUDIO), then
 * today's `POST /files/:fileId/complete`, then the note (audience OFFICE) or the reply (PARTNER) with `attachments: [id]`. `PARTNER`:
 * shared with the chat's own party only (the record's, never a caller's: requestUpload's generic path checks it again), and only on
 * a record that may share (records.ts mayShare). The length: `durationSeconds` > 0 and ≤ 120, else 400 refusal/VOICE_TOO_LONG — the
 * SAME rule as the floor's help-call voice (modules/production/calls/floor.ts announceCallFile with CALL_FILE_LIMITS.voiceSeconds,
 * 120: PORTAL_VOICE_SECONDS here). owr-s1-23 (look r6 r7 cv-C3): right after the announce the file keeps that length in whole seconds
 * (StoredFile.durationSeconds, the column owr-s5-9 made for the floor's voice notes: floor/voice-length.ts keepVoiceLength), and the
 * office's thread read answers it as the attachment's `seconds`; a note without it still reads its length from the file itself.
 */

export interface VoiceBody {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly durationSeconds: number
  readonly audience: 'OFFICE' | 'PARTNER'
}

/** 400 refusal/VOICE_TOO_LONG (the words in the door's language). */
export function voiceTooLong(door: ChatDoor, locale: string | null | undefined): ValidationError {
  const words = chatDoorWords('VOICE_TOO_LONG', door, locale)
  return new ValidationError(words, [{ path: 'refusal/VOICE_TOO_LONG', message: words }])
}

/** Whether an announced length is a voice message's (more than nothing, at most 120 seconds). */
export const voiceLengthFits = (seconds: number | undefined): boolean => seconds !== undefined && Number.isFinite(seconds) && seconds > 0 && seconds <= PORTAL_VOICE_SECONDS

/** POST /chat/threads/:recordType/:recordId/voice (see the file's head). */
export async function announceVoice(request: CommandCaller, record: { readonly type: string; readonly id: string }, body: VoiceBody, idempotencyKey?: string) {
  const reader = chatReaderOf(request)
  if (reader.door !== 'office') throw new ForbiddenError()
  const key = chatKeyOf(record.type, record.id)
  if (!voiceLengthFits(body.durationSeconds)) throw voiceTooLong('office', 'en')
  const opened = await openChat(reader, key)
  if (!mayOnThread(reader.actor, THREADS_POST, key.type, opened.scope)) throw new ForbiddenError()
  const shared = body.audience === 'PARTNER'
  if (shared && (!mayShare(key.type) || opened.partyId === null)) {
    throw new ValidationError('This chat has no customer to share a voice message with.', [{ path: 'body/audience', ...inWords('Send it as an office note.', 'Mandalo come nota dell’ufficio.') }], 'Questa chat non ha un cliente con cui condividere un vocale.')
  }
  if (shared) assertTellsCustomer(reader.context, key.type, opened.scope) // the designer's wall: a voice is a message
  // The duration is checked above; the file keeps it right after the announce (owr-s1-23).
  const answer = await requestUpload(
    processFiles(),
    request,
    {
      companyId: opened.companyId,
      recordType: key.type,
      recordId: key.id,
      kind: 'AUDIO',
      originalName: body.originalName,
      contentType: body.contentType,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256,
      visibility: shared ? ['OFFICE', 'PARTNER'] : ['OFFICE'],
      partyId: shared ? opened.partyId : null,
    },
    idempotencyKey,
    { generic: true },
  )
  await keepVoiceLength(request, answer.file, body.durationSeconds, idempotencyKey)
  return { file: { id: answer.file.id, kind: 'AUDIO' as const, originalName: answer.file.originalName, sizeBytes: answer.file.sizeBytes, status: answer.file.status }, upload: answer.upload }
}
