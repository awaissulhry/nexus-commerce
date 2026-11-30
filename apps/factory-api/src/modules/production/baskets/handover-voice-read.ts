import type { Reader } from '../scans/store'
import { HANDOVER_VOICE_RECORD } from './handover-voice-contract'

/**
 * owr-s5-6 step 2 (F3): the voice the team read shows on the handover note — the note's newest AVAILABLE AUDIO file (./handover-voice.ts
 * writes them). Its own file, so the team read (./team.ts) and the voice routes do not import each other.
 */

/** The newest available voice of each note (the team read's `handover.voice`); read in the tenant's system view. */
export async function voicesOf(db: Reader, noteIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(noteIds)]
  if (ids.length === 0) return new Map()
  const rows = await db.storedFile.findMany({ where: { recordType: HANDOVER_VOICE_RECORD, recordId: { in: ids }, kind: 'AUDIO', status: 'AVAILABLE' }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, recordId: true } })
  const out = new Map<string, string>()
  for (const row of rows) if (!out.has(row.recordId)) out.set(row.recordId, row.id)
  return out
}
