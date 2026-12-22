import { DomainError } from '@nexus/factory-domain/core/errors'
import type { CommandCaller } from '../../../core/command'
import type { FilesRuntime } from '../../../platform/files/service'
import { pdfFileIdOf } from '../ddt/store'
import { fileAsPdf, joinPapers, PAPER_FILE } from '../finish/papers'
import { readPart } from './read'
import { partNumber } from './store'

/** POST /shipping/warehouse-parts/:partId/papers: the courier's label and the delivery note of these pieces, as ONE PDF for any printer. */
export async function partPapers(files: FilesRuntime, caller: CommandCaller, partId: string): Promise<{ pdf: Buffer; fileName: string }> {
  const part = await readPart(caller, partId)
  const [label, note] = await caller.withClient(async (client) => {
    const noteId = part.ddtId && part.takenBackAt === null ? await pdfFileIdOf(client, part.ddtId) : null
    return [part.labelFileId ? await client.storedFile.findFirst({ where: { id: part.labelFileId, status: 'AVAILABLE' }, select: PAPER_FILE }) : null, noteId ? await client.storedFile.findUnique({ where: { id: noteId }, select: PAPER_FILE }) : null] as const
  })
  const theirs = label ? await fileAsPdf(files, caller, label) : []
  const ours = note ? await fileAsPdf(files, caller, note) : []
  const words = 'There is no paper of these pieces.'
  if (theirs.length + ours.length === 0) throw new DomainError('invalid_state', words, [{ path: 'papers', message: words }])
  return joinPapers(`${partNumber(part)} label and note`, theirs, ours)
}
