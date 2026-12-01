import { command, type CommandCaller } from '../../../core/command'
import { voiceSecondsKept } from './rules'

/**
 * owr-s5-9 — a floor voice note keeps its length (StoredFile.durationSeconds; design chat.js:90 hitRow "Voice · 0:06", the bubble's
 * `0:${pad2(m.secs)}`). The floor's voice uploads — the floor chat (POST /floor/chat/:key/files), a help call (POST
 * /production/calls/:callId/files) and a handover note (POST /production/baskets/team/handover/:noteId/voice) — check the device's
 * `durationSeconds` and, right after the announce, write it here in whole seconds (rules.voiceSecondsKept), as the same tenant system
 * caller that announced the file (the files platform's requestUpload knows no length; the made-to-measure photos' delete date is written
 * the same way). Only for a voice note: the row must be AUDIO (the CHECK StoredFile_durationSeconds_voice holds it too) of the record the
 * upload named, and still without a length (written once; a resent announce leaves it as it is). A length the device did not say keeps
 * none. owr-s1-23: the chat's voice notes keep theirs the same way — the office's (chat/voice.ts announceVoice, as the office person who
 * announced it) and the portal's (partner/service.ts announcePartnerFile, as the portal's tenant system uploader).
 *
 * The Idempotency-Key is the announce's own: a receipt is kept per command name, so a resent announce replays this write too.
 */
export async function keepVoiceLength(
  uploader: CommandCaller,
  file: { readonly id: string; readonly companyId: string | null; readonly recordType: string; readonly recordId: string },
  durationSeconds: number | undefined,
  idempotencyKey?: string,
): Promise<void> {
  const seconds = voiceSecondsKept(durationSeconds)
  if (seconds === null) return
  await command(uploader, { name: 'files.voiceLength', idempotencyKey, input: { fileId: file.id, seconds } }, async ({ tx, audit }) => {
    const { count } = await tx.storedFile.updateMany({
      where: { id: file.id, recordType: file.recordType, recordId: file.recordId, kind: 'AUDIO', durationSeconds: null },
      data: { durationSeconds: seconds },
    })
    if (count === 1) audit({ recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { durationSeconds: null }, after: { durationSeconds: seconds }, reason: 'Said by the device with the voice note.' })
    return null
  })
}
