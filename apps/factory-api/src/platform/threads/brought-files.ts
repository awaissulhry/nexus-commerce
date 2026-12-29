import type { CommandTools } from '../../core/command'
import { picturesAmong } from '../files/known-content'

/**
 * A mail that was put into a chat by hand and is taken out again (./brought-mail.ts) takes its files with it: put into the wrong order, they would stay among
 * the files of that order, and the customer would see them there. Only what came with this very mail and is still nothing else: a file that lay on the record
 * before, that another message carries, that somebody filed, sorted, drew on, took as the answer to a question or made a picture of, or that must be kept, stays.
 */

export interface TakenOut {
  readonly id: string
  readonly threadId: string
  readonly broughtById?: string | null
  readonly partyId: string | null
  readonly thread: { readonly recordType: string; readonly recordId: string }
}

/** In the command that deletes the message for everyone: the files that are gone now; their content leaves the store after it (files/gone.ts removeContent). */
export async function takeFilesOut(tools: Pick<CommandTools, 'tx' | 'now' | 'audit' | 'emit'>, message: TakenOut): Promise<string[]> {
  if (!message.broughtById) return []
  const { tx, now } = tools
  const row = await tx.message.findUniqueOrThrow({ where: { id: message.id }, select: { attachmentFileIds: true, createdAt: true } })
  if (row.attachmentFileIds.length === 0) return []
  const files = await tx.storedFile.findMany({
    where: {
      id: { in: row.attachmentFileIds },
      recordType: message.thread.recordType,
      recordId: message.thread.recordId,
      createdById: message.broughtById,
      // Written in the very command that wrote the message (it has one clock): any other file came some other way.
      createdAt: row.createdAt,
      status: 'AVAILABLE',
      supersededAt: null,
      legalHold: false,
      retainUntil: null,
      category: null,
      documentTypeCode: null,
      seriesId: null,
      priced: false,
    },
    select: { id: true, companyId: true, version: true, recordType: true, recordId: true },
    orderBy: { id: 'asc' },
  })
  const pictures = await picturesAmong(tx, files.map((file) => file.id))
  const gone: string[] = []
  for (const file of files) {
    const carries = { attachmentFileIds: { has: file.id } }
    const used =
      pictures.has(file.id) ||
      (await tx.message.findFirst({ where: { ...carries, id: { not: message.id }, erasures: { none: {} } }, select: { id: true } })) !== null ||
      (await tx.chatWait.findFirst({ where: { ...carries, state: { in: ['WAITS', 'GOING', 'FAILED'] } }, select: { id: true } })) !== null ||
      (await tx.designerPass.findFirst({ where: carries, select: { id: true } })) !== null ||
      (await tx.fileMarkup.findFirst({ where: { OR: [{ fileId: file.id }, { resultFileId: file.id }] }, select: { id: true } })) !== null ||
      (await tx.customerFileAsk.findFirst({ where: { answeredFileId: file.id }, select: { id: true } })) !== null
    if (used) continue
    const { count } = await tx.storedFile.updateMany({ where: { id: file.id, version: file.version, status: 'AVAILABLE' }, data: { status: 'DELETED', deletedAt: now, version: { increment: 1 } } })
    if (count === 0) continue
    gone.push(file.id)
    tools.audit({ action: 'files.delete', recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { status: 'AVAILABLE' }, after: { status: 'DELETED', withMessage: message.id } })
    // Every screen that reads the record's files reads them again.
    tools.emit({ type: 'file.removed', subject: file.id, companyId: file.companyId, payload: { fileId: file.id, recordType: file.recordType, recordId: file.recordId, fileIds: [file.id], partyId: message.partyId } })
  }
  return gone
}
